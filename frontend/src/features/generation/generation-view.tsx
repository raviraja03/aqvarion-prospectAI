import { useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { AlertTriangle, ArrowDown, ArrowUp, Check, ChevronDown, Eye, EyeOff, History, ImagePlus, Layers, Monitor, RefreshCw, Smartphone, Sparkles, Tablet, Undo2, Upload } from 'lucide-react'
import { SECTION_LABELS, type SectionType, type SiteConfig } from '@prospectai/shared'
import { Button } from '@/components/ui/button'
import { Input, Label, Textarea } from '@/components/ui/form-controls'
import { Badge, Card } from '@/components/ui/misc'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown'
import { AuthImage } from '@/components/common/auth-image'
import { ErrorState } from '@/components/common/states'
import { ApiError } from '@/services/api'
import { generationsApi, type ConfigPatch } from '@/services/generations'
import { cn } from '@/lib/utils'
import { timeAgo } from '@/utils/format'
import type { Generation, RegenScopeKind } from '@/types'
import { PreviewFrame, type Device } from './preview-frame'

const SOURCE_LABEL: Record<string, string> = {
  generate: 'Generated', regenerate_website: 'Regenerated website', regenerate_copy: 'Regenerated copy', regenerate_hero: 'Regenerated hero',
  regenerate_section: 'Regenerated section', regenerate_theme: 'Regenerated theme', edit: 'Edited', restore: 'Restored',
}
const REGEN_SECTIONS: SectionType[] = ['about', 'services', 'products', 'why', 'featured', 'gallery', 'contact', 'cta']
type Tab = 'quality' | 'sections' | 'content' | 'images' | 'history'

function useGeneration(id: string) {
  return useQuery({
    queryKey: ['generation', id],
    queryFn: () => generationsApi.get(id),
    refetchInterval: (q) => (q.state.data && (q.state.data.busy || q.state.data.status === 'queued' || q.state.data.status === 'generating') ? 1500 : false),
  })
}

export function GenerationView({ generationId }: { generationId: string }) {
  const qc = useQueryClient()
  const [device, setDevice] = useState<Device>('desktop')
  const [tab, setTab] = useState<Tab>('quality')
  const { data: g, isLoading, isError, error, refetch } = useGeneration(generationId)
  const templates = useQuery({ queryKey: ['templates'], queryFn: generationsApi.templates, staleTime: Infinity })

  const refresh = () => { qc.invalidateQueries({ queryKey: ['generation', generationId] }); qc.invalidateQueries({ queryKey: ['project'] }) }
  const regen = useMutation({
    mutationFn: (input: Parameters<typeof generationsApi.regenerate>[1]) => generationsApi.regenerate(generationId, input),
    onSuccess: () => { toast.success('Regeneration started'); refresh() },
    onError: (e: Error) => toast.error('Could not regenerate', { description: e.message }),
  })

  if (isLoading) return <p className="text-sm text-muted" role="status">Loading website…</p>
  if (isError || !g) return <ErrorState message={(error as Error)?.message ?? 'Website not found'} onRetry={() => refetch()} />

  const cur = g.currentVersion
  const working = g.busy || g.status === 'queued' || g.status === 'generating'
  const config = cur?.config ?? null

  if (!config) {
    return (
      <Card className="mx-auto mt-6 max-w-xl p-8 text-center">
        {working ? (
          <>
            <Sparkles className="mx-auto h-8 w-8 animate-pulse text-brand-cyan" />
            <h2 className="mt-3 text-lg font-semibold">Generating your website…</h2>
            <p className="mt-1 text-sm text-muted">Selecting a template, writing copy from the analysed facts and checking the result. This usually takes under a minute.</p>
            <div className="mt-5 h-1.5 overflow-hidden rounded-full bg-surface-2"><div className="h-full w-1/3 animate-[slide_1.6s_ease-in-out_infinite] rounded-full bg-brand-gradient" /></div>
          </>
        ) : (
          <>
            <AlertTriangle className="mx-auto h-8 w-8 text-danger" />
            <h2 className="mt-3 text-lg font-semibold">Website generation failed</h2>
            <p className="mt-1 text-sm text-muted">{g.versions[0]?.error?.message ?? g.error?.message ?? 'Something went wrong.'}</p>
            <Button className="mt-5" onClick={() => regen.mutate({ scope: 'website' })} loading={regen.isPending}><RefreshCw className="h-4 w-4" />Try again</Button>
          </>
        )}
      </Card>
    )
  }

  const failed = g.versions[0]?.status === 'failed' && g.versions[0].id !== cur?.id ? g.versions[0] : null

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1 rounded-xl border border-border bg-surface p-1" role="group" aria-label="Preview size">
          {([['mobile', Smartphone, 'Mobile (390px)'], ['tablet', Tablet, 'Tablet'], ['desktop', Monitor, 'Desktop']] as const).map(([d, Icon, label]) => (
            <button key={d} type="button" aria-label={label} aria-pressed={device === d} onClick={() => setDevice(d)}
              className={cn('grid h-8 w-9 cursor-pointer place-items-center rounded-lg text-muted transition hover:text-foreground', device === d && 'bg-surface-2 text-foreground')}><Icon className="h-4 w-4" /></button>
          ))}
        </div>
        <Badge tone="blue">{templates.data?.find((t) => t.id === config.templateId)?.name ?? config.templateId}</Badge>
        <Badge>v{cur!.number}{cur!.edited ? ' · edited' : ''}</Badge>
        {working && <Badge tone="cyan"><RefreshCw className="h-3 w-3 animate-spin" />Generating a new version…</Badge>}
        <div className="ml-auto flex items-center gap-2">
          <RegenerateMenu disabled={working || regen.isPending} templates={templates.data ?? []} current={config.templateId} onRun={(i) => regen.mutate(i)} />
        </div>
      </div>

      {failed && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-danger/30 bg-danger/10 p-3 text-sm text-danger">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>The last regeneration (v{failed.number}) failed{failed.error ? `: ${failed.error.message}` : ''}. Your previous version is still live.</span>
        </div>
      )}

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
        <Card className="h-[78vh] min-h-[520px] overflow-hidden p-0">
          <PreviewFrame config={config} assets={g.assets} device={device} title={`${g.prospect.displayName} website preview`} />
        </Card>
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1 rounded-xl border border-border bg-surface p-1" role="tablist">
            {([['quality', 'Quality', Check], ['sections', 'Sections', Layers], ['content', 'Content', Sparkles], ['images', 'Images', ImagePlus], ['history', 'History', History]] as const).map(([t, label, Icon]) => (
              <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
                className={cn('flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-muted transition hover:text-foreground', tab === t && 'bg-surface-2 text-foreground')}>
                <Icon className="h-3.5 w-3.5" />{label}
              </button>
            ))}
          </div>
          {tab === 'quality' && <QualityPanel g={g} />}
          {tab === 'sections' && <SectionsPanel g={g} config={config} onSaved={refresh} />}
          {tab === 'content' && <ContentPanel g={g} config={config} onSaved={refresh} />}
          {tab === 'images' && <ImagesPanel g={g} config={config} onSaved={refresh} />}
          {tab === 'history' && <HistoryPanel g={g} onChanged={refresh} />}
        </div>
      </div>
    </div>
  )
}

// ---------------- regenerate ----------------

function RegenerateMenu({ disabled, templates, current, onRun }: { disabled: boolean; templates: Array<{ id: string; name: string }>; current: string; onRun: (i: { scope: RegenScopeKind; section?: string; templateId?: string; preserveEdits?: boolean }) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="secondary" disabled={disabled}><RefreshCw className="h-4 w-4" />Regenerate<ChevronDown className="h-4 w-4" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="max-h-[70vh] w-72 overflow-auto">
        <DropdownMenuLabel>Your own edits are kept where possible</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => onRun({ scope: 'website' })}>Complete website</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onRun({ scope: 'copy' })}>Website copy only</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onRun({ scope: 'hero' })}>Hero content</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onRun({ scope: 'theme' })}>Design theme</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>A single section</DropdownMenuLabel>
        {REGEN_SECTIONS.map((s) => <DropdownMenuItem key={s} onSelect={() => onRun({ scope: 'section', section: s })}>{SECTION_LABELS[s]}</DropdownMenuItem>)}
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Switch template (rebuilds the site)</DropdownMenuLabel>
        {templates.filter((t) => t.id !== current).map((t) => <DropdownMenuItem key={t.id} onSelect={() => onRun({ scope: 'website', templateId: t.id })}>{t.name}</DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

// ---------------- editing helper ----------------

function useSave(g: Generation, onSaved: () => void) {
  return useMutation({
    mutationFn: (patch: ConfigPatch) => generationsApi.edit(g.id, { ...patch, baseVersionId: g.currentVersionId ?? undefined }),
    onSuccess: () => { toast.success('Saved as a new version'); onSaved() },
    onError: (e: Error) => {
      const fields = e instanceof ApiError ? Object.entries(e.fieldErrors).slice(0, 3).map(([k, v]) => `${k}: ${v}`).join('; ') : ''
      toast.error(e instanceof ApiError && e.code === 'NO_CHANGES' ? 'Nothing to save' : 'Could not save', { description: fields || e.message })
      if (e instanceof ApiError && e.code === 'STALE_VERSION') onSaved()
    },
  })
}

// ---------------- panels ----------------

function QualityPanel({ g }: { g: Generation }) {
  const q = g.currentVersion?.qualityReport
  const warnings = g.currentVersion?.warnings ?? []
  if (!q) return <Card className="p-4 text-sm text-muted">No quality report for this version.</Card>
  return (
    <Card className="space-y-3 p-4">
      <div className="flex items-center justify-between"><h3 className="text-sm font-semibold">Quality checks</h3><Badge tone={q.summary.fail ? 'danger' : q.summary.warn ? 'warning' : 'success'}>{q.score}/100</Badge></div>
      <ul className="space-y-2">
        {q.checks.map((c) => (
          <li key={c.id} className="flex items-start gap-2 text-sm">
            <span className={cn('mt-1 h-2 w-2 shrink-0 rounded-full', c.status === 'pass' ? 'bg-success' : c.status === 'warn' ? 'bg-warning' : 'bg-danger')} aria-label={c.status} />
            <span>{c.label}{c.detail && <span className="block text-xs text-muted">{c.detail}</span>}</span>
          </li>
        ))}
      </ul>
      {warnings.length > 0 && (
        <div className="rounded-lg border border-border bg-surface-2 p-3 text-xs text-muted">
          <p className="mb-1 font-medium text-foreground">Generation notes</p>
          <ul className="list-disc space-y-1 pl-4">{warnings.slice(0, 8).map((w, i) => <li key={i}>{w}</li>)}</ul>
        </div>
      )}
      <p className="text-xs text-muted">Copy is written only from verified facts. Contact details, testimonials and ratings are never invented: add real ones under Content.</p>
    </Card>
  )
}

function SectionsPanel({ g, config, onSaved }: { g: Generation; config: SiteConfig; onSaved: () => void }) {
  const save = useSave(g, onSaved)
  const order = config.sections.map((s) => s.type)
  const move = (i: number, d: -1 | 1) => {
    const next = [...order]; const j = i + d
    if (j < 1 || j >= next.length) return // hero stays first
    ;[next[i], next[j]] = [next[j], next[i]]
    save.mutate({ order: next })
  }
  return (
    <Card className="p-2">
      <ul className="divide-y divide-border">
        {config.sections.map((s, i) => {
          const locked = s.type === 'hero'
          return (
            <li key={s.type} className="flex items-center gap-2 px-2 py-2">
              <button type="button" disabled={locked || save.isPending} aria-label={`${s.visible ? 'Hide' : 'Show'} ${SECTION_LABELS[s.type]}`} onClick={() => save.mutate({ sections: [{ type: s.type, visible: !s.visible }] })}
                className="grid h-8 w-8 cursor-pointer place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40">
                {s.visible ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
              </button>
              <span className={cn('flex-1 text-sm', !s.visible && 'text-muted line-through')}>{SECTION_LABELS[s.type]}</span>
              {(s.type === 'testimonials' || s.type === 'location') && <span className="text-[10px] uppercase tracking-wide text-muted">{s.type === 'testimonials' ? 'real quotes only' : 'verified address'}</span>}
              <button type="button" aria-label={`Move ${SECTION_LABELS[s.type]} up`} disabled={locked || i <= 1 || save.isPending} onClick={() => move(i, -1)} className="grid h-7 w-7 cursor-pointer place-items-center rounded-md text-muted hover:bg-surface-2 disabled:opacity-30"><ArrowUp className="h-3.5 w-3.5" /></button>
              <button type="button" aria-label={`Move ${SECTION_LABELS[s.type]} down`} disabled={locked || i === order.length - 1 || save.isPending} onClick={() => move(i, 1)} className="grid h-7 w-7 cursor-pointer place-items-center rounded-md text-muted hover:bg-surface-2 disabled:opacity-30"><ArrowDown className="h-3.5 w-3.5" /></button>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

function ContentPanel({ g, config, onSaved }: { g: Generation; config: SiteConfig; onSaved: () => void }) {
  const hero = config.sections.find((s) => s.type === 'hero')!.content as { heading: string; subheading: string; primaryCta: { label: string; href: string } }
  const init = useMemo(() => ({
    heading: hero.heading, subheading: hero.subheading, ctaLabel: hero.primaryCta.label, seoTitle: config.seo.title, seoDescription: config.seo.description,
    email: config.contact.email ?? '', phone: config.contact.phone ?? '', address: config.contact.address ?? '', verified: config.contact.addressVerified, hours: config.contact.hours.join('\n'),
  }), [config, hero])
  const [f, setF] = useState(init)
  const [seen, setSeen] = useState(g.currentVersionId)
  if (seen !== g.currentVersionId) { setSeen(g.currentVersionId); setF(init) } // new version loaded: reset the form
  const save = useSave(g, onSaved)
  const set = (k: keyof typeof init) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  const submit = () => {
    const patch: ConfigPatch = {
      sections: [{ type: 'hero', content: { heading: f.heading, subheading: f.subheading, primaryCta: { label: f.ctaLabel, href: hero.primaryCta.href } } }],
      seo: { title: f.seoTitle, description: f.seoDescription },
      contact: {
        email: f.email.trim() || null, phone: f.phone.trim() || null, address: f.address.trim() || null,
        addressVerified: !!f.address.trim() && f.verified, hours: f.hours.split('\n').map((h) => h.trim()).filter(Boolean),
      },
    }
    save.mutate(patch)
  }
  return (
    <Card className="space-y-4 p-4">
      <div className="space-y-3">
        <h3 className="text-sm font-semibold">Hero</h3>
        <div><Label htmlFor="c-heading">Heading</Label><Input id="c-heading" value={f.heading} onChange={set('heading')} maxLength={120} /></div>
        <div><Label htmlFor="c-sub">Description</Label><Textarea id="c-sub" value={f.subheading} onChange={set('subheading')} maxLength={320} className="min-h-20" /></div>
        <div><Label htmlFor="c-cta">Button label</Label><Input id="c-cta" value={f.ctaLabel} onChange={set('ctaLabel')} maxLength={40} /></div>
      </div>
      <div className="space-y-3">
        <h3 className="text-sm font-semibold">SEO</h3>
        <div><Label htmlFor="c-st">Title <span className="text-xs text-muted">({f.seoTitle.length}/60)</span></Label><Input id="c-st" value={f.seoTitle} onChange={set('seoTitle')} maxLength={70} /></div>
        <div><Label htmlFor="c-sd">Meta description <span className="text-xs text-muted">({f.seoDescription.length}/160)</span></Label><Textarea id="c-sd" value={f.seoDescription} onChange={set('seoDescription')} maxLength={170} className="min-h-20" /></div>
      </div>
      <div className="space-y-3">
        <h3 className="text-sm font-semibold">Contact details</h3>
        <p className="text-xs text-muted">Only add details you have confirmed with the business. Nothing here is filled in automatically.</p>
        <div><Label htmlFor="c-email">Email</Label><Input id="c-email" type="email" value={f.email} onChange={set('email')} placeholder="Not provided" /></div>
        <div><Label htmlFor="c-phone">Phone</Label><Input id="c-phone" value={f.phone} onChange={set('phone')} placeholder="Not provided" /></div>
        <div><Label htmlFor="c-addr">Address</Label><Input id="c-addr" value={f.address} onChange={set('address')} placeholder="Not provided" /></div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.verified} disabled={!f.address.trim()} onChange={(e) => setF({ ...f, verified: e.target.checked })} />Address is verified (enables the Location section)</label>
        <div><Label htmlFor="c-hours">Opening hours <span className="text-xs text-muted">(one per line)</span></Label><Textarea id="c-hours" value={f.hours} onChange={set('hours')} className="min-h-20" placeholder="Not provided" /></div>
      </div>
      <Button className="w-full" onClick={submit} loading={save.isPending}>Save changes</Button>
    </Card>
  )
}

type Slot = 'hero' | 'about' | 'logo'
function ImagesPanel({ g, config, onSaved }: { g: Generation; config: SiteConfig; onSaved: () => void }) {
  const qc = useQueryClient()
  const save = useSave(g, onSaved)
  const fileRef = useRef<HTMLInputElement>(null)
  const [q, setQ] = useState('')
  const stock = useQuery({ queryKey: ['stock-enabled'], queryFn: () => generationsApi.stockSearch('business'), staleTime: Infinity, retry: false })
  const [results, setResults] = useState<Awaited<ReturnType<typeof generationsApi.stockSearch>>['photos']>([])
  const upload = useMutation({
    mutationFn: (file: File) => generationsApi.uploadAsset(g.prospectId, 'photo', file),
    onSuccess: () => { toast.success('Image uploaded'); qc.invalidateQueries({ queryKey: ['generation', g.id] }) },
    onError: (e: Error) => toast.error('Upload failed', { description: e.message }),
  })
  const search = useMutation({ mutationFn: () => generationsApi.stockSearch(q), onSuccess: (r) => setResults(r.photos), onError: (e: Error) => toast.error('Search failed', { description: e.message }) })
  const importIt = useMutation({
    mutationFn: (id: string) => generationsApi.importStock(g.prospectId, id),
    onSuccess: () => { toast.success('Stock photo added (credit is shown on the site)'); qc.invalidateQueries({ queryKey: ['generation', g.id] }) },
    onError: (e: Error) => toast.error('Could not add photo', { description: e.message }),
  })
  const used = new Set(JSON.stringify(config).match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) ?? [])
  const place = (a: Generation['assets'][number], slot: Slot) => {
    const ref = { kind: 'asset', assetId: a.id, alt: a.kind === 'logo' ? `${config.business.name} logo` : a.name.replace(/\.[a-z0-9]+$/i, '').replace(/[-_<>]+/g, ' ').trim().slice(0, 150) || config.business.name, attribution: null }
    if (slot === 'logo') save.mutate({ business: { logo: ref } })
    else save.mutate({ sections: [{ type: slot, content: { image: ref } }] })
  }
  return (
    <Card className="space-y-4 p-4">
      <div>
        <h3 className="text-sm font-semibold">Image library</h3>
        <p className="mt-1 text-xs text-muted">Instagram images are not fetched automatically, as they are often not accessible. Upload the business's own photos here and place them on the site.</p>
      </div>
      <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" aria-label="Upload image"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) upload.mutate(f); e.target.value = '' }} />
      <Button variant="secondary" className="w-full" onClick={() => fileRef.current?.click()} loading={upload.isPending}><Upload className="h-4 w-4" />Upload an image</Button>
      {g.assets.length === 0 ? <p className="text-sm italic text-muted">No images yet. The site uses a text-led design until you add some.</p> : (
        <ul className="grid grid-cols-2 gap-3">
          {g.assets.map((a) => (
            <li key={a.id} className="overflow-hidden rounded-xl border border-border bg-surface-2">
              <AuthImage path={a.url} alt={a.name} className="aspect-[4/3] w-full object-cover" />
              <div className="space-y-1 p-2">
                <p className="truncate text-xs text-muted" title={a.name}>{a.name}{used.has(a.id) && <span className="ml-1 text-success">· in use</span>}</p>
                <div className="flex flex-wrap gap-1">
                  {a.kind === 'logo'
                    ? <Button size="sm" variant="secondary" className="h-7 px-2 text-xs" disabled={save.isPending} onClick={() => place(a, 'logo')}>Use as logo</Button>
                    : <>
                      <Button size="sm" variant="secondary" className="h-7 px-2 text-xs" disabled={save.isPending} onClick={() => place(a, 'hero')}>Hero</Button>
                      <Button size="sm" variant="secondary" className="h-7 px-2 text-xs" disabled={save.isPending} onClick={() => place(a, 'about')}>About</Button>
                    </>}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      {stock.data?.enabled && (
        <div className="space-y-2 border-t border-border pt-4">
          <h3 className="text-sm font-semibold">Licensed stock photos</h3>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (q.trim()) search.mutate() }}>
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. coffee shop" aria-label="Search stock photos" />
            <Button type="submit" variant="secondary" loading={search.isPending}>Search</Button>
          </form>
          <ul className="grid grid-cols-3 gap-2">
            {results.map((p) => (
              <li key={p.id}><button type="button" className="group relative block w-full cursor-pointer overflow-hidden rounded-lg" title={`Add — photo by ${p.photographer}`} onClick={() => importIt.mutate(p.id)} disabled={importIt.isPending}>
                <img src={p.thumbUrl} alt={p.alt} className="aspect-square w-full object-cover transition group-hover:opacity-80" referrerPolicy="no-referrer" />
              </button></li>
            ))}
          </ul>
          <p className="text-xs text-muted">Stock photos are generic, are labelled with the photographer's credit on the site, and should be swapped for the business's own photos.</p>
        </div>
      )}
    </Card>
  )
}

function HistoryPanel({ g, onChanged }: { g: Generation; onChanged: () => void }) {
  const restore = useMutation({
    mutationFn: (id: string) => generationsApi.restore(g.id, id),
    onSuccess: () => { toast.success('Version restored as a new version'); onChanged() },
    onError: (e: Error) => toast.error('Could not restore', { description: e.message }),
  })
  return (
    <Card className="p-2">
      <ul className="divide-y divide-border">
        {g.versions.map((v) => (
          <li key={v.id} className="flex items-center gap-3 px-2 py-2.5">
            <span className="grid h-7 w-7 place-items-center rounded-full bg-surface-2 text-xs font-semibold">{v.number}</span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm">{SOURCE_LABEL[v.source] ?? v.source}{typeof v.scope?.section === 'string' ? ` · ${v.scope.section}` : ''}</p>
              <p className="text-xs text-muted">{timeAgo(v.createdAt)}{v.status === 'failed' && <span className="ml-1 text-danger">· failed</span>}{v.status === 'generating' && <span className="ml-1 text-brand-cyan">· generating</span>}</p>
            </div>
            {v.id === g.currentVersionId
              ? <Badge tone="success">Current</Badge>
              : v.status === 'ready' && <Button size="sm" variant="ghost" onClick={() => restore.mutate(v.id)} disabled={restore.isPending || g.busy} aria-label={`Restore version ${v.number}`}><Undo2 className="h-3.5 w-3.5" />Restore</Button>}
          </li>
        ))}
      </ul>
    </Card>
  )
}

