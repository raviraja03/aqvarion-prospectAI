import type { ActivityItem, Project, PublishedDemo } from '@/types'

// DEMO DATA ONLY — replaced by real API data when the backend is connected.
const ago = (days: number, hours = 0) => new Date(Date.now() - days * 86400000 - hours * 3600000).toISOString()
const ahead = (days: number) => new Date(Date.now() + days * 86400000).toISOString()

const base = { assetNames: [] as string[], isDemoData: true }

export const seedProjects: Project[] = [
  { ...base, id: 'p1', name: 'Bean & Brew website', businessName: 'Bean & Brew Café', type: 'instagram', status: 'published', sourceUrl: 'https://instagram.com/beanandbrew.demo', category: 'Restaurant & Café', createdAt: ago(12), updatedAt: ago(10) },
  { ...base, id: 'p2', name: 'Lotus Studio redesign', businessName: 'Lotus Yoga Studio', type: 'redesign', status: 'approved', sourceUrl: 'https://lotusyoga.example.com', category: 'Fitness & Wellness', createdAt: ago(9), updatedAt: ago(8) },
  { ...base, id: 'p3', name: 'Urban Cuts website', businessName: 'Urban Cuts Barbershop', type: 'instagram', status: 'ready', sourceUrl: 'https://instagram.com/urbancuts.demo', category: 'Salon & Beauty', createdAt: ago(6), updatedAt: ago(6) },
  { ...base, id: 'p4', name: 'Greenleaf Dental redesign', businessName: 'Greenleaf Dental Clinic', type: 'redesign', status: 'published', sourceUrl: 'https://greenleafdental.example.com', category: 'Clinic & Healthcare', createdAt: ago(5), updatedAt: ago(4) },
  { ...base, id: 'p5', name: 'Atelier Noor website', businessName: 'Atelier Noor Boutique', type: 'instagram', status: 'rejected', sourceUrl: 'https://instagram.com/ateliernoor.demo', category: 'Retail & Fashion', createdAt: ago(4), updatedAt: ago(3) },
  { ...base, id: 'p6', name: 'Skyline Realty redesign', businessName: 'Skyline Realty', type: 'redesign', status: 'ready', sourceUrl: 'https://skylinerealty.example.com', category: 'Real Estate', createdAt: ago(3), updatedAt: ago(3) },
  { ...base, id: 'p7', name: 'PixelCraft Studio website', businessName: 'PixelCraft Photography', type: 'instagram', status: 'failed', sourceUrl: 'https://instagram.com/pixelcraft.demo', category: 'Photography & Creative', createdAt: ago(2), updatedAt: ago(2) },
  { ...base, id: 'p8', name: 'FitHub Gym website', businessName: 'FitHub Gym', type: 'instagram', status: 'approved', sourceUrl: 'https://instagram.com/fithub.demo', category: 'Fitness & Wellness', createdAt: ago(1), updatedAt: ago(1) },
  { ...base, id: 'p9', name: 'Spark Auto redesign', businessName: 'Spark Auto Garage', type: 'redesign', status: 'ready', sourceUrl: 'https://sparkauto.example.com', category: 'Automotive', createdAt: ago(0, 5), updatedAt: ago(0, 5) },
]

export const seedDemos: PublishedDemo[] = [
  { ...base, id: 'd1', projectId: 'p1', businessName: 'Bean & Brew Café', slug: 'k3x9q2mfa7', status: 'active', createdAt: ago(10), expiresAt: ahead(4) },
  { ...base, id: 'd2', projectId: 'p4', businessName: 'Greenleaf Dental Clinic', slug: 'r8vz1ndl4c', status: 'active', createdAt: ago(4), expiresAt: ahead(10) },
  { ...base, id: 'd3', projectId: 'p0', businessName: 'Sunrise Bakery', slug: 'h5tq7wpe0b', status: 'expired', createdAt: ago(30), expiresAt: ago(16) },
  { ...base, id: 'd4', projectId: 'p0', businessName: 'Peak Climbing Gym', slug: 'w2mj6ydu9s', status: 'unpublished', createdAt: ago(20), expiresAt: ahead(1) },
]

export const seedActivity: ActivityItem[] = [
  { id: 'a1', kind: 'project_created', message: 'Started "Spark Auto redesign"', at: ago(0, 5), read: false },
  { id: 'a2', kind: 'generation_completed', message: 'Generation finished for FitHub Gym', at: ago(1), read: false },
  { id: 'a3', kind: 'demo_published', message: 'Published demo for Greenleaf Dental Clinic', at: ago(4), read: true },
  { id: 'a4', kind: 'generation_completed', message: 'Generation finished for Skyline Realty', at: ago(3), read: true },
  { id: 'a5', kind: 'demo_published', message: 'Published demo for Bean & Brew Café', at: ago(10), read: true },
]
