import express, { Router } from 'express'
import rateLimit from 'express-rate-limit'
import path from 'node:path'
import { SiteConfigSchema } from '@prospectai/shared'
import { env } from '../config/env'
import { logger } from '../config/logger'
import { PublishedDemo, PublishedDemoImage } from '../models'
import { FAVICON_SVG, distDir, loadTemplate, renderDemoPage, securityHeaders, sendStatusPage } from '../services/demo-shell'
import { RESERVED_SLUGS, SLUG_RE } from '../services/demo-slug'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type Lookup = { state: 'live'; demo: PublishedDemo } | { state: 'gone' } | { state: 'missing' }

/** Resolves a slug to a live demo. Expiry is checked here on every request; it never depends on the sweeper job having run. */
async function lookup(slug: string, withConfig: boolean): Promise<Lookup> {
  const demo = await PublishedDemo.findOne({ where: { slug }, ...(withConfig ? {} : { attributes: ['id', 'status', 'expiresAt'] }) })
  if (!demo || demo.status === 'deleted') return { state: 'missing' }
  if (demo.status !== 'active' || demo.expiresAt.getTime() <= Date.now()) return { state: 'gone' }
  return { state: 'live', demo }
}

/**
 * The public demo host: `/<slug>` (and any deeper path, so a refresh on a nested URL still works), the
 * optimised images of a demo, the built JS/CSS and a few fixed files. Everything here is unauthenticated,
 * read-only and rate limited. It exposes only the frozen site configuration, never prospect, analysis or CRM data.
 */
export function buildPublicRouter(): Router {
  const r = Router()

  // Hashed build output: cacheable forever. express.static rejects "..", encoded slashes and dotfiles.
  r.use('/assets', express.static(path.join(distDir(), 'assets'), { index: false, dotfiles: 'ignore', immutable: true, maxAge: '1y', fallthrough: true }))

  const limiter = rateLimit({
    windowMs: 60_000, limit: () => env().DEMO_PUBLIC_RATE_LIMIT_PER_MIN, standardHeaders: true, legacyHeaders: false,
    handler: (_req, res) => sendStatusPage(res, 'busy'),
  })

  r.get('/', (_req, res) => sendStatusPage(res, 'missing')) // the demo host has no home page
  r.get('/robots.txt', (_req, res) => { securityHeaders(res); res.type('text/plain').send('User-agent: *\nDisallow: /\n') })
  r.get('/favicon.svg', (_req, res) => { res.setHeader('Cache-Control', 'public, max-age=86400'); res.type('image/svg+xml').send(FAVICON_SVG) })
  r.get('/favicon.ico', (_req, res) => { res.setHeader('Cache-Control', 'public, max-age=86400'); res.status(204).end() })

  r.get('/api/public/demos/:slug/assets/:assetId', limiter, async (req, res) => {
    const slug = String(req.params.slug), assetId = String(req.params.assetId)
    const notFound = () => { res.setHeader('Cache-Control', 'no-store'); res.status(404).type('text/plain').send('Not found') }
    if (!SLUG_RE.test(slug) || !UUID.test(assetId)) return void notFound()
    const found = await lookup(slug, false)
    if (found.state !== 'live') return void notFound()
    const img = await PublishedDemoImage.findOne({ where: { demoId: found.demo.id, assetId } })
    if (!img) return void notFound()
    const etag = `"${img.etag}"`
    res.setHeader('ETag', etag)
    res.setHeader('Cache-Control', 'public, max-age=3600')
    res.setHeader('X-Robots-Tag', 'noindex, nofollow')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin') // lets WhatsApp/LinkedIn previews and the page itself load it
    if (req.headers['if-none-match'] === etag) return void res.status(304).end()
    res.type(img.mime).setHeader('Content-Length', String(img.data.length))
    res.end(img.data)
  })

  const page: express.RequestHandler = async (req, res, next) => {
    const slug = String(req.params.slug)
    if (RESERVED_SLUGS.has(slug)) return next() // /api/..., /health/... fall through to the JSON 404
    if (!SLUG_RE.test(slug)) return void sendStatusPage(res, 'missing')
    const found = await lookup(slug, true)
    if (found.state === 'missing') return void sendStatusPage(res, 'missing')
    if (found.state === 'gone') return void sendStatusPage(res, 'gone')
    const { demo } = found
    const parsed = SiteConfigSchema.safeParse(demo.config) // never render a stored config that no longer validates
    if (!parsed.success) { logger.error({ slug, issues: parsed.error.issues.slice(0, 3) }, 'published demo failed validation'); return void sendStatusPage(res, 'unavailable') }
    const template = await loadTemplate()
    if (!template) { logger.error({ dist: distDir() }, 'demo.html not found: run `npm run build -w frontend` and check DEMO_DIST_DIR'); return void sendStatusPage(res, 'unavailable') }
    let html: string
    try { html = renderDemoPage(template, { slug, businessName: demo.businessName, expiresAt: demo.expiresAt, config: parsed.data }) }
    catch (err) { logger.error({ err }, 'could not render demo page'); return void sendStatusPage(res, 'unavailable') }
    securityHeaders(res)
    res.status(200).type('html').send(html)
  }
  r.get('/:slug', limiter, page)
  r.get('/:slug/*splat', limiter, page)

  return r
}
