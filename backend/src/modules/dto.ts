import type { BusinessAnalysis, LeadScore, Prospect, ProspectAsset } from '../models'

export const prospectDto = (p: Prospect) => ({
  id: p.id,
  workflow: p.sourceType,
  businessName: p.businessName,
  displayName: p.businessName ?? p.instagramHandle ?? p.websiteHost ?? 'Unnamed prospect',
  projectName: p.projectName ?? `${p.businessName ?? p.instagramHandle ?? p.websiteHost ?? 'Unnamed prospect'} ${p.sourceType === 'instagram' ? 'website' : 'redesign'}`,
  duplicatedFromId: p.duplicatedFromId,
  instagramUrl: p.instagramUrl,
  instagramHandle: p.instagramHandle,
  websiteUrl: p.websiteUrl,
  category: p.category,
  details: p.manualDetails ?? {},
  pipelineStage: p.pipelineStage,
  createdAt: p.createdAt,
  updatedAt: p.updatedAt,
})

export const assetDto = (a: ProspectAsset) => ({
  id: a.id, kind: a.kind, name: a.originalName, mimeType: a.mimeType, bytes: a.bytes,
  url: `/api/v1/assets/${a.id}/file`, createdAt: a.createdAt,
})

export const scoreDto = (s: LeadScore) => ({
  id: s.id,
  total: s.total,
  origin: s.origin,
  isCurrent: s.isCurrent,
  dimensions: {
    businessActivity: { score: s.businessActivity, max: 20, reasoning: s.reasoning?.businessActivity },
    socialPresence: { score: s.socialPresence, max: 15, reasoning: s.reasoning?.socialPresence },
    websiteRequirement: { score: s.websiteRequirement, max: 25, reasoning: s.reasoning?.websiteRequirement },
    websiteQualityGap: { score: s.websiteQualityGap, max: 20, reasoning: s.reasoning?.websiteQualityGap },
    commercialPotential: { score: s.commercialPotential, max: 20, reasoning: s.reasoning?.commercialPotential },
  },
  recommendedApproach: s.recommendedApproach,
  adjustmentNote: s.adjustmentNote,
  // Scores are model estimates, not verified business facts.
  isEstimate: true,
  createdAt: s.createdAt,
})

export const analysisDto = (a: BusinessAnalysis) => ({
  id: a.id,
  prospectId: a.prospectId,
  workflow: a.workflow,
  status: a.status,
  result: a.result,
  fieldSources: a.fieldSources,
  audit: a.audit ?? [],
  warnings: a.warnings ?? [],
  confidence: a.confidence === null ? null : Number(a.confidence),
  edited: !!a.result && !!a.originalResult && JSON.stringify(a.result) !== JSON.stringify(a.originalResult),
  error: a.errorCode ? { code: a.errorCode, message: a.errorMessage } : null,
  attempts: a.attempts,
  createdAt: a.createdAt,
  startedAt: a.startedAt,
  finishedAt: a.finishedAt,
})
