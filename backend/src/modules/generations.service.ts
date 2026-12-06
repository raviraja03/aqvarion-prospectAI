import { Op, Transaction } from 'sequelize'
import { z } from 'zod'
import { TEMPLATE_IDS, templateList, type SiteConfig } from '@prospectai/shared'
import { env } from '../config/env'
import { db } from '../db/sequelize'
import { isRegenerable } from '../ai/site-schemas'
import type { AuthUser } from '../middleware'
import { BusinessAnalysis, ProspectAsset, WebsiteGeneration, WebsiteVersion, type RegenScope, type VersionSource } from '../models'
import { logActivity } from '../services/activity'
import { enqueueVersion, sourceTextOf } from '../services/generation-pipeline'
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

// ---------------- review: approve / reject (there is deliberately no manual editing) ----------------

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
