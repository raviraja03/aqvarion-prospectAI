import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Eye, FolderKanban, MoreHorizontal, Pencil, Plus, Search, SearchX, Trash2 } from 'lucide-react'
import { PageHeader } from '@/components/common/page-header'
import { EmptyState, ErrorState } from '@/components/common/states'
import { ProjectStatusBadge, TypeBadge } from '@/components/common/status-badge'
import { ConfirmDialog } from '@/components/common/confirm-dialog'
import { Pagination } from '@/components/common/pagination'
import { Button } from '@/components/ui/button'
import { Input, Select } from '@/components/ui/form-controls'
import { Card, Skeleton } from '@/components/ui/misc'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown'
import { EditProjectDialog, useDeleteProject } from '@/features/projects/project-actions'
import { useDebounce } from '@/hooks/use-debounce'
import { projectsApi, type ProjectFilters } from '@/services/projects'
import { formatDate } from '@/utils/format'
import type { Project } from '@/types'

const PAGE_SIZE = 6

export default function ProjectsPage() {
  const [q, setQ] = useState('')
  const [type, setType] = useState<ProjectFilters['type']>('all')
  const [status, setStatus] = useState<ProjectFilters['status']>('all')
  const [page, setPage] = useState(1)
  const [editing, setEditing] = useState<Project | null>(null)
  const [deleting, setDeleting] = useState<Project | null>(null)
  const dq = useDebounce(q, 300)

  useEffect(() => { setPage(1) }, [dq, type, status])

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['projects', 'list', dq, type, status, page],
    queryFn: () => projectsApi.list({ q: dq, type, status, page, pageSize: PAGE_SIZE }),
    placeholderData: keepPreviousData,
  })
  const del = useDeleteProject(() => setDeleting(null))
  const filtered = dq !== '' || type !== 'all' || status !== 'all'
  const reset = () => { setQ(''); setType('all'); setStatus('all') }

  // If the last item on a page is deleted, step back a page.
  useEffect(() => { if (data && data.data.length === 0 && data.meta.total > 0 && page > 1) setPage(page - 1) }, [data, page])

  return (
    <div>
      <PageHeader title="My Projects" description="Everything you've generated, in one place." actions={<Button asChild><Link to="/tools"><Plus className="h-4 w-4" />New project</Link></Button>} />

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_200px_200px_auto]">
        <div className="relative sm:col-span-2 lg:col-span-1">
          <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted" />
          <Input aria-label="Search projects" className="pl-9" placeholder="Search by project, business or category…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Select aria-label="Filter by type" value={type} onChange={(e) => setType(e.target.value as ProjectFilters['type'])}>
          <option value="all">All types</option><option value="instagram">Instagram → Website</option><option value="redesign">Website redesign</option>
        </Select>
        <Select aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value as ProjectFilters['status'])}>
          <option value="all">All statuses</option><option value="processing">Processing</option><option value="ready">Ready for review</option><option value="approved">Approved</option><option value="rejected">Rejected</option><option value="published">Published</option><option value="failed">Failed</option>
        </Select>
        {filtered && <Button variant="ghost" onClick={reset}>Clear filters</Button>}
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
            <table className="w-full min-w-[760px] text-sm">
              <thead><tr className="border-b border-border text-left text-xs text-muted">
                <th className="px-4 py-3 font-medium">Project</th><th className="px-4 py-3 font-medium">Business</th><th className="px-4 py-3 font-medium">Type</th><th className="px-4 py-3 font-medium">Created</th><th className="px-4 py-3 font-medium">Status</th><th className="px-4 py-3 text-right font-medium">Actions</th>
              </tr></thead>
              <tbody className="divide-y divide-border">
                {data.data.map((p) => (
                  <tr key={p.id} className="hover:bg-surface-2/50">
                    <td className="px-4 py-3 font-medium"><Link to={`/projects/${p.id}`} className="hover:text-brand-cyan">{p.name}</Link></td>
                    <td className="px-4 py-3 text-muted">{p.businessName}</td>
                    <td className="px-4 py-3"><TypeBadge type={p.type} /></td>
                    <td className="px-4 py-3 text-muted">{formatDate(p.createdAt)}</td>
                    <td className="px-4 py-3"><ProjectStatusBadge status={p.status} /></td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1">
                        <Button asChild variant="ghost" size="sm"><Link to={`/projects/${p.id}`}><Eye className="h-4 w-4" />Preview</Link></Button>
                        <Button variant="ghost" size="sm" onClick={() => setEditing(p)}><Pencil className="h-4 w-4" />Edit</Button>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label={`More actions for ${p.name}`}><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
                          <DropdownMenuContent><DropdownMenuItem danger onSelect={() => setDeleting(p)}><Trash2 className="h-4 w-4" />Delete</DropdownMenuItem></DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <Pagination page={data.meta.page} pageSize={data.meta.pageSize} total={data.meta.total} onPage={setPage} />
        </div>
      )}

      <EditProjectDialog project={editing} onClose={() => setEditing(null)} />
      <ConfirmDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)} danger title="Delete this project?"
        description={`"${deleting?.name}" will be permanently removed. This can't be undone.`} confirmLabel="Delete project"
        loading={del.isPending} onConfirm={() => deleting && del.mutate(deleting.id)} />
    </div>
  )
}
