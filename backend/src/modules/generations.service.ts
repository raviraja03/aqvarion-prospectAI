import { Op, Transaction } from 'sequelize'
import { z } from 'zod'
import { SiteConfigSchema, TEMPLATE_IDS, assetIdsOf, isSafeHref, templateList, type SiteConfig } from '@prospectai/shared'
import { env } from '../config/env'
import { db } from '../db/sequelize'
import { isRegenerable } from '../ai/site-schemas'
import type { AuthUser } from '../middleware'
import { BusinessAnalysis, ProspectAsset, PublishedDemo, WebsiteGeneration, WebsiteVersion, type RegenScope, type VersionSource } from '../models'
import { logActivity } from '../services/activity'
import { enqueueVersion, sourceTextOf } from '../services/generation-pipeline'
import { diffEditKeys, stable } from '../services/site-assembler'
import { buildFacts } from '../ai/site-prompts'
import { buildQualityReport } from '../services/site-quality'
import { badRequest, conflict, forbidden, notFound, tooMany } from '../utils/errors'
import { findOwned } from './prospects.service'

const UUID = /^[0-9a-f-]{36}$/i
export const writable = (u: AuthUser) => { if (u.role === 'viewer') throw forbidden('Your role is read-only') }

export const templatesDto = () => templateList().map((t) => ({
  id: t.id, name: t.name, category: t.categoryLabel, description: t.description,
  theme: { mode: t.base.mode, primary: t.base.primary, accent: t.base.accent, background: t.base.background, text: t.base.text, fontPairing: t.fontPairing, radius: t.radius },
  sections: t.sections.map((s) => s.type),
}))

export async function loadGeneration(id: string, user: AuthUser) {
  if (!UUID.test(id)) throw notFound('Generation')
  const generation = await WebsiteGeneration.findByPk(id)
  if (!generation) throw notFound('Generation')
  const prospect = await findOwned(generation.prospectId, user, false).catch(() => { throw notFound('Generation') })
  return { generation, prospect }
}

async function nextVersionNumber(generationId: string, transaction: Transaction) {
  await WebsiteGeneration.findByPk(generationId, { lock: Transaction.LOCK.UPDATE, transaction }) // serialise concurrent writers
  const max = (await WebsiteVersion.max('versionNumber', { where: { generationId }, transaction })) as number | null
  return (max ?? 0) + 1
}

export async function assertNotBusy(generationId: string) {
  const busy = await WebsiteVersion.findOne({ where: { generationId, status: 'generating' }, attributes: ['id'] })
  if (busy) throw conflict('GENERATION_IN_PROGRESS', 'A version is already being generated for this website', { versionId: busy.id })
}

async function assertQuota(user: AuthUser) {
  const since = new Date(Date.now() - 24 * 60 * 60_000)
  const used = await WebsiteVersion.count({ where: { createdBy: user.id, createdAt: { [Op.gte]: since }, source: { [Op.like]: 'regenerate%' } } })
    + await WebsiteVersion.count({ where: { createdBy: user.id, createdAt: { [Op.gte]: since }, source: 'generate' } })
  if (used >= env().AI_DAILY_GENERATIONS_PER_USER) throw tooMany(`Daily website generation limit reached (${env().AI_DAILY_GENERATIONS_PER_USER}). Try again tomorrow.`)
}

/** "Generate Website": first generation for a prospect, or a fresh full regeneration from this analysis. */
export async function startGeneration(analysisId: string, opts: { templateId?: string }, user: AuthUser) {
  writable(user)
  if (!UUID.test(analysisId)) throw notFound('Analysis')
  const analysis = await BusinessAnalysis.findByPk(analysisId)
  if (!analysis) throw notFound('Analysis')
  const prospect = await findOwned(analysis.prospectId, user).catch(() => { throw notFound('Analysis') })
  if (analysis.status !== 'completed' || !analysis.result) throw conflict('ANALYSIS_NOT_READY', 'Generate a website after the business analysis has completed')
  if (opts.templateId && !(TEMPLATE_IDS as readonly string[]).includes(opts.templateId)) throw badRequest('VALIDATION_ERROR', 'Unknown template', [{ path: 'templateId', message: 'Unknown template' }])
  await assertQuota(user)

  const existing = await WebsiteGeneration.findOne({ where: { prospectId: prospect.id }, order: [['createdAt', 'DESC']] })
  if (existing) await assertNotBusy(existing.id)

  const out = await db().transaction(async (transaction) => {
    const generation = existing ?? await WebsiteGeneration.create({ prospectId: prospect.id, analysisId: analysis.id, createdBy: user.id, templateId: opts.templateId ?? 'general-v1', status: 'queued' }, { transaction })
    if (existing) await existing.update({ analysisId: analysis.id }, { transaction })
    const parent = existing?.currentVersionId ? await WebsiteVersion.findByPk(existing.currentVersionId, { transaction }) : null
    const scope: Partial<RegenScope> = { kind: 'website', ...(opts.templateId ? { templateId: opts.templateId } : {}), preserveEdits: true }
    const version = await WebsiteVersion.create({
      generationId: generation.id, versionNumber: await nextVersionNumber(generation.id, transaction), analysisId: analysis.id,
      parentVersionId: parent?.id ?? null, createdBy: user.id, templateId: opts.templateId ?? generation.templateId,
      source: parent ? 'regenerate_website' : 'generate', scope, status: 'generating', userEdits: parent?.userEdits ?? [],
    }, { transaction })
    return { generation, version }
  })
  await logActivity(prospect.id, user.id, 'generation_started', out.version.source === 'generate' ? 'Started generating the website' : `Regenerated the whole website (version ${out.version.versionNumber})`, { versionId: out.version.id, versionNumber: out.version.versionNumber, templateId: out.version.templateId })
  enqueueVersion(out.version.id)
  return out
}

export const RegenerateSchema = z.object({
  scope: z.enum(['website', 'copy', 'hero', 'section', 'theme']),
  section: z.string().max(30).optional(),
  templateId: z.enum(TEMPLATE_IDS).optional(),
  preserveEdits: z.boolean().optional(),
}).strict().superRefine((v, ctx) => {
  if (v.scope === 'section' && !v.section) ctx.addIssue({ code: 'custom', path: ['section'], message: 'section is required when scope is "section"' })
  if (v.scope === 'section' && v.section && !isRegenerable(v.section)) ctx.addIssue({ code: 'custom', path: ['section'], message: 'This section cannot be regenerated by AI' })
  if (v.templateId && v.scope !== 'website') ctx.addIssue({ code: 'custom', path: ['templateId'], message: 'templateId can only be used with scope "website"' })
})

export async function regenerate(generationId: string, input: z.infer<typeof RegenerateSchema>, user: AuthUser) {
  writable(user)
  const { generation, prospect } = await loadGeneration(generationId, user)
  if (!generation.currentVersionId) throw conflict('NOTHING_TO_REGENERATE', 'This website has no completed version to regenerate from')
  await assertNotBusy(generation.id)
  await assertQuota(user)
  const parent = (await WebsiteVersion.findByPk(generation.currentVersionId))!
  const source = (`regenerate_${input.scope === 'section' ? 'section' : input.scope}`) as VersionSource
  const scope: Partial<RegenScope> = { kind: input.scope, ...(input.section ? { section: input.section } : {}), ...(input.templateId ? { templateId: input.templateId } : {}), ...(input.preserveEdits !== undefined ? { preserveEdits: input.preserveEdits } : {}) }
  const version = await db().transaction(async (transaction) =>
    WebsiteVersion.create({
      generationId: generation.id, versionNumber: await nextVersionNumber(generation.id, transaction), analysisId: generation.analysisId,
      parentVersionId: parent.id, createdBy: user.id, templateId: input.templateId ?? generation.templateId, source, scope,
      status: 'generating', userEdits: parent.userEdits,
    }, { transaction }))
  await generation.update({ status: 'generating', errorCode: null, errorMessage: null })
  await logActivity(prospect.id, user.id, 'generation_regenerated', `Regenerated the ${input.scope === 'section' ? `${input.section} section` : input.scope} (version ${version.versionNumber})`, { versionId: version.id, versionNumber: version.versionNumber, scope: input.scope })
  enqueueVersion(version.id)
  return { generation, version }
}

// ---------------- editing: autosaved drafts and restore (no AI) ----------------

const hrefsOf = (cfg: SiteConfig) => new Set((JSON.stringify(cfg).match(/"href":"([^"\\]*)"/g) ?? []).map((m) => m.slice(8, -1)))

/**
 * What a person may change. The schema already guarantees every field is bounded plain text, an allowlisted
 * enum, a hex colour or a safe link; on top of that the structure and link targets are fixed: the template and
 * section list cannot change, and a link may only point where the generated site already pointed, to an in-page
 * section, or to the mailto:/tel: made from the contact details being edited.
 */
export function assertEditable(prev: SiteConfig, next: SiteConfig) {
  const bad = (path: string, message: string) => badRequest('VALIDATION_ERROR', message, [{ path, message }])
  if (next.templateId !== prev.templateId) throw bad('templateId', 'The template cannot be changed here. Regenerate the website to switch template.')
  if (stable(prev.sections.map((s) => s.type)) !== stable(next.sections.map((s) => s.type))) throw bad('sections', 'Sections cannot be added, removed or reordered. Hide a section instead.')
  const allowed = hrefsOf(prev)
  if (next.contact.email) allowed.add(`mailto:${next.contact.email}`)
  if (next.contact.phone) allowed.add(`tel:${next.contact.phone.replace(/[^+0-9]/g, '')}`)
  for (const h of hrefsOf(next)) {
    if (allowed.has(h) || /^#[a-z0-9-]{1,40}$/.test(h)) continue
    throw bad('links', isSafeHref(h) ? `Links cannot be changed here (${h.slice(0, 60)}). Only the link text is editable.` : 'Unsafe or invalid link')
  }
}

export const DraftSchema = z.object({ baseVersionId: z.string().regex(UUID), config: z.unknown() }).strict()

async function ownedAssetIds(prospectId: string) {
  return new Set((await ProspectAsset.findAll({ where: { prospectId }, attributes: ['id'] })).map((a) => a.id))
}

async function checkedReport(generation: WebsiteGeneration, config: SiteConfig, userEdits: string[]) {
  const owned = await ownedAssetIds(generation.prospectId)
  const bad = assetIdsOf(config).filter((id) => !owned.has(id))
  if (bad.length) throw badRequest('INVALID_ASSET', 'One or more images do not belong to this prospect', bad.map((id) => ({ path: 'images', message: `Unknown asset ${id}` })))
  return buildQualityReport(config, { sourceText: await sourceTextFor(generation, config), userEdits, assetIds: owned })
}

/**
 * Autosave. The first change to an AI-generated (or approved, or published) version creates a new "edit" version; the
 * following autosaves update that same draft in place, so typing never floods the history with versions. A draft is
 * only updated in place while it is unreviewed and not live; anything else starts a new version. Editing always
 * leaves the new version awaiting approval.
 */
export async function saveDraft(generationId: string, input: z.infer<typeof DraftSchema>, user: AuthUser) {
  writable(user)
  const { generation, prospect } = await loadGeneration(generationId, user)
  if (!generation.currentVersionId) throw conflict('NOTHING_TO_EDIT', 'This website has no completed version yet')
  if (input.baseVersionId !== generation.currentVersionId) throw conflict('STALE_VERSION', 'The website changed since you loaded it. Reload to continue editing.', { currentVersionId: generation.currentVersionId })
  await assertNotBusy(generation.id)
  const current = (await WebsiteVersion.findByPk(generation.currentVersionId))!
  if (!current.config) throw conflict('VERSION_NOT_READY', 'Only a completed website can be edited')
  const next = SiteConfigSchema.parse(input.config) // ZodError -> 400 with field paths
  assertEditable(current.config, next)

  const published = await PublishedDemo.count({ where: { versionId: current.id, status: { [Op.ne]: 'deleted' } } })
  const inPlace = current.source === 'edit' && current.status === 'ready' && current.approvalStatus === 'pending' && current.createdBy === user.id && published === 0
  const base = inPlace && current.parentVersionId ? await WebsiteVersion.findByPk(current.parentVersionId) : current
  const origin = base?.config ?? current.config
  const keys = diffEditKeys(origin, next)
  if (stable(next) === stable(current.config)) return { version: current, created: false, unchanged: true }
  const userEdits = [...new Set([...(base?.userEdits ?? current.userEdits), ...keys])]
  const report = await checkedReport(generation, next, userEdits)

  if (inPlace) {
    await current.update({ config: next, userEdits, qualityReport: report, liveChecks: null, templateId: next.templateId })
    return { version: current, created: false, unchanged: false }
  }
  const version = await db().transaction(async (transaction) => {
    const v = await WebsiteVersion.create({
      generationId: generation.id, versionNumber: await nextVersionNumber(generation.id, transaction), analysisId: generation.analysisId,
      parentVersionId: current.id, createdBy: user.id, templateId: next.templateId, source: 'edit', scope: { kind: 'edit', changed: keys },
      status: 'ready', config: next, userEdits, qualityReport: report, aiMetadata: {}, warnings: [],
    }, { transaction })
    await generation.update({ currentVersionId: v.id, status: 'ready' }, { transaction })
    await logActivity(prospect.id, user.id, 'version_edited', `Started editing the website (version ${v.versionNumber})`, { versionId: v.id, versionNumber: v.versionNumber }, transaction)
    return v
  })
  return { version, created: true, unchanged: false }
}

/** Makes an earlier version the current one again, as a new version (history is never rewritten). */
export async function restoreVersion(generationId: string, versionId: string, user: AuthUser) {
  writable(user)
  const { generation, prospect } = await loadGeneration(generationId, user)
  if (!UUID.test(versionId)) throw notFound('Version')
  const target = await WebsiteVersion.findOne({ where: { id: versionId, generationId: generation.id } })
  if (!target) throw notFound('Version')
  if (target.status !== 'ready' || !target.config) throw conflict('VERSION_NOT_READY', 'Only completed versions can be restored')
  if (!generation.currentVersionId) throw conflict('NOTHING_TO_EDIT', 'This website has no completed version yet')
  if (target.id === generation.currentVersionId) throw conflict('ALREADY_CURRENT', 'This is already the current version')
  await assertNotBusy(generation.id)
  const report = await checkedReport(generation, target.config, target.userEdits)
  return db().transaction(async (transaction) => {
    const v = await WebsiteVersion.create({
      generationId: generation.id, versionNumber: await nextVersionNumber(generation.id, transaction), analysisId: generation.analysisId,
      parentVersionId: generation.currentVersionId, createdBy: user.id, templateId: target.templateId, source: 'restore',
      scope: { kind: 'restore', restoredFrom: target.id, restoredNumber: target.versionNumber }, status: 'ready', config: target.config, userEdits: target.userEdits,
      qualityReport: report, aiMetadata: {}, warnings: [],
    }, { transaction })
    await generation.update({ currentVersionId: v.id, templateId: target.templateId, status: 'ready' }, { transaction })
    await logActivity(prospect.id, user.id, 'version_restored', `Restored version ${target.versionNumber} as version ${v.versionNumber}`, { versionId: v.id, restoredFrom: target.id }, transaction)
    return v
  })
}

// ---------------- review: approve / reject ----------------

export async function sourceTextFor(generation: WebsiteGeneration, config: SiteConfig) {
  const analysis = await BusinessAnalysis.findByPk(generation.analysisId)
  const { Prospect } = await import('../models')
  const prospect = await Prospect.findByPk(generation.prospectId)
  if (!analysis?.result || !prospect) return ''
  const md = prospect.manualDetails ?? {}
  const facts = buildFacts({ name: analysis.result.businessName ?? prospect.businessName ?? config.business.name, category: prospect.category, result: analysis.result, sources: analysis.fieldSources, captions: md.captions, instructions: md.instructions, contactChannels: [], imageCount: 0 })
  return sourceTextOf(facts, prospect, config.contact)
}


export const ReviewSchema = z.object({
  versionId: z.string().regex(UUID).optional(),
  reason: z.string().trim().max(500).optional(),
  /** Measured by the preview in the browser (layout, images, links, console errors). */
  liveChecks: z.object({
    width: z.number().int().min(0).max(5000).optional(),
    overflowX: z.boolean(), brokenImages: z.number().int().min(0).max(1000), brokenLinks: z.number().int().min(0).max(1000), errors: z.number().int().min(0).max(1000),
  }).strict().optional(),
}).strict()

async function reviewable(generationId: string, versionId: string | undefined, user: AuthUser) {
  writable(user)
  const { generation, prospect } = await loadGeneration(generationId, user)
  await assertNotBusy(generation.id)
  const id = versionId ?? generation.currentVersionId
  if (!id || id !== generation.currentVersionId) throw conflict('NOT_CURRENT_VERSION', 'Only the current version can be reviewed')
  const version = (await WebsiteVersion.findByPk(id))!
  if (version.status !== 'ready' || !version.config) throw conflict('VERSION_NOT_READY', 'Only a completed website can be reviewed')
  return { generation, prospect, version }
}

export async function approveVersion(generationId: string, input: z.infer<typeof ReviewSchema>, user: AuthUser) {
  const { generation, prospect, version } = await reviewable(generationId, input.versionId, user)
  if (version.approvalStatus === 'approved') throw conflict('ALREADY_APPROVED', 'This version is already approved')
  if (version.approvalStatus === 'rejected') throw conflict('VERSION_REJECTED', 'This version was rejected. Regenerate the website to get a new version to review.')
  // Re-validate against the saved analysis at approval time; never trust a stale report.
  const assets = await ProspectAsset.findAll({ where: { prospectId: generation.prospectId }, attributes: ['id'] })
  const report = buildQualityReport(version.config!, { sourceText: await sourceTextFor(generation, version.config!), userEdits: version.userEdits, assetIds: new Set(assets.map((a) => a.id)) })
  const live = input.liveChecks
  const liveBad = !!live && (live.overflowX || live.brokenImages > 0 || live.brokenLinks > 0 || live.errors > 0)
  if (report.requiresRegeneration || liveBad) {
    await version.update({ qualityReport: report, liveChecks: live ?? null })
    throw conflict('QUALITY_BLOCKED', 'This website has critical quality issues and must be regenerated before approval', {
      failed: report.checks.filter((c) => c.status === 'fail').map((c) => c.id), live: liveBad ? live : undefined,
    })
  }
  const now = new Date()
  await db().transaction(async (transaction) => {
    await version.update({ approvalStatus: 'approved', approvedAt: now, approvedBy: user.id, rejectedAt: null, rejectedBy: null, rejectionReason: null, qualityReport: report, liveChecks: live ?? null }, { transaction })
    await generation.update({ approvedVersionId: version.id, approvedAt: now }, { transaction })
    await prospect.update({ pipelineStage: 'ready_to_publish' }, { transaction })
    await logActivity(prospect.id, user.id, 'version_approved', `Approved version ${version.versionNumber}`, { versionId: version.id, versionNumber: version.versionNumber }, transaction)
  })
  return version
}

export async function rejectVersion(generationId: string, input: z.infer<typeof ReviewSchema>, user: AuthUser) {
  const { generation, prospect, version } = await reviewable(generationId, input.versionId, user)
  if (version.approvalStatus === 'rejected') throw conflict('ALREADY_REJECTED', 'This version is already rejected')
  const wasApproved = generation.approvedVersionId === version.id
  await db().transaction(async (transaction) => {
    await version.update({ approvalStatus: 'rejected', rejectedAt: new Date(), rejectedBy: user.id, rejectionReason: input.reason || null }, { transaction })
    if (wasApproved) await generation.update({ approvedVersionId: null, approvedAt: null }, { transaction })
    if (prospect.pipelineStage === 'ready_to_publish') await prospect.update({ pipelineStage: 'generated' }, { transaction })
    await logActivity(prospect.id, user.id, 'version_rejected', `Rejected version ${version.versionNumber}${input.reason ? `: ${input.reason}` : ''}`, { versionId: version.id, versionNumber: version.versionNumber }, transaction)
  })
  return version
}

// ---------------- reads ----------------

export async function getGenerationBundle(id: string, user: AuthUser) {
  const { generation, prospect } = await loadGeneration(id, user)
  const [versions, assets] = await Promise.all([
    WebsiteVersion.findAll({ where: { generationId: generation.id }, order: [['versionNumber', 'DESC']], attributes: { exclude: ['config'] } }),
    ProspectAsset.findAll({ where: { prospectId: prospect.id }, order: [['createdAt', 'ASC']] }),
  ])
  const current = generation.currentVersionId ? await WebsiteVersion.findByPk(generation.currentVersionId) : null
  return { generation, prospect, versions, current, assets }
}

export async function getVersion(generationId: string, versionId: string, user: AuthUser) {
  const { generation } = await loadGeneration(generationId, user)
  if (!UUID.test(versionId)) throw notFound('Version')
  const v = await WebsiteVersion.findOne({ where: { id: versionId, generationId: generation.id } })
  if (!v) throw notFound('Version')
  return v
}

export async function listForProspect(prospectId: string, user: AuthUser) {
  const p = await findOwned(prospectId, user, false)
  return WebsiteGeneration.findAll({ where: { prospectId: p.id }, order: [['createdAt', 'DESC']] })
}

/**
 * What was found on the original website when it was analysed, for the original-vs-redesign comparison. Only the
 * extracted facts and measured audit findings are returned (never the page's HTML), capped and plain text.
 */
export async function getOriginal(generationId: string, user: AuthUser) {
  const { generation, prospect } = await loadGeneration(generationId, user)
  if (prospect.sourceType !== 'website_redesign') return { available: false as const, reason: 'This project was created from Instagram, so there is no original website to compare.' }
  const analysis = await BusinessAnalysis.findByPk(generation.analysisId)
  const snap = analysis?.sourceSnapshot as Record<string, any> | null | undefined
  if (!analysis || !snap || !snap.finalUrl) return { available: false as const, reason: 'The original website could not be read during analysis, so there is nothing to compare.' }
  const strs = (v: unknown, n: number, len = 200) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, n).map((x) => x.slice(0, len)) : [])
  return {
    available: true as const,
    url: String(snap.finalUrl).slice(0, 600),
    analysedAt: analysis.finishedAt,
    title: typeof snap.title === 'string' ? snap.title.slice(0, 200) : null,
    description: typeof snap.metaDescription === 'string' ? snap.metaDescription.slice(0, 400) : null,
    headings: (Array.isArray(snap.headings) ? snap.headings : []).slice(0, 24).map((h: any) => ({ level: Number(h?.level) || 2, text: String(h?.text ?? '').slice(0, 160) })),
    nav: strs(snap.navLinks, 12, 60), ctas: strs(snap.ctas, 8, 80), services: strs(snap.services, 12, 100),
    imageCount: Array.isArray(snap.images) ? snap.images.length : 0,
    colours: strs(snap.cssColors, 8, 20),
    facts: { https: !!snap.usesHttps, viewportMeta: !!snap.hasViewportMeta, favicon: !!snap.hasFavicon, doctype: !!snap.hasDoctype, legacyTags: Number(snap.legacyTagCount) || 0, mediaQueries: Number(snap.mediaQueryCount) || 0, textLength: Number(snap.textLength) || 0 },
    findings: (Array.isArray(analysis.audit) ? analysis.audit : []).slice(0, 20).map((a: any) => ({ id: String(a?.id ?? '').slice(0, 60), severity: ['high', 'medium', 'low'].includes(a?.severity) ? a.severity : 'low', evidence: String(a?.evidence ?? '').slice(0, 300), basis: a?.basis === 'measured' ? 'measured' : 'heuristic' })),
  }
}
