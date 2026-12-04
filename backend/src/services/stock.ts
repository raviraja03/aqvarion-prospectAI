import { env } from '../config/env'
import { ProspectAsset } from '../models'
import { safeFetch, FetchError } from '../security/safe-fetch'
import { badRequest } from '../utils/errors'
import { saveAsset, sniffImage } from './storage'

/**
 * Optional licensed stock photos (Unsplash). Disabled unless STOCK_PROVIDER=unsplash and a key are set.
 * Stock photos are generic: they are always labelled as stock, carry the required photographer credit,
 * and are never presented as the business's own photos. Imports go by provider photo id (the client
 * cannot supply a URL), the image host is allowlisted, and the download goes through the SSRF-safe fetcher.
 */

export interface StockPhoto {
  id: string
  thumbUrl: string
  alt: string
  photographer: string
  photographerUrl: string | null
  pageUrl: string | null
}

const IMAGE_HOSTS = ['images.unsplash.com']
let allowHostsForTests: string[] = []
/** Tests only: let a local fixture stand in for the provider's CDN. */
export function setStockOverridesForTests(hosts: string[]) { allowHostsForTests = hosts }

export const stockEnabled = () => env().STOCK_PROVIDER === 'unsplash' && !!env().UNSPLASH_ACCESS_KEY

function api(path: string) {
  const e = env()
  return fetch(`${e.UNSPLASH_API_BASE.replace(/\/$/, '')}${path}`, {
    headers: { Authorization: `Client-ID ${e.UNSPLASH_ACCESS_KEY}`, 'Accept-Version': 'v1' },
    signal: AbortSignal.timeout(15_000),
  })
}

interface UnsplashPhoto {
  id: string
  alt_description?: string | null
  description?: string | null
  urls: { small: string; regular: string }
  links: { html?: string; download_location?: string }
  user: { name: string; links?: { html?: string } }
}

const toPhoto = (p: UnsplashPhoto): StockPhoto => ({
  id: p.id,
  thumbUrl: p.urls.small,
  alt: (p.alt_description ?? p.description ?? 'Stock photo').slice(0, 200),
  photographer: p.user.name,
  photographerUrl: p.user.links?.html ?? null,
  pageUrl: p.links.html ?? null,
})

export async function searchStock(query: string): Promise<StockPhoto[]> {
  if (!stockEnabled()) throw badRequest('STOCK_NOT_CONFIGURED', 'Stock photos are not configured')
  const res = await api(`/search/photos?query=${encodeURIComponent(query)}&per_page=12&orientation=landscape&content_filter=high`)
  if (!res.ok) throw new FetchError('STOCK_UNAVAILABLE', `The stock photo service returned HTTP ${res.status}`)
  const json = (await res.json()) as { results?: UnsplashPhoto[] }
  return (json.results ?? []).map(toPhoto)
}

export async function importStockPhoto(prospectId: string, photoId: string): Promise<ProspectAsset> {
  if (!stockEnabled()) throw badRequest('STOCK_NOT_CONFIGURED', 'Stock photos are not configured')
  if (!/^[A-Za-z0-9_-]{6,40}$/.test(photoId)) throw badRequest('VALIDATION_ERROR', 'Invalid stock photo id')
  const meta = await api(`/photos/${photoId}`)
  if (!meta.ok) throw new FetchError('STOCK_UNAVAILABLE', `The stock photo service returned HTTP ${meta.status}`)
  const photo = (await meta.json()) as UnsplashPhoto
  const host = new URL(photo.urls.regular).hostname
  if (!IMAGE_HOSTS.includes(host) && !allowHostsForTests.includes(host)) throw new FetchError('STOCK_HOST_REJECTED', 'Unexpected image host from the stock service')

  const img = await safeFetch(photo.urls.regular, {
    timeoutMs: 20_000, maxBytes: 8 * 1024 * 1024, maxRedirects: 2, allowedContentTypes: /^image\/(jpeg|png|webp)\b/i,
    accept: 'image/jpeg,image/png,image/webp', allowHosts: allowHostsForTests,
  })
  if (img.truncated) throw new FetchError('RESPONSE_TOO_LARGE', 'The stock image is too large')
  const sniffed = sniffImage(img.bytes)
  if (!sniffed) throw new FetchError('UNSUPPORTED_CONTENT_TYPE', 'The stock image is not a supported format')

  // Unsplash guidelines: report the download once the photo is actually used.
  if (photo.links.download_location) {
    void api(new URL(photo.links.download_location).pathname + new URL(photo.links.download_location).search).catch(() => undefined)
  }
  const storageKey = await saveAsset(prospectId, img.bytes, sniffed.ext)
  return ProspectAsset.create({
    prospectId, kind: 'photo', origin: 'stock', storageKey, originalName: `stock-${photoId}.${sniffed.ext}`,
    mimeType: sniffed.mime, bytes: img.bytes.length, attribution: `Photo by ${photo.user.name} on Unsplash`,
  })
}
