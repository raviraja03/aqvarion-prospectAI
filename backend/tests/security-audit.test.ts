import jwt from 'jsonwebtoken'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { setAiClientForTests } from '../src/ai/service'
import { loadEnv, setEnvForTests } from '../src/config/env'
import { jobs } from '../src/jobs/runner'
import { buildRouter } from '../src/modules/routes'
import { User } from '../src/models'
import { FakeAi, PNG, authed, boot, login, makeUser, okAnalysis, shutdown, truncate, waitForAnalysis, type Harness } from './helpers'

let h: Harness
let ai: FakeAi
const API = '/api/v1'
const ID = '00000000-0000-4000-8000-000000000000'

beforeAll(async () => { h = await boot() })
afterAll(async () => { await shutdown(h) })
beforeEach(async () => {
  await truncate(h.sequelize)
  for (const [e, r] of [['admin@test.dev', 'admin'], ['a@test.dev', 'member'], ['b@test.dev', 'member'], ['v@test.dev', 'viewer']] as const) await makeUser(e, r)
  ai = new FakeAi(); setAiClientForTests(ai); setEnvForTests(loadEnv())
})

interface Route { method: 'get' | 'post' | 'put' | 'patch' | 'delete'; path: string; protected: boolean }
/** Every route the API registers, read from the router itself so a new endpoint can never be forgotten. */
function routes(): Route[] {
  const out: Route[] = []
  let guarded = false
  for (const layer of (buildRouter() as unknown as { stack: Array<{ name: string; route?: { path: string; methods: Record<string, boolean>; stack: Array<{ name: string; handle: { name?: string } }> } }> }).stack) {
    if (!layer.route) { if (layer.name === 'requireAuth') guarded = true; continue }
    const needsAuth = guarded || layer.route.stack.some((s) => s.handle?.name === 'requireAuth')
    for (const m of Object.keys(layer.route.methods)) out.push({ method: m as Route['method'], path: layer.route.path, protected: needsAuth })
  }
  return out
}
const fill = (p: string) => p.replace(/:\w+/g, ID)
const call = (t: Pick<ReturnType<typeof authed>, 'get'>, r: Route) => (t as unknown as Record<string, (u: string) => request.Test>)[r.method](fill(r.path)).send({})

async function ownedSite() {
  const token = await login(h.app, 'a@test.dev'); const a$ = authed(h, token)
  const rq = request(h.app).post(`${API}/prospects`).set('Authorization', `Bearer ${token}`)
  for (const [k, v] of Object.entries({ workflow: 'instagram', sourceUrl: 'https://instagram.com/audit.cafe', category: 'Restaurant & Café', description: 'A café.' })) rq.field(k, v)
  const p = (await rq).body.data
  const up = await request(h.app).post(`${API}/prospects/${p.id}/assets`).set('Authorization', `Bearer ${token}`).field('kind', 'photo').attach('images', PNG, { filename: 'a.png', contentType: 'image/png' })
  const asset = up.body.data[0] ?? up.body.data
  ai.analysisSteps = [() => okAnalysis({ businessName: 'Audit Café' })]
  const started = await a$.post(`/prospects/${p.id}/analyze`)
  const an = await waitForAnalysis(h, token, started.body.data.analysisId)
  const gen = await a$.post(`/analyses/${an.id}/generate`).send({}); await jobs.idle()
  const g = (await a$.get(`/generations/${gen.body.data.generationId}`)).body.data
  return { a$, p, asset, an, g }
}

describe('authentication', () => {
  it('every route except login rejects a missing token with 401', async () => {
    const all = routes()
    expect(all.length).toBeGreaterThan(40)
    const open = all.filter((r) => !r.protected).map((r) => `${r.method} ${r.path}`).sort()
    expect(open).toEqual(['post /auth/login'])
    for (const r of all.filter((x) => x.protected)) {
      const res = await request(h.app)[r.method](`${API}${fill(r.path)}`).send({})
      expect(res.status, `${r.method.toUpperCase()} ${r.path}`).toBe(401)
    }
  })

  it('rejects forged, unsigned, expired and wrong-algorithm tokens', async () => {
    const real = (await User.findOne({ where: { email: 'a@test.dev' } }))!
    const secret = 'x'.repeat(40)
    const bad: Record<string, string> = {
      'wrong secret': jwt.sign({ sub: real.id, role: 'admin' }, 'y'.repeat(40)),
      'alg none': `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: real.id, role: 'admin' })).toString('base64url')}.`,
      expired: jwt.sign({ sub: real.id }, secret, { expiresIn: -10 }),
      'other algorithm': jwt.sign({ sub: real.id }, secret, { algorithm: 'HS512' }),
      garbage: 'not.a.token',
    }
    for (const [name, token] of Object.entries(bad)) expect((await authed(h, token).get('/auth/me')).status, name).toBe(401)
  })

  it('a token cannot raise its own role: the role always comes from the database', async () => {
    const member = (await User.findOne({ where: { email: 'a@test.dev' } }))!
    const t = jwt.sign({ sub: member.id, role: 'admin' }, 'x'.repeat(40), { algorithm: 'HS256' })
    expect((await authed(h, t).get('/auth/me')).body.data.role).toBe('member')
  })

  it('a disabled account loses access immediately, even with a valid token', async () => {
    const token = await login(h.app, 'b@test.dev')
    await User.update({ isActive: false }, { where: { email: 'b@test.dev' } })
    expect((await authed(h, token).get('/auth/me')).status).toBe(401)
    await expect(login(h.app, 'b@test.dev')).rejects.toThrow(/401/)
  })

  it('answers wrong password and unknown user identically (no account enumeration)', async () => {
    const wrong = await request(h.app).post(`${API}/auth/login`).send({ email: 'a@test.dev', password: 'nope' })
    const none = await request(h.app).post(`${API}/auth/login`).send({ email: 'nobody@test.dev', password: 'nope' })
    expect(wrong.status).toBe(401); expect(none.status).toBe(401)
    expect(wrong.body).toEqual(none.body)
  })

  it('never returns password hashes or secrets from any response', async () => {
    const w = await ownedSite()
    const admin = authed(h, await login(h.app, 'admin@test.dev'))
    const bodies = [
      (await request(h.app).post(`${API}/auth/login`).send({ email: 'a@test.dev', password: 'pw-123456' })).text,
      (await w.a$.get('/auth/me')).text, (await w.a$.get('/projects')).text, (await w.a$.get(`/projects/${w.p.id}`)).text,
      (await w.a$.get(`/generations/${w.g.id}`)).text, (await w.a$.get('/overview')).text, (await w.a$.get('/activity')).text,
      (await admin.get('/projects')).text, (await admin.get('/demos')).text,
    ]
    for (const b of bodies) expect(b).not.toMatch(/passwordHash|password_hash|\$2[aby]\$|JWT_SECRET|ANTHROPIC_API_KEY|sk-ant-/)
  })
})

describe('data access isolation', () => {
  it('another member gets 404 (never data, never 403 that confirms existence) on every endpoint that takes an id', async () => {
    const w = await ownedSite()
    const intruder = authed(h, await login(h.app, 'b@test.dev'))
    const gid = w.g.id as string; const vid = w.g.currentVersionId as string
    const attempts: Array<[string, string, unknown?]> = [
      ['get', `/prospects/${w.p.id}`], ['patch', `/prospects/${w.p.id}`, { description: 'x' }], ['delete', `/prospects/${w.p.id}`],
      ['get', `/prospects/${w.p.id}/analyses`], ['post', `/prospects/${w.p.id}/analyze`], ['get', `/prospects/${w.p.id}/generations`],
      ['delete', `/prospects/${w.p.id}/assets/${w.asset.id}`], ['get', `/assets/${w.asset.id}/file`],
      ['get', `/analyses/${w.an.id}`], ['get', `/analyses/${w.an.id}/scores`], ['post', `/analyses/${w.an.id}/generate`, {}],
      ['patch', `/analyses/${w.an.id}/result`, { businessName: 'Hijacked' }], ['post', `/analyses/${w.an.id}/score/override`, { businessActivity: 5, note: 'hijack attempt' }],
      ['get', `/generations/${gid}`], ['get', `/generations/${gid}/versions/${vid}`], ['get', `/generations/${gid}/original`],
      ['post', `/generations/${gid}/regenerate`, { scope: 'website' }], ['put', `/generations/${gid}/draft`, { baseVersionId: vid, config: {} }],
      ['post', `/generations/${gid}/versions/${vid}/restore`, {}], ['post', `/generations/${gid}/approve`, {}], ['post', `/generations/${gid}/reject`, {}],
      ['get', `/generations/${gid}/publish-preview`], ['post', `/generations/${gid}/publish`, {}],
      ['get', `/projects/${w.p.id}`], ['patch', `/projects/${w.p.id}`, { projectName: 'hijack' }], ['post', `/projects/${w.p.id}/duplicate`, {}], ['delete', `/projects/${w.p.id}`],
    ]
    for (const [m, url, body] of attempts) {
      const res = await (intruder as unknown as Record<string, (u: string) => request.Test>)[m](url).send(body ?? {})
      expect(res.status, `${m.toUpperCase()} ${url}`).toBe(404)
      expect(res.text, `${m} ${url} must not leak`).not.toContain('Audit Café')
    }
    // nothing the intruder tried changed the owner's data
    expect((await w.a$.get(`/prospects/${w.p.id}`)).status).toBe(200)
    expect((await w.a$.get(`/projects/${w.p.id}`)).body.data.name).not.toBe('hijack')
    expect((await w.a$.get(`/generations/${gid}`)).body.data.versions).toHaveLength(1)
  })

  it("lists only the caller's own projects, prospects, demos and activity", async () => {
    await ownedSite()
    const intruder = authed(h, await login(h.app, 'b@test.dev'))
    for (const url of ['/projects', '/prospects', '/demos']) {
      const res = await intruder.get(url)
      expect(res.status, url).toBe(200)
      expect(JSON.stringify(res.body.data), url).not.toContain('Audit')
    }
    expect(JSON.stringify((await intruder.get('/activity')).body.data)).not.toContain('Audit')
  })

  it('viewers can read but every state-changing route is refused', async () => {
    const viewer = authed(h, await login(h.app, 'v@test.dev'))
    const writes = routes().filter((r) => r.protected && ['post', 'put', 'patch', 'delete'].includes(r.method) && r.path !== '/auth/login')
    const allowedForViewers = new Set<string>() // none: even preview-style POSTs are write actions here
    for (const r of writes) {
      if (allowedForViewers.has(`${r.method} ${r.path}`)) continue
      const res = await call(viewer, r)
      expect(res.status, `${r.method.toUpperCase()} ${r.path}`).toBe(403)
    }
  })
})

describe('transport and header hardening', () => {
  it('API responses carry security headers and are JSON, never sniffable HTML', async () => {
    const res = await request(h.app).get(`${API}/auth/me`)
    expect(res.headers['x-content-type-options']).toBe('nosniff')
    expect(res.headers['x-powered-by']).toBeUndefined()
    expect(res.headers['content-type']).toMatch(/application\/json/)
    expect(res.headers['strict-transport-security']).toBeDefined()
  })

  it('only the configured origin is allowed by CORS, and credentials-style cookies are not used for auth', async () => {
    const ok = await request(h.app).options(`${API}/auth/me`).set('Origin', 'http://localhost:5173').set('Access-Control-Request-Method', 'GET')
    expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:5173')
    const evil = await request(h.app).options(`${API}/auth/me`).set('Origin', 'https://evil.example').set('Access-Control-Request-Method', 'GET')
    expect(evil.headers['access-control-allow-origin']).toBeUndefined()
    // Authentication is a Bearer header only: a cookie alone never authenticates, so cross-site form posts (CSRF) have nothing to ride on.
    expect((await request(h.app).get(`${API}/auth/me`).set('Cookie', 'token=abc; Authorization=Bearer abc')).status).toBe(401)
  })

  it('malformed JSON and oversized bodies are rejected cleanly without stack traces', async () => {
    const bad = await request(h.app).post(`${API}/auth/login`).set('Content-Type', 'application/json').send('{"email": ')
    expect(bad.status).toBe(400); expect(bad.text).not.toMatch(/at .*\.(ts|js):\d+/)
    const huge = await request(h.app).post(`${API}/auth/login`).send({ email: 'a@test.dev', password: 'x'.repeat(200_000) })
    expect(huge.status).toBe(413)
    expect(huge.text).not.toMatch(/node_modules|at .*\.(ts|js):\d+/)
  })

  it('unknown paths and methods give a JSON 404 that reveals nothing about the stack', async () => {
    const res = await authed(h, await login(h.app, 'a@test.dev')).get('/definitely/not/here')
    expect(res.status).toBe(404); expect(res.text).not.toMatch(/express|node_modules|Cannot GET/i)
  })
})

describe('input and upload validation', () => {
  it('rejects oversized, over-numerous and disguised uploads and writes nothing', async () => {
    const w = await ownedSite()
    const token = await login(h.app, 'a@test.dev')
    const post = () => request(h.app).post(`${API}/prospects/${w.p.id}/assets`).set('Authorization', `Bearer ${token}`).field('kind', 'photo')
    expect((await post().attach('images', Buffer.alloc(6 * 1024 * 1024, 1), { filename: 'big.png', contentType: 'image/png' })).status).toBe(400)
    expect((await post().attach('images', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'), { filename: 'x.png', contentType: 'image/png' })).status).toBe(400)
    expect((await post().attach('images', Buffer.from('<?php system($_GET[1]); ?>'), { filename: 'shell.php', contentType: 'image/jpeg' })).status).toBe(400)
    expect((await post().attach('images', PNG, { filename: '../../../etc/passwd.png', contentType: 'image/png' })).status).toBeLessThan(300) // a traversal filename is harmless: the stored name is generated
    const many = post(); for (let i = 0; i < 12; i++) many.attach('images', PNG, { filename: `p${i}.png`, contentType: 'image/png' })
    expect((await many).status).toBe(400)
  })

  it('SQL metacharacters in search and filters are data, not code', async () => {
    const w = await ownedSite()
    for (const q of [`' OR 1=1 --`, `"; DROP TABLE users; --`, '%', '_', '\\']) {
      const res = await w.a$.get(`/projects?q=${encodeURIComponent(q)}`)
      expect(res.status, q).toBe(200); expect(res.body.data).toHaveLength(0)
    }
    expect((await User.count())).toBe(4)
  })

  it('rejects unknown fields and wrong types on write endpoints (mass assignment)', async () => {
    const w = await ownedSite()
    expect((await w.a$.patch(`/projects/${w.p.id}`).send({ projectName: 'ok', ownerId: ID })).status).toBe(400)
    expect((await w.a$.patch(`/projects/${w.p.id}`).send({ projectName: { $ne: null } })).status).toBe(400)
    expect((await w.a$.put(`/generations/${w.g.id}/draft`).send({ baseVersionId: w.g.currentVersionId, config: {}, approval: 'approved' })).status).toBe(400)
  })

  it('rejects non-UUID ids with 404 instead of a database error', async () => {
    const a$ = authed(h, await login(h.app, 'a@test.dev'))
    for (const url of ['/projects/not-a-uuid', "/generations/1' OR '1'='1", '/analyses/..%2f..%2fetc', '/demos/%00']) expect((await a$.get(url)).status, url).toBe(404)
  })
})
