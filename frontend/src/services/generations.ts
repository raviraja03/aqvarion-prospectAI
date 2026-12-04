import type { SiteConfig } from '@prospectai/shared'
import type { AssetInfo, Generation, RegenScopeKind, StockPhoto, TemplateInfo, WebsiteVersion } from '@/types'
import { api } from './api'

export interface RegenerateInput { scope: RegenScopeKind; section?: string; templateId?: string; preserveEdits?: boolean }
export interface ConfigPatch {
  baseVersionId?: string
  sections?: Array<{ type: string; visible?: boolean; variant?: string; navLabel?: string; content?: Record<string, unknown> }>
  order?: string[]
  business?: Record<string, unknown>; theme?: Record<string, unknown>; seo?: Record<string, unknown>
  footer?: Record<string, unknown>; nav?: Record<string, unknown>; contact?: Record<string, unknown>
}

export const generationsApi = {
  templates: () => api<TemplateInfo[]>('/templates'),
  start: (analysisId: string, templateId?: string) =>
    api<{ generationId: string; versionId: string; status: string }>(`/analyses/${analysisId}/generate`, { method: 'POST', json: templateId ? { templateId } : {} }),
  get: (id: string) => api<Generation>(`/generations/${id}`),
  forProspect: (prospectId: string) => api<Array<{ id: string; status: string; templateId: string; currentVersionId: string | null; createdAt: string }>>(`/prospects/${prospectId}/generations`),
  version: (id: string, versionId: string) => api<WebsiteVersion>(`/generations/${id}/versions/${versionId}`),
  regenerate: (id: string, input: RegenerateInput) => api<{ generationId: string; versionId: string }>(`/generations/${id}/regenerate`, { method: 'POST', json: input }),
  edit: (id: string, patch: ConfigPatch) => api<WebsiteVersion>(`/generations/${id}/config`, { method: 'PATCH', json: patch }),
  restore: (id: string, versionId: string) => api<WebsiteVersion>(`/generations/${id}/versions/${versionId}/restore`, { method: 'POST', json: {} }),
  stockSearch: (q: string) => api<{ enabled: boolean; photos: StockPhoto[] }>(`/stock/search?q=${encodeURIComponent(q)}`),
  importStock: (prospectId: string, photoId: string) => api<AssetInfo>(`/prospects/${prospectId}/assets/stock`, { method: 'POST', json: { photoId } }),
  uploadAsset: (prospectId: string, kind: 'logo' | 'photo', file: File) => {
    const form = new FormData()
    form.append(kind === 'logo' ? 'logo' : 'images', file)
    return api<AssetInfo[]>(`/prospects/${prospectId}/assets`, { method: 'POST', form })
  },
}
export type { SiteConfig }
