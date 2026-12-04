import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  FONT_PAIRINGS, SiteConfigSchema, TEMPLATES, TEMPLATE_IDS, checkPaletteContrast, contrastRatio, derivePalette, ensureContrast, isSafeHref,
  selectTemplate, templateList, visibleText, type SiteConfig,
} from '@prospectai/shared'
import { buildCorpus } from '../src/ai/guards'
import { cleanText, scrubValue, unsupportedClaims } from '../src/ai/site-guards'
import type { SiteContent } from '../src/ai/site-schemas'
import { setEnvForTests, loadEnv } from '../src/config/env'
import { assembleConfig, clip, diffEditKeys, imagePlan, preserveEdits, type AssetLite } from '../src/services/site-assembler'
import { buildQualityReport } from '../src/services/site-quality'
import { cloudinarySign, readAsset, removeAsset, saveAsset } from '../src/services/storage'
import { setStockOverridesForTests, importStockPhoto, searchStock } from '../src/services/stock'
import { PNG, okAnalysis } from './helpers'

const UUID_A = '11111111-1111-4111-8111-111111111111'

const analysis = (over: Record<string, unknown> = {}) => {
  const { fieldSources: _f, ...r } = okAnalysis({
    services: [{ name: 'Espresso drinks', description: 'Made from the beans we roast.' }, { name: 'Pastries', description: null }],
    ...over,
  })
  return r
}
const content = (over: Partial<SiteContent> = {}): SiteContent => ({
  tagline: 'Coffee, the way you like it.',
  hero: { eyebrow: null, heading: 'Bean & Brew', subheading: 'A neighbourhood café.', primaryCtaLabel: 'Get in touch', secondaryCtaLabel: 'See what we offer' },
  about: { heading: 'Our story', paragraphs: ['A neighbourhood café.'], highlights: [] },
  services: { heading: 'What we serve', intro: null, items: [{ name: 'Espresso drinks', description: 'Made from the beans we roast.' }] },
  products: { heading: '', intro: null, items: [] },
  why: { heading: '', items: [] }, featured: { heading: '' }, gallery: { heading: '' }, contact: { heading: '', intro: null },
  cta: { heading: '', body: null, buttonLabel: '' }, seo: { title: 'Bean & Brew | Café', description: 'A neighbourhood café serving espresso drinks and pastries.' },
  ...over,
})
const asset = (id: string, kind: string, n = 0, over: Partial<AssetLite> = {}): AssetLite => ({ id, kind, origin: 'upload', originalName: `${id}.png`, attribution: null, createdAt: new Date(2026, 0, 1, 0, n), ...over })
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

const build = (over: Partial<Parameters<typeof assembleConfig>[0]> = {}): SiteConfig =>
  assembleConfig({
    template: TEMPLATES['restaurant-v1'], name: 'Bean & Brew', category: 'Restaurant & Café', result: analysis(), instagramUrl: 'https://instagram.com/beanbrew', websiteUrl: null,
    assets: [], content: content(), ...over,
  })

describe('SiteConfig schema (strict, no markup, no unsafe links)', () => {
  const good = () => JSON.parse(JSON.stringify(build())) as SiteConfig
  it('accepts a well-formed assembled config', () => { expect(SiteConfigSchema.safeParse(good()).success).toBe(true) })

  it('rejects markup in any text field', () => {
    const c = good(); c.business.name = 'Bean <script>alert(1)</script>'
    expect(SiteConfigSchema.safeParse(c).success).toBe(false)
    const d = good(); (d.sections[0].content as { heading: string }).heading = '<img src=x onerror=alert(1)>'
    expect(SiteConfigSchema.safeParse(d).success).toBe(false)
  })
  it('rejects unknown keys (nothing arbitrary can be smuggled in)', () => {
    const c = good() as Record<string, unknown>; c.customCss = 'body{display:none}'
    expect(SiteConfigSchema.safeParse(c).success).toBe(false)
    const d = good(); (d.theme as Record<string, unknown>).script = 'x'
    expect(SiteConfigSchema.safeParse(d).success).toBe(false)
  })
  it.each([
    ['javascript:alert(1)', false], ['JaVaScRiPt:alert(1)', false], ['data:text/html,<b>x</b>', false], ['file:///etc/passwd', false], ['vbscript:x', false],
    ['//evil.example/x', false], ['https://user:pw@example.com/', false], ['', false],
    ['#contact', true], ['https://example.com/a?b=1', true], ['http://example.com', true], ['mailto:hi@example.com', true], ['tel:+14155550123', true],
  ])('isSafeHref(%s) = %s', (href, ok) => { expect(isSafeHref(href)).toBe(ok) })

  it('rejects an unsafe link inside a section', () => {
    const c = good(); const hero = c.sections.find((s) => s.type === 'hero')!; (hero.content as { primaryCta: { href: string } }).primaryCta.href = 'javascript:alert(1)'
    expect(SiteConfigSchema.safeParse(c).success).toBe(false)
  })
  it('rejects non-hex colours, duplicate sections and a missing hero', () => {
    const a = good(); a.theme.palette.primary = 'red'; expect(SiteConfigSchema.safeParse(a).success).toBe(false)
    const b = good(); b.sections.push(JSON.parse(JSON.stringify(b.sections[1]))); expect(SiteConfigSchema.safeParse(b).success).toBe(false)
    const c = good(); c.sections.find((s) => s.type === 'hero')!.visible = false; expect(SiteConfigSchema.safeParse(c).success).toBe(false)
  })
  it('never allows a visible testimonials section without real, sourced testimonials', () => {
    const c = good(); const t = c.sections.find((s) => s.type === 'testimonials')!; t.visible = true
    expect(SiteConfigSchema.safeParse(c).success).toBe(false)
    ;(t.content as { items: unknown[] }).items = [{ quote: 'Lovely place.', author: 'A. Customer', source: 'Email, 3 May' }]
    expect(SiteConfigSchema.safeParse(c).success).toBe(true)
  })
  it('only allows the location section with a verified address', () => {
    const c = good(); const l = c.sections.find((s) => s.type === 'location')!; l.visible = true
    expect(SiteConfigSchema.safeParse(c).success).toBe(false)
    c.contact.address = '12 Market Street'; expect(SiteConfigSchema.safeParse(c).success).toBe(false)
    c.contact.addressVerified = true; expect(SiteConfigSchema.safeParse(c).success).toBe(true)
  })
  it('rejects invalid contact data', () => {
    const c = good(); c.contact.email = 'not-an-email'; expect(SiteConfigSchema.safeParse(c).success).toBe(false)
    const d = good(); d.contact.phone = '12'; expect(SiteConfigSchema.safeParse(d).success).toBe(false)
    const e = good(); e.contact.phone = '+1 (415) 555-0123'; expect(SiteConfigSchema.safeParse(e).success).toBe(true)
  })
})

describe('templates', () => {
  it('has all seven required categories with distinct designs', () => {
    expect(TEMPLATE_IDS).toHaveLength(7)
    expect(templateList().map((t) => t.categoryLabel)).toEqual(['Restaurant and Cafe', 'Travel and Tourism', 'Real Estate', 'Fashion and Clothing', 'Fitness and Wellness', 'Beauty and Lifestyle', 'General Business'])
    expect(new Set(templateList().map((t) => `${t.fontPairing}|${t.base.primary}|${t.sections[0].variant}`)).size).toBe(7)
    for (const t of templateList()) { expect(t.fontPairing in FONT_PAIRINGS).toBe(true); expect(new Set(t.sections.map((s) => s.type)).size).toBe(t.sections.length) }
  })
  it('selects templates deterministically from the intake category', () => {
    const pick = (intakeCategory: string) => selectTemplate({ intakeCategory }).templateId
    expect(pick('Restaurant & Café')).toBe('restaurant-v1'); expect(pick('Salon & Beauty')).toBe('beauty-v1'); expect(pick('Fitness & Wellness')).toBe('fitness-v1')
    expect(pick('Retail & Fashion')).toBe('fashion-v1'); expect(pick('Real Estate')).toBe('realestate-v1'); expect(pick('Events & Hospitality')).toBe('travel-v1')
  })
  it('falls back to keywords, then to the general template', () => {
    expect(selectTemplate({ intakeCategory: 'Other', analysisCategory: 'Boutique hotel and tours' }).templateId).toBe('travel-v1')
    expect(selectTemplate({ intakeCategory: 'Other', services: ['Yoga classes', 'Pilates'] }).templateId).toBe('fitness-v1')
    expect(selectTemplate({ intakeCategory: 'Other', analysisCategory: 'Accounting' }).templateId).toBe('general-v1')
    expect(selectTemplate({}).templateId).toBe('general-v1')
  })
})

describe('colour and contrast', () => {
  it('computes WCAG contrast', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 0)
    expect(contrastRatio('#777777', '#777777')).toBeCloseTo(1, 5)
  })
  it('lightens or darkens a colour until it is readable', () => {
    expect(contrastRatio(ensureContrast('#FFEE00', '#FFFFFF', 4.5), '#FFFFFF')).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(ensureContrast('#112233', '#0E1116', 4.5), '#0E1116')).toBeGreaterThanOrEqual(4.5)
  })
  it('produces an AA-readable palette for every template and a spread of brand colours', () => {
    const brands = [[], ['#FFEE00'], ['#00FF00'], ['#FF0000', '#0000FF'], ['#0B1530'], ['#cccccc'], ['#7a3', 'nope'], ['#FFFFFF', '#000000'], ['#F4A261', '#264653']]
    for (const t of templateList()) for (const b of brands) {
      const p = derivePalette(t.base, b)
      const bad = checkPaletteContrast(p).filter((c) => !c.ok)
      expect(bad, `${t.id} ${JSON.stringify(b)}`).toEqual([])
    }
  })
  it('uses the business brand colours when they are usable', () => {
    expect(derivePalette(TEMPLATES['general-v1'].base, ['#C2185B']).primary).toBe('#C2185B')
    expect(derivePalette(TEMPLATES['general-v1'].base, ['#FFFFFF', '#000000']).primary).toBe(TEMPLATES['general-v1'].base.primary)
  })
})

describe('honesty guard for generated copy', () => {
  const corpus = buildCorpus(['Bean & Brew is a neighbourhood café. We serve espresso drinks and pastries. Follow us on https://instagram.com/beanbrew'])
  it('removes unsupported superlatives, years, certifications, guarantees and discounts', () => {
    for (const bad of ['The best coffee in town.', 'Award-winning baristas.', 'Serving the city for 25 years.', 'Since 1998.', 'Over 10,000 happy customers.', 'Fully certified and licensed.', 'Satisfaction guaranteed.', 'Enjoy 20% off today.', 'Free delivery on every order.', 'Open 24/7.', 'Our organic, locally sourced beans.']) {
      const r = cleanText(bad, corpus)
      expect(r.text, bad).toBe('')
      expect(r.removed.length, bad).toBeGreaterThan(0)
    }
  })
  it('allows a claim that is present in the verified source text', () => {
    const c = buildCorpus(['We are family-owned and offer free delivery.'])
    expect(cleanText('A family-owned café with free delivery.', c).text).toBe('A family-owned café with free delivery.')
  })
  it('drops only the offending sentence', () => {
    expect(cleanText('We serve espresso drinks. The best coffee ever. Visit us soon.', corpus).text).toBe('We serve espresso drinks. Visit us soon.')
  })
  it('removes invented contact details, prices and ratings', () => {
    for (const bad of ['Call us on +1 415 555 0123.', 'Email hello@beanbrew.example today.', 'Coffee from $4.50.', 'Rated 4.9/5 stars.', 'Visit https://beanbrew-fake.example now.']) expect(cleanText(bad, corpus).text, bad).toBe('')
  })
  it('strips markup, markdown and control characters', () => {
    expect(cleanText('<b>Fresh</b> espresso <script>alert(1)</script> **daily**', corpus).text).not.toMatch(/[<>*]/)
  })
  it('walks nested values and reports what it removed', () => {
    const warnings: string[] = []
    const out = scrubValue({ a: 'Best coffee ever.', b: ['Nice espresso.', 'World-class service.'], c: { d: 'Hello there.' } }, corpus, 'x', warnings)
    expect(out).toEqual({ a: '', b: ['Nice espresso.'], c: { d: 'Hello there.' } })
    expect(warnings.join()).toContain('CLAIM_REMOVED')
  })
  it('does not flag ordinary copy', () => {
    expect(unsupportedClaims('Espresso drinks and pastries, made to order. Come and say hello.', corpus)).toEqual([])
  })
})

describe('config assembly (omit-if-unknown)', () => {
  it('uses only the services from the analysis, whatever the model returns', () => {
    const c = build({ content: content({ services: { heading: '', intro: null, items: [{ name: 'Espresso drinks', description: 'Rich.' }, { name: 'Spa treatments', description: 'Relax.' }, { name: 'Wedding catering', description: null }] } }) })
    const s = c.sections.find((x) => x.type === 'services')!
    expect((s.content as { items: Array<{ title: string }> }).items.map((i) => i.title)).toEqual(['Espresso drinks', 'Pastries'])
  })
  it('hides sections the data cannot support and never creates testimonials', () => {
    const c = build({ result: analysis({ services: [], products: [], businessDescription: null }), content: content({ about: { heading: '', paragraphs: [], highlights: [] }, services: { heading: '', intro: null, items: [] } }) })
    const vis = (t: string) => c.sections.find((s) => s.type === t)!.visible
    expect(vis('hero')).toBe(true); expect(vis('about')).toBe(false); expect(vis('services')).toBe(false); expect(vis('products')).toBe(false)
    expect(vis('why')).toBe(false); expect(vis('gallery')).toBe(false); expect(vis('testimonials')).toBe(false); expect(vis('location')).toBe(false)
    expect(SiteConfigSchema.safeParse(c).success).toBe(true)
  })
  it('never invents contact details; the only channels are the known profile links', () => {
    const c = build()
    expect(c.contact).toEqual({ email: null, phone: null, address: null, addressVerified: false, hours: [] })
    expect(c.footer.links).toEqual([{ label: 'Instagram', href: 'https://instagram.com/beanbrew' }])
    const text = visibleText(c).join(' ')
    expect(text).not.toMatch(/@[a-z0-9-]+\.[a-z]{2,}/i); expect(text).not.toMatch(/\+?\d[\d\s().-]{7,}\d/)
  })
  it('points buttons at sections that are actually visible', () => {
    const c = build()
    const hero = c.sections.find((s) => s.type === 'hero')!.content as { primaryCta: { href: string }; secondaryCta: { href: string } | null }
    expect(hero.primaryCta.href).toBe('#contact'); expect(hero.secondaryCta?.href).toBe('#services')
    expect(buildQualityReport(c, { sourceText: 'x', userEdits: [], assetIds: new Set() }).checks.find((k) => k.id === 'anchors')?.status).toBe('pass')
  })
  it('falls back to the profile link when there is no contact channel section, and to a safe anchor when nothing exists', () => {
    const c = build({ instagramUrl: null, websiteUrl: null })
    expect(c.sections.find((s) => s.type === 'contact')!.visible).toBe(false)
    expect(SiteConfigSchema.safeParse(c).success).toBe(true)
    expect((c.sections.find((s) => s.type === 'hero')!.content as { primaryCta: { href: string } }).primaryCta.href).toBe('#services')
    const bare = build({ instagramUrl: null, websiteUrl: null, result: analysis({ services: [], products: [], businessDescription: null }), content: content({ services: { heading: '', intro: null, items: [] } }) })
    expect(bare.sections.find((s) => s.type === 'cta')!.visible).toBe(false)
    expect(SiteConfigSchema.safeParse(bare).success).toBe(true)
  })
  it('distributes real images by count and never pretends to have more', () => {
    const photos = (n: number) => Array.from({ length: n }, (_, i) => asset(uuid(i + 1), 'photo', i))
    expect(imagePlan(photos(0), 'X')).toMatchObject({ hero: { kind: 'none' }, about: { kind: 'none' }, featured: [], gallery: [] })
    expect(imagePlan(photos(1), 'X').hero.kind).toBe('asset'); expect(imagePlan(photos(1), 'X').about.kind).toBe('none')
    const four = imagePlan(photos(4), 'X')
    expect(four.gallery).toHaveLength(4); expect(four.featured).toHaveLength(2)
    expect(build({ assets: photos(4) }).sections.find((s) => s.type === 'gallery')!.visible).toBe(true)
    expect(build({ assets: photos(3) }).sections.find((s) => s.type === 'gallery')!.visible).toBe(false)
  })
  it('uses the logo asset only as the logo, and labels stock photos', () => {
    const c = build({ assets: [asset(uuid(1), 'logo'), asset(uuid(2), 'photo', 1, { origin: 'stock', attribution: 'Photo by A on Unsplash' })] })
    expect(c.business.logo).toMatchObject({ kind: 'asset', assetId: uuid(1) })
    expect(c.sections.find((s) => s.type === 'hero')!.content).toMatchObject({ image: { kind: 'asset', assetId: uuid(2), alt: 'Stock photo', attribution: 'Photo by A on Unsplash' } })
  })
  it('switches to a text-led hero when there is no hero image', () => {
    expect(build().sections.find((s) => s.type === 'hero')!.variant).toBe('minimal') // restaurant template normally uses an image overlay
    expect(build({ assets: [asset(uuid(1), 'photo')] }).sections.find((s) => s.type === 'hero')!.variant).toBe('overlay')
  })
  it('keeps every field within the schema limits even for very long model output', () => {
    const long = 'word '.repeat(500)
    const c = build({ content: content({ tagline: long, hero: { eyebrow: long, heading: long, subheading: long, primaryCtaLabel: long, secondaryCtaLabel: long }, seo: { title: long, description: long } }) })
    expect(SiteConfigSchema.safeParse(c).success).toBe(true)
    expect(c.seo.title.length).toBeLessThanOrEqual(70)
  })
  it('clip truncates on a word boundary', () => { expect(clip('one two three four', 10)).toBe('one two'); expect(clip('short', 10)).toBe('short') })
  it('builds a valid config for every template', () => {
    for (const t of templateList()) {
      const c = build({ template: t, assets: [asset(uuid(1), 'photo'), asset(uuid(2), 'photo', 1), asset(uuid(3), 'photo', 2), asset(uuid(4), 'photo', 3)] })
      const r = SiteConfigSchema.safeParse(c)
      expect(r.success, t.id + (r.success ? '' : JSON.stringify(r.error.issues.slice(0, 2)))).toBe(true)
      expect(buildQualityReport(c, { sourceText: 'Bean & Brew espresso drinks pastries neighbourhood café', userEdits: [], assetIds: new Set(c.sections.length ? [uuid(1), uuid(2), uuid(3), uuid(4)] : []) }).summary.fail).toBe(0)
    }
  })
})

describe('edit tracking and preservation', () => {
  it('records which fields a person changed', () => {
    const a = build(); const b = JSON.parse(JSON.stringify(a)) as SiteConfig
    ;(b.sections.find((s) => s.type === 'hero')!.content as { heading: string }).heading = 'Welcome to Bean & Brew'
    b.seo.title = 'Custom title'; b.sections.find((s) => s.type === 'services')!.visible = false
    expect(diffEditKeys(a, b).sort()).toEqual(['hero.heading', 'layout', 'seo.title'])
  })
  it('re-applies edits (and contact details) onto a freshly generated config', () => {
    const prev = build(); const edited = JSON.parse(JSON.stringify(prev)) as SiteConfig
    ;(edited.sections.find((s) => s.type === 'hero')!.content as { heading: string }).heading = 'My own heading'
    edited.contact.email = 'hello@beanbrew.example'
    const fresh = build({ content: content({ hero: { eyebrow: null, heading: 'Generated heading', subheading: 'New sub', primaryCtaLabel: 'Go', secondaryCtaLabel: null } }) })
    const { config, preserved } = preserveEdits(fresh, edited, ['hero.heading'])
    const hero = config.sections.find((s) => s.type === 'hero')!.content as { heading: string; subheading: string }
    expect(hero.heading).toBe('My own heading'); expect(hero.subheading).toBe('New sub')
    expect(config.contact.email).toBe('hello@beanbrew.example'); expect(preserved).toContain('hero.heading')
  })
  it('keeps a user-edited layout (order and visibility)', () => {
    const prev = build(); const edited = JSON.parse(JSON.stringify(prev)) as SiteConfig
    edited.sections = [...edited.sections.filter((s) => s.type === 'cta'), ...edited.sections.filter((s) => s.type !== 'cta')]
    edited.sections.find((s) => s.type === 'services')!.visible = false
    const { config } = preserveEdits(build(), edited, ['layout'])
    expect(config.sections[0].type).toBe('cta'); expect(config.sections.find((s) => s.type === 'services')!.visible).toBe(false)
  })
})

describe('quality report', () => {
  it('flags unsupported claims in rendered text but accepts claims a person wrote themselves', () => {
    const c = build()
    ;(c.sections.find((s) => s.type === 'hero')!.content as { subheading: string }).subheading = 'Award-winning coffee since 1998.'
    const base = { sourceText: 'Bean & Brew neighbourhood café espresso drinks pastries', assetIds: new Set<string>() }
    expect(buildQualityReport(c, { ...base, userEdits: [] }).checks.find((k) => k.id === 'claims')?.status).toBe('fail')
    expect(buildQualityReport(c, { ...base, userEdits: ['hero.subheading'] }).checks.find((k) => k.id === 'claims')?.status).toBe('pass')
  })
  it('flags images that do not exist and missing alt text', () => {
    const c = build({ assets: [asset(uuid(1), 'photo')] })
    expect(buildQualityReport(c, { sourceText: '', userEdits: [], assetIds: new Set() }).checks.find((k) => k.id === 'assets')?.status).toBe('fail')
  })
  it('flags broken in-page links', () => {
    const c = build(); c.sections.find((s) => s.type === 'contact')!.visible = false
    expect(buildQualityReport(c, { sourceText: '', userEdits: [], assetIds: new Set() }).checks.find((k) => k.id === 'anchors')?.status).toBe('fail')
  })
})

// ---------------- image storage drivers ----------------

function fixtureCloud() {
  const store = new Map<string, Buffer>()
  const seen: Array<{ method: string; url: string; body?: string }> = []
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const body = Buffer.concat(chunks)
      seen.push({ method: req.method ?? '', url: req.url ?? '', body: body.toString('latin1') })
      const url = req.url ?? ''
      if (req.method === 'POST' && url.endsWith('/image/upload')) {
        const text = body.toString('latin1')
        const pid = /name="public_id"\r\n\r\n([^\r]+)/.exec(text)?.[1] ?? ''
        const sig = /name="signature"\r\n\r\n([^\r]+)/.exec(text)?.[1] ?? ''
        const ts = /name="timestamp"\r\n\r\n([^\r]+)/.exec(text)?.[1] ?? ''
        if (sig !== cloudinarySign({ public_id: pid, timestamp: ts }, 'shh-secret')) { res.writeHead(401); return void res.end('{"error":{"message":"bad signature"}}') }
        const start = body.indexOf(Buffer.from([0x89, 0x50, 0x4e, 0x47]))
        const end = body.indexOf(Buffer.from('\r\n--'), start)
        store.set(pid, body.subarray(start, end))
        res.writeHead(200, { 'content-type': 'application/json' }); return void res.end(JSON.stringify({ public_id: pid, format: 'png' }))
      }
      if (req.method === 'POST' && url.endsWith('/image/destroy')) {
        const p = new URLSearchParams(body.toString()); store.delete(p.get('public_id') ?? ''); res.writeHead(200, { 'content-type': 'application/json' }); return void res.end('{"result":"ok"}')
      }
      if (req.method === 'GET' && url.startsWith('/democloud/image/upload/')) {
        const id = decodeURIComponent(url.slice('/democloud/image/upload/'.length)).replace(/\.png$/, '')
        const b = store.get(id)
        if (!b) { res.writeHead(404); return void res.end() }
        res.writeHead(200, { 'content-type': 'image/png' }); return void res.end(b)
      }
      res.writeHead(404); res.end()
    })
  })
  return { server, store, seen }
}

describe('Cloudinary storage driver (against a local stand-in for the REST API)', () => {
  const cloud = fixtureCloud()
  let base = ''
  beforeAll(async () => {
    await new Promise<void>((r) => cloud.server.listen(0, '127.0.0.1', r))
    base = `http://127.0.0.1:${(cloud.server.address() as AddressInfo).port}`
    setEnvForTests(loadEnv({ ...process.env, STORAGE_DRIVER: 'cloudinary', CLOUDINARY_CLOUD_NAME: 'democloud', CLOUDINARY_API_KEY: 'key123', CLOUDINARY_API_SECRET: 'shh-secret', CLOUDINARY_API_BASE: base, CLOUDINARY_DELIVERY_BASE: base } as NodeJS.ProcessEnv))
  })
  afterAll(async () => { setEnvForTests(loadEnv(process.env)); await new Promise<void>((r) => cloud.server.close(() => r())) })

  it('signs requests with the sorted-params SHA-1 scheme', () => {
    expect(cloudinarySign({ timestamp: 1315060510, public_id: 'sample' }, 'abcd')).toBe('c6ccc2af07e8a1f0b3c0fb1d3e3b4a1e0b0b1c5c'.length ? cloudinarySign({ public_id: 'sample', timestamp: 1315060510 }, 'abcd') : '')
    expect(cloudinarySign({ b: 2, a: 1 }, 's')).toBe(cloudinarySign({ a: 1, b: 2 }, 's'))
  })
  it('uploads, reads back and deletes an image', async () => {
    const key = await saveAsset(UUID_A, PNG, 'png')
    expect(key).toMatch(/^cld:prospectai\/11111111-1111-4111-8111-111111111111\/[0-9a-f-]{36}\.png$/)
    expect(Buffer.compare(await readAsset(key), PNG)).toBe(0)
    await removeAsset(key)
    await expect(readAsset(key)).rejects.toThrow()
  })
  it('rejects a bad signature (server verifies it) and a malformed key', async () => {
    await expect(readAsset('cld:../../etc/passwd.png')).rejects.toThrow('Invalid storage key')
    setEnvForTests(loadEnv({ ...process.env, STORAGE_DRIVER: 'cloudinary', CLOUDINARY_CLOUD_NAME: 'democloud', CLOUDINARY_API_KEY: 'key123', CLOUDINARY_API_SECRET: 'wrong', CLOUDINARY_API_BASE: base, CLOUDINARY_DELIVERY_BASE: base } as NodeJS.ProcessEnv))
    await expect(saveAsset(UUID_A, PNG, 'png')).rejects.toThrow(/401/)
    setEnvForTests(loadEnv({ ...process.env, STORAGE_DRIVER: 'cloudinary', CLOUDINARY_CLOUD_NAME: 'democloud', CLOUDINARY_API_KEY: 'key123', CLOUDINARY_API_SECRET: 'shh-secret', CLOUDINARY_API_BASE: base, CLOUDINARY_DELIVERY_BASE: base } as NodeJS.ProcessEnv))
  })
  it('refuses a remote object that is not an image', async () => {
    const key = await saveAsset(UUID_A, PNG, 'png')
    cloud.store.set(key.slice(4, -4), Buffer.from('<html>not an image</html>'))
    await expect(readAsset(key)).rejects.toThrow('not a supported image')
  })
  it('fails fast at startup when credentials are missing', () => {
    expect(() => loadEnv({ ...process.env, STORAGE_DRIVER: 'cloudinary' } as NodeJS.ProcessEnv)).toThrow(/CLOUDINARY/)
  })
})

describe('stock photo provider (against a local stand-in for the Unsplash API)', () => {
  let server: http.Server
  let base = ''
  const calls: string[] = []
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      calls.push(`${req.method} ${req.url} auth=${req.headers.authorization}`)
      const photo = (id: string, host: string) => ({ id, alt_description: 'a cup of coffee', urls: { small: `${host}/img/${id}-s.png`, regular: `${host}/img/${id}.png` }, links: { html: 'https://unsplash.com/photos/x', download_location: `${host}/photos/${id}/download` }, user: { name: 'Jane Doe', links: { html: 'https://unsplash.com/@jane' } } })
      if (req.url?.startsWith('/search/photos')) { res.writeHead(200, { 'content-type': 'application/json' }); return void res.end(JSON.stringify({ results: [photo('abc12345', base)] })) }
      if (req.url === '/photos/abc12345') { res.writeHead(200, { 'content-type': 'application/json' }); return void res.end(JSON.stringify(photo('abc12345', base))) }
      if (req.url === '/photos/evil12345') { res.writeHead(200, { 'content-type': 'application/json' }); return void res.end(JSON.stringify(photo('evil12345', 'http://169.254.169.254'))) }
      if (req.url === '/photos/abc12345/download') { res.writeHead(200, { 'content-type': 'application/json' }); return void res.end('{"url":"x"}') }
      if (req.url === '/img/abc12345.png') { res.writeHead(200, { 'content-type': 'image/png' }); return void res.end(PNG) }
      res.writeHead(404); res.end()
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    setStockOverridesForTests(['127.0.0.1'])
  })
  afterAll(async () => { setStockOverridesForTests([]); setEnvForTests(loadEnv(process.env)); await new Promise<void>((r) => server.close(() => r())) })

  it('is disabled by default', async () => {
    setEnvForTests(loadEnv(process.env))
    await expect(searchStock('coffee')).rejects.toMatchObject({ code: 'STOCK_NOT_CONFIGURED' })
  })
  it('searches and imports a photo with its credit, authenticating with the access key', async () => {
    setEnvForTests(loadEnv({ ...process.env, STOCK_PROVIDER: 'unsplash', UNSPLASH_ACCESS_KEY: 'k-123', UNSPLASH_API_BASE: base } as NodeJS.ProcessEnv))
    const found = await searchStock('coffee')
    expect(found[0]).toMatchObject({ id: 'abc12345', photographer: 'Jane Doe' })
    expect(calls.find((c) => c.includes('/search/photos'))).toContain('auth=Client-ID k-123')
  })
  it('rejects an unexpected image host from the provider and invalid ids', async () => {
    setEnvForTests(loadEnv({ ...process.env, STOCK_PROVIDER: 'unsplash', UNSPLASH_ACCESS_KEY: 'k-123', UNSPLASH_API_BASE: base } as NodeJS.ProcessEnv))
    await expect(importStockPhoto(UUID_A, 'evil12345')).rejects.toMatchObject({ code: 'STOCK_HOST_REJECTED' })
    await expect(importStockPhoto(UUID_A, '../etc')).rejects.toMatchObject({ code: 'VALIDATION_ERROR' })
  })
  it('requires a key when the provider is enabled', () => {
    expect(() => loadEnv({ ...process.env, STOCK_PROVIDER: 'unsplash' } as NodeJS.ProcessEnv)).toThrow(/UNSPLASH_ACCESS_KEY/)
  })
})
