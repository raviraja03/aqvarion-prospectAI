import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { guardedLookup, isBlockedIp, parseSafeUrl, UrlRejectedError } from '../src/security/url-guard'
import { robotsAllows, safeFetch, type SafeFetchOptions } from '../src/security/safe-fetch'
import { startFixtureServer } from './helpers'

describe('parseSafeUrl (SSRF syntax checks)', () => {
  const rejected = [
    ['localhost', 'http://localhost/'], ['loopback v4', 'http://127.0.0.1/'], ['loopback alt', 'http://127.1/'],
    ['decimal ip', 'http://2130706433/'], ['hex ip', 'http://0x7f000001/'], ['octal ip', 'http://0177.0.0.1/'],
    ['private 10/8', 'http://10.1.2.3/'], ['private 172.16/12', 'http://172.20.0.1/'], ['private 192.168/16', 'https://192.168.1.1/'],
    ['link-local metadata', 'http://169.254.169.254/latest/meta-data/'], ['CGNAT', 'http://100.64.0.1/'], ['0.0.0.0', 'http://0.0.0.0/'],
    ['ipv6 loopback', 'http://[::1]/'], ['ipv4-mapped ipv6', 'http://[::ffff:127.0.0.1]/'], ['ula ipv6', 'http://[fd00::1]/'], ['link-local ipv6', 'http://[fe80::1]/'],
    ['.local', 'http://printer.local/'], ['.internal', 'http://db.internal/'], ['single label', 'http://intranet/'],
    ['file scheme', 'file:///etc/passwd'], ['ftp scheme', 'ftp://example.com/'], ['javascript', 'javascript:alert(1)'],
    ['credentials', 'https://user:pass@example.com/'], ['odd port', 'http://example.com:6379/'], ['ssh port', 'http://example.com:22/'],
  ]
  it.each(rejected)('rejects %s', (_n, url) => {
    expect(() => parseSafeUrl(url)).toThrow(UrlRejectedError)
  })
  it('rejects empty and garbage input', () => {
    expect(() => parseSafeUrl('')).toThrow(/required/)
    expect(() => parseSafeUrl('   ')).toThrow(/required/)
    expect(() => parseSafeUrl('http://')).toThrow(UrlRejectedError)
    expect(() => parseSafeUrl('a'.repeat(3000))).toThrow(/too long/)
  })
  it('accepts normal public URLs and defaults the scheme to https', () => {
    expect(parseSafeUrl('https://www.example.com/path?x=1').href).toBe('https://www.example.com/path?x=1')
    expect(parseSafeUrl('example.com').href).toBe('https://example.com/')
    expect(parseSafeUrl('http://example.com:80/').hostname).toBe('example.com')
    expect(parseSafeUrl('https://8.8.8.8/').hostname).toBe('8.8.8.8')
  })
})

describe('isBlockedIp', () => {
  it('blocks reserved ranges and allows public addresses', () => {
    for (const ip of ['127.0.0.1', '10.0.0.1', '172.31.255.255', '192.168.0.1', '169.254.169.254', '0.0.0.0', '::1', '::', 'fc00::1', 'fe80::1', '::ffff:10.0.0.1']) {
      expect(isBlockedIp(ip), ip).toBe(true)
    }
    for (const ip of ['8.8.8.8', '1.1.1.1', '93.184.216.34', '2606:4700:4700::1111', '::ffff:8.8.8.8']) expect(isBlockedIp(ip), ip).toBe(false)
    expect(isBlockedIp('not-an-ip')).toBe(true)
  })
})

describe('guardedLookup (DNS rebinding defence)', () => {
  it('refuses hostnames that resolve to loopback', async () => {
    const err = await new Promise<NodeJS.ErrnoException | null>((resolve) => guardedLookup()('localhost', { all: true }, (e) => resolve(e)))
    expect(err?.code).toBe('EBLOCKEDIP')
  })
})

describe('robots.txt evaluation', () => {
  it('honours disallow, allow overrides and agent-specific groups', () => {
    expect(robotsAllows('User-agent: *\nDisallow: /private', '/private/x')).toBe(false)
    expect(robotsAllows('User-agent: *\nDisallow: /private', '/public')).toBe(true)
    expect(robotsAllows('User-agent: *\nDisallow: /\nAllow: /public', '/public/a')).toBe(true)
    expect(robotsAllows('User-agent: *\nDisallow: /', '/')).toBe(false)
    expect(robotsAllows('User-agent: AqvarionProspectBot\nDisallow: /\n\nUser-agent: *\nAllow: /', '/')).toBe(false)
    expect(robotsAllows('', '/')).toBe(true)
  })
})

describe('safeFetch', () => {
  let fx: Awaited<ReturnType<typeof startFixtureServer>>
  const opts = (o: Partial<SafeFetchOptions> = {}): SafeFetchOptions => ({
    timeoutMs: 3000, maxBytes: 1024 * 1024, maxRedirects: 3, allowHosts: ['127.0.0.1'], respectRobots: false, ...o,
  })
  beforeAll(async () => { fx = await startFixtureServer() })
  afterAll(async () => { await fx.close() })

  it('fetches an HTML page', async () => {
    const r = await safeFetch(`${fx.base}/good`, opts())
    expect(r.status).toBe(200)
    expect(r.body).toContain('Lotus Yoga Studio')
  })
  it('follows a safe redirect and reports the hop', async () => {
    const r = await safeFetch(`${fx.base}/redirect-ok`, opts())
    expect(r.finalUrl).toBe(`${fx.base}/good`)
    expect(r.redirects).toHaveLength(1)
  })
  it('blocks a redirect into a private/metadata address (redirect-based SSRF)', async () => {
    await expect(safeFetch(`${fx.base}/redirect-private`, opts())).rejects.toMatchObject({ code: 'URL_BLOCKED_IP' })
  })
  it('stops redirect loops', async () => {
    await expect(safeFetch(`${fx.base}/redirect-loop`, opts())).rejects.toMatchObject({ code: 'TOO_MANY_REDIRECTS' })
  })
  it('refuses non-HTML content types', async () => {
    await expect(safeFetch(`${fx.base}/json`, opts())).rejects.toMatchObject({ code: 'UNSUPPORTED_CONTENT_TYPE' })
  })
  it('caps the response size and flags truncation', async () => {
    const r = await safeFetch(`${fx.base}/big`, opts({ maxBytes: 100 * 1024 }))
    expect(r.truncated).toBe(true)
    expect(r.body.length).toBeLessThanOrEqual(100 * 1024)
  })
  it('times out slow servers', async () => {
    await expect(safeFetch(`${fx.base}/slow`, opts({ timeoutMs: 400 }))).rejects.toMatchObject({ code: 'FETCH_TIMEOUT' })
  })
  it('reports HTTP errors', async () => {
    await expect(safeFetch(`${fx.base}/missing`, opts())).rejects.toMatchObject({ code: 'HTTP_ERROR' })
  })
  it('respects robots.txt', async () => {
    await expect(safeFetch(`${fx.base}/private`, opts({ respectRobots: true }))).rejects.toMatchObject({ code: 'ROBOTS_DISALLOWED' })
    await expect(safeFetch(`${fx.base}/good`, opts({ respectRobots: true }))).resolves.toBeTruthy()
  })
  it('rejects loopback targets by default (no allowlist)', async () => {
    await expect(safeFetch(`${fx.base}/good`, { timeoutMs: 1000, maxBytes: 1000, maxRedirects: 1 })).rejects.toBeInstanceOf(UrlRejectedError)
  })
})
