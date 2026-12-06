import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, ExternalLink, XCircle } from 'lucide-react'
import { ErrorState } from '@/components/common/states'
import { Badge, Card, Skeleton } from '@/components/ui/misc'
import { generationsApi } from '@/services/generations'
import type { OriginalSite } from '@/types'

const SEVERITY = { high: 'danger', medium: 'warning', low: 'neutral' } as const
const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div><dt className="text-xs text-muted">{label}</dt><dd className="mt-0.5 break-words text-sm">{children}</dd></div>
)
const Check = ({ ok, children }: { ok: boolean; children: React.ReactNode }) => (
  <li className="flex items-center gap-2 text-sm">{ok ? <CheckCircle2 className="h-4 w-4 text-success" aria-label="yes" /> : <XCircle className="h-4 w-4 text-danger" aria-label="no" />}{children}</li>
)

/**
 * The original website as it was when it was analysed: the facts extracted from it and the measured problems. It is a
 * summary of the saved analysis, not a live copy of the page, so it never loads or runs anything from the original site.
 */
export function OriginalPanel({ generationId }: { generationId: string }) {
  const { data, isLoading, isError, error, refetch } = useQuery({ queryKey: ['generation-original', generationId], queryFn: () => generationsApi.original(generationId), staleTime: 60_000, retry: false })
  if (isLoading) return <Card className="space-y-3 p-5"><Skeleton className="h-6 w-1/2" /><Skeleton className="h-40" /></Card>
  if (isError || !data) return <ErrorState message={(error as Error)?.message ?? 'Could not load the original website'} onRetry={() => refetch()} />
  return <OriginalView data={data} />
}

export function OriginalView({ data }: { data: OriginalSite }) {
  if (!data.available) return <Card className="p-5 text-sm text-muted" data-testid="original-unavailable"><AlertTriangle className="mb-2 h-5 w-5 text-warning" />{data.reason}</Card>
  const f = data.facts
  return (
    <Card className="max-h-[78vh] space-y-5 overflow-y-auto p-5" data-testid="original-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h3 className="text-sm font-semibold">Original website</h3><p className="text-xs text-muted">As analysed{data.analysedAt ? ` on ${new Date(data.analysedAt).toLocaleDateString()}` : ''}</p></div>
        <a href={data.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-brand-cyan hover:underline">{new URL(data.url).host}<ExternalLink className="h-3 w-3" /></a>
      </div>
      <dl className="grid gap-3">
        <Row label="Page title">{data.title ?? <span className="text-muted">None found</span>}</Row>
        <Row label="Description">{data.description ?? <span className="text-muted">None found</span>}</Row>
        <Row label="Menu">{data.nav.length ? data.nav.join(' · ') : <span className="text-muted">None found</span>}</Row>
        <Row label="Calls to action">{data.ctas.length ? data.ctas.join(' · ') : <span className="text-muted">None found</span>}</Row>
        <Row label="Offerings found">{data.services.length ? data.services.join(' · ') : <span className="text-muted">None found</span>}</Row>
        <Row label="Images on the page">{data.imageCount}</Row>
        {data.colours.length > 0 && <Row label="Colours in its styles">{data.colours.join(' ')}</Row>}
      </dl>
      {data.headings.length > 0 && (
        <div><p className="mb-1 text-xs text-muted">Headings</p>
          <ul className="space-y-0.5 text-sm">{data.headings.map((h, i) => <li key={i} style={{ paddingLeft: (h.level - 1) * 12 }} className={h.level === 1 ? 'font-medium' : 'text-muted'}>{h.text}</li>)}</ul></div>
      )}
      <div><p className="mb-1.5 text-xs text-muted">Measured on the original</p>
        <ul className="grid gap-1.5 sm:grid-cols-2">
          <Check ok={f.https}>Served over HTTPS</Check><Check ok={f.viewportMeta}>Mobile viewport set</Check>
          <Check ok={f.favicon}>Has a favicon</Check><Check ok={f.doctype}>Modern doctype</Check>
          <Check ok={f.legacyTags === 0}>{f.legacyTags ? `${f.legacyTags} legacy tags` : 'No legacy tags'}</Check><Check ok={f.mediaQueries > 0}>{f.mediaQueries ? `${f.mediaQueries} responsive rules` : 'No responsive rules'}</Check>
        </ul></div>
      <div><p className="mb-1.5 text-xs text-muted">Improvements identified</p>
        {data.findings.length === 0 ? <p className="text-sm text-muted">No problems were measured.</p> : (
          <ul className="space-y-2">{data.findings.map((x, i) => (
            <li key={i} className="rounded-lg border border-border p-2.5 text-sm"><div className="mb-0.5 flex items-center gap-2"><Badge tone={SEVERITY[x.severity]}>{x.severity}</Badge><span className="text-xs text-muted">{x.basis}</span></div>{x.evidence}</li>
          ))}</ul>)}
      </div>
    </Card>
  )
}
