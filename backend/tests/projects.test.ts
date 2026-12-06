import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { setAiClientForTests } from '../src/ai/service'
import { loadEnv, setEnvForTests } from '../src/config/env'
import { jobs } from '../src/jobs/runner'
import { Prospect, ProspectAsset } from '../src/models'
import { FakeAi, PNG, authed, boot, login, makeUser, okAnalysis, shutdown, truncate, waitForAnalysis, type Harness } from './helpers'

const live = { overflowX: false, brokenImages: 0, brokenLinks: 0, errors: 0 }
let h: Harness
let ai: FakeAi
let dist: string
let seq = 0

beforeAll(async () => {
  dist = fs.mkdtempSync(path.join(os.tmpdir(), 'prospectai-dist-'))
  fs.mkdirSync(path.join(dist, 'assets'))
  fs.writeFileSync(path.join(dist, 'demo.html'), '<!doctype html><html><head></head><body><div id="demo"></div></body></html>')
  h = await boot({ DEMO_DIST_DIR: dist, PUBLIC_DEMO_BASE_URL: 'https://demo.example.test' })
})
afterAll(async () => { await shutdown(h); fs.rmSync(dist, { recursive: true, force: true }) })
beforeEach(async () => {
  await truncate(h.sequelize)
  await makeUser('admin@test.dev', 'admin')
  await makeUser('a@test.dev', 'member')
  await makeUser('b@test.dev', 'member')
  await makeUser('v@test.dev', 'viewer')
  ai = new FakeAi(); setAiClientForTests(ai); setEnvForTests(loadEnv())
})

const as = async (email: string) => authed(h, await login(h.app, email))

async function newProject(a$: ReturnType<typeof authed>, token: string, over: Record<string, string> = {}) {
  const r = request(h.app).post('/api/v1/prospects').set('Authorization', `Bearer ${token}`)
  seq++
  for (const [k, v] of Object.entries({ workflow: 'instagram', sourceUrl: `https://instagram.com/proj.number.${seq}`, category: 'Restaurant & Café', description: 'A café.', ...over })) r.field(k, v)
  const res = await r
  expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(201)
  return res.body.data as { id: string }
}

/** project -> photo -> analysis -> generation -> optionally approve / publish */
async function build(email: string, opts: { name?: string; stage?: 'created' | 'analyzed' | 'generated' | 'approved' | 'published'; over?: Record<string, string> } = {}) {
  const token = await login(h.app, email)
  const a$ = authed(h, token)
  const stage = opts.stage ?? 'approved'
  const p = await newProject(a$, token, opts.over)
  if (opts.name) await a$.patch(`/projects/${p.id}`).send({ businessName: opts.name })
  const out: { id: string; a$: typeof a$; token: string; analysisId?: string; generationId?: string; slug?: string; demoId?: string } = { id: p.id, a$, token }
  if (stage === 'created') return out
  await request(h.app).post(`/api/v1/prospects/${p.id}/assets`).set('Authorization', `Bearer ${token}`).field('kind', 'photo').attach('images', PNG, { filename: 'a.png', contentType: 'image/png' })
  ai.analysisSteps = [() => okAnalysis({ businessName: opts.name ?? 'Bean & Brew' })]
  const started = await a$.post(`/prospects/${p.id}/analyze`)
  const analysis = await waitForAnalysis(h, token, started.body.data.analysisId)
  expect(analysis.status).toBe('completed')
  out.analysisId = analysis.id
  if (stage === 'analyzed') return out
  const gen = await a$.post(`/analyses/${analysis.id}/generate`).send({})
  await jobs.idle()
  out.generationId = gen.body.data.generationId
  if (stage === 'generated') return out
  expect((await a$.post(`/generations/${out.generationId}/approve`).send({ liveChecks: live })).status).toBe(200)
  if (stage === 'approved') return out
  const pub = await a$.post(`/generations/${out.generationId}/publish`).send({})
  expect(pub.status, JSON.stringify(pub.body).slice(0, 300)).toBe(201)
  out.slug = pub.body.data.slug; out.demoId = pub.body.data.id
  return out
}

describe('project list', () => {
  it('shows every field the list needs, derived from real records', async () => {
    const w = await build('a@test.dev', { name: 'Bean & Brew', stage: 'published' })
    const res = await w.a$.get('/projects')
    expect(res.status).toBe(200)
    expect(res.body.meta).toEqual({ page: 1, pageSize: 10, total: 1 })
    const p = res.body.data[0]
    expect(p).toMatchObject({
      id: w.id, name: 'Bean & Brew website', businessName: 'Bean & Brew', category: 'Restaurant & Café', generationMode: 'instagram',
      status: 'published', generationStatus: 'ready', reviewStatus: 'approved', publishingStatus: 'live', versionCount: 1, currentVersionNumber: 1,
      can: { preview: true, regenerate: true, generate: false, publish: true },
    })
    expect(p.demo.slug).toBe(w.slug)
    expect(new Date(p.lastModifiedAt).getTime()).toBeGreaterThanOrEqual(new Date(p.createdAt).getTime())
  })

  it('derives the project status through the whole lifecycle', async () => {
    const stages = ['created', 'analyzed', 'generated', 'approved', 'published'] as const
    const expected = { created: 'draft', analyzed: 'analyzed', generated: 'in_review', approved: 'approved', published: 'published' }
    for (const stage of stages) {
      await truncate(h.sequelize)
      for (const [e, r] of [['admin@test.dev', 'admin'], ['a@test.dev', 'member']] as const) await makeUser(e, r)
      const w = await build('a@test.dev', { stage })
      const list = await w.a$.get('/projects')
      expect(list.body.data[0].status, stage).toBe(expected[stage])
    }
  })

  it('reports analyzing, rejected, unpublished and expired states', async () => {
    const w = await build('a@test.dev', { stage: 'generated' })
    expect((await w.a$.get('/projects')).body.data[0].status).toBe('in_review')
    await w.a$.post(`/generations/${w.generationId}/reject`).send({ reason: 'not good' })
    expect((await w.a$.get('/projects')).body.data[0]).toMatchObject({ status: 'rejected', reviewStatus: 'rejected' })

    const p = await build('a@test.dev', { stage: 'published' })
    await p.a$.post(`/demos/${p.demoId}/unpublish`)
    expect((await p.a$.get('/projects?publishing=unpublished')).body.meta.total).toBe(1)
    await p.a$.post(`/demos/${p.demoId}/republish`).send({})
    await h.sequelize.query(`UPDATE published_demos SET expires_at = now() - interval '1 hour' WHERE id = :id`, { replacements: { id: p.demoId } })
    const exp = (await p.a$.get('/projects?publishing=expired')).body.data
    expect(exp).toHaveLength(1)
    expect(exp[0].status).not.toBe('published')
  })

  it('searches by business name, ignoring case and treating LIKE wildcards literally', async () => {
    const a$ = await as('a@test.dev')
    const tok = await login(h.app, 'a@test.dev')
    for (const n of ['Urban Café', 'Royal Travels', '50% Off Pizza']) { const p = await newProject(a$, tok); await a$.patch(`/projects/${p.id}`).send({ businessName: n }) }
    const names = async (qs: string) => (await a$.get(`/projects?${qs}`)).body.data.map((p: { businessName: string }) => p.businessName).sort()
    expect(await names('q=urban')).toEqual(['Urban Café'])
    expect(await names('q=TRAV')).toEqual(['Royal Travels'])
    expect(await names('q=50%25')).toEqual(['50% Off Pizza'])
    expect(await names('q=%25')).toEqual(['50% Off Pizza'])
    expect(await names('q=_')).toEqual([])
    expect(await names('q=nothing-matches')).toEqual([])
    expect(await names("q=';DROP TABLE prospects;--")).toEqual([])
    expect((await a$.get('/projects')).body.meta.total).toBe(3)
  })

  it('filters by category, generation mode, status and publishing status, and combines them', async () => {
    const a = await build('a@test.dev', { stage: 'published', over: { category: 'Restaurant & Café' } })
    const tok = a.token
    const b = await newProject(a.a$, tok, { workflow: 'website_redesign', sourceUrl: 'https://old-site.example.com', category: 'Travel Agency' })
    const q = async (qs: string) => (await a.a$.get(`/projects?${qs}`)).body.data.map((p: { id: string }) => p.id)
    expect(await q(`category=${encodeURIComponent('Travel Agency')}`)).toEqual([b.id])
    expect(await q(`category=${encodeURIComponent('travel agency')}`)).toEqual([b.id])
    expect(await q('mode=instagram')).toEqual([a.id])
    expect(await q('mode=website_redesign')).toEqual([b.id])
    expect(await q('status=published')).toEqual([a.id])
    expect(await q('status=draft')).toEqual([b.id])
    expect(await q('publishing=live')).toEqual([a.id])
    expect(await q('publishing=not_published')).toEqual([b.id])
    expect(await q('mode=instagram&status=draft')).toEqual([])
    expect(await q('mode=instagram&publishing=live&status=published')).toEqual([a.id])
  })

  it('sorts newest and oldest and pages without losing or repeating rows', async () => {
    const a$ = await as('a@test.dev'); const tok = await login(h.app, 'a@test.dev')
    const ids: string[] = []
    for (let i = 0; i < 5; i++) { ids.push((await newProject(a$, tok)).id); await new Promise((r) => setTimeout(r, 15)) }
    const order = async (qs: string) => (await a$.get(`/projects?${qs}`)).body.data.map((p: { id: string }) => p.id)
    expect(await order('sort=newest')).toEqual([...ids].reverse())
    expect(await order('sort=oldest')).toEqual(ids)
    const p1 = await a$.get('/projects?sort=oldest&pageSize=2&page=1'); const p2 = await a$.get('/projects?sort=oldest&pageSize=2&page=2'); const p3 = await a$.get('/projects?sort=oldest&pageSize=2&page=3')
    expect([...p1.body.data, ...p2.body.data, ...p3.body.data].map((p: { id: string }) => p.id)).toEqual(ids)
    expect(p1.body.meta.total).toBe(5)
    const beyond = await a$.get('/projects?pageSize=2&page=9')
    expect(beyond.body.data).toEqual([]); expect(beyond.body.meta.total).toBe(5)
    // an old project touched recently floats to the top of "recently modified"
    await a$.patch(`/projects/${ids[0]}`).send({ projectName: 'Touched' })
    expect((await order('sort=modified'))[0]).toBe(ids[0])
  })

  it('rejects invalid query values', async () => {
    const a$ = await as('a@test.dev')
    for (const qs of ['status=bogus', 'publishing=bogus', 'mode=bogus', 'sort=random', 'page=0', 'pageSize=1000']) expect((await a$.get(`/projects?${qs}`)).status, qs).toBe(400)
  })
})

describe('project details', () => {
  it('returns analysis, website configuration, history, versions, published URL, expiry and activity', async () => {
    const w = await build('a@test.dev', { name: 'Bean & Brew', stage: 'published' })
    await w.a$.post(`/generations/${w.generationId}/regenerate`).send({ scope: 'copy' })
    await jobs.idle()
    const res = await w.a$.get(`/projects/${w.id}`)
    expect(res.status).toBe(200)
    const d = res.body.data
    expect(d.project).toMatchObject({ id: w.id, businessName: 'Bean & Brew', status: 'published' })
    expect(d.analysis.result.businessName).toBe('Bean & Brew')
    expect(d.analysis.score.total).toBeGreaterThan(0)
    expect(d.analyses).toHaveLength(1)
    expect(d.prospect.assets).toHaveLength(1)
    expect(d.website.config.business.name).toBeTruthy()
    expect(d.website.versions.map((v: { number: number }) => v.number)).toEqual([2, 1])
    expect(d.website.versions[0]).toMatchObject({ number: 2, isCurrent: true, source: 'regenerate_copy' })
    expect(d.website.versions[1]).toMatchObject({ number: 1, isCurrent: false, isApproved: true, isPublished: true })
    expect(d.demo).toMatchObject({ slug: w.slug, url: `https://demo.example.test/${w.slug}`, effectiveStatus: 'active', versionNumber: 1 })
    expect(new Date(d.demo.expiresAt).getTime()).toBeGreaterThan(Date.now())
    const kinds = d.activity.map((a: { kind: string }) => a.kind)
    for (const k of ['project_created', 'analysis_started', 'analysis_completed', 'generation_started', 'generation_completed', 'version_approved', 'demo_published', 'generation_regenerated']) expect(kinds, k).toContain(k)
    expect(d.activity[0].at >= d.activity[d.activity.length - 1].at).toBe(true)
    expect(d.activity.find((a: { kind: string }) => a.kind === 'demo_published').by).toBeTruthy()
  })

  it('works for a project that has no analysis or website yet', async () => {
    const w = await build('a@test.dev', { stage: 'created' })
    const d = (await w.a$.get(`/projects/${w.id}`)).body.data
    expect(d.analysis).toBeNull(); expect(d.website).toBeNull(); expect(d.demo).toBeNull()
    expect(d.project.status).toBe('draft')
    expect(d.activity.map((a: { kind: string }) => a.kind)).toEqual(['project_created'])
  })

  it('records failures in the history', async () => {
    const a$ = await as('a@test.dev'); const tok = await login(h.app, 'a@test.dev')
    const p = await newProject(a$, tok)
    ai.analysisSteps = [() => { throw new Error('boom') }]
    const started = await a$.post(`/prospects/${p.id}/analyze`)
    await waitForAnalysis(h, tok, started.body.data.analysisId)
    const d = (await a$.get(`/projects/${p.id}`)).body.data
    expect(d.project.status).toBe('analysis_failed')
    expect(d.activity.map((a: { kind: string }) => a.kind)).toContain('analysis_failed')
  })

  it('404s for unknown or malformed ids', async () => {
    const a$ = await as('a@test.dev')
    for (const id of ['00000000-0000-4000-8000-000000000000', 'nope', '1; drop table']) expect((await a$.get(`/projects/${encodeURIComponent(id)}`)).status, id).toBe(404)
  })
})

describe('update, duplicate and delete', () => {
  it('renames a project and logs it', async () => {
    const w = await build('a@test.dev', { stage: 'created' })
    const res = await w.a$.patch(`/projects/${w.id}`).send({ projectName: 'Spring launch', businessName: 'Cafe Uno', category: 'Retail' })
    expect(res.status).toBe(200)
    const d = (await w.a$.get(`/projects/${w.id}`)).body.data
    expect(d.project).toMatchObject({ name: 'Spring launch', businessName: 'Cafe Uno', category: 'Retail' })
    expect(d.activity[0].kind).toBe('project_updated')
    expect((await w.a$.patch(`/projects/${w.id}`).send({ projectName: '' })).status).toBe(400)
    expect((await w.a$.patch(`/projects/${w.id}`).send({ ownerId: 'x' })).status).toBe(400)
  })

  it('duplicates details, images and the finished analysis, but not the website or demo', async () => {
    const w = await build('a@test.dev', { name: 'Bean & Brew', stage: 'published' })
    const res = await w.a$.post(`/projects/${w.id}/duplicate`).send({})
    expect(res.status).toBe(201)
    const copyId = res.body.data.id as string
    expect(copyId).not.toBe(w.id)
    const copy = (await w.a$.get(`/projects/${copyId}`)).body.data
    expect(copy.project).toMatchObject({ name: 'Bean & Brew website (copy)', businessName: 'Bean & Brew', status: 'analyzed', publishingStatus: 'not_published', duplicatedFromId: w.id })
    expect(copy.analysis.result.businessName).toBe('Bean & Brew')
    expect(copy.analysis.score.total).toBeGreaterThan(0)
    expect(copy.website).toBeNull(); expect(copy.demo).toBeNull()
    expect(copy.activity[0]).toMatchObject({ kind: 'project_duplicated' })
    const orig = (await w.a$.get(`/projects/${w.id}`)).body.data
    expect(orig.activity.map((a: { kind: string }) => a.kind)).toContain('project_duplicated')
    expect(orig.demo.slug).toBe(w.slug) // the original is untouched

    // images are copied as separate files: deleting the copy leaves the original's image readable
    const [oa] = await ProspectAsset.findAll({ where: { prospectId: w.id } }); const [ca] = await ProspectAsset.findAll({ where: { prospectId: copyId } })
    expect(ca.storageKey).not.toBe(oa.storageKey)
    await w.a$.delete(`/projects/${copyId}`)
    expect((await request(h.app).get(`/api/v1/assets/${oa.id}/file`).set('Authorization', `Bearer ${w.token}`)).status).toBe(200)

    // the copy can generate its own website without another AI analysis
    const again = (await w.a$.post(`/projects/${w.id}/duplicate`).send({ name: 'Second try' })).body.data.id
    const copy2 = (await w.a$.get(`/projects/${again}`)).body.data
    expect(copy2.project.name).toBe('Second try')
    const gen = await w.a$.post(`/analyses/${copy2.analysis.id}/generate`).send({}); await jobs.idle()
    expect(gen.status).toBe(202)
    expect((await w.a$.get(`/projects/${again}`)).body.data.project.status).toBe('in_review')
  })

  it('may be duplicated repeatedly even though the source handle must stay unique for originals', async () => {
    const w = await build('a@test.dev', { stage: 'created' })
    expect((await w.a$.post(`/projects/${w.id}/duplicate`).send({})).status).toBe(201)
    expect((await w.a$.post(`/projects/${w.id}/duplicate`).send({})).status).toBe(201)
    const dup = await request(h.app).post('/api/v1/prospects').set('Authorization', `Bearer ${w.token}`).field('workflow', 'instagram').field('sourceUrl', (await Prospect.findByPk(w.id))!.instagramUrl!).field('category', 'Retail')
    expect(dup.status).toBe(409) // the duplicate guard still applies to new originals
    expect((await w.a$.get('/projects')).body.meta.total).toBe(3)
  })

  it('rejects unknown duplicate options', async () => {
    const w = await build('a@test.dev', { stage: 'created' })
    expect((await w.a$.post(`/projects/${w.id}/duplicate`).send({ ownerId: 'x' })).status).toBe(400)
  })

  it('deleting a project removes it from the list, takes its demo offline and keeps the URL from being reused', async () => {
    const w = await build('a@test.dev', { stage: 'published' })
    expect((await request(h.app).get(`/${w.slug}`)).status).toBe(200)
    expect((await w.a$.delete(`/projects/${w.id}`)).status).toBe(204)
    expect((await w.a$.get('/projects')).body.meta.total).toBe(0)
    expect((await w.a$.get(`/projects/${w.id}`)).status).toBe(404)
    expect((await request(h.app).get(`/${w.slug}`)).status).toBe(410)
    expect((await w.a$.delete(`/projects/${w.id}`)).status).toBe(404)
  })
})

describe('persistence', () => {
  it('everything survives logging out and back in, and a fresh server session', async () => {
    const w = await build('a@test.dev', { name: 'Bean & Brew', stage: 'published' })
    const before = (await w.a$.get(`/projects/${w.id}`)).body.data
    // "log out" = drop the token; "log in" = a brand new token for the same account
    const again = authed(h, await login(h.app, 'a@test.dev'))
    expect(again).not.toBe(w.a$)
    const list = await again.get('/projects')
    expect(list.body.data.map((p: { id: string }) => p.id)).toEqual([w.id])
    const after = (await again.get(`/projects/${w.id}`)).body.data
    expect(after.website.versions).toEqual(before.website.versions)
    expect(after.demo.slug).toBe(w.slug)
    expect(after.analysis.result).toEqual(before.analysis.result)
    expect((await request(h.app).get(`/${w.slug}`)).status).toBe(200) // previously published demo still reachable
    // the user can keep working: regenerate from the reopened project
    const re = await again.post(`/generations/${after.website.id}/regenerate`).send({ scope: 'hero' }); await jobs.idle()
    expect(re.status).toBe(202)
    expect((await again.get(`/projects/${w.id}`)).body.data.website.versions).toHaveLength(2)
  })

  it('records are stored in the database, not in memory', async () => {
    const w = await build('a@test.dev', { stage: 'generated' })
    const [[row]] = await h.sequelize.query(`SELECT (SELECT count(*) FROM prospects) AS p, (SELECT count(*) FROM website_versions) AS v, (SELECT count(*) FROM project_activity WHERE prospect_id = '${w.id}') AS a`) as [Array<{ p: string; v: string; a: string }>, unknown]
    expect(Number(row.p)).toBe(1); expect(Number(row.v)).toBe(1); expect(Number(row.a)).toBeGreaterThan(3)
  })
})

describe('access control', () => {
  it('requires authentication', async () => {
    for (const [m, u] of [['get', '/projects'], ['get', '/projects/x'], ['post', '/projects/x/duplicate'], ['patch', '/projects/x'], ['delete', '/projects/x']] as const) {
      expect((await request(h.app)[m](`/api/v1${u}`)).status, `${m} ${u}`).toBe(401)
    }
  })

  it("members only see and change their own projects; others get 404", async () => {
    const mine = await build('a@test.dev', { stage: 'published' })
    const other = await as('b@test.dev')
    expect((await other.get('/projects')).body.meta.total).toBe(0)
    expect((await other.get(`/projects/${mine.id}`)).status).toBe(404)
    expect((await other.patch(`/projects/${mine.id}`).send({ projectName: 'x' })).status).toBe(404)
    expect((await other.post(`/projects/${mine.id}/duplicate`).send({})).status).toBe(404)
    expect((await other.delete(`/projects/${mine.id}`)).status).toBe(404)
    expect((await other.get('/projects?q=Bean')).body.meta.total).toBe(0)
    expect((await other.get(`/projects?status=published&publishing=live`)).body.data).toEqual([])
    expect((await mine.a$.get(`/projects/${mine.id}`)).status).toBe(200) // and nothing changed
    expect(await Prospect.count()).toBe(1)
  })

  it('admins see every project', async () => {
    const x = await build('a@test.dev', { stage: 'created' })
    const y = await build('b@test.dev', { stage: 'created' })
    const admin = await as('admin@test.dev')
    expect((await admin.get('/projects')).body.data.map((p: { id: string }) => p.id).sort()).toEqual([x.id, y.id].sort())
    expect((await admin.get(`/projects/${x.id}`)).status).toBe(200)
  })

  it('viewers can read their projects but cannot change anything', async () => {
    const v = await makeUser('own-v@test.dev', 'viewer')
    await Prospect.create({ ownerId: v.id, sourceType: 'instagram', businessName: 'V Co', instagramHandle: 'vco', instagramUrl: 'https://instagram.com/vco', category: 'Retail' })
    const a$ = await as('own-v@test.dev')
    const list = await a$.get('/projects'); expect(list.body.meta.total).toBe(1)
    const id = list.body.data[0].id
    expect((await a$.get(`/projects/${id}`)).status).toBe(200)
    expect((await a$.post(`/projects/${id}/duplicate`).send({})).status).toBe(403)
    expect((await a$.patch(`/projects/${id}`).send({ projectName: 'x' })).status).toBe(403)
    expect((await a$.delete(`/projects/${id}`)).status).toBe(403)
  })

  it("never lets one user's duplicate land in another account", async () => {
    const mine = await build('a@test.dev', { stage: 'analyzed' })
    const copy = (await mine.a$.post(`/projects/${mine.id}/duplicate`).send({})).body.data.id
    expect((await Prospect.findByPk(copy))!.ownerId).toBe((await Prospect.findByPk(mine.id))!.ownerId)
    expect((await (await as('b@test.dev')).get(`/projects/${copy}`)).status).toBe(404)
  })
})
