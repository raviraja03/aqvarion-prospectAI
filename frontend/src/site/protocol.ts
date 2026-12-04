import { SiteConfigSchema, type SiteConfig } from '@prospectai/shared'
import type { ImageMap } from './renderer'

/** postMessage protocol between the app (host) and the sandboxed site frame. */
export const MSG_READY = 'site:ready'
export const MSG_RENDER = 'site:render'

export interface RenderMessage { type: typeof MSG_RENDER; config: unknown; images: ImageMap }

const DATA_URL = /^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/

/** Re-validates everything the frame receives: it trusts neither the config nor the image map. */
export function parseRender(data: unknown): { config: SiteConfig; images: ImageMap } | null {
  if (!data || typeof data !== 'object' || (data as { type?: unknown }).type !== MSG_RENDER) return null
  const parsed = SiteConfigSchema.safeParse((data as RenderMessage).config)
  if (!parsed.success) return null
  const images: ImageMap = {}
  const raw = (data as RenderMessage).images
  if (raw && typeof raw === 'object') for (const [k, v] of Object.entries(raw)) if (typeof v === 'string' && DATA_URL.test(v)) images[k] = v
  return { config: parsed.data, images }
}
