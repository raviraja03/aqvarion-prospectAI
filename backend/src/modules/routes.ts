import bcrypt from 'bcryptjs'
import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import { z } from 'zod'
import { env } from '../config/env'
import { ProspectAsset, User, BusinessAnalysis, LeadScore } from '../models'
import { requireAuth, requireWrite, signToken, uploads } from '../middleware'
import { readAsset } from '../services/storage'
import { getActivity, getOverview } from './overview.service'
import { DraftSchema, RegenerateSchema, ReviewSchema, approveVersion, getOriginal, restoreVersion, saveDraft, getGenerationBundle, getVersion, listForProspect, regenerate, rejectVersion, startGeneration, templatesDto } from './generations.service'
import { generationDto, versionDto, versionSummaryDto } from './generations.dto'
import { importStockPhoto, searchStock, stockEnabled } from '../services/stock'
import { deleteDemo, demoForGeneration, extendDemo, extendSchema, getDemo, listDemos, previewPublish, publishDemo, publishSchema, republishDemo, unpublishDemo } from './demos.service'
import { demoDto } from './demos.dto'
import { DuplicateSchema, ProjectListSchema, duplicateProject, getProject, listProjects } from './projects.service'
import { notFound, unauthorized } from '../utils/errors'
import { analysisDto, assetDto, prospectDto, scoreDto } from './dto'
import { EditResultSchema, ScoreOverrideSchema, editResult, getAnalysisBundle, listAnalyses, overrideScore, startAnalysis } from './analyses.service'
import {
  CreateProspectSchema, UpdateProspectSchema, addAssets, createProspect, deleteProspect, findOwned, listProspects, removeProspectAsset, updateProspect,
  type UploadedFiles,
} from './prospects.service'

const isTest = () => env().NODE_ENV === 'test'
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10)

export function buildRouter(): Router {
  const r = Router()

  // --- Auth ---
  const loginLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 20, standardHeaders: true, legacyHeaders: false, skip: isTest,
    message: { error: { code: 'RATE_LIMITED', message: 'Too many login attempts. Try again later.' } } })
  r.post('/auth/login', loginLimiter, async (req, res) => {
    const { email, password } = z.object({ email: z.email(), password: z.string().min(1).max(200) }).parse(req.body)
    const user = await User.findOne({ where: { email: email.toLowerCase() } })
    const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH) // constant-ish time whether or not the user exists
    if (!user || !ok || !user.isActive) throw unauthorized('Invalid email or password')
    await user.update({ lastLoginAt: new Date() })
    res.json({ data: { token: signToken(user), user: { id: user.id, name: user.name, email: user.email, role: user.role } } })
  })
  r.get('/auth/me', requireAuth, (req, res) => res.json({ data: req.user }))

  // Everything below requires a signed-in user.
  r.use(requireAuth)

  // --- Prospects ---
  const files = uploads.fields([{ name: 'logo', maxCount: 1 }, { name: 'images', maxCount: 8 }])

  r.post('/prospects', requireWrite, files, async (req, res) => {
    const input = CreateProspectSchema.parse(req.body)
    const { prospect, assets } = await createProspect(input, (req.files ?? {}) as UploadedFiles, req.user!)
    res.status(201).json({ data: { ...prospectDto(prospect), assets: assets.map(assetDto) } })
  })

  r.get('/overview', async (req, res) => { res.json({ data: await getOverview(req.user!) }) })
  r.get('/activity', async (req, res) => {
    const { limit } = z.object({ limit: z.coerce.number().int().min(1).max(50).default(8) }).parse(req.query)
    res.json({ data: await getActivity(req.user!, limit) })
  })

  // ---- projects (Phase 6): a project is a prospect together with its analysis, website, versions and demo ----
  r.get('/projects', async (req, res) => {
    const q = ProjectListSchema.parse(req.query)
    const { rows, total } = await listProjects(q, req.user!)
    res.json({ data: rows, meta: { page: q.page, pageSize: q.pageSize, total } })
  })
  r.get('/projects/:id', async (req, res) => { res.json({ data: await getProject(String(req.params.id), req.user!) }) })
  r.patch('/projects/:id', requireWrite, async (req, res) => {
    res.json({ data: prospectDto(await updateProspect(String(req.params.id), UpdateProspectSchema.parse(req.body), req.user!)) })
  })
  r.post('/projects/:id/duplicate', requireWrite, async (req, res) => {
    const copy = await duplicateProject(String(req.params.id), DuplicateSchema.parse(req.body ?? {}), req.user!)
    res.status(201).json({ data: prospectDto(copy) })
  })
  r.delete('/projects/:id', requireWrite, async (req, res) => { await deleteProspect(String(req.params.id), req.user!); res.status(204).end() })

  r.get('/prospects', async (req, res) => {
    const q = z.object({
      q: z.string().trim().max(100).optional(), workflow: z.string().optional(), status: z.enum(['draft', 'processing', 'queued', 'running', 'completed', 'failed']).optional(),
      page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(10),
    }).parse(req.query)
    const { rows, total } = await listProspects(q, req.user!)
    res.json({
      data: rows.map((p) => ({
        ...prospectDto(p),
        latestAnalysisId: (p.get('latestAnalysisId') as string | null) ?? null,
        latestAnalysisStatus: (p.get('latestAnalysisStatus') as string | null) ?? 'draft',
        scoreTotal: p.get('scoreTotal') === null || p.get('scoreTotal') === undefined ? null : Number(p.get('scoreTotal')),
      })),
      meta: { page: q.page, pageSize: q.pageSize, total },
    })
  })

  r.get('/prospects/:id', async (req, res) => {
    const p = await findOwned(String(req.params.id), req.user!)
    const [assets, latest] = await Promise.all([
      ProspectAsset.findAll({ where: { prospectId: p.id }, order: [['createdAt', 'ASC']] }),
      BusinessAnalysis.findOne({ where: { prospectId: p.id }, order: [['createdAt', 'DESC']] }),
    ])
    res.json({ data: { ...prospectDto(p), assets: assets.map(assetDto), latestAnalysisId: latest?.id ?? null, latestAnalysisStatus: latest?.status ?? 'draft' } })
  })

  r.patch('/prospects/:id', requireWrite, async (req, res) => {
    const patch = UpdateProspectSchema.parse(req.body)
    res.json({ data: prospectDto(await updateProspect(String(req.params.id), patch, req.user!)) })
  })

  r.delete('/prospects/:id', requireWrite, async (req, res) => {
    await deleteProspect(String(req.params.id), req.user!)
    res.status(204).end()
  })

  r.post('/prospects/:id/assets', requireWrite, files, async (req, res) => {
    const created = await addAssets(String(req.params.id), (req.files ?? {}) as UploadedFiles, req.user!)
    res.status(201).json({ data: created.map(assetDto) })
  })

  r.delete('/prospects/:id/assets/:assetId', requireWrite, async (req, res) => {
    await removeProspectAsset(String(req.params.id), String(req.params.assetId), req.user!)
    res.status(204).end()
  })

  // --- Analyses ---
  const aiLimiter = rateLimit({ windowMs: 60 * 60_000, limit: 30, standardHeaders: true, legacyHeaders: false, skip: isTest,
    keyGenerator: (req) => req.user?.id ?? 'anon', message: { error: { code: 'RATE_LIMITED', message: 'Too many analysis requests. Try again later.' } } })
  r.post('/prospects/:id/analyze', requireWrite, aiLimiter, async (req, res) => {
    const a = await startAnalysis(String(req.params.id), req.user!)
    res.status(202).json({ data: { analysisId: a.id, status: a.status } })
  })

  r.get('/prospects/:id/analyses', async (req, res) => {
    const rows = await listAnalyses(String(req.params.id), req.user!)
    res.json({ data: rows.map(({ analysis, score }) => ({ ...analysisDto(analysis), result: undefined, score: score ? { id: score.id, total: score.total, origin: score.origin } : null })) })
  })

  r.get('/analyses/:id', async (req, res) => {
    const { analysis, prospect, assets, score } = await getAnalysisBundle(String(req.params.id), req.user!)
    res.json({ data: { ...analysisDto(analysis), prospect: prospectDto(prospect), assets: assets.map(assetDto), score: score ? scoreDto(score) : null } })
  })

  r.patch('/analyses/:id/result', requireWrite, async (req, res) => {
    const patch = EditResultSchema.parse(req.body)
    const a = await editResult(String(req.params.id), patch, req.user!)
    res.json({ data: analysisDto(a) })
  })

  r.post('/analyses/:id/score/override', requireWrite, async (req, res) => {
    const input = ScoreOverrideSchema.parse(req.body)
    const s = await overrideScore(String(req.params.id), input, req.user!)
    res.status(201).json({ data: scoreDto(s) })
  })

  r.get('/analyses/:id/scores', async (req, res) => {
    const { analysis } = await getAnalysisBundle(String(req.params.id), req.user!)
    const rows = await LeadScore.findAll({ where: { analysisId: analysis.id }, order: [['createdAt', 'DESC']] })
    res.json({ data: rows.map(scoreDto) })
  })

  // --- Website generation (Phase 3) ---
  r.get('/templates', (_req, res) => { res.json({ data: templatesDto() }) })

  const genLimiter = rateLimit({ windowMs: 60 * 60_000, limit: 60, standardHeaders: true, legacyHeaders: false, skip: isTest,
    keyGenerator: (req) => req.user?.id ?? 'anon', message: { error: { code: 'RATE_LIMITED', message: 'Too many generation requests. Try again later.' } } })

  const draftLimiter = rateLimit({ windowMs: 60_000, limit: 240, standardHeaders: true, legacyHeaders: false,
    keyGenerator: (req) => req.user?.id ?? 'anon', message: { error: { code: 'RATE_LIMITED', message: 'Saving too fast. Wait a moment.' } } })

  r.post('/analyses/:id/generate', requireWrite, genLimiter, async (req, res) => {
    const body = z.object({ templateId: z.string().max(40).optional() }).strict().parse(req.body ?? {})
    const { generation, version } = await startGeneration(String(req.params.id), body, req.user!)
    res.status(202).json({ data: { generationId: generation.id, versionId: version.id, status: version.status } })
  })

  r.get('/prospects/:id/generations', async (req, res) => {
    const rows = await listForProspect(String(req.params.id), req.user!)
    res.json({ data: rows.map((g) => ({ id: g.id, status: g.status, templateId: g.templateId, currentVersionId: g.currentVersionId, createdAt: g.createdAt, updatedAt: g.updatedAt })) })
  })

  r.get('/generations/:id', async (req, res) => {
    const { generation, prospect, versions, current, assets } = await getGenerationBundle(String(req.params.id), req.user!)
    const demo = await demoForGeneration(generation.id)
    res.json({ data: { ...generationDto(generation, versions, current), prospect: prospectDto(prospect), assets: assets.map(assetDto), demo: demo ? demoDto(demo) : null } })
  })

  r.get('/generations/:id/original', async (req, res) => { res.json({ data: await getOriginal(String(req.params.id), req.user!) }) })

  r.get('/generations/:id/versions/:versionId', async (req, res) => {
    res.json({ data: versionDto(await getVersion(String(req.params.id), String(req.params.versionId), req.user!)) })
  })

  r.post('/generations/:id/regenerate', requireWrite, genLimiter, async (req, res) => {
    const body = RegenerateSchema.parse(req.body)
    const { generation, version } = await regenerate(String(req.params.id), body, req.user!)
    res.status(202).json({ data: { generationId: generation.id, versionId: version.id, status: version.status } })
  })

  // Autosave target for the editor: validated, versioned, and generous enough to be called as you type.
  r.put('/generations/:id/draft', requireWrite, draftLimiter, async (req, res) => {
    const { version, created, unchanged } = await saveDraft(String(req.params.id), DraftSchema.parse(req.body), req.user!)
    res.status(created ? 201 : 200).json({ data: { ...versionDto(version), created, unchanged } })
  })
  r.post('/generations/:id/versions/:versionId/restore', requireWrite, async (req, res) => {
    res.status(201).json({ data: versionDto(await restoreVersion(String(req.params.id), String(req.params.versionId), req.user!)) })
  })

  r.post('/generations/:id/approve', requireWrite, async (req, res) => {
    const v = await approveVersion(String(req.params.id), ReviewSchema.parse(req.body ?? {}), req.user!)
    res.json({ data: versionDto(v) })
  })

  r.post('/generations/:id/reject', requireWrite, async (req, res) => {
    const v = await rejectVersion(String(req.params.id), ReviewSchema.parse(req.body ?? {}), req.user!)
    res.json({ data: versionDto(v) })
  })

  // --- Demo publishing (Phase 5) ---
  // Publishing re-validates and re-optimises everything, so it is rate limited per user.
  const publishLimiter = rateLimit({ windowMs: 60 * 60_000, limit: () => env().PUBLISH_RATE_LIMIT_PER_HOUR, standardHeaders: true, legacyHeaders: false,
    keyGenerator: (req) => req.user?.id ?? 'anon', message: { error: { code: 'RATE_LIMITED', message: 'Too many publish requests. Try again later.' } } })

  // The preview decodes and re-encodes every image like a real publish does, so it is limited too (more generously: people open the dialog more often than they publish).
  const previewLimiter = rateLimit({ windowMs: 60 * 60_000, limit: () => env().PUBLISH_RATE_LIMIT_PER_HOUR * 4, standardHeaders: true, legacyHeaders: false,
    keyGenerator: (req) => req.user?.id ?? 'anon', message: { error: { code: 'RATE_LIMITED', message: 'Too many publish checks. Try again later.' } } })

  r.get('/generations/:id/publish-preview', previewLimiter, async (req, res) => {
    res.json({ data: await previewPublish(String(req.params.id), req.user!) })
  })

  r.post('/generations/:id/publish', requireWrite, publishLimiter, async (req, res) => {
    const { demo, created } = await publishDemo(String(req.params.id), publishSchema().parse(req.body ?? {}), req.user!)
    res.status(created ? 201 : 200).json({ data: { ...demoDto(demo), created } })
  })

  r.get('/demos', async (req, res) => { res.json({ data: (await listDemos(req.user!)).map((d) => demoDto(d)) }) })
  r.get('/demos/:id', async (req, res) => { res.json({ data: demoDto(await getDemo(String(req.params.id), req.user!)) }) })
  r.post('/demos/:id/unpublish', requireWrite, async (req, res) => { res.json({ data: demoDto(await unpublishDemo(String(req.params.id), req.user!)) }) })
  r.post('/demos/:id/republish', requireWrite, publishLimiter, async (req, res) => {
    res.json({ data: demoDto(await republishDemo(String(req.params.id), publishSchema().parse(req.body ?? {}), req.user!)) })
  })
  r.post('/demos/:id/extend', requireWrite, async (req, res) => {
    res.json({ data: demoDto(await extendDemo(String(req.params.id), extendSchema().parse(req.body ?? {}).days, req.user!)) })
  })
  r.delete('/demos/:id', requireWrite, async (req, res) => { await deleteDemo(String(req.params.id), req.user!); res.status(204).end() })

  // Optional licensed stock photos (only when configured)
  r.get('/stock/search', async (req, res) => {
    const { q } = z.object({ q: z.string().trim().min(2).max(80) }).parse(req.query)
    res.json({ data: { enabled: stockEnabled(), photos: stockEnabled() ? await searchStock(q) : [] } })
  })
  r.post('/prospects/:id/assets/stock', requireWrite, async (req, res) => {
    const { photoId } = z.object({ photoId: z.string().min(6).max(40) }).strict().parse(req.body)
    const p = await findOwned(String(req.params.id), req.user!)
    res.status(201).json({ data: assetDto(await importStockPhoto(p.id, photoId)) })
  })

  // --- Asset files (authenticated; never served statically) ---
  r.get('/assets/:id/file', async (req, res) => {
    const id = String(req.params.id)
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound('Asset')
    const asset = await ProspectAsset.findByPk(id)
    if (!asset) throw notFound('Asset')
    await findOwned(asset.prospectId, req.user!, false).catch(() => { throw notFound('Asset') })
    const buf = await readAsset(asset.storageKey).catch(() => { throw notFound('Asset') })
    res.setHeader('Content-Type', asset.mimeType)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
    res.setHeader('Cache-Control', 'private, max-age=3600')
    res.send(buf)
  })

  return r
}
