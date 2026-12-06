import { env } from '../config/env'
import type { DemoStatus, PublishedDemo } from '../models'

const DAY = 86_400_000

/** A demo whose expiry has passed is expired even if the background sweeper has not flipped its row yet. */
export const effectiveStatus = (d: Pick<PublishedDemo, 'status' | 'expiresAt'>, now = Date.now()): DemoStatus =>
  d.status === 'active' && d.expiresAt.getTime() <= now ? 'expired' : d.status

export const demoUrl = (slug: string) => `${env().PUBLIC_DEMO_BASE_URL.replace(/\/+$/, '')}/${slug}`

export const demoDto = (d: PublishedDemo, now = Date.now()) => {
  const status = effectiveStatus(d, now)
  return {
    id: d.id, prospectId: d.prospectId, generationId: d.generationId, businessName: d.businessName,
    slug: d.slug, url: demoUrl(d.slug), status,
    versionId: d.versionId, versionNumber: d.versionNumber, publishCount: d.publishCount,
    createdAt: d.createdAt, publishedAt: d.publishedAt, expiresAt: d.expiresAt, unpublishedAt: d.unpublishedAt,
    daysLeft: status === 'active' ? Math.max(0, Math.ceil((d.expiresAt.getTime() - now) / DAY)) : 0,
    deployment: {
      configHash: d.deployment.configHash ?? null, templateId: d.deployment.templateId ?? null, qualityScore: d.deployment.qualityScore ?? null,
      imageCount: d.deployment.imageCount ?? 0, imageBytes: d.deployment.imageBytes ?? 0, originalImageBytes: d.deployment.originalImageBytes ?? 0,
    },
  }
}
