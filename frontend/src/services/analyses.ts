import type { Analysis, AnalysisSummary, EditPatch, Score } from '@/types'
import { api } from './api'

export interface ScoreOverrideInput {
  businessActivity?: number
  socialPresence?: number
  websiteRequirement?: number
  websiteQualityGap?: number
  commercialPotential?: number
  note: string
}

export const analysesApi = {
  get: (id: string) => api<Analysis>(`/analyses/${id}`),
  history: (prospectId: string) => api<AnalysisSummary[]>(`/prospects/${prospectId}/analyses`),
  edit: (id: string, patch: EditPatch) => api<unknown>(`/analyses/${id}/result`, { method: 'PATCH', json: patch }),
  overrideScore: (id: string, input: ScoreOverrideInput) => api<Score>(`/analyses/${id}/score/override`, { method: 'POST', json: input }),
}
