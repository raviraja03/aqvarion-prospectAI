import type { Paged, Project, ProjectStatus, ToolType } from '@/types'
import { addActivity, delay, getDb, save, uid } from '@/mocks/store'
import { MOCK_GENERATION_MS } from '@/utils/constants'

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
  assetNames: string[]
}

/** Mock generation: a processing project flips to "ready" after MOCK_GENERATION_MS. */
function settle() {
  const db = getDb()
  let changed = false
  for (const p of db.projects) {
    if (p.status === 'processing' && Date.now() - new Date(p.createdAt).getTime() >= MOCK_GENERATION_MS) {
      p.status = 'ready'
      p.updatedAt = new Date().toISOString()
      addActivity('generation_completed', `Generation finished for ${p.businessName}`)
      changed = true
    }
  }
  if (changed) save()
}

function deriveName(url: string, type: ToolType): string {
  try {
    const u = new URL(url)
    const raw = type === 'instagram' ? u.pathname.split('/').filter(Boolean)[0] ?? u.hostname : u.hostname.replace(/^www\./, '').split('.')[0]
    return raw.replace(/[._-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
  } catch { return 'New Business' }
}

export const projectsApi = {
  async list(f: ProjectFilters = {}): Promise<Paged<Project>> {
    settle()
    const { q = '', type = 'all', status = 'all', page = 1, pageSize = 6 } = f
    const needle = q.trim().toLowerCase()
    const all = getDb().projects
      .filter((p) => (type === 'all' || p.type === type) && (status === 'all' || p.status === status))
      .filter((p) => !needle || `${p.name} ${p.businessName} ${p.category}`.toLowerCase().includes(needle))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    const start = (page - 1) * pageSize
    return delay({ data: all.slice(start, start + pageSize), meta: { page, pageSize, total: all.length } }, 250)
  },

  async get(id: string): Promise<Project> {
    settle()
    const p = getDb().projects.find((x) => x.id === id)
    if (!p) throw new Error('Project not found')
    return delay(p, 150)
  },

  async create(input: CreateProjectInput): Promise<Project> {
    const businessName = deriveName(input.sourceUrl, input.type)
    const now = new Date().toISOString()
    const project: Project = {
      id: uid('p'), name: `${businessName} ${input.type === 'instagram' ? 'website' : 'redesign'}`,
      businessName, type: input.type, status: 'processing', sourceUrl: input.sourceUrl,
      instagramUrl: input.instagramUrl, category: input.category, description: input.description,
      instructions: input.instructions, assetNames: input.assetNames, createdAt: now, updatedAt: now,
    }
    getDb().projects.unshift(project)
    addActivity('project_created', `Started "${project.name}"`)
    save()
    return delay(project, 500)
  },

  async update(id: string, patch: Pick<Project, 'name' | 'businessName' | 'category'>): Promise<Project> {
    const p = getDb().projects.find((x) => x.id === id)
    if (!p) throw new Error('Project not found')
    Object.assign(p, patch, { updatedAt: new Date().toISOString() })
    save()
    return delay(p, 300)
  },

  async setStatus(id: string, status: Extract<ProjectStatus, 'approved' | 'rejected'>): Promise<Project> {
    const p = getDb().projects.find((x) => x.id === id)
    if (!p) throw new Error('Project not found')
    p.status = status
    p.updatedAt = new Date().toISOString()
    save()
    return delay(p, 300)
  },

  async remove(id: string): Promise<void> {
    const db = getDb()
    const p = db.projects.find((x) => x.id === id)
    if (!p) throw new Error('Project not found')
    db.projects = db.projects.filter((x) => x.id !== id)
    addActivity('project_deleted', `Deleted "${p.name}"`)
    save()
    return delay(undefined, 300)
  },
}
