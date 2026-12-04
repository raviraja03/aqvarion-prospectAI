import type { PublishedDemo } from '@/types'

// DEMO DATA ONLY — published demos are not implemented until Phase 5.
const ago = (days: number) => new Date(Date.now() - days * 86400000).toISOString()
const ahead = (days: number) => new Date(Date.now() + days * 86400000).toISOString()
const base = { projectId: '', isDemoData: true }

export const seedDemos: PublishedDemo[] = [
  { ...base, id: 'd1', businessName: 'Bean & Brew Café', slug: 'k3x9q2mfa7', status: 'active', createdAt: ago(10), expiresAt: ahead(4) },
  { ...base, id: 'd2', businessName: 'Greenleaf Dental Clinic', slug: 'r8vz1ndl4c', status: 'active', createdAt: ago(4), expiresAt: ahead(10) },
  { ...base, id: 'd3', businessName: 'Sunrise Bakery', slug: 'h5tq7wpe0b', status: 'expired', createdAt: ago(30), expiresAt: ago(16) },
  { ...base, id: 'd4', businessName: 'Peak Climbing Gym', slug: 'w2mj6ydu9s', status: 'unpublished', createdAt: ago(20), expiresAt: ahead(1) },
]
