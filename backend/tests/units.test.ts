import { describe, expect, it } from 'vitest'
import { applyFabricationGuard, buildCorpus, clampScores, computeConfidence, reconcileFieldSources } from '../src/ai/guards'
import { EditResultSchema } from '../src/ai/schemas'
import { parseInstagramUrl } from '../src/services/instagram'
import { sniffImage } from '../src/services/storage'
import { analyzeHtml, auditSnapshot } from '../src/services/website-analyzer'
import { GOOD_HTML, LEGACY_HTML, PNG, okAnalysis, okScore } from './helpers'

describe('parseInstagramUrl', () => {
  it.each([
    ['https://instagram.com/bean.and.brew', 'bean.and.brew'], ['https://www.instagram.com/Bean_Brew/', 'Bean_Brew'],
    ['instagram.com/cafe', 'cafe'], ['https://m.instagram.com/cafe?igsh=abc#x', 'cafe'], ['http://instagram.com/@cafe', 'cafe'],
  ])('accepts %s', (url, handle) => {
    const p = parseInstagramUrl(url)
    expect(p.handle).toBe(handle)
    expect(p.url).toBe(`https://www.instagram.com/${handle}/`)
  })
  it.each([
    [''], ['   '], ['not a url'], ['https://facebook.com/cafe'], ['https://instagram.com/'], ['https://instagram.com/p/Cabc123/'],
    ['https://instagram.com/reel/abc/'], ['https://instagram.com/cafe/reels/'], ['https://instagram.com/explore/tags/x/'],
    ['https://instagram.com/accounts/login/'], ['https://instagram.com/bad..name'], ['https://instagram.com/' + 'a'.repeat(31)],
    ['https://instagram.com.evil.com/cafe'], ['javascript:alert(1)'],
  ])('rejects %j', (url) => {
    expect(() => parseInstagramUrl(url)).toThrow()
  })
})

describe('sniffImage', () => {
  it('detects real image types and rejects disguised files', () => {
    expect(sniffImage(PNG)?.mime).toBe('image/png')
    expect(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]))?.mime).toBe('image/jpeg')
    expect(sniffImage(Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBP')]))?.mime).toBe('image/webp')
    expect(sniffImage(Buffer.from('<svg onload=alert(1)>'))).toBeNull()
    expect(sniffImage(Buffer.from('GIF89a....'))).toBeNull()
    expect(sniffImage(Buffer.from('<?php echo 1;'))).toBeNull()
  })
})

describe('website analyzer', () => {
  const res = (body: string) => ({ body, finalUrl: 'https://lotus.example.com/', redirects: [], truncated: false })
  it('extracts title, metadata, headings, services, CTAs, images, logo and colours', () => {
    const s = analyzeHtml(res(GOOD_HTML))
    expect(s.title).toContain('Lotus Yoga')
    expect(s.metaDescription).toContain('Yoga classes')
    expect(s.headings.map((h) => h.text)).toContain('Find your balance')
    expect(s.services).toEqual(expect.arrayContaining(['Vinyasa flow', 'Yin yoga']))
    expect(s.ctas).toContain('Book a class')
    expect(s.navLinks).toEqual(expect.arrayContaining(['Classes', 'Contact']))
    expect(s.images).toHaveLength(3)
    expect(s.logoCandidate).toBe('https://lotus.example.com/logo.png')
    expect(s.cssColors).toContain('#2a6f6b')
    expect(s.themeColor).toBe('#2a6f6b')
    expect(s.hasViewportMeta).toBe(true)
    expect(s.mediaQueryCount).toBe(1)
  })
  it('a well-formed page yields only minor findings, each with evidence', () => {
    const findings = auditSnapshot(analyzeHtml(res(GOOD_HTML)))
    expect(findings.every((f) => f.evidence.length > 10)).toBe(true)
    expect(findings.find((f) => f.id === 'no-viewport')).toBeUndefined()
    expect(findings.find((f) => f.id === 'images-missing-alt')?.evidence).toBe('1 of 3 images have no alt text.')
  })
  it('flags a legacy page with measurable evidence only', () => {
    const findings = auditSnapshot(analyzeHtml(res(LEGACY_HTML)))
    const ids = findings.map((f) => f.id)
    expect(ids).toEqual(expect.arrayContaining(['no-viewport', 'legacy-markup', 'missing-title', 'missing-meta-description', 'no-doctype', 'images-missing-alt', 'thin-content']))
    expect(findings.find((f) => f.id === 'legacy-markup')?.evidence).toMatch(/2 legacy presentational tags/)
    expect(findings.find((f) => f.id === 'thin-content')?.basis).toBe('heuristic')
  })
  it('flags HTTP-only sites', () => {
    const f = auditSnapshot(analyzeHtml({ ...res(GOOD_HTML), finalUrl: 'http://lotus.example.com/' }))
    expect(f.find((x) => x.id === 'no-https')?.evidence).toContain('http://lotus.example.com/')
  })
  it('survives malformed HTML and empty input', () => {
    expect(() => analyzeHtml(res('<div><p>unclosed'))).not.toThrow()
    expect(analyzeHtml(res('')).textLength).toBe(0)
  })
})

describe('fabrication guard', () => {
  const corpus = buildCorpus(['Call us on 020 7946 0958 or email hello@cafe.com. Flat white £3.50. Visit https://cafe.com'])
  it('keeps contact/price details that appear in the source', () => {
    const out = okAnalysis({ businessDescription: 'Email hello@cafe.com or call 020 7946 0958. Flat white £3.50.' })
    const { output, warnings } = applyFabricationGuard(out, corpus)
    expect(output.businessDescription).toContain('hello@cafe.com')
    expect(output.businessDescription).toContain('£3.50')
    expect(warnings).toHaveLength(0)
  })
  it('removes invented emails, phones, prices, ratings and URLs', () => {
    const out = okAnalysis({
      businessDescription: 'Great café, contact info@fake.com or +1 (555) 123-4567, rated 4.9 stars, coffee from $2.00, see www.fake.com',
      services: [{ name: 'Brunch', description: 'Brunch for $25' }],
    })
    const { output, warnings } = applyFabricationGuard(out, corpus)
    for (const bad of ['info@fake.com', '555', '4.9 stars', '$2.00', 'www.fake.com']) expect(output.businessDescription).not.toContain(bad)
    expect(output.services[0].description ?? '').not.toContain('$25')
    for (const bad of ['info@fake.com', '4.9 stars', '$2.00', 'www.fake.com', '$25']) expect(warnings.join(' ')).toContain(bad)
  })
  it('strips fabricated numbers from list items, keeps the rest, and drops non-hex colours', () => {
    const out = okAnalysis({ websiteRequirements: ['Show phone 999-888-7777', 'Menu page'], brandColors: ['#abc', 'red', '#112233'] })
    const { output } = applyFabricationGuard(out, corpus)
    expect(output.websiteRequirements).toEqual(['Show phone', 'Menu page'])
    expect(output.websiteRequirements.join()).not.toMatch(/d/)
    expect(output.brandColors).toEqual(['#112233'])
  })
  it('does not treat years or short numbers as phone numbers', () => {
    const { warnings } = applyFabricationGuard(okAnalysis({ businessDescription: 'Open 2019-2024, 24 seats' }), corpus)
    expect(warnings).toHaveLength(0)
  })
  it('reconciles empty fields to unknown', () => {
    const fs = reconcileFieldSources(okAnalysis({ products: [], brandTone: null, fieldSources: { ...okAnalysis().fieldSources, products: 'inferred', brandTone: 'inferred' } }))
    expect(fs.products).toBe('unknown')
    expect(fs.brandTone).toBe('unknown')
    expect(fs.businessName).toBe('user_provided')
  })
})

describe('confidence and score clamping', () => {
  const none = { hasWebsiteText: false, hasUserDescription: false, hasCaptions: false, hasPublicProfile: false, assetCount: 0 }
  it('caps model-claimed confidence by the evidence available', () => {
    expect(computeConfidence(0.95, none)).toBeCloseTo(0.25)
    expect(computeConfidence(0.95, { ...none, hasWebsiteText: true, hasUserDescription: true })).toBeCloseTo(0.85)
    expect(computeConfidence(0.4, { ...none, hasWebsiteText: true })).toBeCloseTo(0.4)
    expect(computeConfidence(Number.NaN, none)).toBeLessThanOrEqual(0.3)
    expect(computeConfidence(7, none)).toBeLessThanOrEqual(0.95)
  })
  it('clamps factor scores to their maximums and sums the total', () => {
    const raw = okScore()
    raw.businessActivity.score = 99; raw.socialPresence.score = -5; raw.websiteRequirement.score = 24.6
    const { dimensions, total } = clampScores(raw)
    expect(dimensions.businessActivity).toBe(20)
    expect(dimensions.socialPresence).toBe(0)
    expect(dimensions.websiteRequirement).toBe(25)
    expect(total).toBe(20 + 0 + 25 + 10 + 12)
    expect(total).toBeLessThanOrEqual(100)
  })
})

describe('edit schema', () => {
  it('validates edits and rejects unknown/system fields', () => {
    expect(EditResultSchema.safeParse({ businessName: 'X', brandColors: ['#112233'] }).success).toBe(true)
    expect(EditResultSchema.safeParse({ brandColors: ['blue'] }).success).toBe(false)
    expect(EditResultSchema.safeParse({ confidenceScore: 1 }).success).toBe(false)
    expect(EditResultSchema.safeParse({ recommendedSections: ['hack'] }).success).toBe(false)
    expect(EditResultSchema.safeParse({ businessName: 'x'.repeat(201) }).success).toBe(false)
  })
})
