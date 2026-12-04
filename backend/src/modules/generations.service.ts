import { Op, Transaction } from 'sequelize'
import { z } from 'zod'
import { SECTION_TYPES, SiteConfigSchema, TEMPLATE_IDS, assetIdsOf, templateList, type SiteConfig } from '@prospectai/shared'
import { env } from '../config/env'
import { db } from '../db/sequelize'
import { isRegenerable } from '../ai/site-schemas'
import type { AuthUser } from '../middleware'
import { BusinessAnalysis, ProspectAsset, WebsiteGeneration, WebsiteVersion, type RegenScope, type VersionSource } from '../models'
import { enqueueVersion, sourceTextOf } from '../services/generation-pipeline'
import { buildFacts } from '../ai/site-prompts'
import { diffEditKeys, stable } from '../services/site-assembler'
import { buildQualityReport } from '../services/site-quality'
import { badRequest, conflict, forbidden, notFound, tooMany } from '../utils/errors'
import { findOwned } from './prospects.service'

const UUID = /^[0-9a-f-]{36}$/i
const writable = (u: AuthUser) => { if (u.role === 'viewer') throw forbidden('Your role is read-only') }

export const templatesDto = () => templateList().map((t) => ({
  id: t.id, name: t.name, category: t.categoryLabel, description: t.description,
  theme: { mode: t.base.mode, primary: t.base.primary, accent: t.base.accent, background: t.base.background, text: t.base.text, fontPairing: t.fontPairing, radius: t.radius },
  sections: t.sections.map((s) => s.type),
}))

async function loadGeneration(id: string, user: AuthUser) {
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

async function assertNotBusy(generationId: string) {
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
  const { generation } = await loadGeneration(generationId, user)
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
  enqueueVersion(version.id)
  return { generation, version }
}

// ---------------- manual edits (no AI) ----------------

const rec = z.record(z.string(), z.unknown())
export const ConfigPatchSchema = z.object({
  baseVersionId: z.string().regex(UUID).optional(),
  sections: z.array(z.object({
    type: z.enum(SECTION_TYPES), visible: z.boolean().optional(), variant: z.string().max(30).optional(), navLabel: z.string().max(40).optional(), content: rec.optional(),
  }).strict()).max(SECTION_TYPES.length).optional(),
  order: z.array(z.enum(SECTION_TYPES)).max(SECTION_TYPES.length).optional(),
  business: rec.optional(), theme: rec.optional(), seo: rec.optional(), footer: rec.optional(), nav: rec.optional(), contact: rec.optional(),
}).strict()
export type ConfigPatch = z.infer<typeof ConfigPatchSchema>

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
/** One level of recursion is enough for theme.palette; arrays and scalars replace. */
function mergeObj(base: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const out = { ...base }
  for (const [k, v] of Object.entries(patch)) out[k] = isObj(v) && isObj(base[k]) ? { ...(base[k] as object), ...v } : v
  return out
}

export function applyPatch(prev: SiteConfig, p: ConfigPatch): unknown {
  const next = JSON.parse(JSON.stringify(prev)) as Record<string, any>
  for (const k of ['business', 'theme', 'seo', 'footer', 'nav', 'contact'] as const) if (p[k]) next[k] = mergeObj(next[k], p[k]!)
  for (const s of p.sections ?? []) {
    const target = (next.sections as any[]).find((x) => x.type === s.type)
    if (!target) throw badRequest('VALIDATION_ERROR', `Section "${s.type}" does not exist in this website`, [{ path: 'sections', message: `Unknown section ${s.type}` }])
    if (s.visible !== undefined) target.visible = s.visible
    if (s.variant !== undefined) target.variant = s.variant
    if (s.navLabel !== undefined) target.navLabel = s.navLabel
    if (s.content) target.content = { ...target.content, ...s.content }
  }
  if (p.order) {
    const rank = new Map(p.order.map((t, i) => [t as string, i]))
    next.sections = [...(next.sections as any[])].sort((a, b) => (rank.get(a.type) ?? 99) - (rank.get(b.type) ?? 99))
  }
  return next
}

async function sourceTextFor(generation: WebsiteGeneration, config: SiteConfig) {
  const analysis = await BusinessAnalysis.findByPk(generation.analysisId)
  const { Prospect } = await import('../models')
  const prospect = await Prospect.findByPk(generation.prospectId)
  if (!analysis?.result || !prospect) return ''
  const md = prospect.manualDetails ?? {}
  const facts = buildFacts({ name: analysis.result.businessName ?? prospect.businessName ?? config.business.name, category: prospect.category, result: analysis.result, sources: analysis.fieldSources, captions: md.captions, instructions: md.instructions, contactChannels: [], imageCount: 0 })
  return sourceTextOf(facts, prospect, config.contact)
}

async function saveManualVersion(generation: WebsiteGeneration, parent: WebsiteVersion, config: SiteConfig, userEdits: string[], source: 'edit' | 'restore', scope: Record<string, unknown>, user: AuthUser) {
  const assets = await ProspectAsset.findAll({ where: { prospectId: generation.prospectId }, attributes: ['id'] })
  const owned = new Set(assets.map((a) => a.id))
  const bad = assetIdsOf(config).filter((id) => !owned.has(id))
  if (bad.length) throw badRequest('INVALID_ASSET', 'One or more images do not belong to this prospect', bad.map((id) => ({ path: 'images', message: `Unknown asset ${id}` })))
  const report = buildQualityReport(config, { sourceText: await sourceTextFor(generation, config), userEdits, assetIds: owned })
  return db().transaction(async (transaction) => {
    const version = await WebsiteVersion.create({
      generationId: generation.id, versionNumber: await nextVersionNumber(generation.id, transaction), analysisId: generation.analysisId,
      parentVersionId: parent.id, createdBy: user.id, templateId: config.templateId, source, scope, status: 'ready', config, userEdits,
      qualityReport: report, aiMetadata: {}, warnings: [],
    }, { transaction })
    await generation.update({ currentVersionId: version.id, templateId: config.templateId, status: 'ready' }, { transaction })
    return version
  })
}

export async function editConfig(generationId: string, patch: ConfigPatch, user: AuthUser) {
  writable(user)
  const { generation } = await loadGeneration(generationId, user)
  if (!generation.currentVersionId) throw conflict('NOTHING_TO_EDIT', 'This website has no completed version yet')
  if (patch.baseVersionId && patch.baseVersionId !== generation.currentVersionId) throw conflict('STALE_VERSION', 'The website changed since you loaded it. Reload and try again.', { currentVersionId: generation.currentVersionId })
  await assertNotBusy(generation.id)
  const parent = (await WebsiteVersion.findByPk(generation.currentVersionId))!
  const prev = parent.config!
  const merged = SiteConfigSchema.parse(applyPatch(prev, patch)) // throws ZodError -> 400 with field paths
  const keys = diffEditKeys(prev, merged)
  const contactChanged = stable(prev.contact) !== stable(merged.contact)
  if (keys.length === 0 && !contactChanged) throw badRequest('NO_CHANGES', 'Nothing changed')
  return saveManualVersion(generation, parent, merged, [...new Set([...parent.userEdits, ...keys])], 'edit', { changed: keys, contact: contactChanged }, user)
}

export async function restoreVersion(generationId: string, versionId: string, user: AuthUser) {
  writable(user)
  const { generation } = await loadGeneration(generationId, user)
  if (!UUID.test(versionId)) throw notFound('Version')
  const target = await WebsiteVersion.findOne({ where: { id: versionId, generationId: generation.id } })
  if (!target) throw notFound('Version')
  if (target.status !== 'ready' || !target.config) throw conflict('VERSION_NOT_READY', 'Only completed versions can be restored')
  if (!generation.currentVersionId) throw conflict('NOTHING_TO_EDIT', 'This website has no completed version yet')
  await assertNotBusy(generation.id)
  const parent = (await WebsiteVersion.findByPk(generation.currentVersionId))!
  return saveManualVersion(generation, parent, target.config, target.userEdits, 'restore', { restoredFrom: target.id, restoredNumber: target.versionNumber }, user)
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
