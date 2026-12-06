import type { PublishPreview, PublishedDemo } from '@/types'
import { api } from './api'

export const demosApi = {
  list: () => api<PublishedDemo[]>('/demos'),
  /** Runs every pre-publish check and returns what would go live. Publishes nothing. */
  preview: (generationId: string) => api<PublishPreview>(`/generations/${generationId}/publish-preview`),
  /** First publish, or refresh of the live demo with the approved version. The URL never changes. */
  publish: (generationId: string, expiresInDays?: number) =>
    api<PublishedDemo & { created: boolean }>(`/generations/${generationId}/publish`, { method: 'POST', json: expiresInDays ? { expiresInDays } : {} }),
  unpublish: (id: string) => api<PublishedDemo>(`/demos/${id}/unpublish`, { method: 'POST', json: {} }),
  /** Brings an unpublished or expired demo back online as it was, with a fresh expiry. */
  republish: (id: string, expiresInDays?: number) => api<PublishedDemo>(`/demos/${id}/republish`, { method: 'POST', json: expiresInDays ? { expiresInDays } : {} }),
  extend: (id: string, days: number) => api<PublishedDemo>(`/demos/${id}/extend`, { method: 'POST', json: { days } }),
  remove: (id: string) => api<void>(`/demos/${id}`, { method: 'DELETE' }),
}

export async function copyDemoLink(url: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(url); return true } catch { return false }
}
