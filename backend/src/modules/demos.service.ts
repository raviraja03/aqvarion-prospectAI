import crypto from 'node:crypto'
import { Op, Transaction, UniqueConstraintError } from 'sequelize'
import { z } from 'zod'
import { SCHEMA_VERSION, SiteConfigSchema, assetIdsOf, sectionByType, type SiteConfig } from '@prospectai/shared'
import { env } from '../config/env'
import { db } from '../db/sequelize'
import type { AuthUser } from '../middleware'
import { ProspectAsset, PublishedDemo, PublishedDemoImage, WebsiteGeneration, WebsiteVersion, type DemoDeployment } from '../models'
import { ImageProblem, imageBudgets, optimizeImage, type OptimizedImage } from '../services/demo-media'
import { RESERVED_SLUGS, slugCandidates } from '../services/demo-slug'
import { logActivity } from '../services/activity'
import { buildQualityReport } from '../services/site-quality'
import { readAsset } from '../services/storage'
import { badRequest, conflict, notFound } from '../utils/errors'
import { demoDto, effectiveStatus } from './demos.dto'
import { assertNotBusy, loadGeneration, sourceTextFor, writable } from './generations.service'
import { findOwned, scopeFor } from './prospects.service'
import { Prospect } from '../models'

const DAY = 86_400_000
const UUID = /^[0-9a-f-]{36}$/i
/** Hard ceilings so one publish can never store an unbounded amount of data. */
const MAX_CONFIG_BYTES = 250 * 1024
const MAX_IMAGE_BYTES_TOTAL = 10 * 1024 * 1024

// ---------------- input ----------------

export const publishSchema = () => z.object({ expiresInDays: z.number().int().min(1).max(env().DEMO_MAX_EXPIRY_DAYS).optional() }).strict()
export const extendSchema = () => z.object({ days: z.number().int().min(1).max(env().DEMO_MAX_EXPIRY_DAYS) }).strict()

// ---------------- pre-publish validation ----------------

export interface PreflightCheck { id: string; label: string; status: 'pass' | 'warn' | 'fail'; detail?: string }

interface Plan {
  generationId: string
  prospectId: string
  versionId: string
  versionNumber: number
  config: SiteConfig
  businessName: string
  checks: PreflightCheck[]
  blocking: boolean
  images: OptimizedImage[]
  hash: string
  qualityScore: number
}

/** Paths of every string that contains markup characters. Config text is plain text only. */
function markupPaths(v: unknown, path = '$', out: string[] = []): string[] {
  if (typeof v === 'string') { if (/[<>]/.test(v)) out.push(path) }
  else if (Array.isArray(v)) v.forEach((x, i) => markupPaths(x, `${path}[${i}]`, out))
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) markupPaths(x, `${path}.${k}`, out)
  return out
}

const kb = (n: number) => `${Math.max(1, Math.round(n / 1024))} KB`

/** Runs `fn` over `items` with at most `n` in flight. Image decoding is CPU heavy, so it is bounded. */
async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]) }
  }))
  return out
}

/**
 * Validates the approved website and produces the exact production payload (frozen config, content hash
 * and optimised images). Used both for the confirmation screen and, again, at publish time: the server
 * never trusts that a preview was run first.
 */
async function buildPlan(generationId: string, user: AuthUser): Promise<Plan & { generation: WebsiteGeneration; prospect: Prospect }> {
  const { generation, prospect } = await loadGeneration(generationId, user)
  if (prospect.deletedAt) throw conflict('PROSPECT_DELETED', 'This prospect was deleted, so its website cannot be published')
  await assertNotBusy(generation.id)
  const versionId = generation.currentVersionId
  if (!versionId || generation.approvedVersionId !== versionId) throw conflict('NOT_APPROVED', 'Approve the current version of this website before publishing it')
  const version = await WebsiteVersion.findByPk(versionId)
  if (!version || version.status !== 'ready' || !version.config || version.approvalStatus !== 'approved') throw conflict('NOT_APPROVED', 'Approve the current version of this website before publishing it')

  const checks: PreflightCheck[] = [{ id: 'approved', label: `Version ${version.versionNumber} is approved`, status: 'pass' }]
  const add = (id: string, label: string, status: PreflightCheck['status'], detail?: string) => { checks.push({ id, label, status, detail }) }
  const base = { generationId: generation.id, prospectId: prospect.id, versionId: version.id, versionNumber: version.versionNumber, generation, prospect }

  // 1) Strict schema: the same validation the renderer applies.
  const parsed = SiteConfigSchema.safeParse(version.config)
  if (!parsed.success) {
    add('schema', 'Website configuration is valid', 'fail', parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
    return { ...base, config: version.config, businessName: '', checks, blocking: true, images: [], hash: '', qualityScore: 0 }
  }
  const config = parsed.data
  add('schema', 'Website configuration is valid', 'pass')

  // 2) Required fields.
  const hero = sectionByType(config, 'hero')
  const missing: string[] = []
  if (!config.business.name.trim()) missing.push('business name')
  if (!hero?.visible || !hero.content.heading.trim()) missing.push('hero heading')
  if (!hero?.content.primaryCta.label) missing.push('hero call to action')
  if (!config.seo.title.trim()) missing.push('page title')
  if (!config.seo.description.trim()) missing.push('page description')
  if (!config.sections.some((s) => s.visible && (s.type === 'contact' || s.type === 'cta')) && !config.nav.cta) missing.push('a way to get in touch')
  add('required', 'Required fields are present', missing.length ? 'fail' : 'pass', missing.length ? `Missing: ${missing.join(', ')}` : undefined)

  // 3) Sanitisation gate: plain text only. The renderer escapes everything as well; this keeps markup out of stored snapshots.
  const markup = markupPaths(config)
  add('sanitized', 'Content is plain text (no markup)', markup.length ? 'fail' : 'pass', markup.length ? `Markup characters at ${markup.slice(0, 3).join(', ')}` : undefined)

  // 4) Quality report, rebuilt from the saved analysis.
  const assets = await ProspectAsset.findAll({ where: { prospectId: prospect.id } })
  const report = buildQualityReport(config, { sourceText: await sourceTextFor(generation, config), userEdits: version.userEdits, assetIds: new Set(assets.map((a) => a.id)) })
  const failedQuality = report.checks.filter((c) => c.status === 'fail')
  add('quality', 'Quality checks pass', failedQuality.length ? 'fail' : report.summary.warn ? 'warn' : 'pass',
    failedQuality.length ? failedQuality.map((c) => c.label).slice(0, 3).join('; ') : report.summary.warn ? `${report.summary.warn} warning(s) — review the quality report` : undefined)

  // 5) Image references: every referenced asset must exist for this prospect, be a real image, and is optimised for the web.
  const byId = new Map(assets.map((a) => [a.id, a]))
  const budgets = imageBudgets(config)
  const unknown = assetIdsOf(config).filter((id) => !byId.has(id))
  const problems: string[] = unknown.map((id) => `${id.slice(0, 8)}…: referenced image does not exist`)
  const images: OptimizedImage[] = []
  await pool([...budgets.entries()].filter(([id]) => byId.has(id)), 3, async ([id, edge]) => {
    try { images.push(await optimizeImage(id, await readAsset(byId.get(id)!.storageKey), edge)) }
    catch (e) { problems.push(`${id.slice(0, 8)}…: ${e instanceof ImageProblem ? e.message : 'file could not be read'}`) }
  })
  images.sort((a, b) => a.assetId.localeCompare(b.assetId))
  const before = images.reduce((n, i) => n + i.originalBytes, 0)
  const after = images.reduce((n, i) => n + i.bytes, 0)
  add('images', 'Image references verified and optimised', problems.length ? 'fail' : 'pass',
    problems.length ? problems.slice(0, 3).join('; ') : images.length ? `${images.length} image(s), ${kb(before)} → ${kb(after)}` : 'This website uses no uploaded images')

  // 6) Payload size.
  const configBytes = Buffer.byteLength(JSON.stringify(config))
  const tooBig = configBytes > MAX_CONFIG_BYTES || after > MAX_IMAGE_BYTES_TOTAL
  add('size', 'Page weight is within limits', tooBig ? 'fail' : 'pass', tooBig ? 'Configuration or images are too large to publish' : undefined)

  const hash = crypto.createHash('sha256').update(JSON.stringify(config)).digest('hex')
  return { ...base, config, businessName: config.business.name.slice(0, 160), checks, blocking: checks.some((c) => c.status === 'fail'), images, hash, qualityScore: report.score }
}

export async function demoForGeneration(generationId: string) {
  return PublishedDemo.findOne({ where: { generationId, status: { [Op.ne]: 'deleted' } }, attributes: { exclude: ['config'] } })
}

async function suggestSlug(name: string, transaction?: Transaction): Promise<string> {
  for (const cand of slugCandidates(name)) {
    if (RESERVED_SLUGS.has(cand)) continue
    if ((await PublishedDemo.count({ where: { slug: cand }, transaction })) === 0) return cand
  }
  throw new Error('Could not allocate a unique demo slug')
}

/** What the confirmation dialog shows: all checks, the URL that will be used and the expiry options. Publishes nothing. */
export async function previewPublish(generationId: string, user: AuthUser) {
  const plan = await buildPlan(generationId, user)
  const existing = await demoForGeneration(plan.generationId)
  const slug = existing?.slug ?? await suggestSlug(plan.businessName || 'demo')
  return {
    canPublish: !plan.blocking,
    checks: plan.checks,
    business: { name: plan.businessName },
    version: { id: plan.versionId, number: plan.versionNumber },
    slug, url: `${env().PUBLIC_DEMO_BASE_URL.replace(/\/+$/, '')}/${slug}`,
    slugIsFinal: !!existing,
    existing: existing ? demoDto(existing) : null,
    /** True when a demo exists but shows an older version than the approved one. */
    updatesLiveDemo: !!existing && existing.versionId !== plan.versionId,
    expiry: { defaultDays: env().DEMO_DEFAULT_EXPIRY_DAYS, maxDays: env().DEMO_MAX_EXPIRY_DAYS },
    image: { count: plan.images.length, bytes: plan.images.reduce((n, i) => n + i.bytes, 0), originalBytes: plan.images.reduce((n, i) => n + i.originalBytes, 0) },
  }
}

// ---------------- publish ----------------

/** After a demo goes offline the prospect returns to the stage its website is really in. */
export async function releaseProspectStage(prospectId: string, generationId: string, transaction?: Transaction) {
  const prospect = await Prospect.findByPk(prospectId, { transaction, paranoid: false })
  if (!prospect || prospect.pipelineStage !== 'published') return
  const g = await WebsiteGeneration.findByPk(generationId, { transaction })
  await prospect.update({ pipelineStage: g?.approvedVersionId && g.approvedVersionId === g.currentVersionId ? 'ready_to_publish' : 'generated' }, { transaction })
}

/** Publishes the approved current version (first publish) or refreshes the live demo with it. The slug never changes. */
export async function publishDemo(generationId: string, input: z.infer<ReturnType<typeof publishSchema>>, user: AuthUser) {
  writable(user)
  const days = input.expiresInDays ?? env().DEMO_DEFAULT_EXPIRY_DAYS
  const plan = await buildPlan(generationId, user)
  if (plan.blocking) {
    throw conflict('PUBLISH_BLOCKED', 'This website did not pass the pre-publish checks', { checks: plan.checks.filter((c) => c.status === 'fail') })
  }
  const now = new Date()
  const deployment: DemoDeployment = {
    configHash: plan.hash, sourceVersionId: plan.versionId, templateId: plan.config.templateId, schemaVersion: SCHEMA_VERSION,
    imageCount: plan.images.length, imageBytes: plan.images.reduce((n, i) => n + i.bytes, 0), originalImageBytes: plan.images.reduce((n, i) => n + i.originalBytes, 0),
    checks: plan.checks.map((c) => ({ id: c.id, status: c.status, label: c.label })), qualityScore: plan.qualityScore,
    baseUrl: env().PUBLIC_DEMO_BASE_URL, publishedAt: now.toISOString(),
  }
  const fields = {
    versionId: plan.versionId, versionNumber: plan.versionNumber, businessName: plan.businessName, status: 'active' as const, config: plan.config,
    configHash: plan.hash, deployment, publishedBy: user.id, publishedAt: now, expiresAt: new Date(now.getTime() + days * DAY), unpublishedAt: null,
  }

  for (let attempt = 0; ; attempt++) {
    try {
      return await db().transaction(async (transaction) => {
        // Serialise concurrent publishes of the same website.
        await WebsiteGeneration.findByPk(plan.generationId, { lock: Transaction.LOCK.UPDATE, transaction })
        let demo = await PublishedDemo.findOne({ where: { generationId: plan.generationId, status: { [Op.ne]: 'deleted' } }, transaction })
        const created = !demo
        if (demo) {
          await demo.update({ ...fields, publishCount: demo.publishCount + 1 }, { transaction })
          await PublishedDemoImage.destroy({ where: { demoId: demo.id }, transaction })
        } else {
          demo = await PublishedDemo.create({ prospectId: plan.prospectId, generationId: plan.generationId, slug: await suggestSlug(plan.businessName || 'demo', transaction), ...fields }, { transaction })
        }
        await PublishedDemoImage.bulkCreate(plan.images.map((i) => ({ demoId: demo!.id, assetId: i.assetId, mime: i.mime, width: i.width, height: i.height, bytes: i.bytes, etag: i.etag, data: i.data })), { transaction })
        await plan.prospect.update({ pipelineStage: 'published' }, { transaction })
        await logActivity(plan.prospectId, user.id, created ? 'demo_published' : 'demo_updated', created ? `Published the demo at /${demo.slug}` : `Published an update to /${demo.slug} (version ${plan.versionNumber})`, { slug: demo.slug, versionNumber: plan.versionNumber, expiresAt: fields.expiresAt.toISOString() }, transaction)
        return { demo, created }
      })
    } catch (e) {
      // Two publishes raced for the same slug: pick another.
      if (e instanceof UniqueConstraintError && attempt < 4 && /slug/.test(JSON.stringify((e as UniqueConstraintError).fields ?? {}) + e.message)) continue
      throw e
    }
  }
}

// ---------------- management ----------------

async function loadDemo(id: string, user: AuthUser, withConfig = false) {
  if (!UUID.test(id)) throw notFound('Demo')
  const demo = await PublishedDemo.findOne({ where: { id, status: { [Op.ne]: 'deleted' } }, ...(withConfig ? {} : { attributes: { exclude: ['config'] } }) })
  if (!demo) throw notFound('Demo')
  await findOwned(demo.prospectId, user, false).catch(() => { throw notFound('Demo') })
  return demo
}

export async function listDemos(user: AuthUser) {
  const owned = await Prospect.findAll({ where: scopeFor(user), attributes: ['id'], paranoid: false })
  if (owned.length === 0) return []
  return PublishedDemo.findAll({
    where: { prospectId: { [Op.in]: owned.map((p) => p.id) }, status: { [Op.ne]: 'deleted' } },
    attributes: { exclude: ['config'] }, order: [['createdAt', 'DESC']], limit: 200,
  })
}

export const getDemo = (id: string, user: AuthUser) => loadDemo(id, user)

export async function unpublishDemo(id: string, user: AuthUser) {
  writable(user)
  const demo = await loadDemo(id, user)
  if (effectiveStatus(demo) !== 'active') throw conflict('NOT_LIVE', 'This demo is not live')
  await db().transaction(async (transaction) => {
    await demo.update({ status: 'unpublished', unpublishedAt: new Date() }, { transaction })
    await releaseProspectStage(demo.prospectId, demo.generationId, transaction)
    await logActivity(demo.prospectId, user.id, 'demo_unpublished', `Unpublished the demo at /${demo.slug}`, { slug: demo.slug }, transaction)
  })
  return demo
}

/** Brings an unpublished or expired demo back online exactly as it was published, with a fresh expiry. */
export async function republishDemo(id: string, input: z.infer<ReturnType<typeof publishSchema>>, user: AuthUser) {
  writable(user)
  const demo = await loadDemo(id, user, true)
  if (effectiveStatus(demo) === 'active') throw conflict('ALREADY_LIVE', 'This demo is already live. Use "extend expiry" to keep it online longer.')
  const prospect = await Prospect.findByPk(demo.prospectId, { paranoid: false })
  if (!prospect || prospect.deletedAt) throw conflict('PROSPECT_DELETED', 'This prospect was deleted, so its demo cannot be republished')
  const parsed = SiteConfigSchema.safeParse(demo.config)
  if (!parsed.success) throw conflict('SNAPSHOT_INVALID', 'The stored demo is no longer valid. Publish the website again from its review page.')
  const stored = new Set((await PublishedDemoImage.findAll({ where: { demoId: demo.id }, attributes: ['assetId'] })).map((i) => i.assetId))
  if (assetIdsOf(parsed.data).some((a) => !stored.has(a))) throw conflict('SNAPSHOT_INCOMPLETE', 'The stored demo is missing images. Publish the website again from its review page.')
  const now = new Date()
  const days = input.expiresInDays ?? env().DEMO_DEFAULT_EXPIRY_DAYS
  await db().transaction(async (transaction) => {
    await demo.update({ status: 'active', publishedAt: now, expiresAt: new Date(now.getTime() + days * DAY), unpublishedAt: null, publishCount: demo.publishCount + 1, publishedBy: user.id }, { transaction })
    await prospect.update({ pipelineStage: 'published' }, { transaction })
    await logActivity(demo.prospectId, user.id, 'demo_republished', `Republished the demo at /${demo.slug}`, { slug: demo.slug, expiresAt: demo.expiresAt.toISOString() }, transaction)
  })
  return demo
}

export async function extendDemo(id: string, days: number, user: AuthUser) {
  writable(user)
  const demo = await loadDemo(id, user)
  const status = effectiveStatus(demo)
  if (status !== 'active' && status !== 'expired') throw conflict('NOT_EXTENDABLE', 'Only live or expired demos can be extended. Republish this demo instead.')
  const now = Date.now()
  const next = Math.max(now, demo.expiresAt.getTime()) + days * DAY
  const limit = now + env().DEMO_MAX_EXPIRY_DAYS * DAY
  if (next > limit) throw badRequest('EXPIRY_TOO_FAR', `A demo can be live for at most ${env().DEMO_MAX_EXPIRY_DAYS} days from today`, { maxExpiresAt: new Date(limit).toISOString() })
  await db().transaction(async (transaction) => {
    await demo.update({ expiresAt: new Date(next), status: 'active' }, { transaction })
    if (status === 'expired') { const p = await Prospect.findByPk(demo.prospectId, { transaction }); if (p && ['ready_to_publish', 'generated'].includes(p.pipelineStage)) await p.update({ pipelineStage: 'published' }, { transaction }) }
    await logActivity(demo.prospectId, user.id, 'demo_extended', `Extended /${demo.slug} by ${days} day${days === 1 ? '' : 's'}`, { slug: demo.slug, days, expiresAt: new Date(next).toISOString() }, transaction)
  })
  return demo
}

/** Removes the stored website and images. The slug row stays as a tombstone so the URL can never be reused for another business. */
export async function deleteDemo(id: string, user: AuthUser) {
  writable(user)
  const demo = await loadDemo(id, user)
  await db().transaction(async (transaction) => {
    await PublishedDemoImage.destroy({ where: { demoId: demo.id }, transaction })
    await demo.update({ status: 'deleted', config: null, configHash: null, deletedAt: new Date() }, { transaction })
    await releaseProspectStage(demo.prospectId, demo.generationId, transaction)
    await logActivity(demo.prospectId, user.id, 'demo_deleted', `Deleted the demo at /${demo.slug}`, { slug: demo.slug }, transaction)
  })
}

/** Called when a prospect is deleted: its demos go offline immediately. */
export async function takeDownProspectDemos(prospectId: string, transaction?: Transaction) {
  const live = await PublishedDemo.findAll({ where: { prospectId, status: 'active' }, attributes: { exclude: ['config'] }, transaction })
  for (const d of live) await d.update({ status: 'unpublished', unpublishedAt: new Date() }, { transaction })
  return live.length
}
