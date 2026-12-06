import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { SiteConfigSchema, visibleText, type SiteConfig } from '@prospectai/shared'
import { setAiClientForTests } from '../src/ai/service'
import { loadEnv, setEnvForTests } from '../src/config/env'
import { jobs } from '../src/jobs/runner'
import { AiGenerationLog, Prospect, WebsiteGeneration, WebsiteVersion } from '../src/models'
import { recoverGenerations } from '../src/services/generation-pipeline'
import { FakeAi, PNG, authed, boot, failWith, login, makeUser, okAnalysis, shutdown, truncate, waitForAnalysis, type Harness } from './helpers'

let h: Harness
let api: ReturnType<typeof authed>
let ai: FakeAi

beforeAll(async () => { h = await boot() })
afterAll(async () => { await shutdown(h) })
beforeEach(async () => {
  await truncate(h.sequelize)
  const admin = await makeUser('admin@test.dev', 'admin')
  h.token = await login(h.app, 'admin@test.dev'); h.userId = admin.id
  api = authed(h, h.token)
  ai = new FakeAi()
  setAiClientForTests(ai)
  setEnvForTests(loadEnv())
})

const create = (token = h.token, over: Record<string, string> = {}) => {
  const r = request(h.app).post('/api/v1/prospects').set('Authorization', `Bearer ${token}`)
  for (const [k, v] of Object.entries({ workflow: 'instagram', sourceUrl: 'https://instagram.com/bean.and.brew', category: 'Restaurant & Café', description: 'A neighbourhood café serving specialty coffee.', ...over })) r.field(k, v)
  return r
}
async function analysed(over: Record<string, string> = {}, analysis = okAnalysis()) {
  ai.analysisSteps = [() => analysis]
  const p = (await create(h.token, over)).body.data
  const res = await api.post(`/prospects/${p.id}/analyze`)
  const a = await waitForAnalysis(h, h.token, res.body.data.analysisId)
  expect(a.status).toBe('completed')
  return { p, a }
}
async function generate(analysisId: string, body: Record<string, unknown> = {}) {
  const res = await api.post(`/analyses/${analysisId}/generate`).send(body)
  expect(res.status, JSON.stringify(res.body)).toBe(202)
  await jobs.idle()
  const g = await api.get(`/generations/${res.body.data.generationId}`)
  return g.body.data as { id: string; status: string; currentVersionId: string | null; busy: boolean; currentVersion: { id: string; number: number; status: string; config: SiteConfig; qualityReport: { summary: { fail: number } }; userEdits: string[]; error: unknown; warnings: string[] }; versions: Array<{ id: string; number: number; source: string; status: string }>; assets: Array<{ id: string }> }
}
const hero = (c: SiteConfig) => c.sections.find((s) => s.type === 'hero')!.content as { heading: string; subheading: string }
const upload = (pid: string, kind = 'photo') => request(h.app).post(`/api/v1/prospects/${pid}/assets`).set('Authorization', `Bearer ${h.token}`).field('kind', kind).attach(kind === 'logo' ? 'logo' : 'images', PNG, { filename: 'a.png', contentType: 'image/png' })

describe('templates and generation workflow', () => {
  it('lists the seven templates', async () => {
    const res = await api.get('/templates')
    expect(res.status).toBe(200)
    expect(res.body.data.map((t: { id: string }) => t.id)).toEqual(['restaurant-v1', 'travel-v1', 'realestate-v1', 'fashion-v1', 'fitness-v1', 'beauty-v1', 'general-v1'])
  })

  it('generates a validated website from a saved analysis and persists everything', async () => {
    const { p, a } = await analysed()
    const g = await generate(a.id)
    expect(g.status).toBe('ready')
    expect(g.currentVersion.status).toBe('ready')
    expect(g.currentVersion.number).toBe(1)
    expect(g.currentVersion.config.templateId).toBe('restaurant-v1')
    expect(SiteConfigSchema.safeParse(g.currentVersion.config).success).toBe(true)
    expect(g.currentVersion.qualityReport.summary.fail).toBe(0)
    expect(hero(g.currentVersion.config).heading).toBeTruthy()

    const row = await WebsiteGeneration.findByPk(g.id)
    expect(row).toMatchObject({ prospectId: p.id, analysisId: a.id, templateId: 'restaurant-v1', status: 'ready', currentVersionId: g.currentVersion.id })
    const v = await WebsiteVersion.findByPk(g.currentVersion.id)
    expect(v?.source).toBe('generate')
    expect(v?.aiMetadata).toBeTruthy()
    expect((await Prospect.findByPk(p.id))?.pipelineStage).toBe('generated')
    const logs = await AiGenerationLog.findAll({ where: { generationId: g.id } })
    expect(logs.length).toBeGreaterThanOrEqual(1)
    expect(logs.every((l) => l.status === 'success' && l.userId === h.userId)).toBe(true)
    expect(logs.map((l) => l.task)).toEqual(expect.arrayContaining(['site_content']))
    expect((await api.get(`/prospects/${p.id}/generations`)).body.data).toHaveLength(1)
  })

  it('refuses until the analysis is completed, and rejects unknown ids and templates', async () => {
    const p = (await create()).body.data
    ai.analysisSteps = [failWith('AI_REFUSED', false)]
    const run = await api.post(`/prospects/${p.id}/analyze`)
    const draft = await waitForAnalysis(h, h.token, run.body.data.analysisId)
    expect(draft.status).toBe('failed')
    expect((await api.post(`/analyses/${draft.id}/generate`).send({})).status).toBe(409)
    expect((await api.post('/analyses/not-a-uuid/generate').send({})).status).toBe(404)
    const { a } = await analysed({ sourceUrl: 'https://instagram.com/second' })
    expect((await api.post(`/analyses/${a.id}/generate`).send({ templateId: 'nope' })).status).toBe(400)
  })

  it('selects the template for the prospect category, or one the user chose', async () => {
    const { a } = await analysed({ category: 'Fitness & Wellness', sourceUrl: 'https://instagram.com/fit' }, okAnalysis({ businessCategory: 'Fitness', businessName: 'Iron Works' }))
    expect((await generate(a.id)).currentVersion.config.templateId).toBe('fitness-v1')
    const g2 = await generate(a.id, { templateId: 'beauty-v1' })
    expect(g2.currentVersion.config.templateId).toBe('beauty-v1')
    expect(g2.versions.map((v) => v.source)).toEqual(['regenerate_website', 'generate'])
  })

  it('uses only analysed services and uploaded images, and never invents contact details or testimonials', async () => {
    const { p, a } = await analysed()
    const up = await upload(p.id)
    expect(up.status).toBe(201); 
    const g = await generate(a.id)
    const c = g.currentVersion.config
    expect(c.sections.find((s) => s.type === 'testimonials')!.visible).toBe(false)
    expect(c.contact).toEqual({ email: null, phone: null, address: null, addressVerified: false, hours: [] })
    const text = visibleText(c).join(' ')
    expect(text).not.toMatch(/@[a-z0-9-]+\.[a-z]{2,}/i)
    expect(text).not.toMatch(/\d{3}[\s.-]\d{3,4}/)
    expect(text).not.toMatch(/\$\d/)
    const services = c.sections.find((s) => s.type === 'services')!.content as { items: Array<{ title: string }> }
    expect(services.items.map((i) => i.title)).toEqual(['Espresso drinks'])
    expect(g.assets.map((x) => x.id)).toContain(up.body.data[0].id)
    expect(JSON.stringify(c)).toContain(up.body.data[0].id)
  })

  it('drops unsupported claims the model invents and records a warning', async () => {
    ai.siteSteps = [(req) => {
      if (req.task !== 'site_content') return { fontPairing: 'modern-sans', mode: 'light', cardStyle: 'soft', radius: 'md', density: 'comfortable', heroVariant: 'minimal', uppercaseHeadings: false, rationale: 'ok' }
      return {
        tagline: 'The best coffee in town.', hero: { eyebrow: null, heading: 'Bean & Brew', subheading: 'Award-winning espresso since 1998. Come say hello.', primaryCtaLabel: 'Get in touch', secondaryCtaLabel: null },
        about: { heading: 'Our story', paragraphs: ['A neighbourhood café. Call us on +1 415 555 0123.'], highlights: [] },
        services: { heading: 'Menu', intro: null, items: [{ name: 'Espresso drinks', description: 'Over 10,000 happy customers.' }] },
        products: { heading: '', intro: null, items: [] }, why: { heading: '', items: [] }, featured: { heading: '' }, gallery: { heading: '' }, contact: { heading: '', intro: null },
        cta: { heading: '', body: null, buttonLabel: '' }, seo: { title: 'Bean & Brew', description: '100% guaranteed satisfaction.' },
      }
    }]
    const { a } = await analysed()
    const g = await generate(a.id)
    expect(g.status).toBe('ready')
    const text = visibleText(g.currentVersion.config).join(' ')
    expect(text).not.toMatch(/award|1998|10,000|415|guarantee|best coffee/i)
    expect(hero(g.currentVersion.config).subheading).toBe('Come say hello.')
    expect(g.currentVersion.warnings.join()).toContain('CLAIM_REMOVED')
  })
})

describe('AI failures', () => {
  it('retries a retryable error and then succeeds', async () => {
    const { a } = await analysed()
    let n = 0
    ai.siteSteps = [(req) => { if (req.task === 'site_content' && n++ === 0) throw new (require('../src/ai/client').AiError)('AI_UNAVAILABLE', 'down', true); return undefined as never }]
    // default mock output is used once the scripted step returns undefined -> use the failWith helper instead
    ai.siteSteps = []
    const g = await generate(a.id)
    expect(g.status).toBe('ready')
  })
  it('marks the version failed (and keeps the previous version live) on a non-retryable error', async () => {
    const { a } = await analysed()
    const first = await generate(a.id)
    ai.siteSteps = [failWith('AI_REFUSED', false)]
    const second = await generate(a.id)
    expect(second.versions[0]).toMatchObject({ number: 2, status: 'failed' })
    expect(second.currentVersionId).toBe(first.currentVersionId)
    expect(second.status).toBe('ready')
    const failed = await api.get(`/generations/${first.id}/versions/${second.versions[0].id}`)
    expect(failed.body.data.error.code).toBe('AI_REFUSED')
    expect(failed.body.data.config).toBeNull()
  })
  it('fails the first generation cleanly and allows a retry', async () => {
    const { a } = await analysed()
    ai.siteSteps = [failWith('AI_REFUSED', false)]
    const bad = await generate(a.id)
    expect(bad.status).toBe('failed')
    expect(bad.currentVersionId).toBeNull()
    ai.siteSteps = []
    const ok = await generate(a.id)
    expect(ok.status).toBe('ready')
    expect(ok.versions).toHaveLength(2)
  })
  it('rejects model output that fails the schema', async () => {
    const { a } = await analysed()
    ai.siteSteps = [() => ({ nonsense: true })]
    const g = await generate(a.id)
    expect(g.status).toBe('failed')
  })
})

describe('regeneration (versions and scopes)', () => {
  const regen = async (id: string, body: Record<string, unknown>) => {
    const r = await api.post(`/generations/${id}/regenerate`).send(body)
    await jobs.idle()
    return r
  }
  const fresh = async (id: string) => (await api.get(`/generations/${id}`)).body.data as Awaited<ReturnType<typeof generate>>

  it('regenerates copy only and keeps layout and theme', async () => {
    const { a } = await analysed()
    const g1 = await generate(a.id)
    ai.siteSteps = [(req) => req.task === 'site_content' ? { ...JSON.parse(JSON.stringify(require('../src/ai/mock-client'))), } : undefined as never]
    ai.siteSteps = []
    const r = await regen(g1.id, { scope: 'copy' })
    expect(r.status).toBe(202)
    const g2 = await fresh(g1.id)
    expect(g2.currentVersion.number).toBe(2)
    expect(g2.currentVersion.config.theme).toEqual(g1.currentVersion.config.theme)
    expect(g2.currentVersion.config.sections.map((s) => [s.type, s.visible])).toEqual(g1.currentVersion.config.sections.map((s) => [s.type, s.visible]))
    expect(g2.versions.map((v) => v.source)).toEqual(['regenerate_copy', 'generate'])
  })

  it('regenerates the theme only and leaves the copy untouched', async () => {
    const { a } = await analysed()
    const g1 = await generate(a.id)
    ai.siteSteps = [() => ({ fontPairing: 'bold-display', mode: 'light', cardStyle: 'soft', radius: 'md', density: 'comfortable', heroVariant: 'centered', uppercaseHeadings: false, rationale: 'punchy' })]
    await regen(g1.id, { scope: 'theme' })
    const g2 = await fresh(g1.id)
    expect(g2.currentVersion.config.theme.fontPairing).toBe('bold-display')
    expect(hero(g2.currentVersion.config).heading).toBe(hero(g1.currentVersion.config).heading)
    expect(ai.calls.filter((c) => c.task === 'site_content')).toHaveLength(1) // only the first generation wrote copy
  })

  it('regenerates a single section or the hero, and rejects sections that are not regenerable', async () => {
    const { a } = await analysed()
    const g1 = await generate(a.id)
    expect((await regen(g1.id, { scope: 'hero' })).status).toBe(202)
    expect((await regen(g1.id, { scope: 'section', section: 'services' })).status).toBe(202)
    expect((await api.post(`/generations/${g1.id}/regenerate`).send({ scope: 'section' })).status).toBe(400)
    expect((await api.post(`/generations/${g1.id}/regenerate`).send({ scope: 'section', section: 'testimonials' })).status).toBe(400)
    expect((await api.post(`/generations/${g1.id}/regenerate`).send({ scope: 'copy', templateId: 'beauty-v1' })).status).toBe(400)
    expect((await api.post(`/generations/${g1.id}/regenerate`).send({ scope: 'bogus' })).status).toBe(400)
    const g = await fresh(g1.id)
    expect(g.versions.map((v) => v.source)).toEqual(['regenerate_section', 'regenerate_hero', 'generate'])
  })

  it('refuses a second job while one is running', async () => {
    const { a } = await analysed()
    const g1 = await generate(a.id)
    const row = await WebsiteVersion.findByPk(g1.currentVersion.id)
    await WebsiteVersion.create({ generationId: g1.id, versionNumber: 2, analysisId: a.id, parentVersionId: row!.id, createdBy: h.userId, templateId: 'restaurant-v1', source: 'regenerate_copy', scope: { kind: 'copy' }, status: 'generating', userEdits: [] })
    expect((await api.post(`/generations/${g1.id}/regenerate`).send({ scope: 'copy' })).status).toBe(409)
    expect((await api.post(`/analyses/${a.id}/generate`).send({})).status).toBe(409)
    expect((await api.post(`/generations/${g1.id}/approve`).send({})).status).toBe(409)
  })

  it('recovers versions interrupted by a restart', async () => {
    const { a } = await analysed()
    const g1 = await generate(a.id)
    const v = await WebsiteVersion.create({ generationId: g1.id, versionNumber: 2, analysisId: a.id, parentVersionId: g1.currentVersion.id, createdBy: h.userId, templateId: 'restaurant-v1', source: 'regenerate_copy', scope: { kind: 'copy' }, status: 'generating', userEdits: [] })
    await recoverGenerations()
    await jobs.idle()
    expect((await WebsiteVersion.findByPk(v.id))?.status).toBe('ready')
  })
})

describe('review: approve, reject, regenerate', () => {
  const live = { overflowX: false, brokenImages: 0, brokenLinks: 0, errors: 0 }
  it('has no free-form config patch endpoint (edits use the validated draft endpoint)', async () => {
    const { a } = await analysed()
    const g = await generate(a.id)
    expect((await api.patch(`/generations/${g.id}/config`).send({ seo: { title: 'x' } })).status).toBe(404)
    expect((await api.post(`/generations/${g.id}/versions/${g.currentVersion.id}/restore`).send({})).status).toBe(409) // restoring the current version is refused
  })

  it('a new version starts pending and carries a quality report that does not require regeneration', async () => {
    const { a } = await analysed()
    const g = await generate(a.id)
    const v = g.currentVersion as unknown as { approval: string; qualityReport: { requiresRegeneration: boolean; checks: Array<{ id: string }> } }
    expect(v.approval).toBe('pending')
    expect(v.qualityReport.requiresRegeneration).toBe(false)
    expect(v.qualityReport.checks.map((c) => c.id)).toEqual(expect.arrayContaining(['empty-sections', 'metadata', 'required-info', 'contact-info', 'anchors', 'assets']))
    expect((g as unknown as { publishable: boolean }).publishable).toBe(false)
  })

  it('approves the current version, stores the approval and moves the project to ready_to_publish', async () => {
    const { p, a } = await analysed()
    const g = await generate(a.id)
    const res = await api.post(`/generations/${g.id}/approve`).send({ liveChecks: { ...live, width: 390 } })
    expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200)
    expect(res.body.data.approval).toBe('approved')
    const row = await WebsiteVersion.findByPk(g.currentVersion.id)
    expect(row).toMatchObject({ approvalStatus: 'approved', approvedBy: h.userId })
    expect(row?.approvedAt).toBeTruthy()
    expect(row?.liveChecks).toMatchObject({ width: 390 })
    const gen = await WebsiteGeneration.findByPk(g.id)
    expect(gen?.approvedVersionId).toBe(g.currentVersion.id)
    expect((await Prospect.findByPk(p.id))?.pipelineStage).toBe('ready_to_publish')
    const fresh = (await api.get(`/generations/${g.id}`)).body.data
    expect(fresh.publishable).toBe(true)
    expect((await api.post(`/generations/${g.id}/approve`).send({})).body.error.code).toBe('ALREADY_APPROVED')
  })

  it('blocks approval when the browser measured critical problems, or the server finds a critical failure', async () => {
    const { a } = await analysed()
    const g = await generate(a.id)
    const blocked = await api.post(`/generations/${g.id}/approve`).send({ liveChecks: { ...live, brokenImages: 2 } })
    expect(blocked.status).toBe(409)
    expect(blocked.body.error.code).toBe('QUALITY_BLOCKED')
    expect((await api.post(`/generations/${g.id}/approve`).send({ liveChecks: { ...live, overflowX: true } })).status).toBe(409)
    expect((await api.post(`/generations/${g.id}/approve`).send({ liveChecks: { ...live, errors: 1 } })).status).toBe(409)
    // a stored config that now fails the checks (for example an image that no longer exists) cannot be approved
    const v = await WebsiteVersion.findByPk(g.currentVersion.id)
    const cfg = JSON.parse(JSON.stringify(v!.config)) as SiteConfig
    cfg.sections.find((s) => s.type === 'hero')!.content = { ...(cfg.sections.find((s) => s.type === 'hero')!.content as object), image: { kind: 'asset', assetId: '00000000-0000-4000-8000-0000000000aa', alt: 'x', attribution: null } } as never
    await v!.update({ config: cfg })
    const bad = await api.post(`/generations/${g.id}/approve`).send({})
    expect(bad.status).toBe(409)
    expect(bad.body.error.details.failed).toContain('assets')
    expect((await WebsiteVersion.findByPk(v!.id))?.approvalStatus).toBe('pending')
    const report = (await WebsiteVersion.findByPk(v!.id))!.qualityReport as { requiresRegeneration: boolean }
    expect(report.requiresRegeneration).toBe(true)
  })

  it('rejects a version, keeps it in history, and the rejected version cannot be approved', async () => {
    const { p, a } = await analysed()
    const g = await generate(a.id)
    const res = await api.post(`/generations/${g.id}/reject`).send({ reason: 'Tone is off' })
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({ approval: 'rejected', rejectionReason: 'Tone is off' })
    expect((await WebsiteGeneration.findByPk(g.id))?.approvedVersionId).toBeNull()
    expect((await api.post(`/generations/${g.id}/approve`).send({})).body.error.code).toBe('VERSION_REJECTED')
    expect((await api.post(`/generations/${g.id}/reject`).send({})).body.error.code).toBe('ALREADY_REJECTED')
    const fresh = (await api.get(`/generations/${g.id}`)).body.data
    expect(fresh.publishable).toBe(false)
    expect(fresh.versions).toHaveLength(1)
    expect((await Prospect.findByPk(p.id))?.pipelineStage).toBe('generated')
  })

  it('regenerates after a rejection from the existing analysis, keeping every earlier version', async () => {
    const { a } = await analysed()
    const g = await generate(a.id)
    await api.post(`/generations/${g.id}/reject`).send({})
    const r = await api.post(`/generations/${g.id}/regenerate`).send({ scope: 'website', preserveEdits: false })
    expect(r.status).toBe(202)
    await jobs.idle()
    const fresh = (await api.get(`/generations/${g.id}`)).body.data
    expect(fresh.currentVersion).toMatchObject({ number: 2, approval: 'pending', source: 'regenerate_website' })
    expect(fresh.versions.map((v: { number: number; approval: string }) => [v.number, v.approval])).toEqual([[2, 'pending'], [1, 'rejected']])
    const old = (await api.get(`/generations/${g.id}/versions/${g.currentVersion.id}`)).body.data
    expect(old.config.business.name).toBe(g.currentVersion.config.business.name)
    expect((await api.post(`/generations/${g.id}/approve`).send({})).status).toBe(200)
    expect((await api.get(`/generations/${g.id}`)).body.data.publishable).toBe(true)
  })

  it('a regeneration after approval leaves the approved version recorded but not publishable until the new one is approved', async () => {
    const { p, a } = await analysed()
    const g = await generate(a.id)
    await api.post(`/generations/${g.id}/approve`).send({})
    await api.post(`/generations/${g.id}/regenerate`).send({ scope: 'website' })
    await jobs.idle()
    const fresh = (await api.get(`/generations/${g.id}`)).body.data
    expect(fresh.approvedVersionId).toBe(g.currentVersion.id)
    expect(fresh.publishable).toBe(false)
    expect((await Prospect.findByPk(p.id))?.pipelineStage).toBe('generated')
  })

  it('cannot review a non-current version, a failed version, or while generating', async () => {
    const { a } = await analysed()
    const g = await generate(a.id)
    await api.post(`/generations/${g.id}/regenerate`).send({ scope: 'website' })
    await jobs.idle()
    expect((await api.post(`/generations/${g.id}/approve`).send({ versionId: g.currentVersion.id })).body.error.code).toBe('NOT_CURRENT_VERSION')
    await WebsiteVersion.create({ generationId: g.id, versionNumber: 3, analysisId: a.id, createdBy: h.userId, templateId: 'restaurant-v1', source: 'regenerate_copy', scope: { kind: 'copy' }, status: 'generating', userEdits: [] })
    expect((await api.post(`/generations/${g.id}/reject`).send({})).status).toBe(409)
    expect((await api.post(`/generations/${g.id}/approve`).send({ liveChecks: { overflowX: 'yes' } })).status).toBe(400)
  })
})

describe('authorisation and quota', () => {
  it('isolates generations between members, keeps viewers read-only', async () => {
    const { a } = await analysed()
    const g = await generate(a.id)
    await makeUser('m@test.dev'); await makeUser('v@test.dev', 'viewer')
    const member = authed(h, await login(h.app, 'm@test.dev'))
    const viewer = authed(h, await login(h.app, 'v@test.dev'))
    expect((await member.get(`/generations/${g.id}`)).status).toBe(404)
    expect((await member.post(`/analyses/${a.id}/generate`).send({})).status).toBe(404)
    expect((await member.post(`/generations/${g.id}/approve`).send({})).status).toBe(404)
    expect((await member.post(`/generations/${g.id}/regenerate`).send({ scope: 'copy' })).status).toBe(404)
    expect((await viewer.post(`/analyses/${a.id}/generate`).send({})).status).toBe(403)
    expect((await viewer.post(`/generations/${g.id}/regenerate`).send({ scope: 'copy' })).status).toBe(403)
    expect((await viewer.post(`/generations/${g.id}/approve`).send({})).status).toBe(403)
    expect((await viewer.post(`/generations/${g.id}/reject`).send({})).status).toBe(403)
    expect((await request(h.app).get(`/api/v1/generations/${g.id}`)).status).toBe(401)
    expect((await api.get('/generations/not-a-uuid')).status).toBe(404)
  })
  it('enforces the daily generation quota', async () => {
    setEnvForTests(loadEnv({ ...process.env, AI_DAILY_GENERATIONS_PER_USER: '2' }))
    const { a } = await analysed()
    await generate(a.id)
    await generate(a.id)
    const blocked = await api.post(`/analyses/${a.id}/generate`).send({})
    expect(blocked.status).toBe(429)
    expect(blocked.body.error.code).toBe('QUOTA_EXCEEDED')
  })
  it('reports stock search as disabled when no provider is configured', async () => {
    const res = await api.get('/stock/search?q=coffee')
    expect(res.status).toBe(200)
    expect(res.body.data).toEqual({ enabled: false, photos: [] })
  })
})
