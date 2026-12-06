import { env } from '../config/env'
import { logger } from '../config/logger'
import { logActivity } from './activity'
import { db } from '../db/sequelize'
import { AiError } from '../ai/client'
import { applyFabricationGuard, buildCorpus, clampScores, computeConfidence, reconcileFieldSources, type DataRichness } from '../ai/guards'
import { ANALYSIS_SYSTEM, PROMPT_VERSION, SCORING_SYSTEM, analysisUserPrompt, scoringUserPrompt, type SourceBundle } from '../ai/prompts'
import { AnalysisOutputSchema, ScoreOutputSchema, type AnalysisResult } from '../ai/schemas'
import { runAi } from '../ai/service'
import { jobs } from '../jobs/runner'
import { BusinessAnalysis, LeadScore, Prospect, ProspectAsset } from '../models'
import { safeFetch } from '../security/safe-fetch'
import { AppError } from '../utils/errors'
import { fetchPublicProfile, type PublicProfile } from './instagram'
import { readAsset } from './storage'
import { analyzeHtml, auditSnapshot, type AuditFinding, type WebsiteSnapshot } from './website-analyzer'

export const MAX_ATTEMPTS = 3
let retryDelayMs = (attempt: number) => 1000 * 3 ** (attempt - 1)
export function setRetryDelayForTests(fn: ((attempt: number) => number) | null) {
  retryDelayMs = fn ?? ((attempt) => 1000 * 3 ** (attempt - 1))
}
let fetchOverrides: { allowHosts?: string[] } = {}
/** Tests only: exempt a local fixture host from the SSRF checks. */
export function setFetchOverridesForTests(o: { allowHosts?: string[] }) { fetchOverrides = o }

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
export const retryDelay = (attempt: number) => retryDelayMs(attempt)

export function enqueueAnalysis(analysisId: string) {
  jobs.enqueue(`analysis:${analysisId}`, () => processAnalysis(analysisId))
}

/** After a restart the in-memory queue is gone; resume anything that was queued or mid-run. */
export async function recoverAnalyses() {
  const pending = await BusinessAnalysis.findAll({ where: { status: ['queued', 'running'] }, attributes: ['id'] })
  pending.forEach((a) => enqueueAnalysis(a.id))
  return pending.length
}

interface Gathered {
  bundle: SourceBundle
  snapshot: WebsiteSnapshot | null
  audit: AuditFinding[]
  corpusText: string
  richness: DataRichness
  warnings: string[]
}

async function gatherSources(p: Prospect, assets: ProspectAsset[]): Promise<Gathered> {
  const e = env()
  const warnings: string[] = []
  const md = p.manualDetails ?? {}
  const bundle: SourceBundle = {
    workflow: p.sourceType,
    userProvided: { businessName: md.businessName, category: p.category, description: md.description, captions: md.captions, instructions: md.instructions },
    uploadedAssets: assets.map((a) => ({ kind: a.kind, name: a.originalName })),
  }
  let snapshot: WebsiteSnapshot | null = null
  let audit: AuditFinding[] = []
  let publicProfile: PublicProfile = { available: false, name: null, description: null, image: null }

  if (p.instagramHandle && p.instagramUrl) {
    if (p.sourceType === 'instagram') publicProfile = await fetchPublicProfile(p.instagramUrl)
    bundle.instagram = { handle: p.instagramHandle, url: p.instagramUrl, publicProfile }
    if (p.sourceType === 'instagram' && !publicProfile.available) {
      warnings.push('INSTAGRAM_NO_PUBLIC_DATA: No public profile data could be read; analysis relies on the details you provided.')
    }
  }

  if (p.websiteUrl) {
    try {
      const res = await safeFetch(p.websiteUrl, {
        timeoutMs: e.FETCH_TIMEOUT_MS, maxBytes: e.FETCH_MAX_BYTES, maxRedirects: e.FETCH_MAX_REDIRECTS,
        respectRobots: e.RESPECT_ROBOTS_TXT, ...fetchOverrides,
      })
      snapshot = analyzeHtml(res)
      audit = auditSnapshot(snapshot)
      bundle.website = snapshot
      bundle.audit = audit
      if (res.truncated) warnings.push('PAGE_TRUNCATED: The page exceeded the size limit and was analyzed partially.')
      if (snapshot.textLength < 300) warnings.push('INCOMPLETE_EXTRACTION: Very little text was found; the site may be image-based or rendered with JavaScript.')
    } catch (err) {
      const msg = err instanceof AppError ? err.message : 'Unexpected fetch error'
      bundle.websiteError = msg
      warnings.push(`WEBSITE_UNAVAILABLE: ${msg}`)
    }
  }

  const hasUser = !!(md.description || md.captions || md.businessName)
  if (p.sourceType === 'website_redesign' && !snapshot && !hasUser && assets.length === 0) {
    throw new AppError(422, 'SOURCE_UNAVAILABLE', `The website could not be analyzed (${bundle.websiteError ?? 'unknown reason'}) and no manual details were provided. Add a business description or images and try again.`)
  }

  const w = snapshot
  const corpusText = buildCorpus([
    w && [w.title, w.metaDescription, ...w.headings.map((h) => h.text), ...w.paragraphs, ...w.navLinks, ...w.ctas, ...w.services, ...w.images.map((i) => i.alt), ...Object.values(w.openGraph), w.finalUrl].join('\n'),
    md.description, md.captions, md.businessName, md.instructions, p.category, p.instagramUrl, p.websiteUrl,
    publicProfile.name, publicProfile.description,
  ]).text

  return {
    bundle, snapshot, audit, corpusText, warnings,
    richness: {
      hasWebsiteText: !!w && w.textLength >= 300,
      hasUserDescription: !!md.description,
      hasCaptions: !!md.captions,
      hasPublicProfile: publicProfile.available,
      assetCount: assets.length,
    },
  }
}

async function loadImages(assets: ProspectAsset[]) {
  const max = env().AI_MAX_IMAGES
  const ordered = [...assets].sort((a, b) => Number(b.kind === 'logo') - Number(a.kind === 'logo')).slice(0, max)
  const out: Array<{ mediaType: 'image/jpeg' | 'image/png' | 'image/webp'; data: string }> = []
  for (const a of ordered) {
    if (a.bytes > 3.5 * 1024 * 1024) continue
    try {
      out.push({ mediaType: a.mimeType as 'image/jpeg', data: (await readAsset(a.storageKey)).toString('base64') })
    } catch (err) {
      logger.warn({ err, assetId: a.id }, 'could not read asset for analysis')
    }
  }
  return out
}

async function failAnalysis(a: BusinessAnalysis, err: unknown) {
  const code = err instanceof AppError ? err.code : 'ANALYSIS_FAILED'
  const message = err instanceof AppError ? err.message : 'The analysis failed unexpectedly'
  if (!(err instanceof AppError)) logger.error({ err, analysisId: a.id }, 'analysis crashed')
  await a.update({ status: 'failed', errorCode: code, errorMessage: message, finishedAt: new Date() })
  await logActivity(a.prospectId, null, 'analysis_failed', `The analysis failed: ${message}`, { analysisId: a.id, code })
}

export async function processAnalysis(analysisId: string): Promise<void> {
  const analysis = await BusinessAnalysis.findByPk(analysisId)
  if (!analysis || analysis.status === 'completed' || analysis.status === 'failed') return
  const prospect = await Prospect.findByPk(analysis.prospectId)
  if (!prospect) return
  const assets = await ProspectAsset.findAll({ where: { prospectId: prospect.id } })
  await analysis.update({ status: 'running', startedAt: analysis.startedAt ?? new Date(), errorCode: null, errorMessage: null })

  let gathered: Gathered
  try {
    gathered = await gatherSources(prospect, assets)
  } catch (err) {
    return failAnalysis(analysis, err)
  }
  const images = await loadImages(assets)
  const ctx = { userId: analysis.createdBy, prospectId: prospect.id, analysisId: analysis.id }

  for (let attempt = 1; ; attempt++) {
    await analysis.update({ attempts: attempt })
    try {
      // 1) Business analysis
      const ai = await runAi({
        task: 'analysis', system: ANALYSIS_SYSTEM, schema: AnalysisOutputSchema,
        user: analysisUserPrompt(gathered.bundle, images.length), images,
      }, ctx)
      const guarded = applyFabricationGuard(ai.data, buildCorpus([gathered.corpusText]))
      const fieldSources = reconcileFieldSources(guarded.output)
      const confidence = computeConfidence(guarded.output.confidenceScore, gathered.richness)
      const { fieldSources: _fs, ...result } = guarded.output
      const finalResult: AnalysisResult = { ...result, confidenceScore: confidence }

      // 2) Lead scoring
      const scoreAi = await runAi({
        task: 'scoring', system: SCORING_SYSTEM, schema: ScoreOutputSchema,
        user: scoringUserPrompt({
          workflow: prospect.sourceType, result: finalResult, confidence, audit: gathered.audit,
          hasWebsite: !!gathered.snapshot, hasInstagram: !!prospect.instagramHandle,
        }),
      }, ctx)
      const { dimensions, total } = clampScores(scoreAi.data)

      // 3) Persist atomically
      await db().transaction(async (transaction) => {
        await LeadScore.update({ isCurrent: false }, { where: { prospectId: prospect.id, isCurrent: true }, transaction })
        await LeadScore.create({
          prospectId: prospect.id, analysisId: analysis.id, ...dimensions, total,
          reasoning: {
            businessActivity: scoreAi.data.businessActivity.reasoning,
            socialPresence: scoreAi.data.socialPresence.reasoning,
            websiteRequirement: scoreAi.data.websiteRequirement.reasoning,
            websiteQualityGap: scoreAi.data.websiteQualityGap.reasoning,
            commercialPotential: scoreAi.data.commercialPotential.reasoning,
          },
          recommendedApproach: scoreAi.data.recommendedApproach, origin: 'ai', isCurrent: true,
        }, { transaction })
        await analysis.update({
          status: 'completed', result: finalResult, originalResult: finalResult, fieldSources, audit: gathered.audit,
          sourceSnapshot: gathered.snapshot ? { ...gathered.snapshot, promptVersion: PROMPT_VERSION, model: ai.model } : { promptVersion: PROMPT_VERSION, model: ai.model },
          warnings: [...gathered.warnings, ...guarded.warnings], confidence, finishedAt: new Date(), errorCode: null, errorMessage: null,
        }, { transaction })
        await prospect.update({
          businessName: prospect.businessName ?? finalResult.businessName ?? null,
          category: prospect.category ?? finalResult.businessCategory ?? null,
          pipelineStage: 'analyzed',
        }, { transaction })
        await logActivity(prospect.id, null, 'analysis_completed', 'The business analysis completed', { analysisId: analysis.id }, transaction)
      })
      return
    } catch (err) {
      const retryable = err instanceof AiError && err.retryable
      if (retryable && attempt < MAX_ATTEMPTS) {
        logger.warn({ analysisId, attempt, code: (err as AiError).code }, 'AI call failed, retrying')
        await sleep(retryDelayMs(attempt))
        continue
      }
      return failAnalysis(analysis, err)
    }
  }
}
