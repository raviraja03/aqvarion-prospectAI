import { z } from 'zod'

// NOTE: these schemas are sent to Claude as JSON Schema (structured outputs), so they avoid
// numeric/length constraints that the structured-output grammar does not support. Bounds are
// enforced server-side after parsing (clamping) or in the separate edit schema below.

export const SECTION_TYPES = [
  'hero', 'about', 'services', 'products', 'menu', 'gallery', 'portfolio', 'testimonials', 'pricing', 'team',
  'faq', 'contact', 'location', 'booking', 'blog', 'events', 'certifications',
] as const

export const SOURCE = z.enum(['extracted', 'user_provided', 'inferred', 'unknown'])
export type Source = z.infer<typeof SOURCE>

const offering = z.object({ name: z.string(), description: z.string().nullable() })

const fieldSources = z.object({
  businessName: SOURCE,
  businessCategory: SOURCE,
  businessDescription: SOURCE,
  targetAudience: SOURCE,
  services: SOURCE,
  products: SOURCE,
  brandTone: SOURCE,
  brandColors: SOURCE,
  visualStyle: SOURCE,
  websiteRequirements: SOURCE,
  recommendedSections: SOURCE,
})
export type FieldSources = z.infer<typeof fieldSources>

export const AnalysisOutputSchema = z.object({
  businessName: z.string().nullable(),
  businessCategory: z.string().nullable(),
  businessDescription: z.string().nullable(),
  targetAudience: z.string().nullable(),
  services: z.array(offering),
  products: z.array(offering),
  brandTone: z.string().nullable(),
  brandColors: z.array(z.string()),
  visualStyle: z.string().nullable(),
  websiteRequirements: z.array(z.string()),
  recommendedSections: z.array(z.enum(SECTION_TYPES)),
  extractedContent: z.object({
    headings: z.array(z.string()),
    keyPhrases: z.array(z.string()),
    captions: z.array(z.string()),
    callsToAction: z.array(z.string()),
  }),
  missingInformation: z.array(z.string()),
  confidenceScore: z.number(),
  fieldSources,
})
export type AnalysisOutput = z.infer<typeof AnalysisOutputSchema>
export type AnalysisResult = Omit<AnalysisOutput, 'fieldSources'>

const dim = z.object({ score: z.number(), reasoning: z.string() })
export const ScoreOutputSchema = z.object({
  businessActivity: dim,
  socialPresence: dim,
  websiteRequirement: dim,
  websiteQualityGap: dim,
  commercialPotential: dim,
  recommendedApproach: z.string(),
})
export type ScoreOutput = z.infer<typeof ScoreOutputSchema>

export const SCORE_CAPS = {
  businessActivity: 20,
  socialPresence: 15,
  websiteRequirement: 25,
  websiteQualityGap: 20,
  commercialPotential: 20,
} as const
export type ScoreDimension = keyof typeof SCORE_CAPS

// --- Admin edits (validated with real bounds) ---
const text = (max: number) => z.string().trim().max(max)
export const EditResultSchema = z
  .object({
    businessName: text(200).nullable(),
    businessCategory: text(120).nullable(),
    businessDescription: text(2000).nullable(),
    targetAudience: text(1000).nullable(),
    services: z.array(z.object({ name: text(120).min(1), description: text(500).nullable() })).max(40),
    products: z.array(z.object({ name: text(120).min(1), description: text(500).nullable() })).max(40),
    brandTone: text(300).nullable(),
    brandColors: z.array(z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Colours must be hex values like #0B1530')).max(8),
    visualStyle: text(300).nullable(),
    websiteRequirements: z.array(text(200).min(1)).max(30),
    recommendedSections: z.array(z.enum(SECTION_TYPES)).max(20),
    missingInformation: z.array(text(300).min(1)).max(30),
  })
  .partial()
  .strict()
export type EditResult = z.infer<typeof EditResultSchema>
