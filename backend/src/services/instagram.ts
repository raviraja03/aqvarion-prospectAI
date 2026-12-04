import * as cheerio from 'cheerio'
import { env } from '../config/env'
import { safeFetch } from '../security/safe-fetch'
import { AppError } from '../utils/errors'

export class InstagramUrlError extends AppError {
  constructor(message: string, code = 'INSTAGRAM_URL_INVALID') {
    super(400, code, message)
    this.name = 'InstagramUrlError'
  }
}

const HOSTS = new Set(['instagram.com', 'www.instagram.com', 'm.instagram.com'])
const NON_PROFILE_ROOTS = new Set([
  'p', 'reel', 'reels', 'tv', 'stories', 'explore', 'accounts', 'direct', 'about', 'legal', 'developer', 'directory', 'web', 'api', 'challenge', 'oauth',
])
const HANDLE_RE = /^(?!.*\.\.)[A-Za-z0-9._]{1,30}$/

export interface ParsedInstagram {
  handle: string
  url: string
}

/** Accepts instagram.com/<handle> (optionally with scheme, www/m, trailing slash, query or hash). */
export function parseInstagramUrl(raw: string): ParsedInstagram {
  const input = (raw ?? '').trim()
  if (!input) throw new InstagramUrlError('Instagram profile URL is required', 'INSTAGRAM_URL_EMPTY')
  let url: URL
  try {
    url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`)
  } catch {
    throw new InstagramUrlError('Enter a valid Instagram profile URL, e.g. https://instagram.com/yourbusiness')
  }
  if (!['http:', 'https:'].includes(url.protocol) || !HOSTS.has(url.hostname.toLowerCase())) {
    throw new InstagramUrlError('URL must be an instagram.com profile link')
  }
  const parts = url.pathname.split('/').filter(Boolean)
  if (parts.length === 0) throw new InstagramUrlError('Enter a profile URL, not the Instagram home page')
  if (parts.length > 1) {
    throw new InstagramUrlError('Use the profile link (instagram.com/handle), not a post, reel, story or sub-page', 'INSTAGRAM_URL_UNSUPPORTED')
  }
  const handle = parts[0].replace(/^@/, '')
  if (NON_PROFILE_ROOTS.has(handle.toLowerCase())) {
    throw new InstagramUrlError('This is not a profile URL. Use instagram.com/handle', 'INSTAGRAM_URL_UNSUPPORTED')
  }
  if (!HANDLE_RE.test(handle) || handle.endsWith('.')) throw new InstagramUrlError('That does not look like a valid Instagram handle')
  return { handle, url: `https://www.instagram.com/${handle}/` }
}

export interface PublicProfile {
  available: boolean
  name: string | null
  description: string | null
  image: string | null
  reason?: string
}

/**
 * Best-effort read of the public page's own Open Graph tags. Disabled by default
 * (INSTAGRAM_PUBLIC_FETCH=false): Instagram’s terms restrict automated access and the page is
 * usually behind a login wall. No login, cookies or private endpoints are ever used; when the
 * page is unavailable the workflow relies on user-provided details and uploads.
 */
export async function fetchPublicProfile(profileUrl: string): Promise<PublicProfile> {
  const e = env()
  if (!e.INSTAGRAM_PUBLIC_FETCH) return { available: false, name: null, description: null, image: null, reason: 'Public profile fetching is disabled' }
  try {
    const res = await safeFetch(profileUrl, {
      timeoutMs: e.FETCH_TIMEOUT_MS, maxBytes: 512 * 1024, maxRedirects: 2, respectRobots: e.RESPECT_ROBOTS_TXT,
    })
    if (/\/accounts\/login/i.test(res.finalUrl)) return { available: false, name: null, description: null, image: null, reason: 'Profile requires login' }
    const $ = cheerio.load(res.body)
    const og = (p: string) => $(`meta[property="og:${p}"]`).attr('content')?.trim() || null
    const name = og('title')
    const description = og('description')
    if (!name && !description) return { available: false, name: null, description: null, image: null, reason: 'No public metadata exposed' }
    return { available: true, name, description, image: og('image') }
  } catch (err) {
    return { available: false, name: null, description: null, image: null, reason: err instanceof AppError ? err.message : 'Fetch failed' }
  }
}
