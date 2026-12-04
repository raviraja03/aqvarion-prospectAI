import { SCORE_CAPS, type AnalysisOutput, type ScoreDimension, type ScoreOutput } from './schemas'

/**
 * Anti-fabrication guard. Contact details, prices, ratings and similar claims may only appear in
 * the output if the same token exists in the source material (website text, user-provided text,
 * captions, public profile). Anything else is removed and reported as a warning.
 */

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
const PHONE = /(?<![\w.])\+?\d[\d\s().-]{6,}\d(?![\w])/g
const PRICE = /(?:[$€£₹¥]\s?\d[\d,]*(?:\.\d+)?|\b\d[\d,]*(?:\.\d+)?\s?(?:usd|eur|gbp|inr|rs\.?|dollars?|euros?|pounds?|rupees?)\b)/gi
const RATING = /\b\d(?:\.\d)?\s?(?:\/\s?5|out of 5|stars?)\b/gi
const URLISH = /\bhttps?:\/\/[^\s)]+|\bwww\.[^\s)]+/gi

const digits = (s: string) => s.replace(/\D/g, '')
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ')

export interface SourceCorpus {
  text: string
}

export function buildCorpus(parts: Array<string | null | undefined>): SourceCorpus {
  return { text: parts.filter(Boolean).join('\n') }
}

function tokenSupported(kind: 'email' | 'phone' | 'price' | 'rating' | 'url', token: string, corpus: SourceCorpus): boolean {
  const lc = norm(corpus.text)
  switch (kind) {
    case 'email':
    case 'url':
      return lc.includes(token.toLowerCase().replace(/[.,;]+$/, ''))
    case 'phone': {
      const d = digits(token)
      if (d.length < 7 || d.length > 15) return true // not a phone number
      if (/^\d{4}\s*[-–]\s*\d{4}$/.test(token.trim())) return true // year range, e.g. 2019-2024
      if (/^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$/.test(token.trim())) return true // date
      return digits(corpus.text).includes(d)
    }
    case 'price': {
      const num = token.replace(/[^\d.]/g, '')
      if (!num) return true
      const compact = corpus.text.replace(/,/g, '')
      return compact.includes(num)
    }
    case 'rating':
      return lc.includes(token.toLowerCase().replace(/\s+/g, ' '))
  }
}

const DETECTORS: Array<['email' | 'phone' | 'price' | 'rating' | 'url', RegExp]> = [
  ['email', EMAIL], ['url', URLISH], ['price', PRICE], ['rating', RATING], ['phone', PHONE],
]

export function findUnsupported(value: string, corpus: SourceCorpus): string[] {
  const bad: string[] = []
  for (const [kind, re] of DETECTORS) {
    for (const m of value.match(re) ?? []) if (!tokenSupported(kind, m, corpus)) bad.push(m)
  }
  return bad
}

function scrubString(value: string, corpus: SourceCorpus, warnings: string[], path: string): string | null {
  const bad = findUnsupported(value, corpus)
  if (bad.length === 0) return value
  warnings.push(`Removed unverified ${bad.map((b) => `"${b}"`).join(', ')} from ${path}`)
  let out = value
  for (const b of bad) out = out.split(b).join('')
  out = out.replace(/\s{2,}/g, ' ').replace(/\s+([,.;:])/g, '$1').trim()
  return out.length >= 3 ? out : null
}

function scrub(node: unknown, corpus: SourceCorpus, warnings: string[], path: string): unknown {
  if (typeof node === 'string') return scrubString(node, corpus, warnings, path)
  if (Array.isArray(node)) {
    return node
      .map((n, i) => scrub(n, corpus, warnings, `${path}[${i}]`))
      .filter((n) => n !== null && !(typeof n === 'object' && n && 'name' in n && !(n as { name: unknown }).name))
  }
  if (node && typeof node === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(node)) out[k] = scrub(v, corpus, warnings, path ? `${path}.${k}` : k)
    return out
  }
  return node
}

export function applyFabricationGuard(output: AnalysisOutput, corpus: SourceCorpus): { output: AnalysisOutput; warnings: string[] } {
  const warnings: string[] = []
  const { fieldSources, confidenceScore, ...rest } = output
  const cleaned = scrub(rest, corpus, warnings, '') as Omit<AnalysisOutput, 'fieldSources' | 'confidenceScore'>

  // Colours must be real hex values.
  cleaned.brandColors = (cleaned.brandColors ?? []).filter((c) => /^#[0-9a-fA-F]{6}$/.test(c)).map((c) => c.toUpperCase()).slice(0, 8)

  // Never leave a name null-ish string
  for (const k of ['businessName', 'businessCategory', 'businessDescription', 'targetAudience', 'brandTone', 'visualStyle'] as const) {
    if (cleaned[k] !== null && typeof cleaned[k] === 'string' && !(cleaned[k] as string).trim()) cleaned[k] = null
  }
  return { output: { ...cleaned, confidenceScore, fieldSources }, warnings }
}

/** Fields that ended up empty/null cannot claim a source. */
export function reconcileFieldSources(out: AnalysisOutput): AnalysisOutput['fieldSources'] {
  const fs = { ...out.fieldSources }
  const empty = (v: unknown) => v === null || (Array.isArray(v) && v.length === 0)
  for (const key of Object.keys(fs) as Array<keyof typeof fs>) {
    if (empty(out[key as keyof AnalysisOutput])) fs[key] = 'unknown'
  }
  return fs
}

export interface DataRichness {
  hasWebsiteText: boolean
  hasUserDescription: boolean
  hasCaptions: boolean
  hasPublicProfile: boolean
  assetCount: number
}

/** Confidence can never exceed what the available evidence supports, whatever the model claims. */
export function computeConfidence(modelScore: number, r: DataRichness): number {
  const m = Number.isFinite(modelScore) ? Math.min(1, Math.max(0, modelScore)) : 0.3
  let cap = 0.25
  if (r.hasWebsiteText) cap += 0.4
  if (r.hasUserDescription) cap += 0.2
  if (r.hasCaptions) cap += 0.1
  if (r.hasPublicProfile) cap += 0.1
  if (r.assetCount > 0) cap += 0.05
  return Math.round(Math.min(m, Math.min(cap, 0.95)) * 1000) / 1000
}

export function clampScores(s: ScoreOutput) {
  const dims = Object.keys(SCORE_CAPS) as ScoreDimension[]
  const out = {} as Record<ScoreDimension, number>
  for (const d of dims) {
    const n = Number(s[d].score)
    out[d] = Number.isFinite(n) ? Math.min(SCORE_CAPS[d], Math.max(0, Math.round(n))) : 0
  }
  const total = dims.reduce((acc, d) => acc + out[d], 0)
  return { dimensions: out, total }
}
