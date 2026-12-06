import crypto from 'node:crypto'
import sharp from 'sharp'
import { collectImageRefs, type SiteConfig } from '@prospectai/shared'
import { sniffImage } from './storage'

/** Longest edge, in pixels, per place an image is used. Nothing is ever enlarged. */
const MAX_EDGE = { logo: 640, og: 1200, content: 1600 } as const
const WEBP_QUALITY = 80
/** Refuse to decode absurdly large bitmaps (decompression bombs). */
const MAX_INPUT_PIXELS = 48_000_000

export interface OptimizedImage {
  assetId: string
  mime: 'image/webp'
  width: number
  height: number
  bytes: number
  etag: string
  data: Buffer
  originalBytes: number
}

export class ImageProblem extends Error {
  constructor(public assetId: string, message: string) { super(message) }
}

/** Where each referenced asset is used, so logos stay small and hero images stay sharp. */
export function imageBudgets(config: SiteConfig): Map<string, number> {
  const out = new Map<string, number>()
  for (const { where, ref } of collectImageRefs(config)) {
    if (ref.kind !== 'asset') continue
    const edge = where === 'business.logo' ? MAX_EDGE.logo : where === 'seo.ogImage' ? MAX_EDGE.og : MAX_EDGE.content
    out.set(ref.assetId, Math.max(out.get(ref.assetId) ?? 0, edge))
  }
  return out
}

/**
 * Re-encodes an upload as an auto-rotated WebP with all metadata (EXIF, GPS, ICC comments) removed.
 * The input is verified by magic bytes first and then actually decoded, so a file that merely
 * claims to be an image never reaches the public site.
 */
export async function optimizeImage(assetId: string, input: Buffer, maxEdge: number): Promise<OptimizedImage> {
  if (!sniffImage(input)) throw new ImageProblem(assetId, 'File is not a supported image (JPG, PNG or WebP)')
  try {
    const { data, info } = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' })
      .rotate()
      .resize({ width: maxEdge, height: maxEdge, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: WEBP_QUALITY, effort: 4 })
      .toBuffer({ resolveWithObject: true })
    return {
      assetId, mime: 'image/webp', width: info.width, height: info.height, bytes: data.length, data, originalBytes: input.length,
      etag: crypto.createHash('sha256').update(data).digest('hex').slice(0, 32),
    }
  } catch (e) {
    throw new ImageProblem(assetId, `Image could not be decoded: ${(e as Error).message.slice(0, 120)}`)
  }
}
