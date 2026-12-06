import { QueryTypes } from 'sequelize'
import { z } from 'zod'
import { db } from '../db/sequelize'
import type { AuthUser } from '../middleware'
import { BusinessAnalysis, LeadScore, ProjectActivity, Prospect, ProspectAsset, PublishedDemo, WebsiteGeneration, WebsiteVersion } from '../models'
import { logActivity } from '../services/activity'
import { readAsset, removeAsset, saveAsset, type SniffedImage } from '../services/storage'
import { badRequest, notFound } from '../utils/errors'
import { demoDto, effectiveStatus } from './demos.dto'
import { generationDto, versionSummaryDto } from './generations.dto'
import { writable } from './generations.service'
import { analysisDto, assetDto, prospectDto, scoreDto } from './dto'
import { findOwned } from './prospects.service'

export const PROJECT_STATUSES = ['draft', 'analyzing', 'analyzed', 'analysis_failed', 'generating', 'generation_failed', 'in_review', 'approved', 'rejected', 'published'] as const
export const PUBLISHING_STATUSES = ['not_published', 'live', 'expired', 'unpublished'] as const

export const ProjectListSchema = z.object({
  q: z.string().trim().max(100).optional(),
  category: z.string().trim().max(120).optional(),
  mode: z.enum(['instagram', 'website_redesign']).optional(),
  status: z.enum(PROJECT_STATUSES).optional(),
  publishing: z.enum(PUBLISHING_STATUSES).optional(),
  sort: z.enum(['newest', 'oldest', 'modified']).default('newest'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(10),
})
export type ProjectListQuery = z.infer<typeof ProjectListSchema>

/**
 * One row per live project with everything the list needs, derived in SQL so that filtering, sorting and paging
 * all happen in the database. The latest analysis / generation / published demo are picked with LATERAL joins.
 */
const BASE = `
  SELECT p.id, p.owner_id, p.source_type, p.business_name, p.project_name, p.instagram_handle, p.website_host, p.instagram_url, p.website_url,
         p.category, p.duplicated_from_id, p.created_at,
         la.id AS analysis_id, la.status AS analysis_status,
         g.id AS generation_id, g.status AS generation_status, g.current_version_id, g.approved_version_id,
         cv.version_number AS current_version_number, cv.approval_status AS review_status,
         (SELECT count(*)::int FROM website_versions wv WHERE wv.generation_id = g.id) AS version_count,
         d.id AS demo_id, d.slug AS demo_slug, d.status AS demo_status, d.expires_at AS demo_expires_at,
         (SELECT total FROM lead_scores ls WHERE ls.prospect_id = p.id AND ls.is_current LIMIT 1) AS score,
         GREATEST(p.updated_at, la.updated_at, g.updated_at, cv.updated_at, d.updated_at,
                  (SELECT max(a.created_at) FROM project_activity a WHERE a.prospect_id = p.id)) AS last_modified,
         CASE
           WHEN la.status IN ('queued','running') THEN 'analyzing'
           WHEN g.status IN ('queued','generating') THEN 'generating'
           WHEN d.status = 'active' AND d.expires_at > now() THEN 'published'
           WHEN g.approved_version_id IS NOT NULL AND g.approved_version_id = g.current_version_id THEN 'approved'
           WHEN cv.approval_status = 'rejected' THEN 'rejected'
           WHEN g.status = 'ready' THEN 'in_review'
           WHEN g.status = 'failed' THEN 'generation_failed'
           WHEN la.status = 'completed' THEN 'analyzed'
           WHEN la.status = 'failed' THEN 'analysis_failed'
           ELSE 'draft'
         END AS status,
         CASE
           WHEN d.id IS NULL THEN 'not_published'
           WHEN d.status = 'active' AND d.expires_at > now() THEN 'live'
           WHEN d.status IN ('active','expired') THEN 'expired'
           ELSE 'unpublished'
         END AS publishing_status
  FROM prospects p
  LEFT JOIN LATERAL (SELECT id, status, updated_at FROM business_analyses WHERE prospect_id = p.id ORDER BY created_at DESC LIMIT 1) la ON true
  LEFT JOIN LATERAL (SELECT id, status, current_version_id, approved_version_id, updated_at FROM website_generations WHERE prospect_id = p.id AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1) g ON true
  LEFT JOIN website_versions cv ON cv.id = g.current_version_id
  LEFT JOIN LATERAL (SELECT id, slug, status, expires_at, updated_at FROM published_demos WHERE prospect_id = p.id AND status <> 'deleted' ORDER BY created_at DESC LIMIT 1) d ON true
  WHERE p.deleted_at IS NULL AND (:isAdmin OR p.owner_id = :userId)`

interface Row {
  id: string; source_type: 'instagram' | 'website_redesign'; business_name: string | null; project_name: string | null; instagram_handle: string | null; website_host: string | null
  instagram_url: string | null; website_url: string | null; category: string | null; duplicated_from_id: string | null; created_at: Date
  analysis_id: string | null; analysis_status: string | null; generation_id: string | null; generation_status: string | null
  current_version_id: string | null; approved_version_id: string | null; current_version_number: number | null; review_status: string | null; version_count: number | null
  demo_id: string | null; demo_slug: string | null; demo_status: string | null; demo_expires_at: Date | null; score: number | null; last_modified: Date
  status: (typeof PROJECT_STATUSES)[number]; publishing_status: (typeof PUBLISHING_STATUSES)[number]
}

const businessOf = (r: Pick<Row, 'business_name' | 'instagram_handle' | 'website_host'>) => r.business_name ?? r.instagram_handle ?? r.website_host ?? 'Unnamed business'
const defaultName = (r: Pick<Row, 'business_name' | 'instagram_handle' | 'website_host' | 'source_type'>) => `${businessOf(r)} ${r.source_type === 'instagram' ? 'website' : 'redesign'}`

function summary(r: Row) {
  const busy = r.status === 'analyzing' || r.status === 'generating'
  return {
    id: r.id,
    name: r.project_name ?? defaultName(r),
    businessName: businessOf(r),
    category: r.category,
    generationMode: r.source_type,
    status: r.status,
    generationStatus: r.generation_status ?? 'none',
    reviewStatus: r.review_status,
    publishingStatus: r.publishing_status,
    createdAt: r.created_at,
    lastModifiedAt: r.last_modified,
    duplicatedFromId: r.duplicated_from_id,
    score: r.score === null ? null : Number(r.score),
    analysisId: r.analysis_id, analysisStatus: r.analysis_status ?? 'draft',
    generationId: r.generation_id, currentVersionNumber: r.current_version_number, versionCount: r.version_count ?? 0,
    demo: r.demo_id ? { id: r.demo_id, slug: r.demo_slug, expiresAt: r.demo_expires_at } : null,
    // What the UI may offer. The server still checks every action again when it is requested.
    can: {
      preview: !!r.current_version_id,
      regenerate: !!r.current_version_id && !busy,
      generate: r.analysis_status === 'completed' && !r.generation_id && !busy,
      publish: !!r.approved_version_id && r.approved_version_id === r.current_version_id && !busy,
    },
  }
}

const SORTS = { newest: 'created_at DESC, id', oldest: 'created_at ASC, id', modified: 'last_modified DESC, id' } as const

export async function listProjects(q: ProjectListQuery, user: AuthUser) {
  const like = q.q ? `%${q.q.replace(/[%_\\]/g, '\\$&')}%` : null
  const replacements = {
    isAdmin: user.role === 'admin', userId: user.id, like, category: q.category?.toLowerCase() ?? null, mode: q.mode ?? null,
    status: q.status ?? null, publishing: q.publishing ?? null, limit: q.pageSize, offset: (q.page - 1) * q.pageSize,
  }
  // Every user-controlled value is a bound replacement; only the ORDER BY comes from a fixed map.
  const rows = await db().query<Row & { total: number }>(`
    SELECT *, count(*) OVER()::int AS total FROM (${BASE}) projects
    WHERE (:like::text IS NULL OR business_name ILIKE :like OR project_name ILIKE :like OR instagram_handle ILIKE :like OR website_host ILIKE :like)
      AND (:category::text IS NULL OR lower(category) = :category)
      AND (:mode::text IS NULL OR source_type = :mode)
      AND (:status::text IS NULL OR status = :status)
      AND (:publishing::text IS NULL OR publishing_status = :publishing)
    ORDER BY ${SORTS[q.sort]} LIMIT :limit OFFSET :offset`, { type: QueryTypes.SELECT, replacements })
  return { rows: rows.map(summary), total: rows[0]?.total ?? (q.page > 1 ? await countProjects(replacements) : 0) }
}

async function countProjects(r: Record<string, unknown>) {
  const [row] = await db().query<{ n: number }>(`
    SELECT count(*)::int AS n FROM (${BASE}) projects
    WHERE (:like::text IS NULL OR business_name ILIKE :like OR project_name ILIKE :like OR instagram_handle ILIKE :like OR website_host ILIKE :like)
      AND (:category::text IS NULL OR lower(category) = :category) AND (:mode::text IS NULL OR source_type = :mode)
      AND (:status::text IS NULL OR status = :status) AND (:publishing::text IS NULL OR publishing_status = :publishing)`, { type: QueryTypes.SELECT, replacements: r })
  return row?.n ?? 0
}

async function loadSummary(id: string, user: AuthUser) {
  const [row] = await db().query<Row>(`SELECT * FROM (${BASE}) projects WHERE id = :id`, { type: QueryTypes.SELECT, replacements: { isAdmin: user.role === 'admin', userId: user.id, id } })
  if (!row) throw notFound('Project')
  return summary(row)
}

/** Everything the project page shows, in one request. Access follows the prospect's owner (admins see all). */
export async function getProject(id: string, user: AuthUser) {
  const prospect = await findOwned(id, user) // 404 for other users' projects: existence is not revealed
  const [project, assets, analyses, scores, generation, activity] = await Promise.all([
    loadSummary(prospect.id, user),
    ProspectAsset.findAll({ where: { prospectId: prospect.id }, order: [['createdAt', 'ASC']] }),
    BusinessAnalysis.findAll({ where: { prospectId: prospect.id }, order: [['createdAt', 'DESC']], limit: 50 }),
    LeadScore.findAll({ where: { prospectId: prospect.id, isCurrent: true } }),
    WebsiteGeneration.findOne({ where: { prospectId: prospect.id }, order: [['createdAt', 'DESC']] }),
    ProjectActivity.findAll({ where: { prospectId: prospect.id }, order: [['createdAt', 'DESC']], limit: 100 }),
  ])
  const versions = generation ? await WebsiteVersion.findAll({ where: { generationId: generation.id }, order: [['versionNumber', 'DESC']], attributes: { exclude: ['config'] } }) : []
  const current = generation?.currentVersionId ? await WebsiteVersion.findByPk(generation.currentVersionId) : null
  const demo = generation ? await PublishedDemo.findOne({ where: { generationId: generation.id }, attributes: { exclude: ['config'] }, order: [['createdAt', 'DESC']] }) : null
  const latestAnalysis = analyses[0] ?? null
  const completed = analyses.find((a) => a.status === 'completed') ?? null
  const dto = demo && demo.status !== 'deleted' ? demoDto(demo) : null
  const names = new Map<string, string>()
  const ids = [...new Set(activity.map((a) => a.userId).filter((x): x is string => !!x))]
  if (ids.length) for (const u of await (await import('../models')).User.findAll({ where: { id: ids }, attributes: ['id', 'name'], paranoid: false })) names.set(u.id, u.name)

  return {
    project,
    prospect: { ...prospectDto(prospect), assets: assets.map(assetDto) },
    analysis: completed ? { ...analysisDto(completed), score: scores[0] ? scoreDto(scores[0]) : null } : null,
    latestAnalysis: latestAnalysis ? { id: latestAnalysis.id, status: latestAnalysis.status } : null,
    analyses: analyses.map((a) => ({ id: a.id, status: a.status, createdAt: a.createdAt, finishedAt: a.finishedAt, attempts: a.attempts, confidence: a.confidence === null ? null : Number(a.confidence), error: a.errorCode ? { code: a.errorCode, message: a.errorMessage } : null })),
    website: generation ? {
      ...generationDto(generation, versions, current),
      // The website configuration of the current version (what gets rendered), without the bulky AI call log.
      config: current?.config ?? null,
      versions: versions.map((v) => ({ ...versionSummaryDto(v), isCurrent: v.id === generation.currentVersionId, isApproved: v.id === generation.approvedVersionId, isPublished: !!dto && dto.status === 'active' && dto.versionId === v.id })),
    } : null,
    demo: dto && demo ? { ...dto, effectiveStatus: effectiveStatus(demo) } : null,
    activity: activity.map((a) => ({ id: a.id, kind: a.kind, message: a.message, at: a.createdAt, by: a.userId ? (names.get(a.userId) ?? null) : null, meta: a.meta })),
  }
}

export const DuplicateSchema = z.object({ name: z.string().trim().min(1).max(120).optional() }).strict()

const EXT: Record<string, SniffedImage['ext']> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }

/**
 * Copies a project: its details, uploaded images and its latest finished analysis with the current score, so the copy
 * can generate a website straight away. Websites, versions and published demos are not copied (a demo is a public URL
 * that belongs to one website). Image files are copied too, so deleting one project never removes the other's images.
 */
export async function duplicateProject(id: string, input: z.infer<typeof DuplicateSchema>, user: AuthUser) {
  writable(user)
  const src = await findOwned(id, user)
  const [assets, analysis, score] = await Promise.all([
    ProspectAsset.findAll({ where: { prospectId: src.id }, order: [['createdAt', 'ASC']] }),
    BusinessAnalysis.findOne({ where: { prospectId: src.id, status: 'completed' }, order: [['createdAt', 'DESC']] }),
    LeadScore.findOne({ where: { prospectId: src.id, isCurrent: true } }),
  ])
  const baseName = src.projectName ?? defaultName({ business_name: src.businessName, instagram_handle: src.instagramHandle, website_host: src.websiteHost, source_type: src.sourceType })
  const name = (input.name ?? `${baseName} (copy)`).slice(0, 120)
  // Read every file before writing anything, so a missing file fails the request cleanly.
  const files: Array<{ asset: ProspectAsset; buf: Buffer }> = []
  for (const asset of assets) {
    if (!EXT[asset.mimeType]) throw badRequest('INVALID_FILE', `${asset.originalName} has an unsupported type`)
    try { files.push({ asset, buf: await readAsset(asset.storageKey) }) } catch { throw badRequest('ASSET_UNREADABLE', `The image "${asset.originalName}" could not be read, so the project cannot be duplicated`) }
  }
  const saved: string[] = []
  try {
    return await db().transaction(async (transaction) => {
      const copy = await Prospect.create({
        ownerId: user.id, sourceType: src.sourceType, businessName: src.businessName, projectName: name,
        instagramUrl: src.instagramUrl, instagramHandle: src.instagramHandle, websiteUrl: src.websiteUrl, websiteHost: src.websiteHost,
        category: src.category, manualDetails: src.manualDetails ?? {}, pipelineStage: analysis ? 'analyzed' : 'new', duplicatedFromId: src.id,
      }, { transaction })
      for (const { asset, buf } of files) {
        const storageKey = await saveAsset(copy.id, buf, EXT[asset.mimeType]!)
        saved.push(storageKey)
        await ProspectAsset.create({ prospectId: copy.id, kind: asset.kind, origin: asset.origin, attribution: asset.attribution, storageKey, originalName: asset.originalName, mimeType: asset.mimeType, bytes: asset.bytes }, { transaction })
      }
      if (analysis) {
        const a = await BusinessAnalysis.create({
          prospectId: copy.id, createdBy: user.id, workflow: analysis.workflow, status: 'completed', result: analysis.result, originalResult: analysis.originalResult,
          fieldSources: analysis.fieldSources, audit: analysis.audit, sourceSnapshot: analysis.sourceSnapshot, warnings: analysis.warnings, confidence: analysis.confidence,
          attempts: analysis.attempts, startedAt: analysis.startedAt, finishedAt: analysis.finishedAt,
        }, { transaction })
        if (score) {
          await LeadScore.create({
            prospectId: copy.id, analysisId: a.id, businessActivity: score.businessActivity, socialPresence: score.socialPresence, websiteRequirement: score.websiteRequirement,
            websiteQualityGap: score.websiteQualityGap, commercialPotential: score.commercialPotential, total: score.total, reasoning: score.reasoning,
            recommendedApproach: score.recommendedApproach, origin: score.origin, adjustedBy: score.adjustedBy, adjustmentNote: score.adjustmentNote, isCurrent: true,
          }, { transaction })
        }
      }
      await logActivity(copy.id, user.id, 'project_duplicated', `Duplicated from "${baseName}"`, { sourceId: src.id }, transaction)
      await logActivity(src.id, user.id, 'project_duplicated', `Duplicated as "${name}"`, { copyId: copy.id }, transaction)
      return copy
    })
  } catch (e) {
    await Promise.all(saved.map((k) => removeAsset(k).catch(() => undefined)))
    throw e
  }
}
