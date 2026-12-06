import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { FolderKanban, Plus, Search, SearchX } from 'lucide-react'
import { PageHeader } from '@/components/common/page-header'
import { EmptyState, ErrorState } from '@/components/common/states'
import { GenerationBadge, LIFECYCLE, LifecycleBadge, ModeBadge, PublishingBadge } from '@/components/common/status-badge'
import { Pagination } from '@/components/common/pagination'
import { Button } from '@/components/ui/button'
import { Input, Select } from '@/components/ui/form-controls'
import { Card, Skeleton } from '@/components/ui/misc'
import { ProjectCommands } from '@/features/projects/project-commands'
import { useDebounce } from '@/hooks/use-debounce'
import { projectsApi, type ProjectQuery } from '@/services/projects'
import { CATEGORIES } from '@/utils/constants'
import { daysUntil, formatDate, timeAgo } from '@/utils/format'
import type { GenerationMode, LifecycleStatus, ProjectSort, PublishingStatus } from '@/types'

const PAGE_SIZE = 10
const PUBLISHING: Record<PublishingStatus, string> = { not_published: 'Not published', live: 'Live', expired: 'Expired', unpublished: 'Unpublished' }
const SORTS: Record<ProjectSort, string> = { newest: 'Newest first', oldest: 'Oldest first', modified: 'Recently modified' }

/** Filters live in the URL, so a filtered list survives a refresh and can be shared or bookmarked. */
export default function ProjectsPage() {
  const [params, setParams] = useSearchParams()
  const latest = useRef(params)
  latest.current = params
  const [q, setQ] = useState(params.get('q') ?? '')
  const dq = useDebounce(q, 300)
  const category = params.get('category') ?? ''
  const mode = (params.get('mode') ?? '') as GenerationMode | ''
  const status = (params.get('status') ?? '') as LifecycleStatus | ''
  const publishing = (params.get('publishing') ?? '') as PublishingStatus | ''
  const sort = (params.get('sort') ?? 'newest') as ProjectSort
  const page = Math.max(1, Number(params.get('page') ?? 1) || 1)

  const set = (patch: Record<string, string | number | null>, keepPage = false) => {
    // Built from the latest value, not the last render's: two changes in quick succession must both apply.
    const next = new URLSearchParams(latest.current)
    for (const [k, v] of Object.entries(patch)) (v === null || v === '' ? next.delete(k) : next.set(k, String(v)))
    if (!keepPage) next.delete('page')
    latest.current = next
    setParams(next, { replace: true })
  }
  useEffect(() => { if ((params.get('q') ?? '') !== dq.trim()) set({ q: dq.trim() || null }) }, [dq]) // eslint-disable-line react-hooks/exhaustive-deps

  const query: ProjectQuery = { q: dq.trim() || undefined, category: category || undefined, mode: mode || undefined, status: status || undefined, publishing: publishing || undefined, sort, page, pageSize: PAGE_SIZE }
  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({ queryKey: ['projects', 'list', query], queryFn: () => projectsApi.query(query), placeholderData: keepPreviousData })
  const filtered = !!(dq.trim() || category || mode || status || publishing)
  const reset = () => { setQ(''); latest.current = new URLSearchParams(); setParams({}, { replace: true }) }

  // After deleting the last row of a page, step back one page.
  useEffect(() => { if (data && data.data.length === 0 && data.meta.total > 0 && page > 1) set({ page: page - 1 }, true) }, [data, page]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div>
      <PageHeader title="My Projects" description="Every website you've generated: reopen, continue, publish or duplicate." actions={<Button asChild><Link to="/tools"><Plus className="h-4 w-4" />New project</Link></Button>} />

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <div className="relative sm:col-span-2 lg:col-span-2">
          <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted" />
          <Input aria-label="Search by business name" className="pl-9" placeholder="Search by business name…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Select aria-label="Filter by category" value={category} onChange={(e) => set({ category: e.target.value })}>
          <option value="">All categories</option>{CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </Select>
        <Select aria-label="Filter by generation mode" value={mode} onChange={(e) => set({ mode: e.target.value })}>
          <option value="">All modes</option><option value="instagram">Instagram → Website</option><option value="website_redesign">Website redesign</option>
        </Select>
        <Select aria-label="Filter by project status" value={status} onChange={(e) => set({ status: e.target.value })}>
          <option value="">All statuses</option>{(Object.keys(LIFECYCLE) as LifecycleStatus[]).map((s) => <option key={s} value={s}>{LIFECYCLE[s].label}</option>)}
        </Select>
        <Select aria-label="Filter by publishing status" value={publishing} onChange={(e) => set({ publishing: e.target.value })}>
          <option value="">All publishing</option>{(Object.keys(PUBLISHING) as PublishingStatus[]).map((s) => <option key={s} value={s}>{PUBLISHING[s]}</option>)}
        </Select>
      </div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted" aria-live="polite">{data ? `${data.meta.total} project${data.meta.total === 1 ? '' : 's'}` : ' '}</p>
        <div className="flex items-center gap-2">
          {filtered && <Button variant="ghost" size="sm" onClick={reset}>Clear filters</Button>}
          <Select aria-label="Sort projects" className="w-44" value={sort} onChange={(e) => set({ sort: e.target.value === 'newest' ? null : e.target.value })}>
            {(Object.keys(SORTS) as ProjectSort[]).map((s) => <option key={s} value={s}>{SORTS[s]}</option>)}
          </Select>
        </div>
      </div>

      {isError ? <ErrorState message={(error as Error).message} onRetry={() => refetch()} /> : isLoading ? (
        <Card className="divide-y divide-border">{Array.from({ length: 5 }).map((_, i) => <div key={i} className="p-4"><Skeleton className="h-10" /></div>)}</Card>
      ) : data && data.meta.total === 0 ? (
        filtered
          ? <EmptyState icon={SearchX} title="No matching projects" description="Try a different search or clear the filters." action={<Button variant="secondary" onClick={reset}>Clear filters</Button>} />
          : <EmptyState icon={FolderKanban} title="No projects yet" description="Create your first website with one of the AI tools." action={<Button asChild><Link to="/tools">Browse AI tools</Link></Button>} />
      ) : data && (
        <div className={isFetching ? 'opacity-70 transition-opacity' : 'transition-opacity'}>
          <Card className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-sm">
              <thead><tr className="border-b border-border text-left text-xs text-muted">
                {['Project', 'Business', 'Mode', 'Dates', 'Status', 'Generation', 'Publishing'].map((h) => <th key={h} className="px-3 py-3 font-medium">{h}</th>)}
                <th className="px-3 py-3 text-right font-medium">Actions</th>
              </tr></thead>
              <tbody className="divide-y divide-border">
                {data.data.map((p) => (
                  <tr key={p.id} className="hover:bg-surface-2/50">
                    <td className="px-3 py-3 font-medium"><Link to={`/projects/${p.id}`} className="hover:text-brand-cyan">{p.name}</Link>{p.duplicatedFromId && <span className="ml-2 text-xs font-normal text-muted">copy</span>}</td>
                    <td className="px-3 py-3"><div>{p.businessName}</div><div className="text-xs text-muted">{p.category ?? 'No category'}</div></td>
                    <td className="px-3 py-3"><ModeBadge mode={p.generationMode} short /></td>
                    <td className="whitespace-nowrap px-3 py-3 text-xs text-muted" title={`Last modified ${new Date(p.lastModifiedAt).toLocaleString()}`}><div>Created {formatDate(p.createdAt)}</div><div>Modified {timeAgo(p.lastModifiedAt)}</div></td>
                    <td className="px-3 py-3"><LifecycleBadge status={p.status} /></td>
                    <td className="px-3 py-3"><GenerationBadge status={p.generationStatus} /></td>
                    <td className="px-3 py-3">
                      <PublishingBadge status={p.publishingStatus} />
                      {p.publishingStatus === 'live' && p.demo && <div className="mt-1 text-xs text-muted">{Math.max(0, daysUntil(p.demo.expiresAt))}d left</div>}
                    </td>
                    <td className="px-3 py-3"><ProjectCommands project={p} layout="menu" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <Pagination page={data.meta.page} pageSize={data.meta.pageSize} total={data.meta.total} onPage={(n) => set({ page: n }, true)} />
        </div>
      )}
    </div>
  )
}
