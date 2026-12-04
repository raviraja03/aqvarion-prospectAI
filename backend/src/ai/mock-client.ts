import { AiError, type AiClient, type StructuredRequest, type StructuredResponse } from './client'
import type { AnalysisOutput, ScoreOutput } from './schemas'
import type { DesignChoice, SiteContent } from './site-schemas'
import { FONT_PAIRING_KEYS } from '@prospectai/shared'

/**
 * Deterministic stand-in for local development without an API key (AI_PROVIDER=mock; refused in
 * production). It derives everything from the supplied source data only - it never makes up facts -
 * and it is NOT a quality signal for the real model. A handle/URL containing "ai_fail" simulates an outage.
 */
export class MockAiClient implements AiClient {
  readonly model = 'mock-model'

  async generate<T>(req: StructuredRequest<T>): Promise<StructuredResponse<T>> {
    const raw = /<(source_data|analysis_data|business_data)>\n([\s\S]*?)\n<\/\1>/.exec(req.user)?.[2] ?? '{}'
    const src = JSON.parse(raw.replace(/<\\\//g, '</')) as Record<string, any>
    if (JSON.stringify(src).includes('ai_fail')) throw new AiError('AI_UNAVAILABLE', 'Mock AI outage', false)
    const data = req.task === 'analysis' ? this.analysis(src)
      : req.task === 'scoring' ? this.scoring(src)
      : req.task === 'site_content' ? this.siteContent(src, /<current_copy>/.test(req.user))
      : req.task === 'site_section' ? this.siteSection(src, /Rewrite only the "(\w+)" section/.exec(req.user)?.[1] ?? 'hero', /Current "/.test(req.user))
      : this.design(src)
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

  // ---- website generation (Phase 3). Copy is assembled only from the supplied facts; nothing is invented.

  private sentencesOf(text: string | null | undefined): string[] {
    return (text ?? '').split(/(?<=[.!?])\s+/).map((x) => x.trim()).filter(Boolean)
  }

  private siteContent(src: Record<string, any>, regenerating: boolean): SiteContent {
    const v = src.verified ?? {}
    const name: string = src.businessName
    const sents = this.sentencesOf(v.description)
    const services = (v.services as Array<{ name: string; description: string | null }>) ?? []
    const products = (v.products as Array<{ name: string; description: string | null }>) ?? []
    const alt = regenerating
    const offering = (x: { name: string; description: string | null }) => ({ name: x.name, description: x.description })
    const why = services.filter((s) => s.description).slice(0, 4).map((s) => ({ title: s.name, description: s.description! }))
    const channels: string[] = src.contactChannels ?? []
    return {
      tagline: alt ? (sents[1] ?? sents[0] ?? null) : (sents[0] ?? null),
      hero: {
        eyebrow: src.category ?? null,
        heading: name,
        subheading: (alt ? sents[1] ?? sents[0] : sents[0]) ?? '',
        primaryCtaLabel: channels.includes('instagram') ? 'Follow on Instagram' : 'Get in touch',
        secondaryCtaLabel: services.length ? (alt ? 'Browse services' : 'See what we offer') : products.length ? 'See the range' : null,
      },
      about: { heading: alt ? 'About us' : 'Our story', paragraphs: sents.length ? [sents.slice(0, 2).join(' '), sents.slice(2, 4).join(' ')].filter(Boolean) : [], highlights: [] },
      services: { heading: '', intro: null, items: services.map(offering) },
      products: { heading: '', intro: null, items: products.map(offering) },
      why: { heading: alt ? 'What to expect' : 'Why choose us', items: why.length >= 2 ? why : [] },
      featured: { heading: '' },
      gallery: { heading: '' },
      contact: { heading: '', intro: null },
      cta: { heading: alt ? 'Let us know how we can help' : '', body: null, buttonLabel: channels.includes('instagram') ? 'Follow on Instagram' : 'Get in touch' },
      seo: { title: src.category ? `${name} | ${src.category}` : name, description: (sents[0] ?? '').slice(0, 155) },
    }
  }

  private siteSection(src: Record<string, any>, section: string, regenerating: boolean): unknown {
    const full = this.siteContent(src, regenerating)
    const picked = (full as unknown as Record<string, unknown>)[section]
    if (!picked) throw new AiError('AI_BAD_REQUEST', `Unknown section: ${section}`, false)
    return picked
  }

  private design(src: Record<string, any>): DesignChoice {
    const cur = (src.currentDesign ?? {}) as Partial<DesignChoice>
    const keys = FONT_PAIRING_KEYS as readonly string[]
    const next = keys[(keys.indexOf(cur.fontPairing ?? src.templateDefaults?.fontPairing) + 1) % keys.length]
    return {
      fontPairing: next as DesignChoice['fontPairing'], mode: cur.mode ?? 'light', cardStyle: cur.cardStyle === 'soft' ? 'outline' : 'soft',
      radius: cur.radius === 'lg' ? 'md' : 'lg', density: cur.density ?? 'comfortable', heroVariant: src.imageCount > 0 ? 'overlay' : 'centered',
      uppercaseHeadings: false, rationale: 'Mock: rotates through the allowed design tokens.',
    }
  }
}
