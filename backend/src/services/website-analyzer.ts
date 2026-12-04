import * as cheerio from 'cheerio'
import type { SafeFetchResult } from '../security/safe-fetch'

export interface AuditFinding {
  id: string
  severity: 'high' | 'medium' | 'low'
  /** Concrete, reproducible observation backing the finding. */
  evidence: string
  /** 'measured' findings are direct counts/flags; 'heuristic' ones depend on pattern matching. */
  basis: 'measured' | 'heuristic'
}

export interface WebsiteSnapshot {
  finalUrl: string
  redirects: string[]
  truncated: boolean
  title: string | null
  metaDescription: string | null
  language: string | null
  openGraph: Record<string, string>
  themeColor: string | null
  headings: { level: 1 | 2 | 3; text: string }[]
  paragraphs: string[]
  navLinks: string[]
  ctas: string[]
  services: string[]
  images: { src: string; alt: string | null }[]
  logoCandidate: string | null
  cssColors: string[]
  textLength: number
  usesHttps: boolean
  hasViewportMeta: boolean
  viewportContent: string | null
  hasFavicon: boolean
  hasDoctype: boolean
  legacyTagCount: number
  mediaQueryCount: number
}

const CTA_RE = /\b(book|contact|call|get started|get a quote|quote|buy|shop|order|reserve|reservation|appointment|schedule|sign up|subscribe|enquire|inquire|learn more|request|try|join|whatsapp|visit)\b/i
const SERVICE_HINT = /(service|offer|menu|treatment|product|what we do|solutions|packages|classes|programs?)/i

const clean = (s: string) => s.replace(/\s+/g, ' ').trim()
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

function abs(base: string, href: string | undefined): string | null {
  if (!href) return null
  try {
    const u = new URL(href, base)
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null
  } catch { return null }
}

export function analyzeHtml(res: Pick<SafeFetchResult, 'body' | 'finalUrl' | 'redirects' | 'truncated'>): WebsiteSnapshot {
  const html = res.body
  const $ = cheerio.load(html)
  const base = res.finalUrl

  const styleText = $('style').map((_, e) => $(e).text()).get().join('\n')
  const cssColors = [...new Set((styleText.match(/#[0-9a-fA-F]{6}\b/g) ?? []).map((c) => c.toLowerCase()))].slice(0, 12)
  const mediaQueryCount = (styleText.match(/@media/g) ?? []).length
  const legacyTagCount = $('font, center, marquee, blink, frameset, frame').length

  const og: Record<string, string> = {}
  $('meta[property^="og:"]').each((_, e) => {
    const k = $(e).attr('property'); const v = $(e).attr('content')
    if (k && v) og[k] = clip(clean(v), 300)
  })

  const viewportContent = $('meta[name="viewport"]').attr('content') ?? null
  const hasFavicon = $('link[rel~="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]').length > 0

  const navLinks = [...new Set($('nav a, header a').map((_, e) => clean($(e).text())).get().filter((t) => t && t.length <= 40))].slice(0, 20)

  const ctaCandidates = $('a, button').map((_, e) => clean($(e).text())).get().filter((t) => t && t.length <= 50 && CTA_RE.test(t))
  const ctas = [...new Set(ctaCandidates)].slice(0, 12)

  const images: WebsiteSnapshot['images'] = []
  $('img').each((_, e) => {
    const src = abs(base, $(e).attr('src') ?? $(e).attr('data-src'))
    if (src) images.push({ src, alt: $(e).attr('alt')?.trim() || null })
  })

  const logoEl = $('img').filter((_, e) => /logo/i.test(`${$(e).attr('class') ?? ''} ${$(e).attr('id') ?? ''} ${$(e).attr('alt') ?? ''} ${$(e).attr('src') ?? ''}`)).first()
  const logoCandidate = abs(base, logoEl.attr('src')) ?? abs(base, $('link[rel="apple-touch-icon"]').attr('href')) ?? abs(base, og['og:image'])

  // Text extraction on a copy with non-content nodes removed.
  $('script, style, noscript, svg, template, iframe').remove()
  const headings: WebsiteSnapshot['headings'] = []
  $('h1, h2, h3').each((_, e) => {
    const t = clean($(e).text())
    if (t) headings.push({ level: Number(e.tagName.slice(1)) as 1 | 2 | 3, text: clip(t, 160) })
  })
  const paragraphs = $('p, li').map((_, e) => clean($(e).text())).get().filter((t) => t.length >= 25).slice(0, 60).map((t) => clip(t, 400))

  // Services: list items / headings sitting under sections that look like offerings.
  const services: string[] = []
  $('section, div').each((_, el) => {
    const label = `${$(el).attr('id') ?? ''} ${$(el).attr('class') ?? ''}`
    if (SERVICE_HINT.test(label)) {
      $(el).find('h2, h3, h4, li').slice(0, 15).each((__, c) => {
        const t = clean($(c).text())
        if (t && t.length <= 80) services.push(t)
      })
    }
  })

  const bodyText = clean($('body').text())

  return {
    finalUrl: base,
    redirects: res.redirects,
    truncated: res.truncated,
    title: clip(clean($('title').first().text()), 200) || null,
    metaDescription: clean($('meta[name="description"]').attr('content') ?? '') || null,
    language: $('html').attr('lang')?.trim() || null,
    openGraph: og,
    themeColor: $('meta[name="theme-color"]').attr('content')?.trim() || null,
    headings: headings.slice(0, 40),
    paragraphs,
    navLinks,
    ctas,
    services: [...new Set(services)].slice(0, 20),
    images: images.slice(0, 30),
    logoCandidate,
    cssColors,
    textLength: bodyText.length,
    usesHttps: new URL(base).protocol === 'https:',
    hasViewportMeta: viewportContent !== null,
    viewportContent,
    hasFavicon,
    hasDoctype: /^\s*(<\?xml[^>]*>\s*)?<!doctype\s+html/i.test(html),
    legacyTagCount,
    mediaQueryCount,
  }
}

/** Evidence-backed findings only. Every finding states the observation it rests on. */
export function auditSnapshot(s: WebsiteSnapshot): AuditFinding[] {
  const f: AuditFinding[] = []
  const add = (x: AuditFinding) => f.push(x)

  if (!s.hasViewportMeta) {
    add({ id: 'no-viewport', severity: 'high', basis: 'measured', evidence: 'No <meta name="viewport"> tag was found in the HTML, so mobile browsers will render the desktop layout.' })
  } else if (!/width\s*=\s*device-width/i.test(s.viewportContent ?? '')) {
    add({ id: 'viewport-not-responsive', severity: 'medium', basis: 'measured', evidence: `Viewport meta is "${s.viewportContent}" and does not set width=device-width.` })
  }
  if (!s.usesHttps) add({ id: 'no-https', severity: 'high', basis: 'measured', evidence: `The page was served over HTTP (${s.finalUrl}).` })
  if (!s.title) add({ id: 'missing-title', severity: 'medium', basis: 'measured', evidence: 'The page has no <title> element.' })
  else if (s.title.length > 70) add({ id: 'long-title', severity: 'low', basis: 'measured', evidence: `The <title> is ${s.title.length} characters (search results typically truncate near 60–70).` })
  if (!s.metaDescription) add({ id: 'missing-meta-description', severity: 'medium', basis: 'measured', evidence: 'No meta description was found.' })
  const h1 = s.headings.filter((h) => h.level === 1).length
  if (h1 === 0) add({ id: 'missing-h1', severity: 'medium', basis: 'measured', evidence: 'No <h1> heading was found on the page.' })
  else if (h1 > 1) add({ id: 'multiple-h1', severity: 'low', basis: 'measured', evidence: `${h1} <h1> headings were found.` })
  const noAlt = s.images.filter((i) => !i.alt).length
  if (s.images.length > 0 && noAlt > 0) {
    add({ id: 'images-missing-alt', severity: noAlt / s.images.length > 0.5 ? 'medium' : 'low', basis: 'measured', evidence: `${noAlt} of ${s.images.length} images have no alt text.` })
  }
  if (s.legacyTagCount > 0) add({ id: 'legacy-markup', severity: 'medium', basis: 'measured', evidence: `${s.legacyTagCount} legacy presentational tags (font/center/marquee/frame) were found.` })
  if (!s.hasDoctype) add({ id: 'no-doctype', severity: 'low', basis: 'measured', evidence: 'No HTML5 doctype was found at the start of the document.' })
  if (!s.hasFavicon) add({ id: 'no-favicon', severity: 'low', basis: 'measured', evidence: 'No favicon/touch-icon link was found.' })
  if (Object.keys(s.openGraph).length === 0) add({ id: 'no-open-graph', severity: 'low', basis: 'measured', evidence: 'No Open Graph (og:*) tags were found, so shared links will have no designed preview.' })
  if (s.textLength < 300) add({ id: 'thin-content', severity: 'medium', basis: 'heuristic', evidence: `Only ${s.textLength} characters of text were found in the HTML. The site may be image-only or rendered with JavaScript, which this analysis does not execute.` })
  if (s.ctas.length === 0) add({ id: 'no-cta-detected', severity: 'low', basis: 'heuristic', evidence: 'No link or button text matching common call-to-action wording (book, contact, call, quote…) was detected.' })
  return f
}
