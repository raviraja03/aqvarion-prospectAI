import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { SiteConfigSchema, assetIdsOf, type SiteConfig } from '@prospectai/shared'
import { setAiClientForTests } from '../src/ai/service'
import { createApp } from '../src/app'
import { loadEnv, setEnvForTests } from '../src/config/env'
import { jobs } from '../src/jobs/runner'
import { Prospect, ProspectAsset, PublishedDemo, PublishedDemoImage, WebsiteVersion } from '../src/models'
import { sweepExpiredDemos } from '../src/services/demo-expiry'
import { resetTemplateCacheForTests, safeJson } from '../src/services/demo-shell'
import { SLUG_RE, isValidSlug, slugCandidates, slugify } from '../src/services/demo-slug'
import { FakeAi, PNG, authed, boot, login, makeUser, okAnalysis, shutdown, truncate, waitForAnalysis, type Harness } from './helpers'

const BASE = 'https://demo.example.test'
const DAY = 86_400_000
const live = { overflowX: false, brokenImages: 0, brokenLinks: 0, errors: 0 }

let h: Harness
let api: ReturnType<typeof authed>
let ai: FakeAi
let dist: string

beforeAll(async () => {
  dist = fs.mkdtempSync(path.join(os.tmpdir(), 'prospectai-dist-'))
  fs.mkdirSync(path.join(dist, 'assets'))
  fs.writeFileSync(path.join(dist, 'assets', 'demo-test.js'), 'console.log("demo")')
  fs.writeFileSync(path.join(dist, 'demo.html'), '<!doctype html><html lang="en"><head><meta charset="UTF-8" /><script type="module" crossorigin src="/assets/demo-test.js"></script></head><body><div id="demo"></div></body></html>')
  h = await boot({ DEMO_DIST_DIR: dist, PUBLIC_DEMO_BASE_URL: BASE })
})
afterAll(async () => { await shutdown(h); fs.rmSync(dist, { recursive: true, force: true }) })
beforeEach(async () => {
  await truncate(h.sequelize)
  const admin = await makeUser('admin@test.dev', 'admin')
  h.token = await login(h.app, 'admin@test.dev'); h.userId = admin.id
  api = authed(h, h.token)
  ai = new FakeAi()
  setAiClientForTests(ai)
  setEnvForTests(loadEnv())
  resetTemplateCacheForTests()
})

let seq = 0
const create = (token = h.token, over: Record<string, string> = {}) => {
  const r = request(h.app).post('/api/v1/prospects').set('Authorization', `Bearer ${token}`)
  seq++
  for (const [k, v] of Object.entries({ workflow: 'instagram', sourceUrl: `https://instagram.com/shop.number.${seq}`, category: 'Restaurant & Café', description: 'A neighbourhood café serving specialty coffee.', ...over })) r.field(k, v)
  return r
}
const upload = (token: string, pid: string) => request(h.app).post(`/api/v1/prospects/${pid}/assets`).set('Authorization', `Bearer ${token}`).field('kind', 'photo').attach('images', PNG, { filename: 'a.png', contentType: 'image/png' })

/** Prospect -> analysis -> generated website (with one uploaded photo) -> optionally approved. */
async function website(opts: { name?: string; approve?: boolean; token?: string; photo?: boolean } = {}) {
  const token = opts.token ?? h.token
  const a$ = authed(h, token)
  ai.analysisSteps = [() => okAnalysis({ businessName: opts.name ?? 'Bean & Brew' })]
  const p = (await create(token)).body.data
  if (opts.photo !== false) expect((await upload(token, p.id)).status).toBe(201)
  const started = await a$.post(`/prospects/${p.id}/analyze`)
  const analysis = await waitForAnalysis(h, token, started.body.data.analysisId)
  expect(analysis.status).toBe('completed')
  const gen = await a$.post(`/analyses/${analysis.id}/generate`).send({})
  expect(gen.status).toBe(202)
  await jobs.idle()
  const generationId = gen.body.data.generationId as string
  if (opts.approve !== false) {
    const ok = await a$.post(`/generations/${generationId}/approve`).send({ liveChecks: live })
    expect(ok.status, JSON.stringify(ok.body).slice(0, 300)).toBe(200)
  }
  return { p, generationId, api: a$, token }
}
const publish = async (generationId: string, body: Record<string, unknown> = {}, a$ = api) => a$.post(`/generations/${generationId}/publish`).send(body)
async function published(opts: Parameters<typeof website>[0] = {}, body: Record<string, unknown> = {}) {
  const w = await website(opts)
  const res = await publish(w.generationId, body, w.api)
  expect(res.status, JSON.stringify(res.body).slice(0, 400)).toBe(201)
  return { ...w, demo: res.body.data as { id: string; slug: string; url: string; status: string; expiresAt: string; versionNumber: number; publishCount: number } }
}
const get = (p: string) => request(h.app).get(p)
const dataBlock = (html: string) => {
  const m = /<script type="application\/json" id="demo-data">([\s\S]*?)<\/script>/.exec(html)
  return m ? (JSON.parse(m[1]) as { config: SiteConfig; images: Record<string, string>; demo: { slug: string; url: string; expiresAt: string } }) : null
}

describe('slugs', () => {
  it('slugify produces valid, readable slugs', () => {
    expect(slugify('Urban Café')).toBe('urban-cafe')
    expect(slugify('Bean & Brew')).toBe('bean-and-brew')
    expect(slugify('  --Royal   Travels!!  ')).toBe('royal-travels')
    expect(slugify('日本語')).toBe('demo')
    expect(slugify('A')).toBe('a-demo')
    for (const n of ['Urban Café', 'x', '!!!', 'A'.repeat(200), 'a b c d e f g h i j k l m n o p q r s t u v w x y z']) expect(SLUG_RE.test(slugify(n)), n).toBe(true)
  })
  it('validates slugs strictly and rejects traversal and reserved names', () => {
    for (const ok of ['urban-cafe', 'abc', 'a1b', 'royal-travels-2k9x']) expect(isValidSlug(ok), ok).toBe(true)
    for (const bad of ['', 'ab', 'Upper', 'a_b', '-ab', 'ab-', 'a--b', 'a.b', '../etc', 'a/b', 'a%2fb', 'a b', 'x'.repeat(61), 'api', 'assets', 'health', 'admin', '<script>']) expect(isValidSlug(bad), bad).toBe(false)
  })
  it('candidates start with the plain name, then add random suffixes', () => {
    const c = [...slugCandidates('Urban Café')]
    expect(c[0]).toBe('urban-cafe')
    expect(c.slice(1).every((s) => /^urban-cafe-[a-z0-9]{4,6}$/.test(s) && SLUG_RE.test(s))).toBe(true)
  })
  it('safeJson cannot break out of a script element', () => {
    const s = safeJson({ a: '</script><script>alert(1)</script>', b: '<!--', c: 'a' + String.fromCharCode(0x2028) + 'b', d: '&' })
    expect(s).not.toMatch(new RegExp('[<>&' + String.fromCharCode(0x2028) + ']'))
    expect(JSON.parse(s)).toMatchObject({ a: '</script><script>alert(1)</script>', d: '&' })
  })
})

describe('publishing workflow', () => {
  it('refuses to publish a website that is not approved', async () => {
    const w = await website({ approve: false })
    const res = await publish(w.generationId, {}, w.api)
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('NOT_APPROVED')
    expect((await w.api.get(`/generations/${w.generationId}/publish-preview`)).status).toBe(409)
    expect(await PublishedDemo.count()).toBe(0)
  })

  it('previews the publication without publishing anything', async () => {
    const w = await website()
    const res = await w.api.get(`/generations/${w.generationId}/publish-preview`)
    expect(res.status).toBe(200)
    const d = res.body.data
    expect(d.canPublish).toBe(true)
    expect(d.checks.map((c: { id: string }) => c.id)).toEqual(['approved', 'schema', 'required', 'sanitized', 'quality', 'images', 'size'])
    expect(d.checks.every((c: { status: string }) => c.status !== 'fail')).toBe(true)
    expect(d.slug).toBe('bean-and-brew')
    expect(d.url).toBe(`${BASE}/bean-and-brew`)
    expect(d.expiry).toEqual({ defaultDays: 14, maxDays: 90 })
    expect(d.image.count).toBeGreaterThan(0)
    expect(await PublishedDemo.count()).toBe(0)
  })

  it('publishes: unique slug, URL, 14-day expiry, deployment info, optimised images, project stage', async () => {
    const { p, generationId, demo } = await published()
    expect(demo.slug).toBe('bean-and-brew')
    expect(demo.url).toBe(`${BASE}/bean-and-brew`)
    expect(demo.status).toBe('active')
    expect(demo.versionNumber).toBe(1)
    const days = (new Date(demo.expiresAt).getTime() - Date.now()) / DAY
    expect(days).toBeGreaterThan(13.99)
    expect(days).toBeLessThanOrEqual(14)

    const row = (await PublishedDemo.findByPk(demo.id))!
    expect(row).toMatchObject({ prospectId: p.id, generationId, status: 'active', publishedBy: h.userId, publishCount: 1, businessName: 'Bean & Brew' })
    expect(row.configHash).toMatch(/^[0-9a-f]{64}$/)
    expect(SiteConfigSchema.safeParse(row.config).success).toBe(true)
    expect(row.deployment).toMatchObject({ configHash: row.configHash, imageCount: 1, baseUrl: BASE, templateId: 'restaurant-v1' })
    expect(row.deployment.checks?.every((c) => c.status !== 'fail')).toBe(true)

    const imgs = await PublishedDemoImage.findAll({ where: { demoId: demo.id } })
    expect(imgs).toHaveLength(1)
    expect(imgs[0].mime).toBe('image/webp')
    expect(imgs[0].data.subarray(0, 4).toString('ascii')).toBe('RIFF')
    expect((await Prospect.findByPk(p.id))?.pipelineStage).toBe('published')
    expect((await api.get(`/generations/${generationId}`)).body.data.demo).toMatchObject({ slug: 'bean-and-brew', status: 'active' })
    expect((await api.get('/overview')).body.data.publishedDemos).toBe(1)
  })

  it('honours a configurable expiry and rejects out-of-range values', async () => {
    const w = await website()
    for (const bad of [0, -1, 91, 1.5, '7']) expect((await publish(w.generationId, { expiresInDays: bad })).status, String(bad)).toBe(400)
    expect((await publish(w.generationId, { expiresInDays: 7, extra: 1 })).status).toBe(400)
    const ok = await publish(w.generationId, { expiresInDays: 30 })
    expect(ok.status).toBe(201)
    expect(Math.round((new Date(ok.body.data.expiresAt).getTime() - Date.now()) / DAY)).toBe(30)
  })

  it('publishing again refreshes the same demo (same slug and URL) instead of creating another', async () => {
    const { generationId, demo } = await published()
    const again = await publish(generationId, { expiresInDays: 3 })
    expect(again.status).toBe(200)
    expect(again.body.data.slug).toBe(demo.slug)
    expect(again.body.data.publishCount).toBe(2)
    expect(await PublishedDemo.count()).toBe(1)
    expect(await PublishedDemoImage.count()).toBe(1)
  })

  it('two simultaneous publishes of one website produce one demo', async () => {
    const w = await website()
    const [a, b] = await Promise.all([publish(w.generationId), publish(w.generationId)])
    expect([a.status, b.status].sort()).toEqual([200, 201])
    expect(a.body.data.slug).toBe(b.body.data.slug)
    expect(await PublishedDemo.count()).toBe(1)
  })

  it('a regenerated and re-approved website updates the live demo in place', async () => {
    const { generationId, demo } = await published()
    expect((await api.post(`/generations/${generationId}/regenerate`).send({ scope: 'website' })).status).toBe(202)
    await jobs.idle()
    // The new version is pending: it cannot be published, and the live demo is untouched.
    expect((await publish(generationId)).body.error.code).toBe('NOT_APPROVED')
    expect((await get('/bean-and-brew')).status).toBe(200)
    expect((await api.post(`/generations/${generationId}/approve`).send({ liveChecks: live })).status).toBe(200)
    const res = await publish(generationId)
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({ slug: demo.slug, versionNumber: 2, publishCount: 2 })
  })
})

describe('pre-publish validation', () => {
  it('blocks publishing when the stored configuration is no longer valid or contains markup', async () => {
    const w = await website()
    const v = (await WebsiteVersion.findOne({ where: { generationId: w.generationId } }))!
    const cfg = structuredClone(v.config!) as SiteConfig
    cfg.business.name = '<img src=x onerror=alert(1)>'
    await v.update({ config: cfg })
    const res = await publish(w.generationId, {}, w.api)
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('PUBLISH_BLOCKED')
    expect(res.body.error.details.checks.map((c: { id: string }) => c.id)).toContain('schema')
    expect(await PublishedDemo.count()).toBe(0)
  })

  it('blocks publishing when an image the website references no longer exists', async () => {
    const w = await website()
    const v = (await WebsiteVersion.findOne({ where: { generationId: w.generationId } }))!
    const used = assetIdsOf(v.config as SiteConfig)
    expect(used.length).toBeGreaterThan(0)
    await ProspectAsset.destroy({ where: { id: used[0] } })
    const res = await publish(w.generationId, {}, w.api)
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('PUBLISH_BLOCKED')
    expect(res.body.error.details.checks.map((c: { id: string }) => c.id)).toContain('images')
    expect((await w.api.get(`/generations/${w.generationId}/publish-preview`)).body.data.canPublish).toBe(false)
  })

  it('blocks publishing when an image file is corrupt', async () => {
    const w = await website()
    const v = (await WebsiteVersion.findOne({ where: { generationId: w.generationId } }))!
    const asset = (await ProspectAsset.findByPk(assetIdsOf(v.config as SiteConfig)[0]))!
    const file = path.join(process.env.UPLOAD_DIR!, asset.storageKey)
    fs.writeFileSync(file, Buffer.concat([PNG.subarray(0, 8), Buffer.from('not really a png')]))
    const res = await publish(w.generationId, {}, w.api)
    expect(res.status).toBe(409)
    expect(JSON.stringify(res.body.error.details)).toMatch(/decoded|image/)
  })

  it('publishes a website with no uploaded images', async () => {
    const w = await website({ photo: false })
    const res = await publish(w.generationId, {}, w.api)
    expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(201)
    expect(await PublishedDemoImage.count()).toBe(0)
    expect((await get('/bean-and-brew')).status).toBe(200)
  })
})

describe('public demo host', () => {
  it('serves the demo with correct metadata, noindex, security headers and the site data', async () => {
    const { demo } = await published()
    const res = await get(`/${demo.slug}`)
    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toMatch(/text\/html/)
    expect(res.headers['x-robots-tag']).toMatch(/noindex/)
    expect(res.headers['x-frame-options']).toBe('DENY')
    expect(res.headers['cache-control']).toBe('no-cache')
    expect(res.headers['content-security-policy']).toContain("script-src 'self'")
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'")
    expect(res.headers['content-security-policy']).not.toMatch(/script-src[^;]*unsafe-inline/)

    const cfg = dataBlock(res.text)!.config
    const html = res.text
    expect(html).toContain('<html lang="en">')
    expect(html).toContain('<meta name="robots" content="noindex, nofollow, noarchive" />')
    expect(html).toContain(`<title>${cfg.seo.title.replace(/&/g, '&amp;')}</title>`)
    expect(html).toMatch(/<meta name="description" content="[^"]+" \/>/)
    expect(html).toContain(`<meta property="og:url" content="${BASE}/${demo.slug}" />`)
    expect(html).toContain('<meta property="og:site_name" content="AQVARION website demo" />')
    expect(html).toMatch(/<meta property="og:image" content="https:\/\/demo\.example\.test\/api\/public\/demos\/bean-and-brew\/assets\/[0-9a-f-]{36}" \/>/)
    expect(html).toMatch(/<link id="site-fonts" rel="stylesheet" href="https:\/\/fonts\.googleapis\.com\/css2\?/)
    expect(html).toMatch(/<link rel="preload" as="image" href="\/api\/public\/demos\/bean-and-brew\/assets\//)
    expect(html).toContain('<script type="module" crossorigin src="/assets/demo-test.js"></script>')
    expect(html.indexOf('<title>')).toBeLessThan(html.indexOf('</head>'))
    expect(SiteConfigSchema.safeParse(cfg).success).toBe(true)
    const data = dataBlock(html)!
    expect(data.demo).toMatchObject({ slug: demo.slug, url: `${BASE}/${demo.slug}` })
    for (const id of assetIdsOf(cfg)) expect(data.images[id]).toBe(`/api/public/demos/${demo.slug}/assets/${id}`)
  })

  it('exposes nothing but the site: no prospect, analysis, score or user data', async () => {
    const { demo, p } = await published()
    const text = (await get(`/${demo.slug}`)).text
    for (const secret of [p.id, 'admin@test.dev', 'prospect_id', 'prospectId', 'analysis', 'leadScore', 'passwordHash', 'ownerId', 'sourceUrl']) expect(text, secret).not.toContain(secret)
  })

  it('refreshing nested routes still renders the demo (SPA fallback), including a trailing slash', async () => {
    const { demo } = await published()
    const main = (await get(`/${demo.slug}`)).text
    for (const sub of [`/${demo.slug}/`, `/${demo.slug}/menu`, `/${demo.slug}/a/b/c/d`, `/${demo.slug}/menu?x=1#contact`]) {
      const res = await get(sub)
      expect(res.status, sub).toBe(200)
      expect(res.text, sub).toBe(main)
    }
    expect((await request(h.app).head(`/${demo.slug}/menu`)).status).toBe(200)
  })

  it('hosts several demos at unique URLs, each rendering its own business', async () => {
    const names = ['Urban Cafe', 'Royal Travels', 'Fitness Studio']
    const demos = []
    for (const name of names) demos.push((await published({ name })).demo)
    expect(demos.map((d) => d.slug)).toEqual(['urban-cafe', 'royal-travels', 'fitness-studio'])
    expect(new Set(demos.map((d) => d.url)).size).toBe(3)
    for (const [i, d] of demos.entries()) {
      const res = await get(`/${d.slug}`)
      expect(res.status).toBe(200)
      expect(dataBlock(res.text)!.config.business.name).toBe(names[i])
    }
    expect((await api.get('/demos')).body.data).toHaveLength(3)
    expect((await api.get('/overview')).body.data.publishedDemos).toBe(3)
  })

  it('gives a second business with the same name a different, still valid slug', async () => {
    const first = (await published({ name: 'Urban Cafe' })).demo
    const second = (await published({ name: 'Urban Cafe' })).demo
    expect(first.slug).toBe('urban-cafe')
    expect(second.slug).toMatch(/^urban-cafe-[a-z0-9]{4}$/)
    expect(isValidSlug(second.slug)).toBe(true)
    expect(dataBlock((await get(`/${second.slug}`)).text)!.demo.slug).toBe(second.slug)
  })

  it('serves optimised, cacheable images only for the demo that owns them', async () => {
    const a = await published({ name: 'Alpha Studio' })
    const b = await published({ name: 'Beta Studio' })
    const idA = [...(await PublishedDemoImage.findAll({ where: { demoId: a.demo.id } }))][0].assetId
    const idB = [...(await PublishedDemoImage.findAll({ where: { demoId: b.demo.id } }))][0].assetId
    const url = `/api/public/demos/${a.demo.slug}/assets/${idA}`
    const res = await get(url)
    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toBe('image/webp')
    expect(res.headers['cache-control']).toBe('public, max-age=3600')
    expect(res.headers['x-content-type-options']).toBe('nosniff')
    expect(res.headers['content-security-policy']).toContain('sandbox')
    expect(Buffer.from(res.body as Buffer).subarray(0, 4).toString('ascii')).toBe('RIFF')
    const etag = res.headers.etag
    expect(etag).toBeTruthy()
    expect((await get(url).set('If-None-Match', etag)).status).toBe(304)
    // Another demo's image through this demo's URL, a made-up id and malformed ids never work.
    for (const bad of [`/api/public/demos/${a.demo.slug}/assets/${idB}`, `/api/public/demos/${a.demo.slug}/assets/${idA.replace(/.$/, idA.endsWith('0') ? '1' : '0')}`, `/api/public/demos/${a.demo.slug}/assets/not-a-uuid`, `/api/public/demos/${a.demo.slug}/assets/..%2f..%2fpackage.json`, `/api/public/demos/Bad_Slug/assets/${idA}`, `/api/public/demos/nope/assets/${idA}`]) {
      expect((await get(bad)).status, bad).toBe(404)
    }
  })

  it('answers missing and malformed slugs with a proper 404 page', async () => {
    await published()
    for (const url of ['/does-not-exist', '/does-not-exist/menu', '/Bad_Slug', '/a', '/', '/..%2f..%2fetc%2fpasswd', '/%00', '/wp-login.php', '/.env']) {
      const res = await get(url)
      expect(res.status, url).toBe(404)
      expect(res.headers['content-type'], url).toMatch(/text\/html/)
      expect(res.text, url).toContain('Demo not found')
      expect(res.headers['x-robots-tag'], url).toMatch(/noindex/)
      expect(res.headers['cache-control'], url).toBe('no-store')
      expect(res.text, url).not.toContain('bean')
    }
    // Reserved names belong to the application, not to demos: JSON 404 like any unknown API route.
    for (const url of ['/api', '/api/unknown', '/api/public/demos', '/health/nope', '/assets/missing.js']) {
      const res = await get(url)
      expect(res.status, url).toBe(404)
      expect(res.body?.error?.code, url).toBe('NOT_FOUND')
    }
  })

  it('cannot be used to read files through the static or slug routes', async () => {
    const secret = path.join(os.tmpdir(), `secret-${process.pid}.txt`)
    fs.writeFileSync(secret, 'TOP-SECRET')
    try {
      for (const url of ['/assets/..%2fdemo.html', '/assets/%2e%2e/demo.html', '/assets/../demo.html', '/assets/..%2f..%2fsecret.txt', `/${encodeURIComponent('../' + path.basename(secret))}`, '/assets/demo-test.js/../../demo.html']) {
        const res = await get(url)
        expect(res.text, url).not.toContain('TOP-SECRET')
        expect(res.text, url).not.toContain('<div id="demo">')
        expect(res.status, url).toBeGreaterThanOrEqual(400)
      }
    } finally { fs.rmSync(secret, { force: true }) }
    const js = await get('/assets/demo-test.js')
    expect(js.status).toBe(200)
    expect(js.headers['cache-control']).toContain('immutable')
  })

  it('serves robots.txt, a favicon and no-content for /favicon.ico', async () => {
    expect((await get('/robots.txt')).text).toContain('Disallow: /')
    expect((await get('/favicon.svg')).headers['content-type']).toMatch(/svg/)
    expect((await get('/favicon.ico')).status).toBe(204)
  })

  it('never renders a stored configuration that fails validation, and escapes everything it does render', async () => {
    const { demo } = await published({ name: `O'Brien & "Sons" Café` })
    const ok = await get(`/${demo.slug}`)
    expect(ok.status).toBe(200)
    // Quotes, ampersands and angle brackets in text cannot break out of the title/attributes or the JSON block.
    expect(ok.text).toContain('&amp;')
    expect(ok.text).not.toMatch(/<title>[^<]*"[^<]*<\/title>.*<title>/s)
    expect(dataBlock(ok.text)!.config.business.name).toBe(`O'Brien & "Sons" Café`)

    const row = (await PublishedDemo.findByPk(demo.id))!
    const evil = structuredClone(row.config!) as SiteConfig
    evil.seo.title = '</title><script>alert(1)</script>'
    evil.business.name = '"><img src=x onerror=alert(1)>'
    await row.update({ config: evil })
    const res = await get(`/${demo.slug}`)
    expect(res.status).toBe(503)
    expect(res.text).not.toContain('<script>alert')
    expect(res.text).not.toContain('onerror')
  })

  it('reports readiness and degrades when the demo bundle is missing', async () => {
    expect((await get('/health')).body).toEqual({ status: 'ok' })
    const ready = await get('/health/ready')
    expect(ready.status).toBe(200)
    expect(ready.body).toEqual({ status: 'ok', checks: { database: true, demoBundle: true } })
    const keep = process.env.DEMO_DIST_DIR
    process.env.DEMO_DIST_DIR = path.join(dist, 'nope')
    setEnvForTests(loadEnv())
    try {
      const bad = await request(createApp()).get('/health/ready')
      expect(bad.status).toBe(503)
      expect(bad.body.checks).toEqual({ database: true, demoBundle: false })
      const { demo } = await published()
      const page = await request(createApp()).get(`/${demo.slug}`)
      expect(page.status).toBe(503)
      expect(page.text).toContain('temporarily unavailable')
    } finally { process.env.DEMO_DIST_DIR = keep; setEnvForTests(loadEnv()) }
  })
})

describe('demo management', () => {
  it('unpublishes (410 and no images), then republishes the same URL with a fresh expiry', async () => {
    const { demo } = await published({}, { expiresInDays: 2 })
    const imageId = (await PublishedDemoImage.findOne({ where: { demoId: demo.id } }))!.assetId
    const imageUrl = `/api/public/demos/${demo.slug}/assets/${imageId}`
    expect((await get(imageUrl)).status).toBe(200)

    const off = await api.post(`/demos/${demo.id}/unpublish`).send({})
    expect(off.status).toBe(200)
    expect(off.body.data.status).toBe('unpublished')
    const gone = await get(`/${demo.slug}`)
    expect(gone.status).toBe(410)
    expect(gone.text).toContain('no longer available')
    expect(gone.headers['x-robots-tag']).toMatch(/noindex/)
    expect((await get(`/${demo.slug}/menu`)).status).toBe(410)
    expect((await get(imageUrl)).status).toBe(404)
    expect((await api.post(`/demos/${demo.id}/unpublish`).send({})).body.error.code).toBe('NOT_LIVE')
    expect((await Prospect.findByPk((await PublishedDemo.findByPk(demo.id))!.prospectId))?.pipelineStage).toBe('ready_to_publish')
    expect((await api.get('/overview')).body.data.publishedDemos).toBe(0)

    const on = await api.post(`/demos/${demo.id}/republish`).send({ expiresInDays: 10 })
    expect(on.status).toBe(200)
    expect(on.body.data).toMatchObject({ status: 'active', slug: demo.slug, publishCount: 2 })
    expect(Math.round((new Date(on.body.data.expiresAt).getTime() - Date.now()) / DAY)).toBe(10)
    expect((await get(`/${demo.slug}`)).status).toBe(200)
    expect((await get(imageUrl)).status).toBe(200)
    expect((await api.post(`/demos/${demo.id}/republish`).send({})).body.error.code).toBe('ALREADY_LIVE')
  })

  it('stops serving an expired demo immediately, then the sweeper records it; republish and extend bring it back', async () => {
    const { demo, p } = await published()
    await PublishedDemo.update({ expiresAt: new Date(Date.now() - 1000) }, { where: { id: demo.id } })
    // Before the sweeper runs the row still says "active", but the public host and the API already treat it as expired.
    expect((await PublishedDemo.findByPk(demo.id))?.status).toBe('active')
    expect((await get(`/${demo.slug}`)).status).toBe(410)
    expect((await api.get(`/demos/${demo.id}`)).body.data.status).toBe('expired')
    expect((await api.get('/overview')).body.data.publishedDemos).toBe(0)

    expect(await sweepExpiredDemos()).toBe(1)
    expect((await PublishedDemo.findByPk(demo.id))?.status).toBe('expired')
    expect((await Prospect.findByPk(p.id))?.pipelineStage).toBe('ready_to_publish')
    expect(await sweepExpiredDemos()).toBe(0)

    const ext = await api.post(`/demos/${demo.id}/extend`).send({ days: 7 })
    expect(ext.status).toBe(200)
    expect(ext.body.data.status).toBe('active')
    expect(Math.round((new Date(ext.body.data.expiresAt).getTime() - Date.now()) / DAY)).toBe(7) // from now, not from the old date
    expect((await get(`/${demo.slug}`)).status).toBe(200)
  })

  it('does not expire a demo that was extended just before the sweep', async () => {
    const { demo } = await published()
    await PublishedDemo.update({ expiresAt: new Date(Date.now() - 1000) }, { where: { id: demo.id } })
    expect((await api.post(`/demos/${demo.id}/extend`).send({ days: 5 })).status).toBe(200)
    expect(await sweepExpiredDemos()).toBe(0)
    expect((await PublishedDemo.findByPk(demo.id))?.status).toBe('active')
  })

  it('extends a live demo from its current expiry and caps the total lifetime', async () => {
    const { demo } = await published({}, { expiresInDays: 10 })
    const before = new Date(demo.expiresAt).getTime()
    const ext = await api.post(`/demos/${demo.id}/extend`).send({ days: 5 })
    expect(new Date(ext.body.data.expiresAt).getTime() - before).toBe(5 * DAY)
    for (const bad of [{ days: 0 }, { days: 91 }, { days: 1.5 }, { days: '5' }, {}, { days: 5, x: 1 }]) expect((await api.post(`/demos/${demo.id}/extend`).send(bad)).status, JSON.stringify(bad)).toBe(400)
    const tooFar = await api.post(`/demos/${demo.id}/extend`).send({ days: 90 })
    expect(tooFar.status).toBe(400)
    expect(tooFar.body.error.code).toBe('EXPIRY_TOO_FAR')
  })

  it('cannot extend an unpublished demo', async () => {
    const { demo } = await published()
    await api.post(`/demos/${demo.id}/unpublish`).send({})
    expect((await api.post(`/demos/${demo.id}/extend`).send({ days: 3 })).body.error.code).toBe('NOT_EXTENDABLE')
  })

  it('deletes a demo: gone from lists, images purged, URL answers 404 and the slug is never reused', async () => {
    const { demo, p, generationId } = await published({ name: 'Urban Cafe' })
    const del = await api.delete(`/demos/${demo.id}`)
    expect(del.status).toBe(204)
    expect((await api.get('/demos')).body.data).toEqual([])
    expect((await api.get(`/demos/${demo.id}`)).status).toBe(404)
    expect((await api.post(`/demos/${demo.id}/unpublish`).send({})).status).toBe(404)
    expect(await PublishedDemoImage.count()).toBe(0)
    const row = (await PublishedDemo.findByPk(demo.id))!
    expect(row).toMatchObject({ status: 'deleted', config: null, configHash: null })
    expect((await get(`/${demo.slug}`)).status).toBe(404)
    expect((await Prospect.findByPk(p.id))?.pipelineStage).toBe('ready_to_publish')
    // Publishing again creates a new demo with a different slug; the old link can never show another business.
    const again = await publish(generationId)
    expect(again.status).toBe(201)
    expect(again.body.data.slug).not.toBe(demo.slug)
    expect(again.body.data.slug).toMatch(/^urban-cafe-/)
    expect((await get(`/${demo.slug}`)).status).toBe(404)
  })

  it('takes a prospect\'s demos offline when the prospect is deleted', async () => {
    const { demo, p } = await published()
    expect((await api.delete(`/prospects/${p.id}`)).status).toBe(204)
    expect((await get(`/${demo.slug}`)).status).toBe(410)
    expect((await PublishedDemo.findByPk(demo.id))?.status).toBe('unpublished')
    expect((await api.post(`/demos/${demo.id}/republish`).send({})).body.error.code).toBe('PROSPECT_DELETED')
  })

  it('lists demos newest first with status, expiry and deployment info', async () => {
    const a = (await published({ name: 'Alpha Studio' })).demo
    const b = (await published({ name: 'Beta Studio' })).demo
    await api.post(`/demos/${a.id}/unpublish`).send({})
    const list = (await api.get('/demos')).body.data as Array<{ id: string; status: string; url: string; daysLeft: number; deployment: { configHash: string; imageCount: number } }>
    expect(list.map((d) => d.id)).toEqual([b.id, a.id])
    expect(list.map((d) => d.status)).toEqual(['active', 'unpublished'])
    expect(list[0].daysLeft).toBe(14)
    expect(list[0].deployment.configHash).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(list)).not.toContain('"config"')
  })
})

describe('authorization and abuse limits', () => {
  it('requires a signed-in user for every admin endpoint', async () => {
    const { demo, generationId } = await published()
    const calls = [
      request(h.app).get('/api/v1/demos'), request(h.app).get(`/api/v1/demos/${demo.id}`), request(h.app).post(`/api/v1/demos/${demo.id}/unpublish`),
      request(h.app).post(`/api/v1/demos/${demo.id}/republish`), request(h.app).post(`/api/v1/demos/${demo.id}/extend`).send({ days: 1 }), request(h.app).delete(`/api/v1/demos/${demo.id}`),
      request(h.app).post(`/api/v1/generations/${generationId}/publish`), request(h.app).get(`/api/v1/generations/${generationId}/publish-preview`),
    ]
    for (const c of await Promise.all(calls)) expect(c.status).toBe(401)
    expect((await get(`/${demo.slug}`)).status).toBe(200) // and the public page still works without credentials
  })

  it('keeps one member\'s demos invisible and untouchable to another member; viewers are read-only; admins see all', async () => {
    await makeUser('alice@test.dev', 'member'); await makeUser('bob@test.dev', 'member')
    const aliceTok = await login(h.app, 'alice@test.dev'), bobTok = await login(h.app, 'bob@test.dev')
    const w = await published({ token: aliceTok })
    const bobApi = authed(h, bobTok)

    expect((await bobApi.get('/demos')).body.data).toEqual([])
    expect((await bobApi.get(`/demos/${w.demo.id}`)).status).toBe(404)
    expect((await bobApi.post(`/demos/${w.demo.id}/unpublish`).send({})).status).toBe(404)
    expect((await bobApi.post(`/demos/${w.demo.id}/extend`).send({ days: 3 })).status).toBe(404)
    expect((await bobApi.delete(`/demos/${w.demo.id}`)).status).toBe(404)
    expect((await bobApi.post(`/generations/${w.generationId}/publish`).send({})).status).toBe(404)
    expect((await bobApi.get(`/generations/${w.generationId}/publish-preview`)).status).toBe(404)
    expect((await get(`/${w.demo.slug}`)).status).toBe(200)

    // Admins see and manage every demo.
    expect((await api.get('/demos')).body.data.map((d: { id: string }) => d.id)).toContain(w.demo.id)
    expect((await api.post(`/demos/${w.demo.id}/unpublish`).send({})).status).toBe(200)
  })

  it('refuses publishing from a viewer account', async () => {
    const viewer = await makeUser('viewer@test.dev', 'viewer')
    const w = await website()
    await Prospect.update({ ownerId: viewer.id }, { where: { id: w.p.id } })
    const tok = await login(h.app, 'viewer@test.dev')
    const v = authed(h, tok)
    expect((await v.post(`/generations/${w.generationId}/publish`).send({})).status).toBe(403)
    expect((await v.get(`/generations/${w.generationId}/publish-preview`)).status).toBe(200)
    expect(await PublishedDemo.count()).toBe(0)
  })

  it('rate limits publishing per user', async () => {
    const keep = process.env.PUBLISH_RATE_LIMIT_PER_HOUR
    process.env.PUBLISH_RATE_LIMIT_PER_HOUR = '2'
    setEnvForTests(loadEnv())
    const limited = { ...h, app: createApp() }
    try {
      const w = await website()
      const a$ = authed(limited, h.token)
      expect((await a$.post(`/generations/${w.generationId}/publish`).send({})).status).toBe(201)
      expect((await a$.post(`/generations/${w.generationId}/publish`).send({})).status).toBe(200)
      const third = await a$.post(`/generations/${w.generationId}/publish`).send({})
      expect(third.status).toBe(429)
      expect(third.body.error.code).toBe('RATE_LIMITED')
      // Reading is not limited, and the preview has its own, larger allowance (4x).
      expect((await a$.get('/demos')).status).toBe(200)
      for (let i = 0; i < 8; i++) expect((await a$.get(`/generations/${w.generationId}/publish-preview`)).status, `preview ${i + 1}`).toBe(200)
      const previewBlocked = await a$.get(`/generations/${w.generationId}/publish-preview`)
      expect(previewBlocked.status).toBe(429)
      expect(previewBlocked.body.error.code).toBe('RATE_LIMITED')
      expect(await PublishedDemo.count()).toBe(1)
    } finally { if (keep === undefined) delete process.env.PUBLISH_RATE_LIMIT_PER_HOUR; else process.env.PUBLISH_RATE_LIMIT_PER_HOUR = keep; setEnvForTests(loadEnv()) }
  })

  it('rate limits the public demo host per client but never the hashed assets', async () => {
    const { demo } = await published()
    process.env.DEMO_PUBLIC_RATE_LIMIT_PER_MIN = '3'
    setEnvForTests(loadEnv())
    const app = createApp()
    try {
      for (let i = 0; i < 3; i++) expect((await request(app).get(`/${demo.slug}`)).status).toBe(200)
      const blocked = await request(app).get(`/${demo.slug}`)
      expect(blocked.status).toBe(429)
      expect(blocked.text).toContain('Too many requests')
      expect(blocked.headers['retry-after']).toBeTruthy()
      expect((await request(app).get('/assets/demo-test.js')).status).toBe(200)
      expect((await request(app).get('/health')).status).toBe(200)
    } finally { delete process.env.DEMO_PUBLIC_RATE_LIMIT_PER_MIN; setEnvForTests(loadEnv()) }
  })
})
