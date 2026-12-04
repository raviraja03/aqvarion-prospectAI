import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Activity, ArrowRight, FolderKanban, Globe2, Plus, Rocket, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, Skeleton } from '@/components/ui/misc'
import { EmptyState, ErrorState } from '@/components/common/states'
import { ProjectStatusBadge, TypeBadge } from '@/components/common/status-badge'
import { ToolCard } from '@/components/common/tool-card'
import { TOOLS } from '@/features/tools/tool-config'
import { overviewApi } from '@/services/overview'
import { useAuth } from '@/hooks/use-auth'
import { timeAgo } from '@/utils/format'

export default function OverviewPage() {
  const { user } = useAuth()
  const stats = useQuery({ queryKey: ['overview', 'stats'], queryFn: overviewApi.stats })
  const recent = useQuery({ queryKey: ['projects', 'recent'], queryFn: overviewApi.recentProjects })
  const activity = useQuery({ queryKey: ['activity', 'overview'], queryFn: () => overviewApi.activity(6) })

  const tiles = [
    { label: 'Total prospects', value: stats.data?.totalProspects, icon: Users, tone: 'text-brand-cyan bg-brand-cyan/15' },
    { label: 'Generated websites', value: stats.data?.totalGenerated, icon: Globe2, tone: 'text-brand-blue bg-brand-blue/15' },
    { label: 'Active projects', value: stats.data?.activeProjects, icon: FolderKanban, tone: 'text-brand-violet bg-brand-violet/15' },
    { label: 'Published demos', value: stats.data?.publishedDemos, icon: Rocket, tone: 'text-success bg-success/15' },
  ]

  return (
    <div className="space-y-8">
      <section className="relative overflow-hidden rounded-3xl border border-border bg-navy-900 p-6 text-white sm:p-8">
        <div className="pointer-events-none absolute -right-20 -top-20 h-72 w-72 rounded-full bg-brand-violet/30 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 left-1/3 h-64 w-64 rounded-full bg-brand-cyan/20 blur-3xl" />
        <div className="relative flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-sm text-brand-cyan">Welcome back, {user?.name.split(' ')[0]}</p>
            <h1 className="mt-1 text-3xl font-bold sm:text-4xl">What will you <span className="text-brand-gradient">build</span> today?</h1>
            <p className="mt-2 max-w-xl text-sm text-white/70">Discover businesses, generate a tailored website demo, and win new clients — all from one AI workspace.</p>
          </div>
          <Button asChild size="lg"><Link to="/tools"><Plus className="h-4 w-4" />Generate new website</Link></Button>
        </div>
      </section>

      <section aria-label="Statistics" className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {tiles.map((t) => (
          <Card key={t.label} className="p-4 sm:p-5">
            <div className={`grid h-9 w-9 place-items-center rounded-xl ${t.tone}`}><t.icon className="h-[18px] w-[18px]" /></div>
            {stats.isLoading ? <Skeleton className="mt-3 h-8 w-16" /> : <p className="mt-3 font-display text-3xl font-bold">{t.value ?? '—'}</p>}
            <p className="text-sm text-muted">{t.label}</p>
          </Card>
        ))}
      </section>
      {stats.isError && <ErrorState message="Statistics could not be loaded." onRetry={() => stats.refetch()} />}

      <section>
        <h2 className="mb-3 text-lg font-semibold">Quick-start AI tools</h2>
        <div className="grid gap-4 md:grid-cols-2">
          {Object.values(TOOLS).map((t) => <ToolCard key={t.type} to={t.route} icon={t.icon} name={t.name} description={t.description} status={t.status} accent={t.accent} compact />)}
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-3">
        <section className="lg:col-span-2">
          <div className="mb-3 flex items-center justify-between"><h2 className="text-lg font-semibold">Recent projects</h2><Link to="/projects" className="flex items-center gap-1 text-sm text-brand-cyan hover:underline">View all <ArrowRight className="h-3.5 w-3.5" /></Link></div>
          <Card className="divide-y divide-border">
            {recent.isLoading && Array.from({ length: 4 }).map((_, i) => <div key={i} className="p-4"><Skeleton className="h-10" /></div>)}
            {recent.isError && <div className="p-4"><ErrorState onRetry={() => recent.refetch()} /></div>}
            {recent.data?.length === 0 && <div className="p-4"><EmptyState icon={FolderKanban} title="No projects yet" description="Start an AI tool to create your first project." /></div>}
            {recent.data?.map((p) => (
              <Link key={p.id} to={`/projects/${p.id}`} className="flex flex-wrap items-center justify-between gap-3 p-4 transition hover:bg-surface-2/60">
                <div className="min-w-0"><p className="truncate font-medium">{p.name}</p><p className="text-xs text-muted">{p.businessName} · {timeAgo(p.createdAt)}</p></div>
                <div className="flex items-center gap-2"><TypeBadge type={p.type} /><ProjectStatusBadge status={p.status} /></div>
              </Link>
            ))}
          </Card>
        </section>
        <section>
          <h2 className="mb-3 flex items-center gap-2 text-lg font-semibold"><Activity className="h-4 w-4 text-brand-cyan" />Recent activity</h2>
          <Card className="p-4">
            {activity.isLoading && <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-9" />)}</div>}
            {activity.isError && <ErrorState onRetry={() => activity.refetch()} />}
            <ol className="relative space-y-4 border-l border-border pl-4">
              {activity.data?.map((a) => (
                <li key={a.id} className="relative text-sm"><span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full bg-brand-gradient" />{a.message}<span className="block text-xs text-muted">{timeAgo(a.at)}</span></li>
              ))}
            </ol>
          </Card>
        </section>
      </div>
    </div>
  )
}
