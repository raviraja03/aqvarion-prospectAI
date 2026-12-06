import crypto from 'node:crypto'

/**
 * Demo slugs are the only user-controlled part of a public URL, so they are validated against one strict
 * pattern everywhere (publish, lookup, image routes, database CHECK constraint): lowercase letters, digits
 * and single hyphens, 3-60 characters, never starting or ending with a hyphen. Slashes, dots, percent
 * escapes and "..", the ingredients of path traversal, can never match.
 */
export const SLUG_RE = /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){1,58}[a-z0-9]$/

/** First path segments that belong to the application itself and can never be a demo. */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  'api', 'assets', 'health', 'healthz', 'ready', 'static', 'admin', 'app', 'www', 'demo', 'demos', 'login', 'logout',
  'public', 'media', 'img', 'images', 'favicon', 'robots', 'sitemap', 'well-known', 'null', 'undefined', 'aqvarion',
])

export const isValidSlug = (s: unknown): s is string => typeof s === 'string' && SLUG_RE.test(s) && !RESERVED_SLUGS.has(s)

/** "Café Urbain & Co." -> "cafe-urbain-co". Always returns something that satisfies SLUG_RE. */
export function slugify(name: string): string {
  const base = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '')
  return base.length >= 3 ? base : base ? `${base}-demo`.slice(0, 40) : 'demo'
}

const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789' // no look-alikes (0/o, 1/l/i)
export function randomSuffix(len = 4): string {
  const bytes = crypto.randomBytes(len)
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('')
}

/** Candidate slugs in order of preference: the plain name first, then the name plus a short random suffix. */
export function* slugCandidates(name: string): Generator<string> {
  const base = slugify(name)
  if (isValidSlug(base)) yield base
  for (let i = 0; i < 12; i++) yield `${base.slice(0, 50)}-${randomSuffix(i < 6 ? 4 : 6)}`
}
