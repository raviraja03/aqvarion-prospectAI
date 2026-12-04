import { z } from 'zod'
import { CARD_STYLES, DENSITIES, FONT_PAIRING_KEYS, MODES, RADII, VARIANTS, type SectionType } from '@prospectai/shared'

// Sent to Claude as JSON Schema (structured outputs), so no numeric / length constraints here:
// lengths are enforced afterwards by the guards and by SiteConfigSchema. The model produces TEXT
// and enumerated design choices only - never HTML, CSS, scripts, links or image references.

export const SITE_PROMPT_VERSION = 'site-v1'

export const HeroOut = z.object({
  eyebrow: z.string().nullable(),
  heading: z.string(),
  subheading: z.string(),
  primaryCtaLabel: z.string(),
  secondaryCtaLabel: z.string().nullable(),
})
export const AboutOut = z.object({ heading: z.string(), paragraphs: z.array(z.string()), highlights: z.array(z.string()) })
const offeringOut = z.object({ name: z.string(), description: z.string().nullable() })
export const ServicesOut = z.object({ heading: z.string(), intro: z.string().nullable(), items: z.array(offeringOut) })
export const ProductsOut = ServicesOut
export const WhyOut = z.object({ heading: z.string(), items: z.array(z.object({ title: z.string(), description: z.string() })) })
export const HeadingOut = z.object({ heading: z.string() })
export const ContactOut = z.object({ heading: z.string(), intro: z.string().nullable() })
export const CtaOut = z.object({ heading: z.string(), body: z.string().nullable(), buttonLabel: z.string() })
export const SeoOut = z.object({ title: z.string(), description: z.string() })

export const SiteContentSchema = z.object({
  tagline: z.string().nullable(),
  hero: HeroOut,
  about: AboutOut,
  services: ServicesOut,
  products: ProductsOut,
  why: WhyOut,
  featured: HeadingOut,
  gallery: HeadingOut,
  contact: ContactOut,
  cta: CtaOut,
  seo: SeoOut,
})
export type SiteContent = z.infer<typeof SiteContentSchema>

export const DesignSchema = z.object({
  fontPairing: z.enum(FONT_PAIRING_KEYS),
  mode: z.enum(MODES),
  cardStyle: z.enum(CARD_STYLES),
  radius: z.enum(RADII),
  density: z.enum(DENSITIES),
  heroVariant: z.enum(VARIANTS.hero),
  uppercaseHeadings: z.boolean(),
  rationale: z.string(),
})
export type DesignChoice = z.infer<typeof DesignSchema>

/** Sections whose copy can be regenerated on its own, with the output schema for each. */
export const SECTION_REGEN_SCHEMAS = {
  hero: HeroOut, about: AboutOut, services: ServicesOut, products: ProductsOut, why: WhyOut,
  featured: HeadingOut, gallery: HeadingOut, contact: ContactOut, cta: CtaOut,
} as const
export type RegenerableSection = keyof typeof SECTION_REGEN_SCHEMAS
export const REGENERABLE_SECTIONS = Object.keys(SECTION_REGEN_SCHEMAS) as RegenerableSection[]
export const isRegenerable = (t: string): t is RegenerableSection => t in SECTION_REGEN_SCHEMAS

export type { SectionType }
