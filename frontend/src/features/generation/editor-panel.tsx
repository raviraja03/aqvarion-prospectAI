import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, CloudOff, Loader2 } from 'lucide-react'
import { FONT_PAIRINGS, SECTION_LABELS, SiteConfigSchema, type SectionType, type SiteConfig } from '@prospectai/shared'
import { Input, Select, Textarea } from '@/components/ui/form-controls'
import { Card } from '@/components/ui/misc'
import { ApiError } from '@/services/api'
import { generationsApi } from '@/services/generations'
import { cn } from '@/lib/utils'

type Path = (string | number)[]
type Sec = SiteConfig['sections'][number]

export const AUTOSAVE_DELAY_MS = 900

const getIn = (o: unknown, p: Path): unknown => p.reduce<unknown>((a, k) => (a == null ? a : (a as Record<string | number, unknown>)[k]), o)
function setIn<T>(o: T, p: Path, v: unknown): T {
  if (p.length === 0) return v as T
  const [k, ...rest] = p
  const copy: unknown = Array.isArray(o) ? [...o] : { ...(o as object) }
  ;(copy as Record<string | number, unknown>)[k] = setIn((o as Record<string | number, unknown>)[k], rest, v)
  return copy as T
}

/** Client-side check against the same schema the server uses: instant messages, and only valid drafts reach the preview and the server. */
export function validateDraft(config: SiteConfig): { ok: true; config: SiteConfig } | { ok: false; errors: Map<string, string> } {
  const r = SiteConfigSchema.safeParse(config)
  if (r.success) return { ok: true, config: r.data }
  const errors = new Map<string, string>()
  for (const i of r.error.issues) { const k = i.path.join('.'); if (!errors.has(k)) errors.set(k, i.message) }
  return { ok: false, errors }
}

export type SaveState = { kind: 'saved' } | { kind: 'dirty' } | { kind: 'saving' } | { kind: 'invalid'; count: number } | { kind: 'error'; message: string; stale?: boolean }

/**
 * Autosave: validates the draft, then saves it after a short pause. Saves never overlap (a change made while one is in
 * flight is sent right after), and the version id the server returns becomes the base of the next save.
 */
export function useAutosave(opts: { generationId: string; baseVersionId: string; draft: SiteConfig; initial: SiteConfig; onSaved: (versionId: string) => void }) {
  const { generationId, draft, initial } = opts
  const [state, setState] = useState<SaveState>({ kind: 'saved' })
  const base = useRef(opts.baseVersionId)
  const latest = useRef(draft)
  const savedJson = useRef(JSON.stringify(initial))
  const inflight = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const onSaved = useRef(opts.onSaved); onSaved.current = opts.onSaved
  const dead = useRef(false)

  const run = useCallback(async () => {
    if (inflight.current || dead.current) return
    const v = validateDraft(latest.current)
    if (!v.ok) { setState({ kind: 'invalid', count: v.errors.size }); return }
    if (JSON.stringify(v.config) === savedJson.current) { setState({ kind: 'saved' }); return }
    inflight.current = true
    setState({ kind: 'saving' })
    const sent = JSON.stringify(v.config)
    try {
      const saved = await generationsApi.saveDraft(generationId, base.current, v.config)
      base.current = saved.id
      savedJson.current = sent
      onSaved.current(saved.id)
      inflight.current = false
      if (JSON.stringify(latest.current) !== sent) { void run(); return } // changed while saving
      setState({ kind: 'saved' })
    } catch (e) {
      inflight.current = false
      const stale = e instanceof ApiError && e.code === 'STALE_VERSION'
      if (stale) dead.current = true // someone else changed the website: stop and ask for a reload rather than overwrite it
      setState({ kind: 'error', stale, message: e instanceof Error ? e.message : 'Could not save' })
    }
  }, [generationId])

  useEffect(() => {
    latest.current = draft
    if (JSON.stringify(draft) === savedJson.current) return
    const check = validateDraft(draft)
    // Invalid input is reported immediately; nothing is sent until it is fixed.
    setState((s) => (!check.ok ? { kind: 'invalid', count: check.errors.size } : s.kind === 'saving' ? s : { kind: 'dirty' }))
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => void run(), AUTOSAVE_DELAY_MS)
    return () => { if (timer.current) clearTimeout(timer.current) }
  }, [draft, run])

  /** Saves right now (used when leaving edit mode) and resolves once nothing is pending. */
  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current)
    for (let i = 0; i < 50 && inflight.current; i++) await new Promise((r) => setTimeout(r, 100))
    await run()
    for (let i = 0; i < 50 && inflight.current; i++) await new Promise((r) => setTimeout(r, 100))
  }, [run])

  // Warn before closing the tab with unsaved edits.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (state.kind === 'dirty' || state.kind === 'saving' || state.kind === 'invalid') { e.preventDefault(); e.returnValue = '' } }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [state.kind])

  return { state, flush }
}

export function SaveIndicator({ state }: { state: SaveState }) {
  const base = 'inline-flex items-center gap-1.5 text-xs'
  if (state.kind === 'saving') return <span className={cn(base, 'text-brand-cyan')} role="status" data-testid="save-state"><Loader2 className="h-3.5 w-3.5 animate-spin" />Saving…</span>
  if (state.kind === 'dirty') return <span className={cn(base, 'text-muted')} role="status" data-testid="save-state">Unsaved changes…</span>
  if (state.kind === 'invalid') return <span className={cn(base, 'text-warning')} role="status" data-testid="save-state"><CloudOff className="h-3.5 w-3.5" />Fix {state.count} field{state.count === 1 ? '' : 's'} to save</span>
  if (state.kind === 'error') return <span className={cn(base, 'text-danger')} role="alert" data-testid="save-state"><CloudOff className="h-3.5 w-3.5" />{state.stale ? 'The website changed elsewhere. Reload to keep editing.' : `Not saved: ${state.message}`}</span>
  return <span className={cn(base, 'text-success')} role="status" data-testid="save-state"><Check className="h-3.5 w-3.5" />All changes saved</span>
}

// ---------------- the form ----------------

function Field({ label, path, draft, set, errors, area, max, type = 'text', nullable }: { label: string; path: Path; draft: SiteConfig; set: (p: Path, v: unknown) => void; errors: Map<string, string>; area?: boolean; max?: number; type?: string; nullable?: boolean }) {
  const value = (getIn(draft, path) as string | null) ?? ''
  const key = path.join('.')
  const err = errors.get(key)
  const id = `ed-${key}`
  const common = { id, value, maxLength: max, 'aria-invalid': !!err, 'aria-describedby': err ? `${id}-err` : undefined, onChange: (e: React.ChangeEvent<HTMLInputElement & HTMLTextAreaElement>) => set(path, e.target.value === '' && nullable ? null : e.target.value) }
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="text-xs font-medium text-muted">{label}</label>
      {area ? <Textarea {...common} rows={3} className="min-h-[72px]" /> : <Input {...common} type={type} />}
      {err && <p id={`${id}-err`} className="text-xs text-danger">{err}</p>}
    </div>
  )
}
const Group = ({ title, children, defaultOpen = false, badge }: { title: string; children: React.ReactNode; defaultOpen?: boolean; badge?: React.ReactNode }) => (
  <details open={defaultOpen} className="group rounded-xl border border-border bg-surface-2/40">
    <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2.5 text-sm font-medium [&::-webkit-details-marker]:hidden"><span className="transition group-open:rotate-90">›</span>{title}{badge}</summary>
    <div className="space-y-3 border-t border-border p-3">{children}</div>
  </details>
)

function SectionFields({ i, s, ...p }: { i: number; s: Sec; draft: SiteConfig; set: (p: Path, v: unknown) => void; errors: Map<string, string> }) {
  const base: Path = ['sections', i, 'content']
  const F = (label: string, rel: Path, o: { area?: boolean; max?: number; nullable?: boolean } = {}) => <Field key={[...base, ...rel].join('.')} label={label} path={[...base, ...rel]} {...p} {...o} />
  const c = s.content as Record<string, any>
  const items = (name: string, fields: Array<[string, string, boolean?]>) => ((c[name] as unknown[]) ?? []).map((_, n) => (
    <div key={n} className="space-y-2 rounded-lg border border-border/70 p-2.5">
      <p className="text-xs font-medium">{n + 1}</p>
      {fields.map(([label, key, area]) => F(label, [name, n, key], { area, nullable: key === 'description' && (s.type === 'services' || s.type === 'products') }))}
    </div>
  ))
  switch (s.type) {
    case 'hero': return <>{F('Eyebrow', ['eyebrow'], { nullable: true })}{F('Heading', ['heading'])}{F('Subheading', ['subheading'], { area: true })}{F('Main button', ['primaryCta', 'label'])}{c.secondaryCta && F('Second button', ['secondaryCta', 'label'])}</>
    case 'about': return <>{F('Heading', ['heading'])}{(c.paragraphs as string[]).map((_, n) => F(`Paragraph ${n + 1}`, ['paragraphs', n], { area: true }))}{(c.highlights as string[]).map((_, n) => F(`Highlight ${n + 1}`, ['highlights', n]))}</>
    case 'services': return <>{F('Heading', ['heading'])}{F('Intro', ['intro'], { area: true, nullable: true })}{items('items', [['Title', 'title'], ['Description', 'description', true]])}</>
    case 'products': return <>{F('Heading', ['heading'])}{F('Intro', ['intro'], { area: true, nullable: true })}{items('items', [['Name', 'name'], ['Description', 'description', true]])}</>
    case 'why': return <>{F('Heading', ['heading'])}{items('items', [['Title', 'title'], ['Description', 'description', true]])}</>
    case 'testimonials': return <>{F('Heading', ['heading'])}<p className="text-xs text-muted">Testimonials come from real, supplied quotes only, so they are not editable here.</p></>
    case 'contact': return <>{F('Heading', ['heading'])}{F('Intro', ['intro'], { area: true, nullable: true })}</>
    case 'location': return <>{F('Heading', ['heading'])}{F('Note', ['note'], { nullable: true })}</>
    case 'cta': return <>{F('Heading', ['heading'])}{F('Text', ['body'], { area: true, nullable: true })}{F('Button text', ['button', 'label'])}</>
    default: return <>{F('Heading', ['heading'])}</>
  }
}

function HoursField({ hours, onChange, error }: { hours: string[]; onChange: (h: string[]) => void; error?: string }) {
  const [text, setText] = useState(hours.join('\n')) // local text so a trailing newline survives while typing
  return (
    <div className="space-y-1">
      <label htmlFor="ed-hours" className="text-xs font-medium text-muted">Opening hours (one line per day)</label>
      <Textarea id="ed-hours" rows={3} value={text} aria-invalid={!!error} onChange={(e) => { setText(e.target.value); onChange(e.target.value.split('\n').map((l) => l.trim()).filter(Boolean)) }} />
      {error && <p className="text-xs text-danger">{error}</p>}
    </div>
  )
}

const PALETTE: Array<[keyof SiteConfig['theme']['palette'], string]> = [
  ['primary', 'Primary'], ['onPrimary', 'Text on primary'], ['accent', 'Accent'], ['onAccent', 'Text on accent'], ['background', 'Background'],
  ['surface', 'Cards'], ['text', 'Text'], ['muted', 'Muted text'], ['border', 'Borders'], ['primaryText', 'Links and headings'],
]
const HEX = /^#[0-9a-fA-F]{6}$/

export function EditorPanel({ draft, onChange, errors, saveState }: { draft: SiteConfig; onChange: (next: SiteConfig) => void; errors: Map<string, string>; saveState: SaveState }) {
  const set = useCallback((p: Path, v: unknown) => onChange(setIn(draft, p, v)), [draft, onChange])
  const sectionErrors = useMemo(() => {
    const m = new Map<number, number>()
    for (const k of errors.keys()) { const x = /^sections\.(\d+)\./.exec(k); if (x) m.set(Number(x[1]), (m.get(Number(x[1])) ?? 0) + 1) }
    return m
  }, [errors])
  const themeErr = [...errors.keys()].filter((k) => k.startsWith('theme.')).length
  const common = { draft, set, errors }
  const bad = (n?: number) => (n ? <span className="ml-auto rounded-full bg-danger/15 px-2 text-xs text-danger">{n} to fix</span> : null)

  return (
    <Card className="flex max-h-[78vh] flex-col overflow-hidden p-0" data-testid="editor-panel">
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h3 className="text-sm font-semibold">Edit website</h3>
        <SaveIndicator state={saveState} />
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
        <p className="px-1 text-xs text-muted">Changes save automatically as a new version that needs approving again. The structure, links and images stay as generated.</p>
        <Group title="Business" defaultOpen>
          <Field label="Business name" path={['business', 'name']} {...common} />
          <Field label="Tagline" path={['business', 'tagline']} nullable {...common} />
        </Group>
        {draft.sections.map((s, i) => (
          <Group key={s.type} title={SECTION_LABELS[s.type as SectionType]} badge={<>{!s.visible && <span className="ml-2 text-xs font-normal text-muted">(hidden)</span>}{bad(sectionErrors.get(i))}</>}>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={s.visible} onChange={(e) => set(['sections', i, 'visible'], e.target.checked)} className="h-4 w-4 accent-[var(--brand-cyan,#22d3ee)]" />Show this section</label>
            <Field label="Menu label" path={['sections', i, 'navLabel']} {...common} />
            <SectionFields i={i} s={s} {...common} />
          </Group>
        ))}
        <Group title="Look and feel" badge={bad(themeErr)}>
          <div className="grid grid-cols-2 gap-3">
            {([['Mode', 'mode', ['light', 'dark']], ['Corners', 'radius', ['none', 'sm', 'md', 'lg', 'xl', 'full']], ['Spacing', 'density', ['compact', 'comfortable', 'spacious']], ['Cards', 'cardStyle', ['soft', 'outline', 'flat', 'elevated']]] as const).map(([label, key, opts]) => (
              <div key={key} className="space-y-1"><label className="text-xs font-medium text-muted" htmlFor={`ed-${key}`}>{label}</label>
                <Select id={`ed-${key}`} value={draft.theme[key]} onChange={(e) => set(['theme', key], e.target.value)}>{opts.map((o) => <option key={o} value={o}>{o}</option>)}</Select></div>
            ))}
          </div>
          <div className="space-y-1"><label className="text-xs font-medium text-muted" htmlFor="ed-font">Fonts</label>
            <Select id="ed-font" value={draft.theme.fontPairing} onChange={(e) => set(['theme', 'fontPairing'], e.target.value)}>{Object.entries(FONT_PAIRINGS).map(([k, f]) => <option key={k} value={k}>{f.label}</option>)}</Select></div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.theme.uppercaseHeadings} onChange={(e) => set(['theme', 'uppercaseHeadings'], e.target.checked)} className="h-4 w-4" />Uppercase headings</label>
          <div className="grid grid-cols-2 gap-3">
            {PALETTE.map(([k, label]) => {
              const v = draft.theme.palette[k]; const err = errors.get(`theme.palette.${k}`)
              return (
                <div key={k} className="space-y-1">
                  <label className="text-xs font-medium text-muted" htmlFor={`ed-pal-${k}`}>{label}</label>
                  <div className="flex items-center gap-2">
                    <input type="color" aria-label={`${label} colour picker`} value={HEX.test(v) ? v : '#000000'} onChange={(e) => set(['theme', 'palette', k], e.target.value)} className="h-9 w-10 shrink-0 cursor-pointer rounded-md border border-border bg-transparent p-0.5" />
                    <Input id={`ed-pal-${k}`} value={v} maxLength={7} aria-invalid={!!err} onChange={(e) => set(['theme', 'palette', k], e.target.value)} />
                  </div>
                  {err && <p className="text-xs text-danger">{err}</p>}
                </div>
              )
            })}
          </div>
        </Group>
        <Group title="Search and sharing">
          <Field label="Page title" path={['seo', 'title']} {...common} />
          <Field label="Description" path={['seo', 'description']} area {...common} />
        </Group>
        <Group title="Contact details">
          <p className="text-xs text-muted">Only enter details you know are correct. They appear on the website exactly as typed.</p>
          <Field label="Email" path={['contact', 'email']} type="email" nullable {...common} />
          <Field label="Phone" path={['contact', 'phone']} type="tel" nullable {...common} />
          <Field label="Address" path={['contact', 'address']} nullable {...common} />
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.contact.addressVerified} onChange={(e) => set(['contact', 'addressVerified'], e.target.checked)} className="h-4 w-4" />I have verified this address</label>
          <HoursField hours={draft.contact.hours} onChange={(h) => set(['contact', 'hours'], h)} error={[...errors.entries()].find(([k]) => k.startsWith('contact.hours'))?.[1]} />
        </Group>
      </div>
    </Card>
  )
}
