import {
  SiteConfigSchema, checkPaletteContrast, collectImageRefs, sectionByType, visibleSections, visibleText, type SiteConfig,
} from '@prospectai/shared'
import { buildCorpus } from '../ai/guards'
import { unsupportedIn } from '../ai/site-guards'

export interface QualityCheck { id: string; label: string; status: 'pass' | 'warn' | 'fail'; detail?: string }
export interface QualityReport {
  score: number
  summary: { pass: number; warn: number; fail: number }
  checks: QualityCheck[]
  generatedAt: string
}

/** Text of the fields a person edited. Those become user-provided facts, so they count as verified source text. */
export function textsForKeys(cfg: SiteConfig, keys: string[]): string[] {
  const out: string[] = []
  const walk = (v: unknown) => {
    if (typeof v === 'string') out.push(v)
    else if (Array.isArray(v)) v.forEach(walk)
    else if (v && typeof v === 'object') Object.values(v).forEach(walk)
  }
  for (const k of keys) {
    const [head, field] = k.split('.')
    const s = cfg.sections.find((x) => x.type === head)
    if (s && field) walk((s.content as Record<string, unknown>)[field])
    else if (head === 'seo' && field) walk((cfg.seo as Record<string, unknown>)[field])
    else if (head === 'business' && field) walk((cfg.business as Record<string, unknown>)[field])
    else if (head === 'footer') walk(cfg.footer)
  }
  return out
}

export function contactTexts(c: SiteConfig['contact']): string[] {
  return [c.email, c.phone, c.address, ...c.hours].filter((x): x is string => !!x)
}

export function buildQualityReport(cfg: SiteConfig, ctx: { sourceText: string; userEdits: string[]; assetIds: Set<string> }): QualityReport {
  const checks: QualityCheck[] = []
  const add = (id: string, label: string, status: QualityCheck['status'], detail?: string) => checks.push({ id, label, status, detail })

  const parsed = SiteConfigSchema.safeParse(cfg)
  add('schema', 'Configuration matches the strict schema', parsed.success ? 'pass' : 'fail', parsed.success ? undefined : parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))

  const hero = sectionByType(cfg, 'hero')
  add('hero', 'Hero section with a heading', hero?.visible && hero.content.heading ? 'pass' : 'fail')

  const reachable = visibleSections(cfg).some((s) => s.type === 'contact' || s.type === 'cta')
  add('conversion', 'A contact or call-to-action section is visible', reachable ? 'pass' : 'warn', reachable ? undefined : 'Visitors have no clear next step')

  const contrast = checkPaletteContrast(cfg.theme.palette)
  const worst = contrast.filter((c) => !c.ok).sort((a, b) => a.ratio - b.ratio)
  add('contrast', 'Colour contrast meets WCAG AA (4.5:1)', worst.length === 0 ? 'pass' : worst[0].ratio < 3 ? 'fail' : 'warn',
    worst.length ? worst.map((w) => `${w.pair} ${w.ratio}:1`).join('; ') : `lowest ${Math.min(...contrast.map((c) => c.ratio))}:1`)

  const refs = collectImageRefs(cfg).filter((r) => r.ref.kind === 'asset')
  const noAlt = refs.filter((r) => r.ref.kind === 'asset' && !r.ref.alt.trim())
  add('alt', 'Every image has alt text', noAlt.length === 0 ? 'pass' : 'fail', noAlt.length ? noAlt.map((r) => r.where).join(', ') : `${refs.length} image(s)`)

  const missing = refs.filter((r) => r.ref.kind === 'asset' && !ctx.assetIds.has(r.ref.assetId))
  add('assets', 'All referenced images exist for this prospect', missing.length === 0 ? 'pass' : 'fail', missing.length ? missing.map((r) => r.where).join(', ') : undefined)

  add('hero-image', 'Hero uses a real image', hero?.content.image.kind === 'asset' ? 'pass' : 'warn', hero?.content.image.kind === 'asset' ? undefined : 'No image available, so a text-only hero is used')

  const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length
  const seoOk = cfg.seo.title.length <= 60 && cfg.seo.description.length >= 50 && cfg.seo.description.length <= 160
  add('seo', 'SEO title (≤60) and description (50-160) lengths', seoOk ? 'pass' : 'warn', `title ${cfg.seo.title.length}, description ${cfg.seo.description.length}`)
  add('hero-length', 'Hero heading is concise (≤12 words)', hero && words(hero.content.heading) <= 12 ? 'pass' : 'warn')

  const ids = new Set(visibleSections(cfg).map((s) => s.type as string))
  const links: Array<string> = [cfg.nav.cta?.href, ...cfg.footer.links.map((l) => l.href)].filter((x): x is string => !!x)
  for (const s of visibleSections(cfg)) {
    const c = s.content as Record<string, { href?: string } | undefined>
    for (const v of Object.values(c)) if (v && typeof v === 'object' && 'href' in v && v.href) links.push(v.href)
  }
  const dead = links.filter((l) => l.startsWith('#') && !ids.has(l.slice(1)))
  add('anchors', 'Navigation and buttons point to visible sections', dead.length === 0 ? 'pass' : 'fail', dead.length ? `Broken: ${[...new Set(dead)].join(', ')}` : undefined)

  const corpus = buildCorpus([ctx.sourceText, ...contactTexts(cfg.contact), ...textsForKeys(cfg, ctx.userEdits)])
  const bad = [...new Set(visibleText(cfg).flatMap((t) => unsupportedIn(t, corpus)))]
  add('claims', 'No unsupported contact details, prices, ratings or business claims', bad.length === 0 ? 'pass' : 'fail', bad.length ? `Unsupported: ${bad.slice(0, 5).join(', ')}` : undefined)

  const testi = sectionByType(cfg, 'testimonials')
  add('testimonials', 'No testimonials unless supplied by a person', !testi?.visible || testi.content.items.length > 0 ? 'pass' : 'fail')

  const summary = { pass: checks.filter((c) => c.status === 'pass').length, warn: checks.filter((c) => c.status === 'warn').length, fail: checks.filter((c) => c.status === 'fail').length }
  return { score: Math.max(0, 100 - summary.fail * 20 - summary.warn * 5), summary, checks, generatedAt: new Date().toISOString() }
}
