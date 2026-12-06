import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ArrowLeft, CheckCircle2, Copy, ExternalLink, XCircle } from 'lucide-react'
import { PageHeader } from '@/components/common/page-header'
import { ErrorState } from '@/components/common/states'
import { GenerationBadge, LifecycleBadge, ModeBadge, PublishingBadge } from '@/components/common/status-badge'
import { Badge, Card, Skeleton } from '@/components/ui/misc'
import { Button } from '@/components/ui/button'
import { AnalysisView } from '@/features/analysis/analysis-view'
import { ProjectCommands } from '@/features/projects/project-commands'
import { copyDemoLink } from '@/services/demos'
import { projectsApi } from '@/services/projects'
import { cn } from '@/lib/utils'
import { daysUntil, formatDate, timeAgo } from '@/utils/format'
import type { ProjectDetails } from '@/types'

const TABS = [['overview', 'Overview'], ['analysis', 'Business analysis'], ['website', 'Website configuration'], ['history', 'Generation history'], ['activity', 'Activity']] as const
type Tab = (typeof TABS)[number][0]
const SOURCE: Record<string, string> = {
  generate: 'Generated', regenerate_website: 'Regenerated website', regenerate_copy: 'Regenerated copy', regenerate_hero: 'Regenerated hero',
  regenerate_section: 'Regenerated section', regenerate_theme: 'Regenerated theme', edit: 'Edited', restore: 'Restored',
}
const HEX = /^#[0-9a-f]{3,8}$/i

const Fact = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div><dt className="text-xs text-muted">{label}</dt><dd className="mt-0.5 text-sm font-medium">{children ?? '—'}</dd></div>
)

export default function ProjectDetailPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const [tab, setTab] = useState<Tab>('overview')
  const { data: d, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['project', 'details', id], queryFn: () => projectsApi.details(id),
    refetchInterval: (q) => (q.state.data && ['analyzing', 'generating'].includes(q.state.data.project.status) ? 1500 : false), retry: false,
  })

  if (isLoading) return <div className="space-y-4"><Skeleton className="h-10 w-1/3" /><Skeleton className="h-64" /></div>
  if (isError || !d) return <ErrorState message={(error as Error)?.message ?? 'Project not found'} onRetry={() => refetch()} />
  const p = d.project

  return (
    <div>
      <Button asChild variant="ghost" size="sm" className="mb-3 -ml-2"><Link to="/projects"><ArrowLeft className="h-4 w-4" />Back to projects</Link></Button>
      <PageHeader title={p.name} description={`${p.businessName} · created ${formatDate(p.createdAt)} · modified ${timeAgo(p.lastModifiedAt)}`} />
      <div className="mb-4 flex flex-wrap gap-2"><ModeBadge mode={p.generationMode} /><LifecycleBadge status={p.status} /><GenerationBadge status={p.generationStatus} /><PublishingBadge status={p.publishingStatus} /></div>
      <div className="mb-6"><ProjectCommands project={p} layout="bar" onDeleted={() => navigate('/projects', { replace: true })} /></div>

      <div role="tablist" aria-label="Project sections" className="mb-5 flex gap-1 overflow-x-auto border-b border-border">
        {TABS.map(([key, label]) => (
          <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
            className={cn('-mb-px cursor-pointer whitespace-nowrap border-b-2 px-3 py-2 text-sm transition', tab === key ? 'border-brand-cyan text-foreground' : 'border-transparent text-muted hover:text-foreground')}>{label}</button>
        ))}
      </div>

      {tab === 'overview' && <Overview d={d} />}
      {tab === 'analysis' && (d.latestAnalysis ? <AnalysisView analysisId={d.latestAnalysis.id} /> : <StartAnalysis id={p.id} />)}
      {tab === 'website' && <WebsiteConfig d={d} />}
      {tab === 'history' && <History d={d} />}
      {tab === 'activity' && <Activity d={d} />}
    </div>
  )
}

function StartAnalysis({ id }: { id: string }) {
  const qc = useQueryClient()
  const start = useMutation({
    mutationFn: () => projectsApi.reanalyze(id),
    onSuccess: () => { toast.success('Analysis started'); qc.invalidateQueries({ queryKey: ['project'] }); qc.invalidateQueries({ queryKey: ['projects'] }) },
    onError: (e: Error) => toast.error('Could not start analysis', { description: e.message }),
  })
  return (
    <Card className="p-5">
      <p className="text-sm text-muted">This project has not been analyzed yet.</p>
      <Button className="mt-3" onClick={() => start.mutate()} loading={start.isPending}>Start analysis</Button>
    </Card>
  )
}

function Overview({ d }: { d: ProjectDetails }) {
  const { project: p, prospect, demo, website } = d
  const live = demo?.effectiveStatus === 'active'
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="p-5">
        <h2 className="mb-4 text-sm font-semibold">Project</h2>
        <dl className="grid grid-cols-2 gap-4">
          <Fact label="Business">{p.businessName}</Fact>
          <Fact label="Category">{p.category}</Fact>
          <Fact label="Generation mode">{p.generationMode === 'instagram' ? 'Instagram → Website' : 'Website redesign'}</Fact>
          <Fact label="Lead score">{p.score ?? 'Not scored'}</Fact>
          <Fact label="Source">{(prospect.instagramUrl ?? prospect.websiteUrl) ? <a className="break-all text-brand-cyan hover:underline" href={(prospect.instagramUrl ?? prospect.websiteUrl)!} target="_blank" rel="noopener noreferrer">{prospect.instagramUrl ?? prospect.websiteUrl}</a> : null}</Fact>
          <Fact label="Images">{prospect.assets.length}</Fact>
          <Fact label="Website versions">{p.versionCount}</Fact>
          <Fact label="Current version">{p.currentVersionNumber ? `v${p.currentVersionNumber}` : 'None yet'}</Fact>
          <Fact label="Created">{formatDate(p.createdAt)}</Fact>
          <Fact label="Last modified">{new Date(p.lastModifiedAt).toLocaleString()}</Fact>
        </dl>
        {prospect.details.description && <p className="mt-4 border-t border-border pt-4 text-sm text-muted">{prospect.details.description}</p>}
      </Card>

      <Card className="p-5">
        <h2 className="mb-4 text-sm font-semibold">Published demo</h2>
        {!demo ? (
          <p className="text-sm text-muted">{p.can.publish ? 'This website is approved and ready to publish.' : 'Not published. Approve a generated website to publish it as a demo.'}</p>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center gap-2"><PublishingBadge status={p.publishingStatus} />{website && <span className="text-xs text-muted">version {demo.versionNumber} · published {formatDate(demo.publishedAt)}</span>}</div>
            <div>
              <div className="text-xs text-muted">Public URL</div>
              <a href={demo.url} target="_blank" rel="noopener noreferrer" className="break-all text-sm font-medium text-brand-cyan hover:underline">{demo.url}</a>
            </div>
            <dl className="grid grid-cols-2 gap-4">
              <Fact label="Expires">{formatDate(demo.expiresAt)}{live && <span className="ml-1 text-xs font-normal text-muted">({Math.max(0, daysUntil(demo.expiresAt))} days left)</span>}</Fact>
              <Fact label="Times published">{demo.publishCount}</Fact>
            </dl>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" onClick={async () => { if (await copyDemoLink(demo.url)) toast.success('Link copied'); else toast.error('Could not copy', { description: demo.url }) }}><Copy className="h-4 w-4" />Copy link</Button>
              {live && <Button asChild variant="secondary" size="sm"><a href={demo.url} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-4 w-4" />Open live demo</a></Button>}
              <Button asChild variant="ghost" size="sm"><Link to="/demos">Manage demos</Link></Button>
            </div>
          </div>
        )}
      </Card>
    </div>
  )
}

function WebsiteConfig({ d }: { d: ProjectDetails }) {
  const c = d.website?.config
  if (!d.website || !c) return <Card className="p-5 text-sm text-muted">No website has been generated yet.{d.project.can.generate && ' Open the analysis and choose Generate website.'}</Card>
  const palette = Object.entries(c.theme.palette).filter(([, v]) => typeof v === 'string' && HEX.test(v))
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">Showing version {d.project.currentVersionNumber}. Websites are generated, not hand-edited: to change one, regenerate it.</p>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="mb-4 text-sm font-semibold">Design</h2>
          <dl className="grid grid-cols-2 gap-4">
            <Fact label="Template">{c.templateId}</Fact><Fact label="Mode">{c.theme.mode}</Fact>
            <Fact label="Font pairing">{c.theme.fontPairing}</Fact><Fact label="Corner radius">{c.theme.radius}</Fact>
            <Fact label="Density">{c.theme.density}</Fact><Fact label="Card style">{c.theme.cardStyle}</Fact>
          </dl>
          <div className="mt-4 flex flex-wrap gap-2" aria-label="Colour palette">
            {palette.map(([k, v]) => <div key={k} className="flex items-center gap-1.5 text-xs text-muted"><span className="h-5 w-5 rounded-md border border-border" style={{ background: v as string }} />{k}</div>)}
          </div>
        </Card>
        <Card className="p-5">
          <h2 className="mb-4 text-sm font-semibold">Business and SEO</h2>
          <dl className="grid grid-cols-1 gap-4">
            <Fact label="Name">{c.business.name}</Fact><Fact label="Tagline">{c.business.tagline}</Fact>
            <Fact label="Page title">{c.seo.title}</Fact><Fact label="Description">{c.seo.description}</Fact>
          </dl>
        </Card>
      </div>
      <Card className="p-5">
        <h2 className="mb-3 text-sm font-semibold">Sections ({c.sections.length})</h2>
        <div className="flex flex-wrap gap-2">{c.sections.map((s) => <Badge key={s.type} tone={s.visible ? 'cyan' : 'neutral'}>{s.type}{!s.visible && ' (hidden)'}</Badge>)}</div>
      </Card>
      <details className="rounded-2xl border border-border bg-surface p-5">
        <summary className="cursor-pointer text-sm font-semibold">Full configuration (JSON)</summary>
        <pre className="mt-3 max-h-96 overflow-auto rounded-lg bg-surface-2 p-3 text-xs">{JSON.stringify(c, null, 2)}</pre>
      </details>
    </div>
  )
}

function History({ d }: { d: ProjectDetails }) {
  return (
    <div className="space-y-6">
      <section>
        <h2 className="mb-2 text-sm font-semibold">Website versions</h2>
        {!d.website ? <Card className="p-5 text-sm text-muted">No website versions yet.</Card> : (
          <Card className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead><tr className="border-b border-border text-left text-xs text-muted"><th className="px-4 py-3 font-medium">Version</th><th className="px-4 py-3 font-medium">How</th><th className="px-4 py-3 font-medium">Created</th><th className="px-4 py-3 font-medium">Review</th><th className="px-4 py-3 font-medium">State</th></tr></thead>
              <tbody className="divide-y divide-border">
                {d.website.versions.map((v) => (
                  <tr key={v.id}>
                    <td className="px-4 py-3 font-medium">v{v.number}</td>
                    <td className="px-4 py-3 text-muted">{SOURCE[v.source] ?? v.source}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-muted">{formatDate(v.createdAt)} · {timeAgo(v.createdAt)}</td>
                    <td className="px-4 py-3">{v.status === 'failed' ? <Badge tone="danger">Failed</Badge> : v.status === 'generating' ? <Badge tone="blue">Generating</Badge> : <Badge tone={v.approval === 'approved' ? 'success' : v.approval === 'rejected' ? 'danger' : 'neutral'}>{v.approval === 'pending' ? 'Awaiting review' : v.approval}</Badge>}</td>
                    <td className="px-4 py-3"><div className="flex flex-wrap gap-1">{v.isCurrent && <Badge tone="cyan">Current</Badge>}{v.isPublished && <Badge tone="violet">Published</Badge>}</div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
        {d.website && <Button asChild variant="ghost" size="sm" className="mt-2"><Link to={`/generations/${d.website.id}`}>Open the review page</Link></Button>}
      </section>
      <section>
        <h2 className="mb-2 text-sm font-semibold">Analysis runs</h2>
        {d.analyses.length === 0 ? <Card className="p-5 text-sm text-muted">No analyses yet.</Card> : (
          <Card className="divide-y divide-border">
            {d.analyses.map((a) => (
              <div key={a.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                {a.status === 'completed' ? <CheckCircle2 className="h-4 w-4 text-success" /> : a.status === 'failed' ? <XCircle className="h-4 w-4 text-danger" /> : <span className="h-2 w-2 animate-pulse rounded-full bg-brand-blue" />}
                <span className="font-medium capitalize">{a.status}</span>
                <span className="text-muted">{formatDate(a.createdAt)}{a.confidence !== null && ` · confidence ${Math.round(a.confidence * 100)}%`}</span>
                {a.error && <span className="text-danger">{a.error.message}</span>}
                <Link className="ml-auto text-brand-cyan hover:underline" to={`/analyses/${a.id}`}>Open</Link>
              </div>
            ))}
          </Card>
        )}
      </section>
    </div>
  )
}

function Activity({ d }: { d: ProjectDetails }) {
  if (d.activity.length === 0) return <Card className="p-5 text-sm text-muted">No activity recorded yet.</Card>
  return (
    <Card className="p-5">
      <ol className="space-y-4">
        {d.activity.map((a) => (
          <li key={a.id} className="flex gap-3">
            <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-brand-cyan" />
            <div className="min-w-0">
              <p className="text-sm">{a.message}</p>
              <p className="text-xs text-muted" title={new Date(a.at).toLocaleString()}>{timeAgo(a.at)}{a.by ? ` · ${a.by}` : ' · automatic'}</p>
            </div>
          </li>
        ))}
      </ol>
    </Card>
  )
}
