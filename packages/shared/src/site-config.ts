import { z } from 'zod'

/**
 * SiteConfig: the single contract between the AI (backend), the database (JSONB) and the renderer
 * (frontend). The AI only ever produces *data* that is validated against these schemas - never HTML,
 * CSS or JavaScript. Everything the renderer needs is a bounded string, an enum, a hex colour, a
 * safe link or a reference to an uploaded asset.
 */

export const SCHEMA_VERSION = 1

export const TEMPLATE_IDS = [
  'restaurant-v1', 'travel-v1', 'realestate-v1', 'fashion-v1', 'fitness-v1', 'beauty-v1', 'general-v1',
] as const
export type TemplateId = (typeof TEMPLATE_IDS)[number]

export const SECTION_TYPES = [
  'hero', 'about', 'services', 'products', 'featured', 'why', 'gallery', 'testimonials', 'contact', 'location', 'cta',
] as const
export type SectionType = (typeof SECTION_TYPES)[number]

export const SECTION_LABELS: Record<SectionType, string> = {
  hero: 'Hero', about: 'About', services: 'Services', products: 'Products', featured: 'Featured images',
  why: 'Why choose us', gallery: 'Gallery', testimonials: 'Testimonials', contact: 'Contact', location: 'Location', cta: 'Call to action',
}

export const VARIANTS = {
  hero: ['split', 'centered', 'overlay', 'minimal'],
  about: ['image-right', 'image-left', 'centered'],
  services: ['cards', 'list', 'columns'],
  products: ['grid', 'list'],
  featured: ['trio', 'banner'],
  why: ['cards', 'numbered', 'inline'],
  gallery: ['grid', 'mosaic', 'masonry'],
  testimonials: ['cards'],
  contact: ['split', 'centered'],
  location: ['card'],
  cta: ['band', 'card'],
} as const

/** Allowlisted typography. Font files are loaded by the renderer from this table, never from config. */
export const FONT_PAIRINGS = {
  'editorial-serif': { label: 'Editorial serif', heading: '"Playfair Display", Georgia, "Times New Roman", serif', body: '"Inter", system-ui, -apple-system, "Segoe UI", sans-serif', google: 'family=Playfair+Display:wght@500;600;700&family=Inter:wght@400;500;600' },
  'luxury-serif': { label: 'Luxury serif', heading: '"DM Serif Display", Georgia, serif', body: '"DM Sans", system-ui, -apple-system, "Segoe UI", sans-serif', google: 'family=DM+Serif+Display&family=DM+Sans:wght@400;500;600' },
  'refined-light': { label: 'Refined light', heading: '"Cormorant Garamond", Georgia, serif', body: '"Jost", system-ui, -apple-system, "Segoe UI", sans-serif', google: 'family=Cormorant+Garamond:wght@500;600;700&family=Jost:wght@400;500;600' },
  'modern-sans': { label: 'Modern sans', heading: '"Manrope", system-ui, -apple-system, "Segoe UI", sans-serif', body: '"Inter", system-ui, -apple-system, "Segoe UI", sans-serif', google: 'family=Manrope:wght@600;700;800&family=Inter:wght@400;500;600' },
  'bold-display': { label: 'Bold display', heading: '"Oswald", Impact, "Arial Narrow", sans-serif', body: '"Inter", system-ui, -apple-system, "Segoe UI", sans-serif', google: 'family=Oswald:wght@500;600;700&family=Inter:wght@400;500;600' },
  'friendly-rounded': { label: 'Friendly rounded', heading: '"Fraunces", Georgia, serif', body: '"Nunito", system-ui, -apple-system, "Segoe UI", sans-serif', google: 'family=Fraunces:wght@500;600;700&family=Nunito:wght@400;600;700' },
  'clean-geometric': { label: 'Clean geometric', heading: '"Poppins", system-ui, -apple-system, "Segoe UI", sans-serif', body: '"Poppins", system-ui, -apple-system, "Segoe UI", sans-serif', google: 'family=Poppins:wght@400;500;600;700' },
} as const
export type FontPairingKey = keyof typeof FONT_PAIRINGS
export const FONT_PAIRING_KEYS = Object.keys(FONT_PAIRINGS) as [FontPairingKey, ...FontPairingKey[]]

export const RADII = ['none', 'sm', 'md', 'lg', 'xl', 'full'] as const
export const DENSITIES = ['compact', 'comfortable', 'spacious'] as const
export const MODES = ['light', 'dark'] as const
export const CARD_STYLES = ['soft', 'outline', 'flat', 'elevated'] as const

// ---------- primitives ----------

const noMarkup = (s: string) => !/[<>]/.test(s) && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(s)
/** Bounded plain text: markup characters and control characters are rejected outright. */
export const plain = (max: number, min = 0) =>
  z.string().trim().min(min).max(max).refine(noMarkup, 'Markup and control characters are not allowed')

const HEX = /^#[0-9a-fA-F]{6}$/
export const hexColor = z.string().regex(HEX, 'Use a 6-digit hex colour like #0B1530')
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Links may only be in-page anchors, mailto:, tel: or http(s) URLs. Never javascript:, data: or file:. */
export function isSafeHref(href: string): boolean {
  if (/^#[a-z0-9-]{1,40}$/.test(href)) return true
  if (/^mailto:[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/i.test(href)) return true
  if (/^tel:\+?[0-9]{5,16}$/.test(href)) return true
  try {
    const u = new URL(href)
    return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password && u.hostname.length > 0
  } catch { return false }
}
const href = z.string().trim().min(1).max(600).refine(isSafeHref, 'Unsafe or invalid link')
const webUrl = href.refine((h) => /^https?:\/\//i.test(h), 'Must be an http(s) URL')
export const LinkSchema = z.strictObject({ label: plain(40, 1), href })
export type Link = z.infer<typeof LinkSchema>

/** Images are referenced by prospect asset id. The renderer never loads arbitrary URLs from config. */
export const ImageRefSchema = z.union([
  z.strictObject({
    kind: z.literal('asset'),
    assetId: z.string().regex(UUID, 'Invalid asset id'),
    alt: plain(200),
    attribution: plain(200).nullable(),
  }),
  z.strictObject({ kind: z.literal('none') }),
])
export type ImageRef = z.infer<typeof ImageRefSchema>
export const NO_IMAGE: ImageRef = { kind: 'none' }

// ---------- section content ----------

const item = <T extends z.ZodRawShape>(shape: T) => z.strictObject(shape)

export const HeroContent = z.strictObject({
  eyebrow: plain(60).nullable(), heading: plain(120, 1), subheading: plain(320, 1),
  primaryCta: LinkSchema, secondaryCta: LinkSchema.nullable(), image: ImageRefSchema,
})
export const AboutContent = z.strictObject({
  heading: plain(100, 1), paragraphs: z.array(plain(700, 1)).min(1).max(3), highlights: z.array(plain(80, 1)).max(5), image: ImageRefSchema,
})
export const ServicesContent = z.strictObject({
  heading: plain(100, 1), intro: plain(300).nullable(), items: z.array(item({ title: plain(80, 1), description: plain(320).nullable() })).max(12),
})
export const ProductsContent = z.strictObject({
  heading: plain(100, 1), intro: plain(300).nullable(), items: z.array(item({ name: plain(80, 1), description: plain(320).nullable(), image: ImageRefSchema })).max(12),
})
export const FeaturedContent = z.strictObject({ heading: plain(100, 1), images: z.array(ImageRefSchema).max(3) })
export const WhyContent = z.strictObject({
  heading: plain(100, 1), items: z.array(item({ title: plain(80, 1), description: plain(280, 1) })).max(6),
})
export const GalleryContent = z.strictObject({ heading: plain(100, 1), images: z.array(ImageRefSchema).max(12) })
/** Testimonials are NEVER generated: only user-supplied entries with a stated source may appear. */
export const TestimonialsContent = z.strictObject({
  heading: plain(100, 1), items: z.array(item({ quote: plain(400, 1), author: plain(80, 1), source: plain(120, 1) })).max(6),
})
export const ContactContent = z.strictObject({ heading: plain(100, 1), intro: plain(300).nullable() })
export const LocationContent = z.strictObject({ heading: plain(100, 1), note: plain(200).nullable() })
export const CtaContent = z.strictObject({ heading: plain(120, 1), body: plain(320).nullable(), button: LinkSchema })

const base = { visible: z.boolean(), navLabel: plain(24, 1) }
const sec = <K extends SectionType, C extends z.ZodTypeAny>(type: K, content: C) =>
  z.strictObject({ type: z.literal(type), ...base, variant: z.enum(VARIANTS[type] as readonly [string, ...string[]]), content })

export const SectionSchema = z.discriminatedUnion('type', [
  sec('hero', HeroContent), sec('about', AboutContent), sec('services', ServicesContent), sec('products', ProductsContent),
  sec('featured', FeaturedContent), sec('why', WhyContent), sec('gallery', GalleryContent), sec('testimonials', TestimonialsContent),
  sec('contact', ContactContent), sec('location', LocationContent), sec('cta', CtaContent),
])
export type Section = z.infer<typeof SectionSchema>
export type SectionOf<T extends SectionType> = Extract<Section, { type: T }>

// ---------- theme / business / seo / contact ----------

export const PaletteSchema = z.strictObject({
  primary: hexColor, primaryText: hexColor, onPrimary: hexColor, accent: hexColor, onAccent: hexColor,
  background: hexColor, surface: hexColor, text: hexColor, muted: hexColor, border: hexColor,
})
export type Palette = z.infer<typeof PaletteSchema>

export const ThemeSchema = z.strictObject({
  palette: PaletteSchema,
  fontPairing: z.enum(FONT_PAIRING_KEYS),
  radius: z.enum(RADII),
  density: z.enum(DENSITIES),
  mode: z.enum(MODES),
  cardStyle: z.enum(CARD_STYLES),
  uppercaseHeadings: z.boolean(),
})
export type Theme = z.infer<typeof ThemeSchema>

export const BusinessSchema = z.strictObject({
  name: plain(120, 1), category: plain(120).nullable(), tagline: plain(160).nullable(), logo: ImageRefSchema,
  instagramUrl: webUrl.nullable(), websiteUrl: webUrl.nullable(),
})

/** Contact facts are only ever entered by a person; generation never fills these in. */
export const ContactSchema = z.strictObject({
  email: z.email().max(200).nullable(),
  phone: z.string().regex(/^\+?[0-9][0-9 ()\-.]{5,19}$/, 'Enter a valid phone number').nullable(),
  address: plain(200).nullable(),
  addressVerified: z.boolean(),
  hours: z.array(plain(80, 1)).max(7),
})
export type Contact = z.infer<typeof ContactSchema>

export const SeoSchema = z.strictObject({ title: plain(70, 1), description: plain(170, 1), lang: z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/), ogImage: ImageRefSchema })

export const SiteConfigSchema = z
  .strictObject({
    schemaVersion: z.literal(SCHEMA_VERSION),
    templateId: z.enum(TEMPLATE_IDS),
    business: BusinessSchema,
    theme: ThemeSchema,
    nav: z.strictObject({ cta: LinkSchema.nullable() }),
    sections: z.array(SectionSchema).min(1).max(SECTION_TYPES.length),
    footer: z.strictObject({ blurb: plain(240).nullable(), links: z.array(LinkSchema).max(6) }),
    seo: SeoSchema,
    contact: ContactSchema,
  })
  .superRefine((cfg, ctx) => {
    const seen = new Set<string>()
    cfg.sections.forEach((s, i) => {
      if (seen.has(s.type)) ctx.addIssue({ code: 'custom', path: ['sections', i, 'type'], message: `Duplicate section: ${s.type}` })
      seen.add(s.type)
      // Honesty rules enforced for every config, however it was produced.
      if (s.type === 'testimonials' && s.visible && s.content.items.length === 0) {
        ctx.addIssue({ code: 'custom', path: ['sections', i, 'visible'], message: 'Testimonials can only be shown when real, user-provided testimonials exist' })
      }
      if (s.type === 'location' && s.visible && !(cfg.contact.address && cfg.contact.addressVerified)) {
        ctx.addIssue({ code: 'custom', path: ['sections', i, 'visible'], message: 'The location section needs a verified address' })
      }
    })
    if (!cfg.sections.some((s) => s.type === 'hero' && s.visible)) {
      ctx.addIssue({ code: 'custom', path: ['sections'], message: 'A visible hero section is required' })
    }
  })
export type SiteConfig = z.infer<typeof SiteConfigSchema>

// ---------- helpers ----------

export const sectionByType = <T extends SectionType>(cfg: SiteConfig, type: T): SectionOf<T> | undefined =>
  cfg.sections.find((s) => s.type === type) as SectionOf<T> | undefined

export const visibleSections = (cfg: SiteConfig) => cfg.sections.filter((s) => s.visible)

/** Every image reference in a config, with a label for where it is used. */
export function collectImageRefs(cfg: SiteConfig): Array<{ where: string; ref: ImageRef }> {
  const out: Array<{ where: string; ref: ImageRef }> = [
    { where: 'business.logo', ref: cfg.business.logo }, { where: 'seo.ogImage', ref: cfg.seo.ogImage },
  ]
  for (const s of cfg.sections) {
    switch (s.type) {
      case 'hero': out.push({ where: 'hero.image', ref: s.content.image }); break
      case 'about': out.push({ where: 'about.image', ref: s.content.image }); break
      case 'products': s.content.items.forEach((p, i) => out.push({ where: `products.items.${i}.image`, ref: p.image })); break
      case 'featured': s.content.images.forEach((r, i) => out.push({ where: `featured.images.${i}`, ref: r })); break
      case 'gallery': s.content.images.forEach((r, i) => out.push({ where: `gallery.images.${i}`, ref: r })); break
      default: break
    }
  }
  return out
}

export const assetIdsOf = (cfg: SiteConfig): string[] =>
  [...new Set(collectImageRefs(cfg).flatMap(({ ref }) => (ref.kind === 'asset' ? [ref.assetId] : [])))]

/** All visible text in the order a visitor reads it. Used for accuracy checks and tests. */
export function visibleText(cfg: SiteConfig): string[] {
  const t: string[] = [cfg.business.name, cfg.business.tagline ?? '', cfg.seo.title, cfg.seo.description, cfg.footer.blurb ?? '']
  for (const s of visibleSections(cfg)) {
    t.push(s.navLabel)
    const c = s.content as Record<string, unknown>
    const walk = (v: unknown) => {
      if (typeof v === 'string') t.push(v)
      else if (Array.isArray(v)) v.forEach(walk)
      else if (v && typeof v === 'object') Object.entries(v).forEach(([k, x]) => { if (k !== 'href' && k !== 'assetId' && k !== 'kind') walk(x) })
    }
    walk(c)
  }
  return t.filter(Boolean)
}
