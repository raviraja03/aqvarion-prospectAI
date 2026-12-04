import {
  SCHEMA_VERSION, TEMPLATES, derivePalette, neutralBase, sectionByType,
  type Contact, type ImageRef, type Link, type Section, type SiteConfig, type TemplateDef, type Theme,
} from '@prospectai/shared'
import type { AnalysisResult } from '../ai/schemas'
import type { DesignChoice, SiteContent } from '../ai/site-schemas'

export const EMPTY_CONTACT: Contact = { email: null, phone: null, address: null, addressVerified: false, hours: [] }

export interface AssetLite { id: string; kind: string; origin: string; originalName: string; attribution: string | null; createdAt: Date }

export interface AssembleInput {
  template: TemplateDef
  name: string
  category: string | null
  result: AnalysisResult
  instagramUrl: string | null
  websiteUrl: string | null
  assets: AssetLite[]
  content: SiteContent
  contact?: Contact
  design?: Partial<DesignChoice>
}

/** Truncates on a word boundary (never mid-word) and never returns more than `max` characters. */
export function clip(s: string | null | undefined, max: number): string {
  const t = (s ?? '').replace(/\s+/g, ' ').trim()
  if (t.length <= max) return t
  const cut = t.slice(0, max)
  const sp = cut.lastIndexOf(' ')
  return (sp > max * 0.5 ? cut.slice(0, sp) : cut).replace(/[\s,;:–-]+$/, '')
}
const or = (...v: Array<string | null | undefined>) => v.find((x) => x && x.trim().length > 0)?.trim() ?? ''
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim()
const NO: ImageRef = { kind: 'none' }

export function imagePlan(assets: AssetLite[], name: string) {
  const logoAsset = assets.find((a) => a.kind === 'logo')
  const photos = assets.filter((a) => a.kind !== 'logo').sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
  const ref = (a: AssetLite | undefined, i: number): ImageRef =>
    a ? { kind: 'asset', assetId: a.id, alt: a.origin === 'stock' ? 'Stock photo' : clip(`${name} - image ${i + 1}`, 200), attribution: a.attribution ? clip(a.attribution, 200) : null } : NO
  const n = photos.length
  return {
    logo: logoAsset ? ({ kind: 'asset', assetId: logoAsset.id, alt: clip(`${name} logo`, 200), attribution: null } as ImageRef) : NO,
    hero: ref(photos[0], 0),
    about: n >= 2 ? ref(photos[1], 1) : NO,
    featured: photos.slice(2, 5).map((a, i) => ref(a, i + 2)),
    gallery: n >= 4 ? photos.map((a, i) => ref(a, i)) : [],
    count: n,
  }
}

export function buildTheme(template: TemplateDef, brandColors: string[], design?: Partial<DesignChoice>): Theme {
  const base = design?.mode && design.mode !== template.base.mode ? neutralBase(design.mode, template.base) : template.base
  return {
    palette: derivePalette(base, brandColors),
    fontPairing: design?.fontPairing ?? template.fontPairing,
    radius: design?.radius ?? template.radius,
    density: design?.density ?? template.density,
    mode: base.mode,
    cardStyle: design?.cardStyle ?? template.cardStyle,
    uppercaseHeadings: design?.uppercaseHeadings ?? template.uppercaseHeadings,
  }
}

export function assembleConfig(i: AssembleInput): SiteConfig {
  const { template: t, name, result, content: c } = i
  i = { ...i, category: i.category && !/^(other|general)$/i.test(i.category.trim()) ? i.category : null }
  const fb = t.fallback
  const contact = i.contact ?? EMPTY_CONTACT
  const img = imagePlan(i.assets, name)
  const igUrl = i.instagramUrl
  const webUrl = i.websiteUrl

  // ---- what the data supports (anything unsupported is hidden, never filled with placeholders)
  const aiService = new Map(c.services.items.map((x) => [norm(x.name), x.description]))
  const aiProduct = new Map(c.products.items.map((x) => [norm(x.name), x.description]))
  const services = result.services.slice(0, 12).map((s) => ({ title: clip(s.name, 80), description: clip(or(aiService.get(norm(s.name)), s.description), 320) || null })).filter((s) => s.title)
  const products = result.products.slice(0, 12).map((p) => ({ name: clip(p.name, 80), description: clip(or(aiProduct.get(norm(p.name)), p.description), 320) || null, image: NO })).filter((p) => p.name)
  const why = c.why.items.filter((x) => x.title && x.description).slice(0, 4).map((x) => ({ title: clip(x.title, 80), description: clip(x.description, 280) }))
  const paragraphs = c.about.paragraphs.map((p) => clip(p, 700)).filter(Boolean).slice(0, 3)
  const hasAbout = paragraphs.length > 0 && !!(result.businessDescription || services.length)
  const hasChannel = !!(contact.email || contact.phone || contact.address || igUrl || webUrl)
  const locationOk = !!(contact.address && contact.addressVerified)
  const vis: Record<string, boolean> = {
    hero: true, about: hasAbout, services: services.length > 0, products: products.length > 0,
    why: why.length >= 2, gallery: img.gallery.length >= 4, testimonials: false, contact: hasChannel, location: locationOk,
  }

  const plan = new Map(t.sections.map((s) => [s.type, s]))
  const featuredVariant = plan.get('featured')?.variant
  vis.featured = featuredVariant === 'banner' ? img.featured.length >= 1 : img.featured.length >= 2

  const target = (...order: Array<'contact' | 'services' | 'products' | 'about'>): string => {
    for (const k of order) if (vis[k]) return `#${k}`
    return igUrl ?? webUrl ?? '#hero'
  }
  const mainTarget = vis.contact ? '#contact' : igUrl ?? webUrl ?? target('services', 'products', 'about')
  const primaryLabel = clip(or(c.hero.primaryCtaLabel, fb.primaryCtaLabel), 40)
  const link = (label: string, href: string): Link => ({ label: clip(label, 40), href })

  const heroVariantWanted = i.design?.heroVariant ?? plan.get('hero')!.variant
  const heroHasImage = img.hero.kind === 'asset'
  const heroVariant = !heroHasImage && (heroVariantWanted === 'overlay' || heroVariantWanted === 'split') ? (heroVariantWanted === 'overlay' ? 'minimal' : 'centered') : heroVariantWanted
  const secondaryHref = vis.services ? '#services' : vis.products ? '#products' : null
  const secondaryLabel = clip(c.hero.secondaryCtaLabel ?? '', 40)

  const content: Record<string, Section['content']> = {
    hero: {
      eyebrow: clip(or(c.hero.eyebrow, i.category), 60) || null,
      heading: clip(or(c.hero.heading, name), 120),
      subheading: clip(or(c.hero.subheading, fb.heroSubheading), 320),
      primaryCta: link(primaryLabel, mainTarget),
      secondaryCta: secondaryHref && secondaryLabel ? link(secondaryLabel, secondaryHref) : null,
      image: img.hero,
    } as never,
    about: { heading: clip(or(c.about.heading, fb.aboutHeading), 100), paragraphs: paragraphs.length ? paragraphs : [clip(`${name}${i.category ? ` - ${i.category}` : ''}.`, 700)], highlights: c.about.highlights.map((h) => clip(h, 80)).filter(Boolean).slice(0, 5), image: img.about } as never,
    services: { heading: clip(or(c.services.heading, fb.servicesHeading), 100), intro: clip(c.services.intro, 300) || null, items: services } as never,
    products: { heading: clip(or(c.products.heading, fb.productsHeading), 100), intro: clip(c.products.intro, 300) || null, items: products } as never,
    featured: { heading: clip(or(c.featured.heading, fb.featuredHeading), 100), images: img.featured } as never,
    why: { heading: clip(or(c.why.heading, fb.whyHeading), 100), items: why } as never,
    gallery: { heading: clip(or(c.gallery.heading, fb.galleryHeading), 100), images: img.gallery.slice(0, 12) } as never,
    testimonials: { heading: fb.testimonialsHeading, items: [] } as never,
    contact: { heading: clip(or(c.contact.heading, fb.contactHeading), 100), intro: clip(or(c.contact.intro, fb.contactIntro), 300) || null } as never,
    location: { heading: fb.locationHeading, note: null } as never,
    cta: { heading: clip(or(c.cta.heading, fb.ctaHeading), 120), body: clip(or(c.cta.body, fb.ctaBody), 320) || null, button: link(or(c.cta.buttonLabel, fb.ctaLabel), mainTarget) } as never,
  }
  vis.cta = mainTarget !== '#hero'

  const sections = t.sections.map((p) => ({
    type: p.type, visible: !!vis[p.type], navLabel: p.navLabel,
    variant: p.type === 'hero' ? heroVariant : p.variant, content: content[p.type],
  })) as Section[]

  const footerLinks: Link[] = []
  if (igUrl) footerLinks.push({ label: 'Instagram', href: igUrl })
  if (webUrl) footerLinks.push({ label: 'Website', href: webUrl })

  return {
    schemaVersion: SCHEMA_VERSION,
    templateId: t.id,
    business: { name: clip(name, 120), category: clip(i.category, 120) || null, tagline: clip(c.tagline, 160) || null, logo: img.logo, instagramUrl: igUrl, websiteUrl: webUrl },
    theme: buildTheme(t, result.brandColors ?? [], i.design),
    nav: { cta: vis.contact || igUrl || webUrl ? link(primaryLabel, mainTarget) : null },
    sections,
    footer: { blurb: clip(c.tagline, 240) || null, links: footerLinks },
    seo: {
      title: clip(or(c.seo.title, i.category ? `${name} | ${i.category}` : name), 70),
      description: clip(or(c.seo.description, `${name}. ${fb.heroSubheading}`), 170),
      lang: 'en',
      ogImage: img.hero,
    },
    contact,
  }
}

// ---------------- user edits: tracking and preservation ----------------

/** Key-order-insensitive stringify: JSONB does not preserve key order, so stored and freshly parsed configs must compare by value. */
export function stable(v: unknown): string {
  return JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as object).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x))
}
const eq = (a: unknown, b: unknown) => stable(a) === stable(b)

/** Which user-visible fields differ between two configs, as stable keys ("hero.heading", "seo.title", "layout"...). */
export function diffEditKeys(prev: SiteConfig, next: SiteConfig): string[] {
  const keys = new Set<string>()
  for (const s of next.sections) {
    const p = prev.sections.find((x) => x.type === s.type)
    if (!p) continue
    const a = p.content as Record<string, unknown>
    const b = s.content as Record<string, unknown>
    for (const f of new Set([...Object.keys(a), ...Object.keys(b)])) if (!eq(a[f], b[f])) keys.add(`${s.type}.${f}`)
    if (p.visible !== s.visible || p.variant !== s.variant || p.navLabel !== s.navLabel) keys.add('layout')
  }
  if (!eq(prev.sections.map((s) => s.type), next.sections.map((s) => s.type))) keys.add('layout')
  if (prev.business.name !== next.business.name) keys.add('business.name')
  if (prev.business.tagline !== next.business.tagline) keys.add('business.tagline')
  if (!eq(prev.business.logo, next.business.logo)) keys.add('business.logo')
  if (prev.seo.title !== next.seo.title) keys.add('seo.title')
  if (prev.seo.description !== next.seo.description) keys.add('seo.description')
  if (!eq(prev.seo.ogImage, next.seo.ogImage)) keys.add('seo.ogImage')
  if (!eq(prev.theme, next.theme)) keys.add('theme')
  if (!eq(prev.footer, next.footer) || !eq(prev.nav, next.nav)) keys.add('footer')
  return [...keys]
}

/**
 * Copies previously edited fields from `prev` onto a freshly generated config. Contact details are
 * always carried over (they only ever come from a person). Returns the keys actually preserved.
 */
export function preserveEdits(next: SiteConfig, prev: SiteConfig, keys: string[]): { config: SiteConfig; preserved: string[] } {
  const out: SiteConfig = JSON.parse(JSON.stringify(next))
  out.contact = prev.contact
  const preserved: string[] = []
  const set = new Set(keys)
  for (const s of out.sections) {
    const p = prev.sections.find((x) => x.type === s.type)
    if (!p) continue
    for (const f of Object.keys(p.content as object)) {
      if (set.has(`${s.type}.${f}`) && f in (s.content as object)) { (s.content as Record<string, unknown>)[f] = (p.content as Record<string, unknown>)[f]; preserved.push(`${s.type}.${f}`) }
    }
  }
  if (set.has('layout')) {
    const byType = new Map(prev.sections.map((s) => [s.type, s]))
    const ordered = [...out.sections].sort((a, b) => (prev.sections.findIndex((s) => s.type === a.type) + 1 || 99) - (prev.sections.findIndex((s) => s.type === b.type) + 1 || 99))
    for (const s of ordered) { const p = byType.get(s.type); if (p) { s.visible = p.visible; s.variant = p.variant; s.navLabel = p.navLabel } }
    out.sections = ordered
    preserved.push('layout')
  }
  const copy = <K extends string>(key: string, fn: () => void) => { if (set.has(key)) { fn(); preserved.push(key) } }
  copy('business.name', () => { out.business.name = prev.business.name })
  copy('business.tagline', () => { out.business.tagline = prev.business.tagline })
  copy('business.logo', () => { out.business.logo = prev.business.logo })
  copy('seo.title', () => { out.seo.title = prev.seo.title })
  copy('seo.description', () => { out.seo.description = prev.seo.description })
  copy('seo.ogImage', () => { out.seo.ogImage = prev.seo.ogImage })
  copy('theme', () => { out.theme = prev.theme })
  copy('footer', () => { out.footer = prev.footer; out.nav = prev.nav })
  // Edited text must never re-enable something the data no longer supports.
  const loc = sectionByType(out, 'location')
  if (loc && !(out.contact.address && out.contact.addressVerified)) loc.visible = false
  return { config: out, preserved }
}
