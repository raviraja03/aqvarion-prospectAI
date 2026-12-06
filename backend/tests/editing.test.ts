import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { SiteConfig } from '@prospectai/shared'
import { setAiClientForTests } from '../src/ai/service'
import { loadEnv, setEnvForTests } from '../src/config/env'
import { jobs } from '../src/jobs/runner'
import { Prospect, WebsiteVersion } from '../src/models'
import { setFetchOverridesForTests } from '../src/services/analysis-pipeline'
import { FakeAi, PNG, authed, boot, login, makeUser, okAnalysis, shutdown, startFixtureServer, truncate, waitForAnalysis, type Harness } from './helpers'

const live = { overflowX: false, brokenImages: 0, brokenLinks: 0, errors: 0 }
let h: Harness
let ai: FakeAi
let seq = 0

beforeAll(async () => { h = await boot() })
afterAll(async () => { await shutdown(h) })
beforeEach(async () => {
  await truncate(h.sequelize)
  for (const [e, r] of [['admin@test.dev', 'admin'], ['a@test.dev', 'member'], ['b@test.dev', 'member'], ['v@test.dev', 'viewer']] as const) await makeUser(e, r)
  ai = new FakeAi(); setAiClientForTests(ai); setEnvForTests(loadEnv())
})

async function site(email = 'a@test.dev') {
  const token = await login(h.app, email)
  const a$ = authed(h, token)
  seq++
  const r = request(h.app).post('/api/v1/prospects').set('Authorization', `Bearer ${token}`)
  for (const [k, v] of Object.entries({ workflow: 'instagram', sourceUrl: `https://instagram.com/edit.shop.${seq}`, category: 'Restaurant & Café', description: 'A café.' })) r.field(k, v)
  const p = (await r).body.data
  await request(h.app).post(`/api/v1/prospects/${p.id}/assets`).set('Authorization', `Bearer ${token}`).field('kind', 'photo').attach('images', PNG, { filename: 'a.png', contentType: 'image/png' })
  ai.analysisSteps = [() => okAnalysis({ businessName: 'Bean & Brew' })]
  const started = await a$.post(`/prospects/${p.id}/analyze`)
  const an = await waitForAnalysis(h, token, started.body.data.analysisId)
  const gen = await a$.post(`/analyses/${an.id}/generate`).send({}); await jobs.idle()
  const generationId = gen.body.data.generationId as string
  const get = async () => (await a$.get(`/generations/${generationId}`)).body.data
  return { a$, token, p, generationId, get }
}
const cfgOf = async (w: Awaited<ReturnType<typeof site>>) => (await w.get()).currentVersion.config as SiteConfig
const section = (c: SiteConfig, t: string) => c.sections.find((s) => s.type === t)! as SiteConfig['sections'][number] & { content: Record<string, any> }
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x))

describe('editing and autosave', () => {
  it('the first edit creates an "edit" version; further autosaves update it in place', async () => {
    const w = await site()
    const g0 = await w.get()
    const c = clone(g0.currentVersion.config as SiteConfig)
    section(c, 'hero').content.heading = 'Freshly roasted, every morning'
    const r1 = await w.a$.put(`/generations/${w.generationId}/draft`).send({ baseVersionId: g0.currentVersionId, config: c })
    expect(r1.status, JSON.stringify(r1.body).slice(0, 300)).toBe(201)
    expect(r1.body.data).toMatchObject({ source: 'edit', created: true, number: g0.currentVersion.number + 1, approval: 'pending' })
    const v1 = r1.body.data.id as string

    section(c, 'hero').content.heading = 'Freshly roasted, every single morning'
    const r2 = await w.a$.put(`/generations/${w.generationId}/draft`).send({ baseVersionId: v1, config: c })
    expect(r2.status).toBe(200)
    expect(r2.body.data).toMatchObject({ id: v1, created: false })
    const g = await w.get()
    expect(g.versions).toHaveLength(2) // the AI version and ONE edit draft, however many saves
    expect(g.currentVersionId).toBe(v1)
    expect((g.currentVersion.config as SiteConfig).sections.find((s) => s.type === 'hero')!.content).toMatchObject({ heading: 'Freshly roasted, every single morning' })
    expect(g.currentVersion.userEdits).toContain('hero.heading')
    expect(g.versions[1].source).not.toBe('edit') // the original stays untouched
    const orig = await WebsiteVersion.findByPk(g0.currentVersionId)
    expect((orig!.config as SiteConfig).sections.find((s) => s.type === 'hero')!.content).not.toMatchObject({ heading: 'Freshly roasted, every single morning' })
  })

  it('an unchanged save is a no-op', async () => {
    const w = await site(); const g = await w.get()
    const r = await w.a$.put(`/generations/${w.generationId}/draft`).send({ baseVersionId: g.currentVersionId, config: g.currentVersion.config })
    expect(r.status).toBe(200); expect(r.body.data).toMatchObject({ unchanged: true, created: false })
    expect((await w.get()).versions).toHaveLength(1)
  })

  it('edits the theme, SEO, tagline, navigation label, visibility and contact details', async () => {
    const w = await site(); const g = await w.get()
    const c = clone(g.currentVersion.config as SiteConfig)
    c.theme.mode = c.theme.mode === 'dark' ? 'light' : 'dark'; c.theme.palette.primary = '#123456'; c.theme.fontPairing = 'modern-sans'
    c.seo.title = 'Bean & Brew | Coffee'; c.business.tagline = 'Coffee, done well'
    c.contact.phone = '+44 20 7946 0958'; c.contact.email = 'hello@beanbrew.test'; c.contact.hours = ['Mon-Fri 8-5']
    const gallery = section(c, 'gallery'); gallery.visible = false; gallery.navLabel = 'Photos'
    const r = await w.a$.put(`/generations/${w.generationId}/draft`).send({ baseVersionId: g.currentVersionId, config: c })
    expect(r.status, JSON.stringify(r.body).slice(0, 300)).toBe(201)
    const saved = (await w.get()).currentVersion.config as SiteConfig
    expect(saved.theme.palette.primary).toBe('#123456'); expect(saved.contact.email).toBe('hello@beanbrew.test'); expect(section(saved, 'gallery').visible).toBe(false)
    expect(r.body.data.qualityReport).toBeTruthy()
  })

  it('rejects invalid content with field paths and keeps the last good version', async () => {
    const w = await site(); const g = await w.get(); const base = g.currentVersion.config as SiteConfig
    const bad: Array<[string, (c: SiteConfig) => void]> = [
      ['markup in text', (c) => { section(c, 'hero').content.heading = '<script>alert(1)</script>' }],
      ['empty required text', (c) => { section(c, 'hero').content.heading = '' }],
      ['too long', (c) => { section(c, 'hero').content.heading = 'x'.repeat(500) }],
      ['bad colour', (c) => { c.theme.palette.primary = 'red' }],
      ['css injection colour', (c) => { c.theme.palette.primary = '#fff;background:url(x)' }],
      ['unknown font', (c) => { (c.theme as any).fontPairing = 'comic-sans' }],
      ['bad email', (c) => { c.contact.email = 'not-an-email' }],
      ['unknown key', (c) => { (c as any).evil = 1 }],
      ['javascript: link', (c) => { section(c, 'hero').content.primaryCta.href = 'javascript:alert(1)' }],
      ['retargeted link', (c) => { section(c, 'cta').content.button.href = 'https://evil.example.com/phish' }],
      ['other template', (c) => { c.templateId = 'fitness-v1' }],
      ['removed section', (c) => { c.sections = c.sections.filter((s) => s.type !== 'gallery') }],
      ['reordered sections', (c) => { c.sections = [...c.sections].reverse() }],
      ['foreign image', (c) => { section(c, 'about').content.image = { kind: 'asset', assetId: '11111111-1111-4111-8111-111111111111', alt: 'x', attribution: null } }],
      ['testimonial invented', (c) => { const t = section(c, 'testimonials'); t.visible = true; t.content.items = [] }],
    ]
    for (const [name, mutate] of bad) {
      const c = clone(base); mutate(c)
      const r = await w.a$.put(`/generations/${w.generationId}/draft`).send({ baseVersionId: g.currentVersionId, config: c })
      expect(r.status, `${name}: ${JSON.stringify(r.body).slice(0, 200)}`).toBe(name === 'foreign image' ? 400 : 400)
    }
    const after = await w.get()
    expect(after.versions).toHaveLength(1); expect(after.currentVersionId).toBe(g.currentVersionId)
    const r = await w.a$.put(`/generations/${w.generationId}/draft`).send({ baseVersionId: g.currentVersionId, config: { nonsense: true } })
    expect(r.status).toBe(400); expect(r.body.error.details?.length ?? 0).toBeGreaterThan(0)
  })

  it('refuses a stale base version', async () => {
    const w = await site(); const g = await w.get(); const c = clone(g.currentVersion.config as SiteConfig)
    section(c, 'hero').content.heading = 'One'
    await w.a$.put(`/generations/${w.generationId}/draft`).send({ baseVersionId: g.currentVersionId, config: c })
    section(c, 'hero').content.heading = 'Two'
    const r = await w.a$.put(`/generations/${w.generationId}/draft`).send({ baseVersionId: g.currentVersionId, config: c })
    expect(r.status).toBe(409); expect(r.body.error.code).toBe('STALE_VERSION')
  })

  it('an edit must be approved again before it can be published, and the live demo is not touched until then', async () => {
    const w = await site()
    const approve = (extra = {}) => w.a$.post(`/generations/${w.generationId}/approve`).send({ liveChecks: live, ...extra })
    expect((await approve()).status).toBe(200)
    const pub1 = await w.a$.post(`/generations/${w.generationId}/publish`).send({}); expect(pub1.status).toBe(201)
    const slug = pub1.body.data.slug
    const before = (await request(h.app).get(`/${slug}`)).text

    const g = await w.get(); const c = clone(g.currentVersion.config as SiteConfig)
    section(c, 'hero').content.heading = 'Brand new headline'
    const edit = await w.a$.put(`/generations/${w.generationId}/draft`).send({ baseVersionId: g.currentVersionId, config: c })
    expect(edit.status).toBe(201) // approved + published version: a NEW version, never in place
    const g2 = await w.get()
    expect(g2.publishable).toBe(false); expect(g2.currentVersion.approval).toBe('pending')
    expect((await w.a$.post(`/generations/${w.generationId}/publish`).send({})).status).toBe(409)
    expect((await request(h.app).get(`/${slug}`)).text).toBe(before) // public demo still serves the published snapshot
    expect(before).not.toContain('Brand new headline')

    expect((await approve()).status).toBe(200)
    expect((await w.a$.post(`/generations/${w.generationId}/publish`).send({})).status).toBe(200) // same URL, updated
    expect((await request(h.app).get(`/${slug}`)).text).toContain('Brand new headline')
  })

  it('edited text counts as user-provided, so the unsupported-claims check does not block it', async () => {
    const w = await site(); const g = await w.get(); const c = clone(g.currentVersion.config as SiteConfig)
    section(c, 'hero').content.subheading = 'Voted best coffee in town since 1998'
    const r = await w.a$.put(`/generations/${w.generationId}/draft`).send({ baseVersionId: g.currentVersionId, config: c })
    expect(r.status).toBe(201)
    expect((await w.a$.post(`/generations/${w.generationId}/approve`).send({ liveChecks: live })).status).toBe(200)
  })

  it('regenerating keeps the earlier versions; edits survive other regenerations and are replaced only in the section you regenerate', async () => {
    const w = await site(); const g = await w.get(); const c = clone(g.currentVersion.config as SiteConfig)
    section(c, 'hero').content.heading = 'Edited headline'
    await w.a$.put(`/generations/${w.generationId}/draft`).send({ baseVersionId: g.currentVersionId, config: c })
    const heading = async () => ((await w.get()).currentVersion.config as SiteConfig).sections.find((s) => s.type === 'hero')!.content as { heading: string }

    expect((await w.a$.post(`/generations/${w.generationId}/regenerate`).send({ scope: 'section', section: 'about', preserveEdits: true })).status).toBe(202)
    await jobs.idle()
    expect((await heading()).heading).toBe('Edited headline') // untouched section keeps the edit

    expect((await w.a$.post(`/generations/${w.generationId}/regenerate`).send({ scope: 'hero' })).status).toBe(202)
    await jobs.idle()
    expect((await heading()).heading).not.toBe('Edited headline') // you asked for a new hero
    const g3 = await w.get()
    expect(g3.versions.map((v: { source: string }) => v.source)).toEqual(['regenerate_hero', 'regenerate_section', 'edit', 'generate'])
  })
})

describe('version management', () => {
  it('restores an earlier version as a new version without rewriting history', async () => {
    const w = await site(); const g = await w.get(); const original = g.currentVersion
    const c = clone(original.config as SiteConfig); section(c, 'hero').content.heading = 'Edited'
    await w.a$.put(`/generations/${w.generationId}/draft`).send({ baseVersionId: g.currentVersionId, config: c })
    const res = await w.a$.post(`/generations/${w.generationId}/versions/${original.id}/restore`)
    expect(res.status, JSON.stringify(res.body).slice(0, 200)).toBe(201)
    expect(res.body.data).toMatchObject({ source: 'restore', number: 3, approval: 'pending' })
    const g2 = await w.get()
    expect(g2.versions.map((v: { source: string }) => v.source)).toEqual(['restore', 'edit', 'generate'])
    expect(g2.currentVersion.config).toEqual(original.config)
    expect((await w.a$.post(`/generations/${w.generationId}/versions/${g2.currentVersionId}/restore`)).status).toBe(409)
    expect((await w.a$.post(`/generations/${w.generationId}/versions/00000000-0000-4000-8000-000000000000/restore`)).status).toBe(404)
    expect((await w.a$.post(`/generations/${w.generationId}/versions/nope/restore`)).status).toBe(404)
  })

  it('edits and restores appear in the project activity log', async () => {
    const w = await site(); const g = await w.get(); const c = clone(g.currentVersion.config as SiteConfig); section(c, 'hero').content.heading = 'Edited'
    await w.a$.put(`/generations/${w.generationId}/draft`).send({ baseVersionId: g.currentVersionId, config: c })
    await w.a$.post(`/generations/${w.generationId}/versions/${g.currentVersionId}/restore`)
    const d = (await w.a$.get(`/projects/${w.p.id}`)).body.data
    const kinds = d.activity.map((a: { kind: string }) => a.kind)
    expect(kinds).toEqual(expect.arrayContaining(['version_edited', 'version_restored']))
    expect(kinds.filter((k: string) => k === 'version_edited')).toHaveLength(1)
  })
})

describe('editing access control', () => {
  it('requires auth, blocks viewers and hides other users’ websites', async () => {
    const w = await site(); const g = await w.get(); const body = { baseVersionId: g.currentVersionId, config: g.currentVersion.config }
    expect((await request(h.app).put(`/api/v1/generations/${w.generationId}/draft`).send(body)).status).toBe(401)
    expect((await request(h.app).post(`/api/v1/generations/${w.generationId}/versions/${g.currentVersionId}/restore`)).status).toBe(401)
    expect((await request(h.app).get(`/api/v1/generations/${w.generationId}/original`)).status).toBe(401)
    const other = authed(h, await login(h.app, 'b@test.dev'))
    expect((await other.put(`/generations/${w.generationId}/draft`).send(body)).status).toBe(404)
    expect((await other.post(`/generations/${w.generationId}/versions/${g.currentVersionId}/restore`)).status).toBe(404)
    expect((await other.get(`/generations/${w.generationId}/original`)).status).toBe(404)
    const viewer = authed(h, await login(h.app, 'v@test.dev'))
    expect((await viewer.put(`/generations/${w.generationId}/draft`).send(body)).status).toBe(403)
  })
})

describe('original vs redesign data', () => {
  let fx: Awaited<ReturnType<typeof startFixtureServer>>
  beforeAll(async () => { fx = await startFixtureServer() })
  afterAll(async () => { await fx.close() })
  beforeEach(() => setFetchOverridesForTests({ allowHosts: ['127.0.0.1'] }))

  it('returns the analysed facts and measured findings of the original site, and nothing for Instagram projects', async () => {
    const adminToken = await login(h.app, 'admin@test.dev')
    const admin = authed(h, adminToken)
    const p = await Prospect.create({ ownerId: (await admin.get('/auth/me')).body.data.id, sourceType: 'website_redesign', websiteUrl: `${fx.base}/legacy`, websiteHost: '127.0.0.1:legacy', category: 'Home Services', manualDetails: {} } as never)
    ai.analysisSteps = [() => okAnalysis({ businessName: 'Old School Plumbing' })]
    const started = await admin.post(`/prospects/${p.id}/analyze`)
    const an = await waitForAnalysis(h, adminToken, started.body.data.analysisId)
    expect(an.status).toBe('completed')
    const gen = await admin.post(`/analyses/${an.id}/generate`).send({}); await jobs.idle()
    const o = (await admin.get(`/generations/${gen.body.data.generationId}/original`)).body.data
    expect(o.available).toBe(true)
    expect(o.url).toContain(fx.base)
    expect(o.facts).toMatchObject({ viewportMeta: false })
    expect(o.findings.map((f: { id: string }) => f.id)).toEqual(expect.arrayContaining(['no-viewport', 'legacy-markup']))
    expect(JSON.stringify(o)).not.toContain('<html')

    const ig = await site('admin@test.dev')
    const none = (await ig.a$.get(`/generations/${ig.generationId}/original`)).body.data
    expect(none.available).toBe(false); expect(none.reason).toMatch(/Instagram/)
  })
})
