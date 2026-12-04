import { Agent, fetch as undiciFetch } from 'undici'
import { AppError } from '../utils/errors'
import { guardedLookup, parseSafeUrl, UrlRejectedError, type GuardOptions } from './url-guard'

export const USER_AGENT = 'AqvarionProspectBot/1.0 (+business-analysis; respects robots.txt)'

export class FetchError extends AppError {
  constructor(code: string, message: string) {
    super(502, code, message)
    this.name = 'FetchError'
  }
}

export interface SafeFetchOptions extends GuardOptions {
  timeoutMs: number
  maxBytes: number
  maxRedirects: number
  allowedContentTypes?: RegExp
  /** Accept header to send (defaults to HTML). */
  accept?: string
  /** Extra request headers (e.g. API auth for a trusted, allowlisted host). */
  headers?: Record<string, string>
  respectRobots?: boolean
}

export interface SafeFetchResult {
  finalUrl: string
  status: number
  contentType: string
  body: string
  /** Raw response bytes (for image downloads). */
  bytes: Buffer
  redirects: string[]
  truncated: boolean
}

const HTML_TYPES = /^(text\/html|application\/xhtml\+xml)\b/i

function makeAgent(opts: GuardOptions) {
  return new Agent({
    connect: { lookup: guardedLookup(opts) as never, timeout: 5000 },
    headersTimeout: 8000,
    bodyTimeout: 8000,
  })
}

async function readCapped(res: Awaited<ReturnType<typeof undiciFetch>>, maxBytes: number) {
  if (!res.body) return { text: '', buffer: Buffer.alloc(0), truncated: false }
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  let truncated = false
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      truncated = true
      await reader.cancel().catch(() => undefined)
      break
    }
    chunks.push(value)
  }
  const buffer = Buffer.concat(chunks)
  return { text: buffer.toString('utf8'), buffer, truncated }
}

/** Minimal robots.txt evaluation for our user agent (longest matching rule wins; Allow beats Disallow on ties). */
export function robotsAllows(robotsTxt: string, path: string): boolean {
  const groups: Array<{ agents: string[]; rules: Array<{ allow: boolean; path: string }> }> = []
  let current: (typeof groups)[number] | null = null
  let lastWasAgent = false
  for (const raw of robotsTxt.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim()
    const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line)
    if (!m) continue
    const key = m[1].toLowerCase()
    const val = m[2].trim()
    if (key === 'user-agent') {
      if (!current || !lastWasAgent) { current = { agents: [], rules: [] }; groups.push(current) }
      current.agents.push(val.toLowerCase())
      lastWasAgent = true
    } else if ((key === 'allow' || key === 'disallow') && current) {
      lastWasAgent = false
      if (val) current.rules.push({ allow: key === 'allow', path: val })
    } else lastWasAgent = false
  }
  const specific = groups.filter((g) => g.agents.some((a) => a !== '*' && 'aqvarionprospectbot'.includes(a)))
  const chosen = specific.length ? specific : groups.filter((g) => g.agents.includes('*'))
  let best: { allow: boolean; len: number } | null = null
  for (const g of chosen) {
    for (const r of g.rules) {
      const pattern = r.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$')
      if (new RegExp(`^${pattern}`).test(path)) {
        const len = r.path.length
        if (!best || len > best.len || (len === best.len && r.allow)) best = { allow: r.allow, len }
      }
    }
  }
  return best ? best.allow : true
}

/**
 * SSRF-hardened GET: validates scheme/host/port, pins DNS validation to the connection, follows at most
 * N redirects (each re-validated), enforces a deadline, a byte cap and a content-type allowlist.
 */
export async function safeFetch(rawUrl: string, opts: SafeFetchOptions): Promise<SafeFetchResult> {
  let url = parseSafeUrl(rawUrl, opts)
  const agent = makeAgent(opts)
  const redirects: string[] = []
  const deadline = AbortSignal.timeout(opts.timeoutMs)
  const allowed = opts.allowedContentTypes ?? HTML_TYPES
  try {
    if (opts.respectRobots) {
      try {
        const r = await undiciFetch(new URL('/robots.txt', url).href, {
          dispatcher: agent, redirect: 'manual', signal: deadline, headers: { 'user-agent': USER_AGENT },
        })
        if (r.status === 200) {
          const { text } = await readCapped(r, 100 * 1024)
          if (!robotsAllows(text, url.pathname || '/')) {
            throw new FetchError('ROBOTS_DISALLOWED', 'The site’s robots.txt does not allow automated access to this page')
          }
        } else await r.body?.cancel().catch(() => undefined)
      } catch (e) {
        if (e instanceof FetchError) throw e
        // robots.txt unreachable -> fall through; the real request reports connectivity problems.
      }
    }
    for (let hop = 0; ; hop++) {
      let res: Awaited<ReturnType<typeof undiciFetch>>
      try {
        res = await undiciFetch(url.href, {
          dispatcher: agent, redirect: 'manual', signal: deadline,
          headers: { 'user-agent': USER_AGENT, accept: opts.accept ?? 'text/html,application/xhtml+xml;q=0.9', 'accept-language': 'en', ...(opts.headers ?? {}) },
        })
      } catch (e) {
        throw mapNetworkError(e)
      }
      if ([301, 302, 303, 307, 308].includes(res.status)) {
        await res.body?.cancel().catch(() => undefined)
        const loc = res.headers.get('location')
        if (!loc) throw new FetchError('BAD_REDIRECT', 'Redirect without a location')
        if (hop >= opts.maxRedirects) throw new FetchError('TOO_MANY_REDIRECTS', 'Too many redirects')
        url = parseSafeUrl(new URL(loc, url).href, opts) // re-validate every hop
        redirects.push(url.href)
        continue
      }
      const contentType = res.headers.get('content-type') ?? ''
      if (res.status >= 400) {
        await res.body?.cancel().catch(() => undefined)
        throw new FetchError('HTTP_ERROR', `The site responded with HTTP ${res.status}`)
      }
      if (!allowed.test(contentType)) {
        await res.body?.cancel().catch(() => undefined)
        throw new FetchError('UNSUPPORTED_CONTENT_TYPE', `Unsupported content type: ${contentType || 'unknown'}`)
      }
      const declared = Number(res.headers.get('content-length') ?? 0)
      if (declared > opts.maxBytes * 5) {
        await res.body?.cancel().catch(() => undefined)
        throw new FetchError('RESPONSE_TOO_LARGE', 'The page is too large to analyze')
      }
      const { text, buffer, truncated } = await readCapped(res, opts.maxBytes).catch((e) => { throw mapNetworkError(e) })
      return { finalUrl: url.href, status: res.status, contentType, body: text, bytes: buffer, redirects, truncated }
    }
  } finally {
    await agent.close().catch(() => undefined)
  }
}

function mapNetworkError(e: unknown): Error {
  if (e instanceof AppError) return e
  const err = e as { name?: string; code?: string; cause?: { code?: string; message?: string }; message?: string }
  const code = err.cause?.code ?? err.code
  if (code === 'EBLOCKEDIP') return new UrlRejectedError('This address resolves to a private or reserved network and cannot be fetched', 'URL_BLOCKED_IP')
  if (err.name === 'TimeoutError' || err.name === 'AbortError' || code === 'UND_ERR_CONNECT_TIMEOUT' || code === 'UND_ERR_HEADERS_TIMEOUT' || code === 'UND_ERR_BODY_TIMEOUT') {
    return new FetchError('FETCH_TIMEOUT', 'The site took too long to respond')
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return new FetchError('DNS_FAILED', 'The domain could not be found')
  if (code === 'ECONNREFUSED' || code === 'ECONNRESET') return new FetchError('CONNECTION_FAILED', 'Could not connect to the site')
  return new FetchError('FETCH_FAILED', `Could not fetch the page${err.cause?.message ? `: ${err.cause.message}` : ''}`)
}
