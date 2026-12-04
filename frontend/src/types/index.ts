export type ToolType = 'instagram' | 'redesign'
export type ProjectStatus = 'processing' | 'ready' | 'approved' | 'rejected' | 'published' | 'failed'
export type DemoStatus = 'active' | 'expired' | 'unpublished'

export interface Project {
  id: string
  name: string
  businessName: string
  type: ToolType
  status: ProjectStatus
  sourceUrl: string
  instagramUrl?: string
  category: string
  description?: string
  instructions?: string
  assetNames: string[]
  createdAt: string
  updatedAt: string
  isDemoData?: boolean
}

export interface PublishedDemo {
  id: string
  projectId: string
  businessName: string
  slug: string
  status: DemoStatus
  createdAt: string
  expiresAt: string
  isDemoData?: boolean
}

export interface ActivityItem {
  id: string
  kind: 'project_created' | 'generation_completed' | 'demo_published' | 'demo_unpublished' | 'project_deleted'
  message: string
  at: string
  read: boolean
}

export interface User {
  id: string
  name: string
  email: string
  role: 'admin' | 'member'
}

export interface Paged<T> {
  data: T[]
  meta: { page: number; pageSize: number; total: number }
}

export interface OverviewStats {
  totalGenerated: number
  activeProjects: number
  publishedDemos: number
  totalProspects: number
}
