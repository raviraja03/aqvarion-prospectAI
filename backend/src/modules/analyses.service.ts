import { Op } from 'sequelize'
import { z } from 'zod'
import { env } from '../config/env'
import { db } from '../db/sequelize'
import { EditResultSchema, SCORE_CAPS, type EditResult, type FieldSources } from '../ai/schemas'
import { BusinessAnalysis, LeadScore, ProspectAsset } from '../models'
import type { AuthUser } from '../middleware'
import { logActivity } from '../services/activity'
import { enqueueAnalysis } from '../services/analysis-pipeline'
import { badRequest, conflict, forbidden, notFound, tooMany } from '../utils/errors'
import { findOwned } from './prospects.service'

const UUID = /^[0-9a-f-]{36}$/i

async function loadAnalysis(id: string, user: AuthUser) {
  if (!UUID.test(id)) throw notFound('Analysis')
  const analysis = await BusinessAnalysis.findByPk(id)
  if (!analysis) throw notFound('Analysis')
  const prospect = await findOwned(analysis.prospectId, user, false).catch(() => { throw notFound('Analysis') })
  return { analysis, prospect }
}

export async function startAnalysis(prospectId: string, user: AuthUser) {
  if (user.role === 'viewer') throw forbidden('Your role is read-only')
  const prospect = await findOwned(prospectId, user)
  const busy = await BusinessAnalysis.findOne({ where: { prospectId: prospect.id, status: { [Op.in]: ['queued', 'running'] } } })
  if (busy) throw conflict('ANALYSIS_IN_PROGRESS', 'An analysis is already running for this prospect', { analysisId: busy.id })

  const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0)
  const used = await BusinessAnalysis.count({ where: { createdBy: user.id, createdAt: { [Op.gte]: dayStart } } })
  if (used >= env().AI_DAILY_ANALYSES_PER_USER) {
    throw tooMany(`Daily AI analysis limit reached (${env().AI_DAILY_ANALYSES_PER_USER}). Try again tomorrow.`)
  }
  const analysis = await BusinessAnalysis.create({ prospectId: prospect.id, createdBy: user.id, workflow: prospect.sourceType, status: 'queued' })
  await logActivity(prospect.id, user.id, 'analysis_started', 'Started the business analysis', { analysisId: analysis.id })
  enqueueAnalysis(analysis.id)
  return analysis
}

export async function getAnalysisBundle(id: string, user: AuthUser) {
  const { analysis, prospect } = await loadAnalysis(id, user)
  const [assets, score] = await Promise.all([
    ProspectAsset.findAll({ where: { prospectId: prospect.id }, order: [['createdAt', 'ASC']] }),
    LeadScore.findOne({ where: { analysisId: analysis.id }, order: [['createdAt', 'DESC']] }),
  ])
  return { analysis, prospect, assets, score }
}

export async function listAnalyses(prospectId: string, user: AuthUser) {
  const p = await findOwned(prospectId, user, false)
  const rows = await BusinessAnalysis.findAll({ where: { prospectId: p.id }, order: [['createdAt', 'DESC']], limit: 50 })
  const scores = await LeadScore.findAll({ where: { prospectId: p.id } })
  return rows.map((a) => ({ analysis: a, score: scores.filter((s) => s.analysisId === a.id).sort((x, y) => +y.createdAt - +x.createdAt)[0] ?? null }))
}

export async function editResult(id: string, patch: EditResult, user: AuthUser) {
  if (user.role === 'viewer') throw forbidden('Your role is read-only')
  const keys = Object.keys(patch) as Array<keyof EditResult>
  if (keys.length === 0) throw badRequest('NO_CHANGES', 'No fields to update')
  const { analysis, prospect } = await loadAnalysis(id, user)
  if (analysis.status !== 'completed' || !analysis.result) throw conflict('ANALYSIS_NOT_READY', 'Only completed analyses can be edited')

  const fieldSources = { ...(analysis.fieldSources as FieldSources) }
  const result = { ...analysis.result } as Record<string, unknown>
  for (const k of keys) {
    const v = patch[k]
    result[k] = v
    const empty = v === null || (Array.isArray(v) && v.length === 0)
    ;(fieldSources as Record<string, string>)[k] = empty ? 'unknown' : 'user_provided'
  }
  await analysis.update({ result: result as never, fieldSources })
  await logActivity(prospect.id, user.id, 'analysis_edited', `Edited the analysis (${keys.join(', ')})`, { analysisId: analysis.id, fields: keys })
  return analysis
}

export const ScoreOverrideSchema = z.object({
  businessActivity: z.number().int().min(0).max(SCORE_CAPS.businessActivity).optional(),
  socialPresence: z.number().int().min(0).max(SCORE_CAPS.socialPresence).optional(),
  websiteRequirement: z.number().int().min(0).max(SCORE_CAPS.websiteRequirement).optional(),
  websiteQualityGap: z.number().int().min(0).max(SCORE_CAPS.websiteQualityGap).optional(),
  commercialPotential: z.number().int().min(0).max(SCORE_CAPS.commercialPotential).optional(),
  note: z.string().trim().min(3, 'Add a short note explaining the override').max(500),
}).strict()

export async function overrideScore(id: string, input: z.infer<typeof ScoreOverrideSchema>, user: AuthUser) {
  if (user.role === 'viewer') throw forbidden('Your role is read-only')
  const { analysis, prospect } = await loadAnalysis(id, user)
  const dims = ['businessActivity', 'socialPresence', 'websiteRequirement', 'websiteQualityGap', 'commercialPotential'] as const
  if (!dims.some((d) => input[d] !== undefined)) throw badRequest('NO_CHANGES', 'Provide at least one factor score to override')
  const base = await LeadScore.findOne({ where: { analysisId: analysis.id }, order: [['createdAt', 'DESC']] })
  if (!base) throw conflict('SCORE_NOT_READY', 'This analysis has no score yet')

  return db().transaction(async (transaction) => {
    await LeadScore.update({ isCurrent: false }, { where: { prospectId: prospect.id, isCurrent: true }, transaction })
    const values = Object.fromEntries(dims.map((d) => [d, input[d] ?? base[d]])) as Record<(typeof dims)[number], number>
    const total = dims.reduce((s, d) => s + values[d], 0)
    return LeadScore.create({
      prospectId: prospect.id, analysisId: analysis.id, ...values, total, reasoning: base.reasoning,
      recommendedApproach: base.recommendedApproach, origin: 'manual', adjustedBy: user.id, adjustmentNote: input.note, isCurrent: true,
    }, { transaction })
  })
}

export { EditResultSchema }
