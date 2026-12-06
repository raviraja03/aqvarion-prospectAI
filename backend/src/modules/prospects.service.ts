import { Op, UniqueConstraintError, literal, type WhereOptions } from 'sequelize'
import { z } from 'zod'
import { db } from '../db/sequelize'
import { BusinessAnalysis, Prospect, ProspectAsset, PublishedDemo, type ManualDetails } from '../models'
import type { AuthUser } from '../middleware'
import { parseSafeUrl, UrlRejectedError } from '../security/url-guard'
import { parseInstagramUrl, InstagramUrlError } from '../services/instagram'
import { logActivity } from '../services/activity'
import { removeAsset, saveAsset, sniffImage } from '../services/storage'
import { badRequest, conflict, forbidden, notFound } from '../utils/errors'

const optionalText = (max: number) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), z.string().trim().max(max, `Keep it under ${max} characters`).optional())

export const CreateProspectSchema = z.object({
  workflow: z.enum(['instagram', 'website_redesign']),
  sourceUrl: z.string().trim().min(1, 'URL is required'),
  instagramUrl: optionalText(2048),
  category: z.string().trim().min(1, 'Select a business category').max(120),
  businessName: optionalText(200),
  description: optionalText(2000),
  instructions: optionalText(2000),
  captions: optionalText(5000),
})
export type CreateProspectInput = z.infer<typeof CreateProspectSchema>

export const UpdateProspectSchema = z.object({
  projectName: z.string().trim().min(1).max(120).optional(),
  businessName: z.string().trim().min(1).max(200).optional(),
  category: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(2000).optional(),
  instructions: z.string().trim().max(2000).optional(),
  captions: z.string().trim().max(5000).optional(),
}).strict()

export interface UploadedFiles { logo?: Express.Multer.File[]; images?: Express.Multer.File[] }

export const scopeFor = (user: AuthUser): WhereOptions => (user.role === 'admin' ? {} : { ownerId: user.id })

function field(name: string, e: unknown): never {
  if (e instanceof InstagramUrlError || e instanceof UrlRejectedError) {
    throw badRequest('VALIDATION_ERROR', e.message, [{ path: name, message: e.message, reason: e.code }])
  }
  throw e
}

export const normalizeHost = (u: URL) => u.hostname.toLowerCase().replace(/^www\./, '')

export async function findOwned(id: string, user: AuthUser, paranoid = true): Promise<Prospect> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound('Prospect')
  const p = await Prospect.findOne({ where: { id, ...scopeFor(user) }, paranoid })
  if (!p) throw notFound('Prospect')
  return p
}

export async function createProspect(input: CreateProspectInput, files: UploadedFiles, user: AuthUser) {
  // 1) URL validation / normalisation
  let instagram: { handle: string; url: string } | null = null
  let website: URL | null = null
  if (input.workflow === 'instagram') {
    try { instagram = parseInstagramUrl(input.sourceUrl) } catch (e) { field('sourceUrl', e) }
  } else {
    try { website = parseSafeUrl(input.sourceUrl) } catch (e) { field('sourceUrl', e) }
    if (input.instagramUrl) {
      try { instagram = parseInstagramUrl(input.instagramUrl) } catch (e) { field('instagramUrl', e) }
    }
  }
  if (website) website.hash = ''

  // 2) Validate files before anything is written
  const toStore: Array<{ file: Express.Multer.File; kind: 'logo' | 'photo'; sniffed: NonNullable<ReturnType<typeof sniffImage>> }> = []
  for (const [list, kind] of [[files.logo ?? [], 'logo'], [files.images ?? [], 'photo']] as const) {
    for (const file of list) {
      const sniffed = sniffImage(file.buffer)
      if (!sniffed) throw badRequest('INVALID_FILE', `${file.originalname}: only JPG, PNG or WebP images are allowed`, [{ path: kind === 'logo' ? 'logo' : 'images', message: 'Unsupported image type' }])
      toStore.push({ file, kind, sniffed })
    }
  }

  // 3) Duplicate detection (also enforced by partial unique indexes for races)
  const dupConds = [
    instagram ? { instagramHandle: { [Op.iLike]: instagram.handle.replace(/[%_\\]/g, '\\$&') } } : null,
    website ? { websiteHost: normalizeHost(website) } : null,
  ].filter(Boolean) as WhereOptions[]
  const existing = dupConds.length ? await Prospect.findOne({ where: { [Op.or]: dupConds } }) : null
  if (existing) throw await duplicate(existing,instagram && existing.instagramHandle?.toLowerCase() === instagram.handle.toLowerCase() ? 'instagram' : 'website')

  // 4) Persist (DB rows in a transaction; files cleaned up on failure)
  const saved: string[] = []
  const details: ManualDetails = {}
  if (input.description) details.description = input.description
  if (input.instructions) details.instructions = input.instructions
  if (input.captions) details.captions = input.captions
  if (input.businessName) details.businessName = input.businessName
  try {
    return await db().transaction(async (transaction) => {
      const prospect = await Prospect.create({
        ownerId: user.id,
        sourceType: input.workflow,
        businessName: input.businessName ?? null,
        instagramUrl: instagram?.url ?? null,
        instagramHandle: instagram?.handle ?? null,
        websiteUrl: website?.href ?? null,
        websiteHost: website ? normalizeHost(website) : null,
        category: input.category,
        manualDetails: details,
      }, { transaction })
      await logActivity(prospect.id, user.id, 'project_created', 'Created the project', { workflow: input.workflow }, transaction)
      const assets: ProspectAsset[] = []
      for (const { file, kind, sniffed } of toStore) {
        const storageKey = await saveAsset(prospect.id, file.buffer, sniffed.ext)
        saved.push(storageKey)
        assets.push(await ProspectAsset.create({
          prospectId: prospect.id, kind, storageKey, originalName: file.originalname.slice(0, 200), mimeType: sniffed.mime, bytes: file.size,
        }, { transaction }))
      }
      return { prospect, assets }
    })
  } catch (e) {
    await Promise.all(saved.map((k) => removeAsset(k).catch(() => undefined)))
    if (e instanceof UniqueConstraintError) {
      const again = await Prospect.findOne({ where: { [Op.or]: dupConds } })
      if (again) throw await duplicate(again, 'unknown')
    }
    throw e
  }
}

async function duplicate(existing: Prospect, matchedOn: string) {
  const latest = await BusinessAnalysis.findOne({ where: { prospectId: existing.id }, order: [['createdAt', 'DESC']], attributes: ['id', 'status'] })
  return conflict('DUPLICATE_PROSPECT', 'This business is already in your workspace', {
    existingProspectId: existing.id, matchedOn, businessName: existing.businessName ?? existing.instagramHandle ?? existing.websiteHost,
    latestAnalysisId: latest?.id ?? null,
  })
}

const LATEST = (col: string) => `(SELECT ${col} FROM business_analyses ba WHERE ba.prospect_id = "Prospect"."id" ORDER BY ba.created_at DESC LIMIT 1)`

export interface ListQuery { q?: string; workflow?: string; status?: string; page: number; pageSize: number }

export async function listProspects(query: ListQuery, user: AuthUser) {
  const where: WhereOptions[] = [scopeFor(user)]
  if (query.workflow === 'instagram' || query.workflow === 'website_redesign') where.push({ sourceType: query.workflow })
  if (query.q) {
    const like = `%${query.q.replace(/[%_\\]/g, '\\$&')}%`
    where.push({ [Op.or]: [{ businessName: { [Op.iLike]: like } }, { instagramHandle: { [Op.iLike]: like } }, { websiteHost: { [Op.iLike]: like } }, { category: { [Op.iLike]: like } }] })
  }
  if (query.status === 'draft') where.push(literal(`${LATEST('status')} IS NULL`))
  else if (query.status === 'processing') where.push(literal(`${LATEST('status')} IN ('queued','running')`))
  else if (query.status) where.push(literal(`${LATEST('status')} = ${db().escape(query.status)}`))

  const { rows, count } = await Prospect.findAndCountAll({
    where: { [Op.and]: where },
    attributes: {
      include: [
        [literal(LATEST('id')), 'latestAnalysisId'],
        [literal(LATEST('status')), 'latestAnalysisStatus'],
        [literal(`(SELECT total FROM lead_scores ls WHERE ls.prospect_id = "Prospect"."id" AND ls.is_current LIMIT 1)`), 'scoreTotal'],
      ],
    },
    order: [['createdAt', 'DESC']],
    limit: query.pageSize,
    offset: (query.page - 1) * query.pageSize,
  })
  return { rows, total: count }
}

export async function updateProspect(id: string, patch: z.infer<typeof UpdateProspectSchema>, user: AuthUser) {
  if (user.role === 'viewer') throw forbidden('Your role is read-only')
  const p = await findOwned(id, user)
  const details = { ...(p.manualDetails ?? {}) }
  for (const k of ['description', 'instructions', 'captions'] as const) {
    if (patch[k] !== undefined) { if (patch[k]) details[k] = patch[k]; else delete details[k] }
  }
  const changed = (Object.keys(patch) as Array<keyof typeof patch>).filter((k) => patch[k] !== undefined)
  await p.update({
    projectName: patch.projectName ?? p.projectName,
    businessName: patch.businessName ?? p.businessName,
    category: patch.category ?? p.category,
    manualDetails: details,
  })
  if (changed.length) await logActivity(p.id, user.id, 'project_updated', `Updated the project details (${changed.join(', ')})`, { fields: changed })
  return p
}

export async function deleteProspect(id: string, user: AuthUser) {
  const p = await findOwned(id, user)
  await db().transaction(async (transaction) => {
    // Published demos of a deleted prospect go offline in the same transaction.
    await PublishedDemo.update({ status: 'unpublished', unpublishedAt: new Date() }, { where: { prospectId: p.id, status: 'active' }, transaction })
    await p.destroy({ transaction })
  })
}

export async function addAssets(id: string, files: UploadedFiles, user: AuthUser) {
  const p = await findOwned(id, user)
  const existing = await ProspectAsset.count({ where: { prospectId: p.id } })
  const incoming = [...(files.logo ?? []), ...(files.images ?? [])]
  if (existing + incoming.length > 12) throw badRequest('TOO_MANY_FILES', 'A prospect can have at most 12 images')
  const out: ProspectAsset[] = []
  for (const [list, kind] of [[files.logo ?? [], 'logo'], [files.images ?? [], 'photo']] as const) {
    for (const file of list) {
      const sniffed = sniffImage(file.buffer)
      if (!sniffed) throw badRequest('INVALID_FILE', `${file.originalname}: only JPG, PNG or WebP images are allowed`)
      const storageKey = await saveAsset(p.id, file.buffer, sniffed.ext)
      out.push(await ProspectAsset.create({ prospectId: p.id, kind, storageKey, originalName: file.originalname.slice(0, 200), mimeType: sniffed.mime, bytes: file.size }))
    }
  }
  return out
}

export async function removeProspectAsset(prospectId: string, assetId: string, user: AuthUser) {
  const p = await findOwned(prospectId, user)
  const asset = await ProspectAsset.findOne({ where: { id: assetId, prospectId: p.id } })
  if (!asset) throw notFound('Asset')
  await asset.destroy()
  await removeAsset(asset.storageKey).catch(() => undefined)
}
