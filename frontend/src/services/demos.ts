import type { PublishedDemo } from '@/types'
import { delay, getDb, save } from '@/mocks/store'

// MOCK until Phase 5 (demo hosting).
function sweepExpired() {
  for (const d of getDb().demos) {
    if (d.status === 'active' && new Date(d.expiresAt).getTime() < Date.now()) d.status = 'expired'
  }
}

export const demoUrl = (slug: string) => `${window.location.origin}/d/${slug}`

export const demosApi = {
  async list(): Promise<PublishedDemo[]> {
    sweepExpired()
    return delay([...getDb().demos].sort((a, b) => b.createdAt.localeCompare(a.createdAt)), 250)
  },
  async getBySlug(slug: string): Promise<PublishedDemo> {
    sweepExpired()
    const d = getDb().demos.find((x) => x.slug === slug)
    if (!d) throw new Error('Demo not found')
    return delay(d, 200)
  },
  async unpublish(id: string): Promise<PublishedDemo> {
    const d = getDb().demos.find((x) => x.id === id)
    if (!d) throw new Error('Demo not found')
    d.status = 'unpublished'
    save()
    return delay(d, 300)
  },
}
