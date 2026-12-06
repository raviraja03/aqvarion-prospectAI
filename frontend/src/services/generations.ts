import type { SiteConfig } from '@prospectai/shared'
import type { Generation, LiveChecks, OriginalSite, TemplateInfo, WebsiteVersion } from '@/types'
import { api } from './api'

export const generationsApi = {
  templates: () => api<TemplateInfo[]>('/templates'),
  start: (analysisId: string) => api<{ generationId: string; versionId: string; status: string }>(`/analyses/${analysisId}/generate`, { method: 'POST', json: {} }),
  get: (id: string) => api<Generation>(`/generations/${id}`),
  forProspect: (prospectId: string) => api<Array<{ id: string; status: string; templateId: string; currentVersionId: string | null; createdAt: string }>>(`/prospects/${prospectId}/generations`),
  version: (id: string, versionId: string) => api<WebsiteVersion>(`/generations/${id}/versions/${versionId}`),
  /** Fresh website from the existing analysis. The previous versions are kept. */
  regenerate: (id: string) => api<{ generationId: string; versionId: string }>(`/generations/${id}/regenerate`, { method: 'POST', json: { scope: 'website', preserveEdits: false } }),
  /** Autosave target: updates the open edit draft in place, or starts a new "edit" version. */
  saveDraft: (id: string, baseVersionId: string, config: SiteConfig) =>
    api<WebsiteVersion & { created: boolean; unchanged: boolean }>(`/generations/${id}/draft`, { method: 'PUT', json: { baseVersionId, config } }),
  restore: (id: string, versionId: string) => api<WebsiteVersion>(`/generations/${id}/versions/${versionId}/restore`, { method: 'POST', json: {} }),
  original: (id: string) => api<OriginalSite>(`/generations/${id}/original`),
  approve: (id: string, liveChecks?: LiveChecks) => api<WebsiteVersion>(`/generations/${id}/approve`, { method: 'POST', json: liveChecks ? { liveChecks } : {} }),
  reject: (id: string, reason?: string) => api<WebsiteVersion>(`/generations/${id}/reject`, { method: 'POST', json: reason ? { reason } : {} }),
}
