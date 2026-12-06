import bcrypt from 'bcryptjs'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import request from 'supertest'
import type { Sequelize } from 'sequelize-typescript'
import { createApp } from '../src/app'
import { AiError, type AiClient, type StructuredRequest, type StructuredResponse } from '../src/ai/client'
import { setAiClientForTests } from '../src/ai/service'
import { MockAiClient } from '../src/ai/mock-client'
import { loadEnv, setEnvForTests } from '../src/config/env'
import { migrator } from '../src/db/migrate'
import { createSequelize } from '../src/db/sequelize'
import { setDb } from '../src/db/sequelize'
import { jobs } from '../src/jobs/runner'
import { setFetchOverridesForTests, setRetryDelayForTests } from '../src/services/analysis-pipeline'
import { User } from '../src/models'
import type { AnalysisOutput, ScoreOutput } from '../src/ai/schemas'

export interface Harness {
  app: ReturnType<typeof createApp>
  sequelize: Sequelize
  token: string
  userId: string
}

export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

export async function boot(extraEnv: Record<string, string> = {}): Promise<Harness> {
  Object.assign(process.env, {
    NODE_ENV: 'test', JWT_SECRET: 'x'.repeat(40), AI_PROVIDER: 'mock', LOG_LEVEL: 'silent',
    UPLOAD_DIR: path.join(os.tmpdir(), `prospectai-uploads-${process.pid}`), RESPECT_ROBOTS_TXT: 'true', ...extraEnv,
  })
  setEnvForTests(loadEnv())
  const sequelize = createSequelize()
  setDb(sequelize)
  await migrator(sequelize).up()
  setRetryDelayForTests(() => 5)
  const app = createApp()
  await truncate(sequelize)
  const user = await makeUser('admin@test.dev', 'admin')
  return { app, sequelize, token: await login(app, 'admin@test.dev'), userId: user.id }
}

export async function shutdown(h: Harness) {
  await jobs.idle()
  await h.sequelize.close()
  setDb(null)
  setAiClientForTests(null)
  setFetchOverridesForTests({})
  fs.rmSync(process.env.UPLOAD_DIR!, { recursive: true, force: true })
}

export async function truncate(s: Sequelize) {
  await s.query('TRUNCATE website_versions, website_generations, ai_generation_logs, lead_scores, business_analyses, prospect_assets, prospects, users RESTART IDENTITY CASCADE')
}

export async function makeUser(email: string, role: 'admin' | 'member' | 'viewer' = 'member', password = 'pw-123456') {
  return User.create({ email, passwordHash: await bcrypt.hash(password, 4), name: email.split('@')[0], role })
}

export async function login(app: Harness['app'], email: string, password = 'pw-123456') {
  const res = await request(app).post('/api/v1/auth/login').send({ email, password })
  if (res.status !== 200) throw new Error(`login failed: ${res.status} ${JSON.stringify(res.body)}`)
  return res.body.data.token as string
}

export const authed = (h: Pick<Harness, 'app'>, token: string) => ({
  get: (url: string) => request(h.app).get(`/api/v1${url}`).set('Authorization', `Bearer ${token}`),
  post: (url: string) => request(h.app).post(`/api/v1${url}`).set('Authorization', `Bearer ${token}`),
  put: (url: string) => request(h.app).put(`/api/v1${url}`).set('Authorization', `Bearer ${token}`),
  patch: (url: string) => request(h.app).patch(`/api/v1${url}`).set('Authorization', `Bearer ${token}`),
  delete: (url: string) => request(h.app).delete(`/api/v1${url}`).set('Authorization', `Bearer ${token}`),
})

/** Waits for a queued analysis to reach a terminal state (the job runner is in-process). */
export async function waitForAnalysis(h: Harness, token: string, id: string) {
  await jobs.idle()
  const res = await authed(h, token).get(`/analyses/${id}`)
  return res.body.data
}

// ---------- Fake AI ----------
export const okAnalysis = (over: Partial<AnalysisOutput> = {}): AnalysisOutput => ({
  businessName: 'Bean & Brew', businessCategory: 'Restaurant & Café', businessDescription: 'A neighbourhood café.',
  targetAudience: 'Local coffee lovers', services: [{ name: 'Espresso drinks', description: null }], products: [],
  brandTone: 'Warm', brandColors: ['#8b5a2b'], visualStyle: 'Rustic', websiteRequirements: ['Menu page'],
  recommendedSections: ['hero', 'menu', 'contact'],
  extractedContent: { headings: [], keyPhrases: [], captions: [], callsToAction: [] },
  missingInformation: ['Opening hours'], confidenceScore: 0.9,
  fieldSources: {
    businessName: 'user_provided', businessCategory: 'user_provided', businessDescription: 'user_provided', targetAudience: 'inferred',
    services: 'inferred', products: 'unknown', brandTone: 'inferred', brandColors: 'inferred', visualStyle: 'inferred',
    websiteRequirements: 'inferred', recommendedSections: 'inferred',
  },
  ...over,
})

export const okScore = (): ScoreOutput => {
  const d = (score: number) => ({ score, reasoning: `reason ${score}` })
  return {
    businessActivity: d(14), socialPresence: d(9), websiteRequirement: d(20), websiteQualityGap: d(10), commercialPotential: d(12),
    recommendedApproach: 'Lead with a demo.',
  }
}

type Step = (req: StructuredRequest<unknown>) => unknown
export class FakeAi implements AiClient {
  model = 'claude-opus-5-5'
  calls: StructuredRequest<unknown>[] = []
  analysisSteps: Step[] = []
  scoringSteps: Step[] = []
  /** Scripted outputs for the website-generation tasks (site_content / site_section / site_design). Empty = deterministic mock. */
  siteSteps: Step[] = []
  private mock = new MockAiClient()
  generate<T>(req: StructuredRequest<T>): Promise<StructuredResponse<T>> {
    this.calls.push(req as StructuredRequest<unknown>)
    if (req.task.startsWith('site_')) {
      const step = this.siteSteps.length > 1 ? this.siteSteps.shift()! : this.siteSteps[0]
      if (!step) return this.mock.generate(req)
      try { return Promise.resolve({ data: req.schema.parse(step(req as StructuredRequest<unknown>)), model: this.model, inputTokens: 800, outputTokens: 400 }) } catch (e) { return Promise.reject(e) }
    }
    const steps = req.task === 'analysis' ? this.analysisSteps : this.scoringSteps
    const step = steps.length > 1 ? steps.shift()! : steps[0]
    try {
      const value = step ? step(req as StructuredRequest<unknown>) : req.task === 'analysis' ? okAnalysis() : okScore()
      return Promise.resolve({ data: req.schema.parse(value), model: this.model, inputTokens: 1000, outputTokens: 500 })
    } catch (e) {
      return Promise.reject(e)
    }
  }
}
export const failWith = (code: string, retryable: boolean): Step => () => { throw new AiError(code, `simulated ${code}`, retryable) }

// ---------- Fixture website server ----------
export const GOOD_HTML = `<!doctype html><html lang="en"><head><title>Lotus Yoga Studio | Mindful movement</title>
<meta name="description" content="Yoga classes for every level in the heart of the city."><meta name="viewport" content="width=device-width, initial-scale=1">
<meta property="og:title" content="Lotus Yoga"><meta name="theme-color" content="#2a6f6b"><link rel="icon" href="/favicon.ico">
<style>@media (max-width:600px){.x{display:none}} .a{color:#2a6f6b}</style></head>
<body><header><nav><a href="/">Home</a><a href="/classes">Classes</a><a href="/contact">Contact</a></nav><img class="logo" src="/logo.png" alt="Lotus logo"></header>
<h1>Find your balance</h1><p>We teach vinyasa, yin and restorative yoga to students of every level, in small friendly classes.</p>
<section id="services"><h2>Our classes</h2><ul><li>Vinyasa flow</li><li>Yin yoga</li><li>Restorative</li></ul></section>
<p>Our teachers are certified instructors with a passion for helping people feel better in their bodies.</p>
<p>Whether you are brand new to yoga or have practised for years, our schedule includes morning, lunchtime and evening sessions, and every class can be adapted to your pace, your goals and any injuries you are managing.</p>
<a class="btn" href="/book">Book a class</a><img src="/a.jpg" alt="Studio"><img src="/b.jpg"></body></html>`

export const LEGACY_HTML = `<html><head></head><body><center><font size="3">Old school plumbing</font></center><img src="a.gif"><img src="b.gif"></body></html>`

export async function startFixtureServer() {
  const server = http.createServer((req, res) => {
    const url = req.url ?? '/'
    const html = (body: string, status = 200) => { res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' }); res.end(body) }
    if (url === '/good') return html(GOOD_HTML)
    if (url === '/legacy') return html(LEGACY_HTML)
    if (url === '/thin') return html('<!doctype html><html><head><title>Hi</title></head><body><h1>Hello</h1></body></html>')
    if (url === '/redirect-ok') { res.writeHead(302, { location: '/good' }); return void res.end() }
    if (url === '/redirect-private') { res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' }); return void res.end() }
    if (url === '/redirect-loop') { res.writeHead(302, { location: '/redirect-loop' }); return void res.end() }
    if (url === '/json') { res.writeHead(200, { 'content-type': 'application/json' }); return void res.end('{"a":1}') }
    if (url === '/big') { res.writeHead(200, { 'content-type': 'text/html' }); return void res.end('<p>' + 'x'.repeat(3 * 1024 * 1024) + '</p>') }
    if (url === '/slow') return void setTimeout(() => res.end('late'), 5000)
    if (url === '/robots.txt') { res.writeHead(200, { 'content-type': 'text/plain' }); return void res.end('User-agent: *\nDisallow: /private\n') }
    if (url === '/private') return html(GOOD_HTML)
    if (url === '/missing') return html('nope', 404)
    html('ok')
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  return { base: `http://127.0.0.1:${port}`, close: () => new Promise<void>((r) => { server.closeAllConnections?.(); server.close(() => r()) }) }
}
