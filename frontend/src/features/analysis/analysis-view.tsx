import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { AlertTriangle, Info, Pencil, RefreshCw, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge, Card } from '@/components/ui/misc'
import { AuthImage } from '@/components/common/auth-image'
import { ProcessingPanel } from '@/features/projects/processing-panel'
import { ErrorState } from '@/components/common/states'
import { SourceBadge } from './source-badge'
import { ScoreCard } from './score-card'
import { EditAnalysisDialog } from './edit-dialog'
import { analysesApi } from '@/services/analyses'
import { projectsApi } from '@/services/projects'
import { generationsApi } from '@/services/generations'
import { formatDate } from '@/utils/format'
import type { Analysis } from '@/types'

function Section({ title, source, children }: { title: string; source?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card className="p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h3 className="text-base font-semibold">{title}</h3>{source}</div>
      {children}
    </Card>
  )
}

function Field({ label, value, source }: { label: string; value: string | null; source?: React.ReactNode }) {
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2"><dt className="text-xs uppercase tracking-wide text-muted">{label}</dt>{source}</div>
      <dd className={`mt-1 text-sm ${value ? '' : 'italic text-muted'}`}>{value ?? 'Not available'}</dd>
    </div>
  )
}

const none = <p className="text-sm italic text-muted">None identified</p>

export function AnalysisView({ analysisId }: { analysisId: string }) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [editing, setEditing] = useState(false)
  const { data: a, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['analysis', analysisId],
    queryFn: () => analysesApi.get(analysisId),
    refetchInterval: (q) => (q.state.data && (q.state.data.status === 'queued' || q.state.data.status === 'running') ? 1500 : false),
  })
  const history = useQuery({ queryKey: ['analysis-history', a?.prospectId], queryFn: () => analysesApi.history(a!.prospectId), enabled: !!a?.prospectId })
  const rerun = useMutation({
    mutationFn: () => projectsApi.reanalyze(a!.prospectId),
    onSuccess: () => { toast.success('New analysis started'); qc.invalidateQueries({ queryKey: ['projects'] }); qc.invalidateQueries({ queryKey: ['project', a!.prospectId] }); qc.invalidateQueries({ queryKey: ['analysis-history'] }) },
    onError: (e: Error) => toast.error('Could not start analysis', { description: e.message }),
  })

  const gens = useQuery({ queryKey: ['prospect-generations', a?.prospectId], queryFn: () => generationsApi.forProspect(a!.prospectId), enabled: !!a?.prospectId && a.status === 'completed' })
  const existing = gens.data?.[0]
  const generate = useMutation({
    mutationFn: () => generationsApi.start(analysisId),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ['prospect-generations'] }); navigate(`/generations/${r.generationId}`) },
    onError: (e: Error) => toast.error('Could not start website generation', { description: e.message }),
  })

  if (isLoading) return <p className="text-sm text-muted" role="status">Loading analysis…</p>
  if (isError || !a) return <ErrorState message={(error as Error)?.message ?? 'Analysis not found'} onRetry={() => refetch()} />

  if (a.status === 'queued' || a.status === 'running') return <ProcessingPanel startedAt={a.createdAt} now={Date.now()} status={a.status} />

  if (a.status === 'failed' || !a.result) {
    return (
      <div className="space-y-4" role="alert">
        <div className="flex items-start gap-3 rounded-xl border border-danger/40 bg-danger/10 p-4">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-danger" />
          <div>
            <p className="font-medium">The analysis could not be completed</p>
            <p className="mt-1 text-sm text-muted">{a.error?.message ?? 'An unknown error occurred.'}</p>
            {a.error?.code && <p className="mt-1 text-xs text-muted">Code: {a.error.code} · attempts: {a.attempts}</p>}
          </div>
        </div>
        <Button onClick={() => rerun.mutate()} loading={rerun.isPending}><RefreshCw className="h-4 w-4" />Try again</Button>
        <HistoryList analysis={a} history={history.data} />
      </div>
    )
  }

  const r = a.result
  const src = (k: string) => <SourceBadge source={a.fieldSources?.[k]} />
  const conf = a.confidence ?? r.confidenceScore

  return (
    <div className="@container space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={conf >= 0.7 ? 'success' : conf >= 0.4 ? 'warning' : 'danger'} title="How much of this is backed by the source material">Confidence {Math.round(conf * 100)}%</Badge>
        {a.edited && <Badge tone="blue">Edited by admin</Badge>}
        <span className="text-xs text-muted">Analyzed {formatDate(a.finishedAt ?? a.createdAt)}</span>
        <div className="ml-auto flex gap-2">
          <Button variant="secondary" size="sm" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" />Edit information</Button>
          <Button variant="secondary" size="sm" onClick={() => rerun.mutate()} loading={rerun.isPending}><RefreshCw className="h-4 w-4" />Re-analyze</Button>
        </div>
      </div>

      {a.warnings.length > 0 && (
        <div className="rounded-xl border border-warning/40 bg-warning/10 p-4" role="note">
          <p className="flex items-center gap-2 text-sm font-medium"><Info className="h-4 w-4" />Notes about this analysis</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted">{a.warnings.map((w, i) => <li key={i}>{w.replace(/^[A-Z_]+: /, "")}</li>)}</ul>
        </div>
      )}

      <div className="grid gap-5 @4xl:grid-cols-[1fr_360px]">
        <div className="space-y-5">
          <Section title="Business overview">
            <dl className="grid gap-4 @xl:grid-cols-2">
              <Field label="Business name" value={r.businessName} source={src('businessName')} />
              <Field label="Category" value={r.businessCategory} source={src('businessCategory')} />
            </dl>
            <dl className="mt-4"><Field label="Description" value={r.businessDescription} source={src('businessDescription')} /></dl>
          </Section>

          <Section title="Brand identity">
            <dl className="grid gap-4 @xl:grid-cols-2">
              <Field label="Tone" value={r.brandTone} source={src('brandTone')} />
              <Field label="Visual style" value={r.visualStyle} source={src('visualStyle')} />
            </dl>
            <div className="mt-4">
              <div className="flex items-center gap-2"><p className="text-xs uppercase tracking-wide text-muted">Colours</p>{src('brandColors')}</div>
              {r.brandColors.length === 0 ? <p className="mt-1 text-sm italic text-muted">Not available</p> : (
                <ul className="mt-2 flex flex-wrap gap-2">
                  {r.brandColors.map((c) => (
                    <li key={c} className="flex items-center gap-2 rounded-lg border border-border px-2 py-1 text-xs">
                      <span className="h-4 w-4 rounded border border-border" style={{ background: c }} aria-hidden /> {c}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Section>

          <Section title="Services and products">
            <div className="grid gap-5 @xl:grid-cols-2">
              {([['Services', r.services, 'services'], ['Products', r.products, 'products']] as const).map(([label, items, key]) => (
                <div key={key}>
                  <div className="mb-2 flex items-center gap-2"><p className="text-xs uppercase tracking-wide text-muted">{label}</p>{src(key)}</div>
                  {items.length === 0 ? none : (
                    <ul className="space-y-2">{items.map((o, i) => <li key={i} className="text-sm"><span className="font-medium">{o.name}</span>{o.description && <span className="block text-xs text-muted">{o.description}</span>}</li>)}</ul>
                  )}
                </div>
              ))}
            </div>
          </Section>

          <Section title="Target audience" source={src('targetAudience')}>
            <p className={`text-sm ${r.targetAudience ? '' : 'italic text-muted'}`}>{r.targetAudience ?? 'Not available'}</p>
          </Section>

          <Section title="Website recommendations">
            <div className="flex items-center gap-2"><p className="text-xs uppercase tracking-wide text-muted">Recommended sections</p>{src('recommendedSections')}</div>
            {r.recommendedSections.length === 0 ? <div className="mt-2">{none}</div> : (
              <ul className="mt-2 flex flex-wrap gap-2">{r.recommendedSections.map((s) => <li key={s}><Badge tone="blue" className="capitalize">{s}</Badge></li>)}</ul>
            )}
            <div className="mt-4 flex items-center gap-2"><p className="text-xs uppercase tracking-wide text-muted">Requirements</p>{src('websiteRequirements')}</div>
            {r.websiteRequirements.length === 0 ? <div className="mt-2">{none}</div> : <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{r.websiteRequirements.map((x, i) => <li key={i}>{x}</li>)}</ul>}

            {a.workflow === 'website_redesign' && (
              <div className="mt-5">
                <p className="text-xs uppercase tracking-wide text-muted">Current website findings</p>
                {a.audit.length === 0 ? <p className="mt-2 text-sm italic text-muted">No audit findings were recorded.</p> : (
                  <ul className="mt-2 space-y-2">
                    {a.audit.map((f) => (
                      <li key={f.id} className="flex flex-wrap items-start gap-2 rounded-lg border border-border p-2.5 text-sm">
                        <Badge tone={f.severity === 'high' ? 'danger' : f.severity === 'medium' ? 'warning' : 'neutral'}>{f.severity}</Badge>
                        <span className="flex-1">{f.evidence}</span>
                        <Badge tone={f.basis === 'measured' ? 'success' : 'violet'} title={f.basis === 'measured' ? 'Measured directly from the page' : 'A heuristic judgement, not a measurement'}>{f.basis}</Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </Section>

          <Section title="Available assets">
            {a.assets.length === 0 ? <p className="text-sm italic text-muted">No images or logo were uploaded.</p> : (
              <ul className="grid grid-cols-2 gap-3 @xl:grid-cols-4">
                {a.assets.map((as) => (
                  <li key={as.id} className="overflow-hidden rounded-lg border border-border">
                    <AuthImage path={as.url} alt={as.name} className="aspect-square w-full object-cover" />
                    <p className="truncate px-2 py-1 text-xs text-muted" title={as.name}>{as.kind}: {as.name}</p>
                  </li>
                ))}
              </ul>
            )}
            {(r.extractedContent.headings.length > 0 || r.extractedContent.captions.length > 0 || r.extractedContent.callsToAction.length > 0) && (
              <div className="mt-4 grid gap-4 @xl:grid-cols-3">
                {([['Headings', r.extractedContent.headings], ['Captions', r.extractedContent.captions], ['Calls to action', r.extractedContent.callsToAction]] as const).map(([l, xs]) => xs.length > 0 && (
                  <div key={l}><p className="text-xs uppercase tracking-wide text-muted">{l}</p><ul className="mt-1 list-disc space-y-1 pl-4 text-xs">{xs.slice(0, 6).map((x, i) => <li key={i}>{x}</li>)}</ul></div>
                ))}
              </div>
            )}
          </Section>

          <Section title="Missing information" source={src('missingInformation')}>
            {r.missingInformation.length === 0 ? <p className="text-sm italic text-muted">Nothing flagged as missing.</p> : (
              <ul className="list-disc space-y-1 pl-5 text-sm">{r.missingInformation.map((m, i) => <li key={i}>{m}</li>)}</ul>
            )}
            <p className="mt-3 text-xs text-muted">Contact details, prices and addresses are never guessed — add them with “Edit information” if you have them.</p>
          </Section>
        </div>

        <div className="space-y-5">
          {a.score ? <ScoreCard analysisId={a.id} score={a.score} /> : <Card className="p-5 text-sm text-muted">No score was produced for this analysis.</Card>}
          <HistoryList analysis={a} history={history.data} />
          <Card className="p-5">
            {existing && <Button asChild className="mb-2 w-full"><Link to={`/generations/${existing.id}`}><Sparkles className="h-4 w-4" />Open website</Link></Button>}
            <Button variant={existing ? 'secondary' : 'primary'} className="w-full" onClick={() => generate.mutate()} loading={generate.isPending}><Sparkles className="h-4 w-4" />{existing ? 'Generate a new version' : 'Generate Website'}</Button>
            <p className="mt-2 text-center text-xs text-muted">Builds a website from the facts above. Nothing is invented: details that are not known stay out.</p>
          </Card>
        </div>
      </div>
      <EditAnalysisDialog analysis={a as Analysis} open={editing} onOpenChange={setEditing} />
    </div>
  )
}

function HistoryList({ analysis, history }: { analysis: Analysis; history?: Awaited<ReturnType<typeof analysesApi.history>> }) {
  if (!history || history.length < 2) return null
  return (
    <Card className="p-5">
      <h3 className="mb-3 text-base font-semibold">Analysis history</h3>
      <ul className="space-y-2">
        {history.map((h) => (
          <li key={h.id}>
            <Link to={`/analyses/${h.id}`} className={`flex items-center justify-between rounded-lg border px-3 py-2 text-sm hover:border-brand-blue/50 ${h.id === analysis.id ? 'border-brand-blue/60 bg-brand-blue/10' : 'border-border'}`}>
              <span>{formatDate(h.createdAt)}</span>
              <span className="flex items-center gap-2 text-xs text-muted">{h.status}{h.score && <b className="text-foreground">{h.score.total}</b>}{h.edited && <Badge tone="blue">edited</Badge>}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  )
}
