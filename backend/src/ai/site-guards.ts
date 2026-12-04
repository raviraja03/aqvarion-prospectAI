import { buildCorpus, findUnsupported, type SourceCorpus } from './guards'

/**
 * Honesty guard for generated website copy. Two layers:
 *  1. unsupported contact/price/rating/URL tokens (shared with the analysis guard), and
 *  2. a heuristic list of business-claim phrases (superlatives, years in business, certifications,
 *     guarantees, discounts...). A claim is only allowed if the same phrase already appears in the
 *     verified source text. Offending sentences are dropped, never silently rewritten.
 * This is a best-effort safety net on top of the prompt rules; it cannot recognise every possible claim.
 */

export const CLAIM_PATTERNS: RegExp[] = [
  /\b(?:best|finest|top[- ]rated|top[- ]notch|number one|no\.? ?1|#\s?1|leading|premier|world[- ]class|unrivall?ed|unmatched|unparalleled|award[- ]winning|renowned|famous|acclaimed|trusted by|highly[- ]rated|five[- ]star|5[- ]star|most (?:popular|trusted|loved)|premium|luxury|luxurious|exclusive|authentic|genuine)\b/gi,
  /\b\d[\d,.]*\+?\s*(?:years?|yrs?|decades?)\b/gi,
  /\bsince\s+(?:19|20)\d{2}\b/gi,
  /\b(?:established|founded|est\.?)\s+(?:in\s+)?(?:19|20)\d{2}\b/gi,
  /\b\d[\d,.]*\+?\s*(?:happy |satisfied )?(?:customers?|clients?|guests?|members?|patients?|students?|projects?|locations?|branches|stores?|properties|homes|reviews?|orders?)\b/gi,
  /\b(?:certified|licensed|accredited|insured|guarantee[ds]?|guarantees|warranty|risk[- ]free|money[- ]back|100\s?%|satisfaction guaranteed)\b/gi,
  /\b(?:family[- ](?:owned|run)|locally[- ](?:owned|sourced)|farm[- ]to[- ]table|hand[- ]?made|handcrafted|organic|vegan|gluten[- ]free|halal|kosher|eco[- ]friendly|sustainable|fresh(?:ly)?[- ](?:baked|roasted|made|prepared))\b/gi,
  /\b(?:free (?:delivery|shipping|consultation|trial|estimate|quote)|discounts?|\d+\s?% off|offer ends)\b/gi,
  /\b(?:open (?:24\/7|daily|every day|7 days)|24\/7|same[- ]day|next[- ]day|worldwide|nationwide|citywide)\b/gi,
  /\b(?:guaranteed results|proven results|results guaranteed|lose \d+)\b/gi,
]

const squash = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim()

/** Claim phrases found in `text` that are not present in the corpus. */
export function unsupportedClaims(text: string, corpus: SourceCorpus): string[] {
  const hay = squash(corpus.text)
  const bad: string[] = []
  for (const re of CLAIM_PATTERNS) {
    for (const m of text.matchAll(re)) {
      const phrase = squash(m[0])
      if (!hay.includes(phrase)) bad.push(m[0])
    }
  }
  return bad
}

/** Unsupported tokens and claims in one string. */
export const unsupportedIn = (text: string, corpus: SourceCorpus): string[] => [...findUnsupported(text, corpus), ...unsupportedClaims(text, corpus)]

const sentences = (t: string) => t.split(/(?<=[.!?])\s+/).filter(Boolean)

/** Strips markup/control characters and unsupported sentences. Returns '' when nothing survives. */
export function cleanText(input: string, corpus: SourceCorpus): { text: string; removed: string[] } {
  const base = input.replace(/<[^>]*>/g, ' ').replace(/[<>]/g, '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[*_`#]{1,}/g, '').replace(/\s+/g, ' ').trim()
  const removed: string[] = []
  const kept = sentences(base).filter((s) => {
    const bad = unsupportedIn(s, corpus)
    if (bad.length) removed.push(...bad)
    return bad.length === 0
  })
  return { text: kept.join(' ').trim(), removed }
}

/** Walks any JSON-ish value, cleaning every string. Removed strings become ''; empty list entries are dropped. */
export function scrubValue<T>(value: T, corpus: SourceCorpus, path: string, warnings: string[]): T {
  const walk = (v: unknown, p: string): unknown => {
    if (typeof v === 'string') {
      const { text, removed } = cleanText(v, corpus)
      if (removed.length) warnings.push(`CLAIM_REMOVED: ${p} - removed unsupported text (${[...new Set(removed)].slice(0, 3).map((r) => `"${r}"`).join(', ')})`)
      return text
    }
    if (Array.isArray(v)) {
      const out = v.map((x, i) => walk(x, `${p}[${i}]`))
      return typeof v[0] === 'string' ? (out as string[]).filter(Boolean) : out
    }
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, p ? `${p}.${k}` : k)]))
    return v
  }
  return walk(value, path) as T
}

export { buildCorpus }
