import { AiError, type AiClient, type StructuredRequest, type StructuredResponse } from './client'
import type { AnalysisOutput, ScoreOutput } from './schemas'

/**
 * Deterministic stand-in for local development without an API key (AI_PROVIDER=mock; refused in
 * production). It derives everything from the supplied source data only - it never makes up facts -
 * and it is NOT a quality signal for the real model. A handle/URL containing "ai_fail" simulates an outage.
 */
export class MockAiClient implements AiClient {
  readonly model = 'mock-model'

  async generate<T>(req: StructuredRequest<T>): Promise<StructuredResponse<T>> {
    const raw = /<(source_data|analysis_data)>\n([\s\S]*?)\n<\/\1>/.exec(req.user)?.[2] ?? '{}'
    const src = JSON.parse(raw.replace(/<\\\//g, '</')) as Record<string, any>
    if (JSON.stringify(src).includes('ai_fail')) throw new AiError('AI_UNAVAILABLE', 'Mock AI outage', false)
    const data = req.task === 'analysis' ? this.analysis(src) : this.scoring(src)
    return { data: req.schema.parse(data), model: this.model, inputTokens: Math.ceil(req.user.length / 4), outputTokens: 400 }
  }

  private analysis(src: Record<string, any>): AnalysisOutput {
    const u = src.userProvided ?? {}
    const w = src.website
    const ig = src.instagram
    const name: string | null = u.businessName ?? w?.title?.split(/[|–-]/)[0]?.trim() ?? ig?.publicProfile?.name ?? null
    const description: string | null = u.description ?? w?.metaDescription ?? ig?.publicProfile?.description ?? null
    const services = ((w?.servicesHints as string[]) ?? []).slice(0, 8).map((n) => ({ name: n, description: null }))
    const captions: string[] = u.captions ? String(u.captions).split(/\n+/).filter(Boolean).slice(0, 6) : []
    const colors: string[] = [...((w?.cssColorsFound as string[]) ?? [])]
    const evidence = !!(w || description || captions.length || ig?.publicProfile?.available)
    const sources = (hasValue: boolean, from: 'extracted' | 'user_provided') => (hasValue ? from : 'unknown')
    const missing = ['Contact details', 'Opening hours', 'Pricing']
    if (!description) missing.unshift('Business description')
    if (services.length === 0) missing.push('Detailed list of services or products')
    return {
      businessName: name,
      businessCategory: u.category ?? null,
      businessDescription: description,
      targetAudience: u.category ? `Local customers looking for ${String(u.category).toLowerCase()}` : null,
      services,
      products: [],
      brandTone: description ? 'Friendly and professional' : null,
      brandColors: colors.slice(0, 4),
      visualStyle: description ? 'Clean and modern' : null,
      websiteRequirements: ['Mobile-friendly layout', 'Clear contact / booking call-to-action'],
      recommendedSections: ['hero', 'about', 'services', 'gallery', 'contact'],
      extractedContent: {
        headings: ((w?.headings as { text: string }[]) ?? []).map((h) => h.text).slice(0, 8),
        keyPhrases: [],
        captions,
        callsToAction: ((w?.ctaTexts as string[]) ?? []).slice(0, 5),
      },
      missingInformation: missing,
      confidenceScore: evidence ? 0.7 : 0.2,
      fieldSources: {
        businessName: name ? (u.businessName ? 'user_provided' : 'extracted') : 'unknown',
        businessCategory: sources(!!u.category, 'user_provided'),
        businessDescription: description ? (u.description ? 'user_provided' : 'extracted') : 'unknown',
        targetAudience: u.category ? 'inferred' : 'unknown',
        services: sources(services.length > 0, 'extracted'),
        products: 'unknown',
        brandTone: description ? 'inferred' : 'unknown',
        brandColors: sources(colors.length > 0, 'extracted'),
        visualStyle: description ? 'inferred' : 'unknown',
        websiteRequirements: 'inferred',
        recommendedSections: 'inferred',
      },
    }
  }

  private scoring(src: Record<string, any>): ScoreOutput {
    const audit = (src.audit as unknown[]) ?? []
    const hasSite = !!src.hasWebsite
    const gap = hasSite ? Math.min(20, audit.length * 3) : 12
    const d = (score: number, reasoning: string) => ({ score, reasoning })
    return {
      businessActivity: d(12, 'Mock: moderate activity assumed from the provided details (inferred).'),
      socialPresence: d(src.hasInstagram ? 9 : 4, 'Mock: social presence inferred from the Instagram link; follower data is unavailable.'),
      websiteRequirement: d(hasSite ? 14 : 20, hasSite ? 'Mock: an existing site is present.' : 'Mock: no website was supplied.'),
      websiteQualityGap: d(gap, hasSite ? `Mock: ${audit.length} measured audit finding(s).` : 'Mock: no website to compare against.'),
      commercialPotential: d(10, 'Mock: commercial potential cannot be verified (inferred).'),
      recommendedApproach: 'Mock recommendation: lead with a tailored demo and ask about their booking and contact needs.',
    }
  }
}
