import type { ActivityItem, OverviewStats, Project } from '@/types'
import { api } from './api'
import { projectsApi } from './projects'

const READ_KEY = 'prospectai.activity.readAt'

interface ActivityDto { id: string; kind: ActivityItem['kind']; message: string; at: string }

export const overviewApi = {
  async stats(): Promise<OverviewStats> {
    return api<OverviewStats>('/overview')
  },
  async recentProjects(): Promise<Project[]> {
    return (await projectsApi.list({ pageSize: 4 })).data
  },
  async activity(limit = 8): Promise<ActivityItem[]> {
    const readAt = Number(localStorage.getItem(READ_KEY) ?? 0)
    const rows = await api<ActivityDto[]>(`/activity?limit=${limit}`)
    return rows.map((r) => ({ ...r, read: new Date(r.at).getTime() <= readAt }))
  },
  async markAllRead(): Promise<void> {
    localStorage.setItem(READ_KEY, String(Date.now()))
  },
}
