import dns from 'node:dns'
import net from 'node:net'
import { AppError } from '../utils/errors'

export class UrlRejectedError extends AppError {
  constructor(message: string, code = 'URL_REJECTED') {
    super(400, code, message)
    this.name = 'UrlRejectedError'
  }
}

const blocked = new net.BlockList()
const v4: Array<[string, number]> = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]
for (const [a, p] of v4) blocked.addSubnet(a, p, 'ipv4')
const v6: Array<[string, number]> = [
  ['::', 128], ['::1', 128], // unspecified, loopback (IPv4-mapped addresses are checked against the IPv4 ranges above)
  ['64:ff9b::', 96], ['100::', 64], ['2001::', 32], ['2001:db8::', 32], ['2002::', 16], // NAT64, discard, Teredo, docs, 6to4
  ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], // ULA, link-local, multicast
]
for (const [a, p] of v6) blocked.addSubnet(a, p, 'ipv6')

/** True when an IP literal is loopback/private/link-local/reserved and must never be fetched. */
export function isBlockedIp(ip: string): boolean {
  const family = net.isIP(ip)
  if (family === 4) return blocked.check(ip, 'ipv4')
  if (family === 6) return blocked.check(ip, 'ipv6')
  return true // not an IP -> treat as unsafe
}

const BLOCKED_HOST_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home', '.corp', '.intranet']
const ALLOWED_PORTS = new Set(['', '80', '443'])

export interface GuardOptions {
  /** Tests only: hostnames (e.g. "127.0.0.1") exempt from the private-network and port checks. */
  allowHosts?: string[]
}

/** Synchronous URL validation (syntax, scheme, credentials, port, obvious internal hostnames, IP literals). */
export function parseSafeUrl(raw: string, opts: GuardOptions = {}): URL {
  const input = (raw ?? '').trim()
  if (!input) throw new UrlRejectedError('URL is required', 'URL_EMPTY')
  if (input.length > 2048) throw new UrlRejectedError('URL is too long')
  let url: URL
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(input) ? input : `https://${input}`)
  } catch {
    throw new UrlRejectedError('Enter a valid URL', 'URL_INVALID')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new UrlRejectedError('Only http and https URLs are allowed', 'URL_SCHEME')
  if (url.username || url.password) throw new UrlRejectedError('URLs with embedded credentials are not allowed')
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '')
  if (opts.allowHosts?.includes(host)) return url
  if (!ALLOWED_PORTS.has(url.port)) throw new UrlRejectedError('Only standard web ports (80, 443) are allowed', 'URL_PORT')
  if (!host) throw new UrlRejectedError('URL has no hostname')
  if (host === 'localhost' || BLOCKED_HOST_SUFFIXES.some((s) => host.endsWith(s))) {
    throw new UrlRejectedError('This hostname is not allowed', 'URL_BLOCKED_HOST')
  }
  if (net.isIP(host)) {
    if (isBlockedIp(host)) throw new UrlRejectedError('Private or reserved IP addresses are not allowed', 'URL_BLOCKED_IP')
  } else if (!host.includes('.')) {
    throw new UrlRejectedError('Enter a fully qualified domain name', 'URL_INVALID')
  }
  return url
}

type LookupCb = (err: NodeJS.ErrnoException | null, address?: string | dns.LookupAddress[], family?: number) => void

/**
 * DNS lookup used by the HTTP connector. Resolution and validation happen in the same step the
 * socket uses, so a hostname cannot resolve to a public IP at check time and a private one at
 * connect time (DNS rebinding). If ANY resolved address is blocked the request is refused.
 */
export function guardedLookup(opts: GuardOptions = {}) {
  return (hostname: string, options: dns.LookupOptions | number | undefined, cb: LookupCb) => {
    const o = typeof options === 'object' && options ? options : {}
    dns.lookup(hostname, { ...o, all: true }, (err, addresses) => {
      if (err) return cb(err)
      const list = addresses as dns.LookupAddress[]
      if (!opts.allowHosts?.includes(hostname) && list.some((a) => isBlockedIp(a.address))) {
        return cb(Object.assign(new Error('Resolved to a blocked address'), { code: 'EBLOCKEDIP' }))
      }
      if (o.all) return cb(null, list)
      cb(null, list[0].address, list[0].family)
    })
  }
}
