import { SiteConfigSchema, type SiteConfig } from '@prospectai/shared'
import type { ImageMap } from './renderer'

/** postMessage protocol between the app (host) and the sandboxed site frame. */
export const MSG_READY = 'site:ready'
export const MSG_RENDER = 'site:render'
export const MSG_METRICS = 'site:metrics'

export interface RenderMessage { type: typeof MSG_RENDER; config: unknown; images: ImageMap; settled: boolean }
/** Measured inside the frame after rendering: the real layout, images, links and runtime errors. */
export interface FrameMetrics { type: typeof MSG_METRICS; width: number; overflowX: boolean; brokenImages: number; brokenLinks: number; errors: number }

const DATA_URL = /^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/

/** Re-validates everything the frame receives: it trusts neither the config nor the image map. */
export function parseRender(data: unknown): { config: SiteConfig; images: ImageMap; settled: boolean } | null {
  if (!data || typeof data !== 'object' || (data as { type?: unknown }).type !== MSG_RENDER) return null
  const parsed = SiteConfigSchema.safeParse((data as RenderMessage).config)
  if (!parsed.success) return null
  const images: ImageMap = {}
  const raw = (data as RenderMessage).images
  if (raw && typeof raw === 'object') for (const [k, v] of Object.entries(raw)) if (typeof v === 'string' && DATA_URL.test(v)) images[k] = v
  return { config: parsed.data, images, settled: (data as RenderMessage).settled === true }
}

export function parseMetrics(data: unknown): FrameMetrics | null {
  const d = data as Partial<FrameMetrics> | null
  if (!d || d.type !== MSG_METRICS) return null
  const num = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.min(1000, Math.round(n))) : 0)
  return { type: MSG_METRICS, width: num(d.width), overflowX: d.overflowX === true, brokenImages: num(d.brokenImages), brokenLinks: num(d.brokenLinks), errors: num(d.errors) }
}
