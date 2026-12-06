import { SiteConfigSchema, TEMPLATES, selectTemplate, type Section, type SiteConfig, type TemplateId } from '@prospectai/shared'
import { logger } from '../config/logger'
import { db } from '../db/sequelize'
import { AiError } from '../ai/client'
import { buildCorpus } from '../ai/guards'
import { scrubValue } from '../ai/site-guards'
import { DESIGN_SYSTEM, buildFacts, designPrompt, siteContentPrompt, siteSectionPrompt, siteSystem, type SiteFacts } from '../ai/site-prompts'
import { DesignSchema, SECTION_REGEN_SCHEMAS, SITE_PROMPT_VERSION, SiteContentSchema, isRegenerable, type SiteContent } from '../ai/site-schemas'
import { runAi } from '../ai/service'
import { jobs } from '../jobs/runner'
import { BusinessAnalysis, Prospect, ProspectAsset, WebsiteGeneration, WebsiteVersion, type RegenScope } from '../models'
import { AppError } from '../utils/errors'
import { logActivity } from './activity'
import { MAX_ATTEMPTS, retryDelay, sleep } from './analysis-pipeline'
import { EMPTY_CONTACT, assembleConfig, buildTheme, preserveEdits, type AssetLite } from './site-assembler'
import { buildQualityReport, contactTexts } from './site-quality'

export function enqueueVersion(versionId: string) {
  jobs.enqueue(`site:${versionId}`, () => processVersion(versionId))
}

/** After a restart the in-memory queue is gone; resume any version that was still generating. */
export async function recoverGenerations() {
  const pending = await WebsiteVersion.findAll({ where: { status: 'generating' }, attributes: ['id'] })
  pending.forEach((v) => enqueueVersion(v.id))
  return pending.length
}

const or = (...v: Array<string | null | undefined>) => v.find((x) => x && x.trim())?.trim() ?? ''

interface Ctx {
  generation: WebsiteGeneration
  version: WebsiteVersion
  analysis: BusinessAnalysis
  prospect: Prospect
  assets: ProspectAsset[]
  parent: WebsiteVersion | null
}

export const businessName = (p: Prospect, a: BusinessAnalysis) =>
  or(a.result?.businessName, p.businessName, p.instagramHandle ? `@${p.instagramHandle}` : null, p.websiteHost) || 'Your business'

function contactChannels(p: Prospect, c: SiteConfig['contact'] | null): SiteFacts['contactChannels'] {
  const out: SiteFacts['contactChannels'] = []
  if (p.instagramUrl) out.push('instagram')
  if (p.websiteUrl) out.push('website')
  if (c?.email) out.push('email')
  if (c?.phone) out.push('phone')
  if (c?.address) out.push('address')
  return out
}

/** Everything the copy is allowed to be "supported by". Built from verified facts only. */
export function sourceTextOf(facts: SiteFacts, p: Prospect, contact: SiteConfig['contact'] | null): string {
  const v = facts.verified
  return buildCorpus([
    facts.businessName, facts.category, v.description, ...v.services.flatMap((s) => [s.name, s.description]), ...v.products.flatMap((s) => [s.name, s.description]),
    ...v.captions, ...v.headings, ...v.callsToAction, v.adminInstructions, p.instagramUrl, p.websiteUrl, p.instagramHandle, p.websiteHost,
    ...(contact ? contactTexts(contact) : []),
  ]).text
}

const toLite = (a: ProspectAsset): AssetLite => ({ id: a.id, kind: a.kind, origin: a.origin, originalName: a.originalName, attribution: a.attribution, createdAt: a.createdAt })

function templateFor(ctx: Ctx, scope: Partial<RegenScope>) {
  const r = ctx.analysis.result!
  if (scope.templateId && scope.templateId in TEMPLATES) return { id: scope.templateId as TemplateId, reason: 'Chosen by an admin', score: 100 }
  if (ctx.parent) return { id: ctx.generation.templateId as TemplateId, reason: 'Kept the existing template', score: 0 }
  const c = selectTemplate({ intakeCategory: ctx.prospect.category, analysisCategory: r.businessCategory, services: r.services.map((s) => s.name), description: r.businessDescription })
  return { id: c.templateId, reason: c.reason, score: c.score }
}

type AiCall = { task: string; model: string; inputTokens: number; outputTokens: number }

const TEXT_SECTIONS = ['hero', 'about', 'services', 'products', 'why', 'featured', 'gallery', 'contact', 'cta'] as const

/** Copies only the text-bearing parts of `fresh` into `prev` (links, images, theme and layout stay as they were). */
function takeText(prev: Section, fresh: Section): void {
  const p = prev.content as Record<string, any>
  const f = fresh.content as Record<string, any>
  const copy = (...keys: string[]) => keys.forEach((k) => { if (k in f) p[k] = f[k] })
  switch (prev.type) {
    case 'hero': copy('eyebrow', 'heading', 'subheading'); p.primaryCta.label = f.primaryCta.label; if (p.secondaryCta && f.secondaryCta) p.secondaryCta.label = f.secondaryCta.label; break
    case 'about': copy('heading', 'paragraphs', 'highlights'); break
    case 'services': copy('heading', 'intro', 'items'); break
    case 'products': {
      const imgs = new Map<string, unknown>((p.items as Array<{ name: string; image: unknown }>).map((i) => [i.name.toLowerCase(), i.image]))
      copy('heading', 'intro', 'items')
      p.items = (p.items as Array<{ name: string; image: unknown }>).map((i) => ({ ...i, image: imgs.get(i.name.toLowerCase()) ?? i.image }))
      break
    }
    case 'why': copy('heading', 'items'); break
    case 'featured': case 'gallery': copy('heading'); break
    case 'contact': copy('heading', 'intro'); break
    case 'cta': copy('heading', 'body'); p.button.label = f.button.label; break
    default: break
  }
}

async function build(ctx: Ctx, scope: Partial<RegenScope>, calls: AiCall[], warnings: string[]) {
  const { analysis, prospect, assets, parent } = ctx
  const result = analysis.result!
  const name = businessName(prospect, analysis)
  const prev = parent?.config ?? null
  const contact = prev?.contact ?? EMPTY_CONTACT
  const choice = templateFor(ctx, scope)
  const template = TEMPLATES[choice.id]
  const md = prospect.manualDetails ?? {}
  const facts = buildFacts({
    name, category: or(prospect.category, result.businessCategory) || null, result, sources: analysis.fieldSources,
    captions: md.captions, instructions: md.instructions, contactChannels: contactChannels(prospect, contact),
    imageCount: assets.filter((a) => a.kind !== 'logo').length,
  })
  const sourceText = sourceTextOf(facts, prospect, contact)
  const corpus = buildCorpus([sourceText])
  const aiCtx = { userId: ctx.version.createdBy, prospectId: prospect.id, analysisId: analysis.id, generationId: ctx.generation.id }
  const record = (task: string, r: { model: string; inputTokens: number; outputTokens: number }) => calls.push({ task, model: r.model, inputTokens: r.inputTokens, outputTokens: r.outputTokens })
  const lite = assets.map(toLite)
  const empty = (): SiteContent => ({
    tagline: null, hero: { eyebrow: null, heading: '', subheading: '', primaryCtaLabel: '', secondaryCtaLabel: null }, about: { heading: '', paragraphs: [], highlights: [] },
    services: { heading: '', intro: null, items: [] }, products: { heading: '', intro: null, items: [] }, why: { heading: '', items: [] },
    featured: { heading: '' }, gallery: { heading: '' }, contact: { heading: '', intro: null }, cta: { heading: '', body: null, buttonLabel: '' }, seo: { title: '', description: '' },
  })
  const assemble = (content: SiteContent, design?: Parameters<typeof assembleConfig>[0]['design']) =>
    assembleConfig({ template, name, category: facts.category, result, instagramUrl: prospect.instagramUrl, websiteUrl: prospect.websiteUrl, assets: lite, content, contact, design })

  const kind = scope.kind ?? 'website'
  const wantsPreserve = scope.preserveEdits ?? (kind === 'website' || kind === 'copy')
  let userEdits = [...(parent?.userEdits ?? [])]
  let config: SiteConfig

  if (kind === 'theme') {
    if (!prev) throw new AppError(409, 'NOTHING_TO_REGENERATE', 'There is no website version to restyle yet')
    const r = await runAi({ task: 'site_design', promptVersion: SITE_PROMPT_VERSION, system: DESIGN_SYSTEM, schema: DesignSchema, user: designPrompt(template, facts, { fontPairing: prev.theme.fontPairing, radius: prev.theme.radius, density: prev.theme.density, mode: prev.theme.mode, cardStyle: prev.theme.cardStyle }) }, aiCtx)
    record('site_design', r)
    const { rationale, ...design } = r.data
    config = JSON.parse(JSON.stringify(prev)) as SiteConfig
    config.theme = buildTheme(template, result.brandColors ?? [], design)
    const heroSec = config.sections.find((s) => s.type === 'hero')!
    const wanted = design.heroVariant
    const hasImg = (heroSec.content as { image: { kind: string } }).image.kind === 'asset'
    heroSec.variant = !hasImg && (wanted === 'overlay' || wanted === 'split') ? (wanted === 'overlay' ? 'minimal' : 'centered') : wanted
    userEdits = userEdits.filter((k) => k !== 'theme')
    warnings.push(`DESIGN_RATIONALE: ${rationale.replace(/[<>]/g, '').slice(0, 200)}`)
    return { config, choice, userEdits, facts, sourceText }
  }

  if (kind === 'hero' || kind === 'section') {
    const section = kind === 'hero' ? 'hero' : scope.section ?? ''
    if (!prev) throw new AppError(409, 'NOTHING_TO_REGENERATE', 'There is no website version to regenerate yet')
    if (!isRegenerable(section)) throw new AppError(400, 'SECTION_NOT_REGENERABLE', `The "${section}" section cannot be regenerated by AI (testimonials and location only ever come from real, user-supplied data)`)
    const prevSec = prev.sections.find((s) => s.type === section)
    const r = await runAi({
      task: 'site_section', promptVersion: SITE_PROMPT_VERSION, system: siteSystem(template), schema: SECTION_REGEN_SCHEMAS[section],
      user: siteSectionPrompt(template, facts, section, prevSec?.content),
    }, aiCtx)
    record('site_section', r)
    const content = empty()
    ;(content as unknown as Record<string, unknown>)[section] = scrubValue(r.data, corpus, section, warnings)
    const fresh = assemble(content)
    config = JSON.parse(JSON.stringify(prev)) as SiteConfig
    const target = config.sections.find((s) => s.type === section)
    const freshSec = fresh.sections.find((s) => s.type === section)
    if (target && freshSec) {
      takeText(target, freshSec)
      if (!target.visible && freshSec.visible && !userEdits.includes('layout')) target.visible = true
    }
    if (section === 'hero') { config.business.tagline = fresh.business.tagline ?? config.business.tagline }
    userEdits = userEdits.filter((k) => !k.startsWith(`${section}.`))
  } else {
    // 'website' (also the first generation) and 'copy' both need the full copy set.
    const r = await runAi({
      task: 'site_content', promptVersion: SITE_PROMPT_VERSION, system: siteSystem(template), schema: SiteContentSchema,
      user: siteContentPrompt(template, facts, prev ? Object.fromEntries(TEXT_SECTIONS.map((t) => [t, prev.sections.find((s) => s.type === t)?.content])) : undefined),
    }, aiCtx)
    record('site_content', r)
    const content = scrubValue(r.data, corpus, 'content', warnings)
    const fresh = assemble(content)
    if (kind === 'copy' && prev) {
      config = JSON.parse(JSON.stringify(prev)) as SiteConfig
      for (const s of config.sections) { const f = fresh.sections.find((x) => x.type === s.type); if (f) takeText(s, f) }
      config.business.tagline = fresh.business.tagline
      config.seo.title = fresh.seo.title
      config.seo.description = fresh.seo.description
      config.footer.blurb = fresh.footer.blurb
    } else config = fresh
    if (!wantsPreserve) userEdits = []
  }

  if (prev && wantsPreserve) {
    const kept = preserveEdits(config, prev, userEdits)
    config = kept.config
    if (kept.preserved.length) warnings.push(`EDITS_PRESERVED: kept your edits to ${kept.preserved.join(', ')}`)
  } else if (prev) {
    config.contact = prev.contact
  }
  return { config, choice, userEdits, facts, sourceText }
}

async function failVersion(ctx: { generation: WebsiteGeneration; version: WebsiteVersion }, err: unknown) {
  const code = err instanceof AppError ? err.code : 'GENERATION_FAILED'
  const message = err instanceof AppError ? err.message : 'The website generation failed unexpectedly'
  if (!(err instanceof AppError)) logger.error({ err, versionId: ctx.version.id }, 'generation crashed')
  await db().transaction(async (transaction) => {
    await ctx.version.update({ status: 'failed', errorCode: code, errorMessage: message }, { transaction })
    // An earlier good version stays current; only a generation with nothing to show is "failed".
    await ctx.generation.update({ status: ctx.generation.currentVersionId ? 'ready' : 'failed', errorCode: code, errorMessage: message }, { transaction })
    await logActivity(ctx.generation.prospectId, null, 'generation_failed', `Version ${ctx.version.versionNumber} failed: ${message}`, { versionId: ctx.version.id, code }, transaction)
  })
}

export async function processVersion(versionId: string): Promise<void> {
  const version = await WebsiteVersion.findByPk(versionId)
  if (!version || version.status !== 'generating') return
  const generation = await WebsiteGeneration.findByPk(version.generationId)
  if (!generation) return
  const [analysis, prospect] = await Promise.all([
    BusinessAnalysis.findByPk(version.analysisId ?? generation.analysisId), Prospect.findByPk(generation.prospectId),
  ])
  if (!analysis?.result || analysis.status !== 'completed' || !prospect) {
    return failVersion({ generation, version }, new AppError(409, 'ANALYSIS_NOT_READY', 'The business analysis is not available'))
  }
  const assets = await ProspectAsset.findAll({ where: { prospectId: prospect.id }, order: [['createdAt', 'ASC']] })
  const parent = version.parentVersionId ? await WebsiteVersion.findByPk(version.parentVersionId) : null
  await generation.update({ status: 'generating', errorCode: null, errorMessage: null })
  const ctx: Ctx = { generation, version, analysis, prospect, assets, parent }

  for (let attempt = 1; ; attempt++) {
    await version.update({ attempts: attempt })
    const calls: AiCall[] = []
    const warnings: string[] = []
    try {
      const built = await build(ctx, version.scope, calls, warnings)
      const checked = SiteConfigSchema.safeParse(built.config)
      if (!checked.success) throw new AppError(500, 'CONFIG_INVALID', `The generated configuration failed validation: ${checked.error.issues.slice(0, 3).map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`)
      const config = checked.data
      const report = buildQualityReport(config, { sourceText: built.sourceText, userEdits: built.userEdits, assetIds: new Set(assets.map((a) => a.id)) })
      await db().transaction(async (transaction) => {
        await version.update({
          status: 'ready', config, templateId: config.templateId, userEdits: built.userEdits, qualityReport: report, warnings,
          errorCode: null, errorMessage: null,
          aiMetadata: {
            promptVersion: SITE_PROMPT_VERSION, models: [...new Set(calls.map((c) => c.model))], calls,
            inputTokens: calls.reduce((n, c) => n + c.inputTokens, 0), outputTokens: calls.reduce((n, c) => n + c.outputTokens, 0),
            template: built.choice, brand: { colors: analysis.result!.brandColors, tone: analysis.result!.brandTone, category: built.facts.category },
          },
        }, { transaction })
        await generation.update({ status: 'ready', templateId: config.templateId, currentVersionId: version.id, errorCode: null, errorMessage: null }, { transaction })
        if (['new', 'analyzed', 'ready_to_publish'].includes(prospect.pipelineStage)) await prospect.update({ pipelineStage: 'generated' }, { transaction })
        await logActivity(prospect.id, null, 'generation_completed', `Version ${version.versionNumber} is ready for review`, { versionId: version.id, versionNumber: version.versionNumber }, transaction)
      })
      return
    } catch (err) {
      const retryable = err instanceof AiError && err.retryable
      if (retryable && attempt < MAX_ATTEMPTS) {
        logger.warn({ versionId, attempt, code: (err as AiError).code }, 'AI call failed, retrying')
        await sleep(retryDelay(attempt))
        continue
      }
      return failVersion({ generation, version }, err)
    }
  }
}
