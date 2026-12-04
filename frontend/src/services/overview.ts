import type { ActivityItem, OverviewStats, Project } from '@/types'
import { delay, getDb, save } from '@/mocks/store'
import { projectsApi } from './projects'

export const overviewApi = {
  async stats(): Promise<OverviewStats> {
    await projectsApi.list() // settles pending mock generations
    const { projects, demos } = getDb()
    return delay({
      totalGenerated: projects.filter((p) => p.status !== 'processing' && p.status !== 'failed').length,
      activeProjects: projects.filter((p) => ['processing', 'ready', 'approved'].includes(p.status)).length,
      publishedDemos: demos.filter((d) => d.status === 'active').length,
      totalProspects: new Set(projects.map((p) => p.businessName)).size,
    }, 250)
  },
  async recentProjects(): Promise<Project[]> {
    return (await projectsApi.list({ pageSize: 4 })).data
  },
  async activity(limit = 8): Promise<ActivityItem[]> {
    return delay(getDb().activity.slice(0, limit), 200)
  },
  async markAllRead(): Promise<void> {
    getDb().activity.forEach((a) => { a.read = true })
    save()
    return delay(undefined, 100)
  },
}
