import type { Palette } from './site-config'

type RGB = [number, number, number]
type HSL = [number, number, number] // h 0-360, s 0-1, l 0-1

export const isHex = (s: unknown): s is string => typeof s === 'string' && /^#[0-9a-fA-F]{6}$/.test(s)

export function hexToRgb(hex: string): RGB {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
export function rgbToHex([r, g, b]: RGB): string {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')
  return `#${c(r)}${c(g)}${c(b)}`.toUpperCase()
}

export function rgbToHsl([r, g, b]: RGB): HSL {
  const R = r / 255, G = g / 255, B = b / 255
  const max = Math.max(R, G, B), min = Math.min(R, G, B)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h = max === R ? (G - B) / d + (G < B ? 6 : 0) : max === G ? (B - R) / d + 2 : (R - G) / d + 4
  return [h * 60, s, l]
}
export function hslToRgb([h, s, l]: HSL): RGB {
  if (s === 0) return [l * 255, l * 255, l * 255]
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const f = (t: number) => {
    const x = ((t % 1) + 1) % 1
    if (x < 1 / 6) return p + (q - p) * 6 * x
    if (x < 1 / 2) return q
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6
    return p
  }
  return [f(h / 360 + 1 / 3) * 255, f(h / 360) * 255, f(h / 360 - 1 / 3) * 255]
}

/** WCAG 2.x relative luminance. */
export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }) as RGB
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/** Nudges `fg` lighter or darker (hue and saturation kept) until it reaches `min` contrast against `bg`. */
export function ensureContrast(fg: string, bg: string, min: number): string {
  if (contrastRatio(fg, bg) >= min) return fg.toUpperCase()
  const [h, s, l] = rgbToHsl(hexToRgb(fg))
  const goDark = luminance(bg) > 0.4
  for (let i = 1; i <= 100; i++) {
    const nl = goDark ? l - i * 0.01 : l + i * 0.01
    const c = rgbToHex(hslToRgb([h, s, Math.max(0, Math.min(1, nl))]))
    if (contrastRatio(c, bg) >= min) return c
  }
  return goDark ? '#000000' : '#FFFFFF'
}

export const bestOn = (bg: string): string => (contrastRatio('#FFFFFF', bg) >= contrastRatio('#111111', bg) ? '#FFFFFF' : '#111111')

export function mix(a: string, b: string, t: number): string {
  const [x, y] = [hexToRgb(a), hexToRgb(b)]
  return rgbToHex([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t])
}

/** A colour is "usable as a brand colour" if it is neither near-white, near-black nor a flat grey. */
export function isBrandWorthy(hex: string): boolean {
  const [, s, l] = rgbToHsl(hexToRgb(hex))
  return l > 0.12 && l < 0.92 && s > 0.15
}

export interface PaletteBase {
  mode: 'light' | 'dark'
  primary: string
  accent: string
  background: string
  surface: string
  text: string
}

/**
 * Builds a complete, readable palette from a template base and (optionally) the business's own brand
 * colours. Brand colours are used for primary/accent; every text pair is then pushed to WCAG AA.
 */
export function derivePalette(base: PaletteBase, brandColors: string[]): Palette {
  const brand = brandColors.filter((c) => isHex(c) && isBrandWorthy(c)).map((c) => c.toUpperCase())
  const primary = brand[0] ?? base.primary
  const accent = brand.find((c) => c !== primary && contrastRatio(c, primary) > 1.4) ?? base.accent
  const { background, surface, text } = base
  return {
    primary,
    primaryText: ensureContrast(primary, background, 4.5),
    onPrimary: bestOn(primary),
    accent,
    onAccent: bestOn(accent),
    background,
    surface,
    text: ensureContrast(text, background, 7),
    muted: ensureContrast(mix(text, background, 0.35), surface, 4.5),
    border: mix(background, text, base.mode === 'dark' ? 0.18 : 0.12),
  }
}

export interface ContrastCheck { pair: string; ratio: number; min: number; ok: boolean }
export function checkPaletteContrast(p: Palette): ContrastCheck[] {
  const pairs: Array<[string, string, string, number]> = [
    ['text on background', p.text, p.background, 4.5], ['text on surface', p.text, p.surface, 4.5],
    ['muted text on background', p.muted, p.background, 4.5], ['muted text on surface', p.muted, p.surface, 4.5],
    ['primary text on background', p.primaryText, p.background, 4.5], ['button text on primary', p.onPrimary, p.primary, 4.5],
    ['button text on accent', p.onAccent, p.accent, 4.5],
  ]
  return pairs.map(([pair, fg, bg, min]) => {
    const ratio = Math.round(contrastRatio(fg, bg) * 100) / 100
    return { pair, ratio, min, ok: ratio >= min }
  })
}

/** Neutral surfaces for a mode, used when a design choice switches the template's light/dark mode. */
export function neutralBase(mode: 'light' | 'dark', from: PaletteBase): PaletteBase {
  return mode === 'dark'
    ? { mode, primary: from.primary, accent: from.accent, background: '#0E1116', surface: '#171C24', text: '#F3F4F6' }
    : { mode, primary: from.primary, accent: from.accent, background: '#FFFFFF', surface: '#F4F6F8', text: '#111827' }
}
