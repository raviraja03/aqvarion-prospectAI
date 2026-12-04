import type { Paged, Project, ProjectStatus, ToolType } from '@/types'
import { api, apiPaged } from './api'

export interface ProjectFilters {
  q?: string
  type?: ToolType | 'all'
  status?: ProjectStatus | 'all'
  page?: number
  pageSize?: number
}

export interface CreateProjectInput {
  type: ToolType
  sourceUrl: string
  instagramUrl?: string
  category: string
  description?: string
  instructions?: string
  captions?: string
  logo?: File[]
  images?: File[]
}

interface ProspectDto {
  id: string
  workflow: 'instagram' | 'website_redesign'
  displayName: string
  instagramUrl: string | null
  websiteUrl: string | null
  category: string | null
  details: { description?: string; instructions?: string }
  assets?: { name: string }[]
  latestAnalysisId?: string | null
  latestAnalysisStatus?: 'draft' | 'queued' | 'running' | 'completed' | 'failed'
  scoreTotal?: number | null
  createdAt: string
  updatedAt: string
}

const STATUS_FROM_API: Record<string, ProjectStatus> = { draft: 'draft', queued: 'processing', running: 'processing', completed: 'ready', failed: 'failed' }
const STATUS_TO_API: Partial<Record<ProjectStatus, string>> = { draft: 'draft', processing: 'processing', ready: 'completed', failed: 'failed' }

function toProject(p: ProspectDto): Project {
  const type: ToolType = p.workflow === 'instagram' ? 'instagram' : 'redesign'
  return {
    id: p.id,
    name: `${p.displayName} ${type === 'instagram' ? 'website' : 'redesign'}`,
    businessName: p.displayName,
    type,
    status: STATUS_FROM_API[p.latestAnalysisStatus ?? 'draft'] ?? 'draft',
    sourceUrl: (type === 'instagram' ? p.instagramUrl : p.websiteUrl) ?? '',
    instagramUrl: p.instagramUrl ?? undefined,
    category: p.category ?? 'Other',
    description: p.details?.description,
    instructions: p.details?.instructions,
    assetNames: p.assets?.map((a) => a.name) ?? [],
    analysisId: p.latestAnalysisId ?? null,
    score: p.scoreTotal ?? null,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  }
}

export const projectsApi = {
  async list(f: ProjectFilters = {}): Promise<Paged<Project>> {
    const { q = '', type = 'all', status = 'all', page = 1, pageSize = 6 } = f
    const qs = new URLSearchParams({ page: String(page), pageSize: String(pageSize) })
    if (q.trim()) qs.set('q', q.trim())
    if (type !== 'all') qs.set('workflow', type === 'instagram' ? 'instagram' : 'website_redesign')
    const apiStatus = status === 'all' ? undefined : STATUS_TO_API[status]
    if (status !== 'all' && !apiStatus) return { data: [], meta: { page, pageSize, total: 0 } } // approved/rejected/published arrive in later phases
    if (apiStatus) qs.set('status', apiStatus)
    const res = await apiPaged<ProspectDto>(`/prospects?${qs}`)
    return { data: res.data.map(toProject), meta: res.meta }
  },

  async get(id: string): Promise<Project> {
    return toProject(await api<ProspectDto>(`/prospects/${id}`))
  },

  /** Creates the prospect (with uploads) and starts its analysis. */
  async create(input: CreateProjectInput): Promise<{ project: Project; analysisId: string }> {
    const form = new FormData()
    form.set('workflow', input.type === 'instagram' ? 'instagram' : 'website_redesign')
    form.set('sourceUrl', input.sourceUrl)
    form.set('category', input.category)
    for (const k of ['instagramUrl', 'description', 'instructions', 'captions'] as const) {
      const v = input[k]
      if (v) form.set(k, v)
    }
    input.logo?.forEach((f) => form.append('logo', f))
    input.images?.forEach((f) => form.append('images', f))
    const prospect = await api<ProspectDto>('/prospects', { method: 'POST', form })
    const { analysisId } = await api<{ analysisId: string }>(`/prospects/${prospect.id}/analyze`, { method: 'POST' })
    return { project: toProject({ ...prospect, latestAnalysisId: analysisId, latestAnalysisStatus: 'queued' }), analysisId }
  },

  /** Starts a fresh analysis for an existing prospect (history is kept). */
  async reanalyze(id: string): Promise<{ analysisId: string }> {
    return api(`/prospects/${id}/analyze`, { method: 'POST' })
  },

  async update(id: string, patch: Pick<Project, 'businessName' | 'category'>): Promise<Project> {
    return toProject(await api<ProspectDto>(`/prospects/${id}`, { method: 'PATCH', json: { businessName: patch.businessName, category: patch.category } }))
  },

  async remove(id: string): Promise<void> {
    await api(`/prospects/${id}`, { method: 'DELETE' })
  },
}
