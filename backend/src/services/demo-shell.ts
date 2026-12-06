import fs from 'node:fs/promises'
import path from 'node:path'
import type { Response } from 'express'
import { FONT_PAIRINGS, sectionByType, type SiteConfig } from '@prospectai/shared'
import { env } from '../config/env'

/**
 * Server side of the public demo page. The browser receives a tiny HTML shell whose <head> already carries
 * the correct title, description, social-preview tags, noindex and font links for THIS demo, plus the
 * validated site configuration as an inert JSON block. The React bundle then renders it. Nothing in the
 * configuration is ever interpolated as HTML: text goes through `esc`, and the JSON block is escaped so
 * it cannot close its own <script> element.
 */

const BOOT_MARKER = '<div id="demo"></div>'

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

/** JSON that is safe inside <script type="application/json">: no "</script>", no HTML comments, no line separators. */
export const safeJson = (v: unknown) =>
  JSON.stringify(v).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')

export const distDir = () => path.resolve(process.cwd(), env().DEMO_DIST_DIR)

let cached: { file: string; mtimeMs: number; html: string } | null = null
/** The built demo.html, re-read whenever a new build replaces it. Null when the frontend was not built. */
export async function loadTemplate(): Promise<string | null> {
  const file = path.join(distDir(), 'demo.html')
  try {
    const st = await fs.stat(file)
    if (cached && cached.file === file && cached.mtimeMs === st.mtimeMs) return cached.html
    const html = await fs.readFile(file, 'utf8')
    cached = { file, mtimeMs: st.mtimeMs, html }
    return html
  } catch { return null }
}
export const resetTemplateCacheForTests = () => { cached = null }

/** Headers for every response of the demo host. Demos are temporary: never indexed, archived, framed or cached stale. */
export function securityHeaders(res: Response, opts: { cache: 'no-cache' | 'no-store' } = { cache: 'no-cache' }) {
  res.setHeader('Content-Security-Policy', [
    "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com", 'font-src https://fonts.gstatic.com',
    "img-src 'self' data:", "connect-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'", "object-src 'none'",
  ].join('; '))
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive, nosnippet')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()')
  res.setHeader('Cache-Control', opts.cache)
}

export const imagePath = (slug: string, assetId: string) => `/api/public/demos/${slug}/assets/${assetId}`

export interface ShellDemo { slug: string; businessName: string; expiresAt: Date; config: SiteConfig }

export function renderDemoPage(template: string, d: ShellDemo): string {
  if (!template.includes(BOOT_MARKER)) throw new Error('demo.html is missing the <div id="demo"></div> mount point')
  const { config, slug } = d
  const base = env().PUBLIC_DEMO_BASE_URL.replace(/\/+$/, '')
  const url = `${base}/${slug}`

  const assetIds = new Set<string>()
  JSON.stringify(config, (k, v) => { if (k === 'assetId' && typeof v === 'string') assetIds.add(v); return v })
  const images = Object.fromEntries([...assetIds].map((id) => [id, imagePath(slug, id)]))

  const hero = sectionByType(config, 'hero')
  const heroImg = hero?.content.image.kind === 'asset' ? hero.content.image.assetId : null
  const ogImg = config.seo.ogImage.kind === 'asset' ? config.seo.ogImage.assetId : heroImg
  const fonts = `https://fonts.googleapis.com/css2?${FONT_PAIRINGS[config.theme.fontPairing].google}&display=swap`

  const head = [
    `<title>${esc(config.seo.title)}</title>`,
    `<meta name="description" content="${esc(config.seo.description)}" />`,
    '<meta name="robots" content="noindex, nofollow, noarchive" />',
    `<meta name="theme-color" content="${esc(config.theme.palette.primary)}" />`,
    '<meta property="og:type" content="website" />',
    `<meta property="og:title" content="${esc(config.seo.title)}" />`,
    `<meta property="og:description" content="${esc(config.seo.description)}" />`,
    `<meta property="og:url" content="${esc(url)}" />`,
    '<meta property="og:site_name" content="AQVARION website demo" />',
    ...(ogImg ? [`<meta property="og:image" content="${esc(base + imagePath(slug, ogImg))}" />`] : []),
    `<meta name="twitter:card" content="${ogImg ? 'summary_large_image' : 'summary'}" />`,
    '<link rel="icon" href="/favicon.svg" type="image/svg+xml" />',
    '<link rel="preconnect" href="https://fonts.googleapis.com" />',
    '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />',
    `<link id="site-fonts" rel="stylesheet" href="${esc(fonts)}" />`, // same id the renderer uses, so the font file is requested once
    ...(heroImg ? [`<link rel="preload" as="image" href="${esc(imagePath(slug, heroImg))}" fetchpriority="high" />`] : []),
  ].join('\n    ')

  const payload = { v: 1, config, images, demo: { slug, businessName: d.businessName, url, expiresAt: d.expiresAt.toISOString() } }
  const body = `<div id="demo"><p class="boot" role="status">Loading ${esc(d.businessName)}…</p></div>
    <noscript><p class="boot">This website demo needs JavaScript.</p></noscript>
    <script type="application/json" id="demo-data">${safeJson(payload)}</script>`

  return template
    .replace(/<html\b[^>]*>/i, `<html lang="${esc(config.seo.lang)}">`)
    .replace('</head>', () => `    ${head}\n  </head>`)
    .replace(BOOT_MARKER, () => body)
}

export type StatusKind = 'missing' | 'gone' | 'unavailable' | 'busy'
const STATUS: Record<StatusKind, { code: number; title: string; text: string }> = {
  missing: { code: 404, title: 'Demo not found', text: 'We could not find a demo at this address. Check the link you were sent.' },
  gone: { code: 410, title: 'This demo is no longer available', text: 'It has expired or was taken down. Contact the person who shared it to see it again.' },
  unavailable: { code: 503, title: 'Demo temporarily unavailable', text: 'The demo site is being updated. Please try again in a minute.' },
  busy: { code: 429, title: 'Too many requests', text: 'Please wait a moment and try again.' },
}

/** Self-contained branded page for 404 / 410 / 503: no scripts, no external requests. */
export function sendStatusPage(res: Response, kind: StatusKind) {
  const s = STATUS[kind]
  securityHeaders(res, { cache: 'no-store' })
  res.status(s.code).type('html').send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex, nofollow" /><title>${esc(s.title)} · AQVARION</title>
<style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:#0b1530;color:#fff;font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;text-align:center}
main{max-width:30rem}h1{font-size:1.6rem;margin:0 0 .5rem}p{margin:0;color:rgba(255,255,255,.7)}small{display:block;margin-top:2rem;color:rgba(255,255,255,.4);letter-spacing:.04em}</style></head>
<body><main><h1>${esc(s.title)}</h1><p>${esc(s.text)}</p><small>Demo by AQVARION</small></main></body></html>`)
}

export const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#0b1530"/><path d="M9 23 16 8l7 15h-3.2L16 14.6 12.2 23z" fill="#22d3ee"/></svg>`
