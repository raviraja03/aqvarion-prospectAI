#!/usr/bin/env node
// Real-browser check of published demos: layout at phone / tablet / desktop widths, console and CSP errors,
// images, nested-route refresh and the 404 page. Run it against staging or production after a deploy.
//
//   npm install --no-save playwright-core            (not a project dependency; it drives a browser you already have)
//   BASE=https://demo.aqvarion.com node deploy/scripts/browser-check.mjs urban-cafe royal-travels
//
// Environment:  BASE (default http://localhost:4000)   BROWSER_PATH (path to Chrome/Edge; default: Playwright's "chrome" channel)
//               OUT_DIR (where screenshots go; default: the OS temp directory)
// Exit status is 0 only when every check passes.
import os from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright-core'

const BASE = (process.env.BASE ?? 'http://localhost:4000').replace(/\/$/, '')
const OUT = process.env.OUT_DIR ?? os.tmpdir()
const slugs = process.argv.slice(2)
if (slugs.length === 0) { console.error('usage: browser-check.mjs <slug> [<slug> ...]'); process.exit(64) }

const viewports = [
  { name: 'mobile', width: 390, height: 844, mobile: true, dpr: 3 },
  { name: 'tablet', width: 820, height: 1180, mobile: true, dpr: 2 },
  { name: 'desktop', width: 1280, height: 800, mobile: false, dpr: 1 },
]

const browser = await chromium.launch(process.env.BROWSER_PATH ? { executablePath: process.env.BROWSER_PATH, headless: true } : { channel: 'chrome', headless: true })
let failures = 0
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failures++ }

for (const slug of slugs) {
  for (const vp of viewports) {
    const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: vp.mobile, hasTouch: vp.mobile, deviceScaleFactor: vp.dpr })
    const page = await ctx.newPage()
    const problems = []
    page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) problems.push(`console.${m.type()}: ${m.text()}`) })
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`))
    page.on('requestfailed', (r) => { if (!/fonts\.(googleapis|gstatic)/.test(r.url())) problems.push(`requestfailed: ${r.url()} ${r.failure()?.errorText}`) })
    page.on('response', (r) => { if (r.status() >= 400) problems.push(`${r.status()} ${r.url()}`) })

    const tag = `${slug} @ ${vp.name} ${vp.width}px`
    const nested = `${BASE}/${slug}/some/nested/route`
    const res = await page.goto(nested, { waitUntil: 'networkidle' })
    check(res.status() === 200, `${tag}: refresh of a nested route returns 200`)
    await page.waitForSelector('.ws', { timeout: 10000 }).catch(() => {})
    const m = await page.evaluate(() => {
      const de = document.documentElement
      const bar = document.querySelector('.demo-bar')
      const r = bar?.getBoundingClientRect()
      return {
        rendered: !!document.querySelector('.ws h1'), h1: document.querySelector('.ws h1')?.textContent,
        overflow: de.scrollWidth - de.clientWidth, vw: de.clientWidth,
        bar: bar ? { left: r.left, right: r.right, width: r.width, overflow: bar.scrollWidth - bar.clientWidth } : null,
        imgs: [...document.images].map((i) => i.complete && i.naturalWidth > 0),
        robots: [...document.querySelectorAll('meta[name=robots]')].map((x) => x.content),
      }
    })
    check(m.rendered, `${tag}: site rendered (h1 "${m.h1}")`)
    check(m.overflow <= 0, `${tag}: no horizontal scrolling (overflow ${m.overflow}px)`)
    check(!!m.bar && m.bar.width > 0 && m.bar.overflow <= 0 && m.bar.left >= 0 && m.bar.right <= m.vw + 0.5, `${tag}: AQVARION demo notice visible and inside the viewport`)
    check(m.imgs.every(Boolean), `${tag}: all ${m.imgs.length} image(s) loaded`)
    check(m.robots.length === 1 && /noindex/.test(m.robots[0]), `${tag}: a single noindex robots tag`)
    check(problems.length === 0, `${tag}: no console errors, CSP violations, failed or 4xx/5xx requests${problems.length ? ' -> ' + problems.join(' | ') : ''}`)

    if (vp.name !== 'tablet') {
      const link = await page.$('.ws nav a[href^="#"]:not(.brand)')
      if (link) { await link.click({ force: true }).catch(() => {}); await page.waitForTimeout(300); check(new URL(page.url()).pathname === `/${slug}/some/nested/route`, `${tag}: in-page navigation stays on the demo`) }
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
      await page.waitForTimeout(250)
      await page.screenshot({ path: path.join(OUT, `${slug}-${vp.name}-bottom.png`) })
    }
    await ctx.close()
  }
}

const ctx = await browser.newContext({ viewport: { width: 390, height: 700 }, isMobile: true })
const page = await ctx.newPage()
for (const p of ['/this-demo-does-not-exist', '/Bad_Slug!']) {
  const r = await page.goto(BASE + p, { waitUntil: 'networkidle' })
  check(r.status() === 404 && (await page.textContent('h1')) === 'Demo not found', `${p}: 404 page`)
}
await browser.close()
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll browser checks passed')
process.exit(failures ? 1 : 0)
