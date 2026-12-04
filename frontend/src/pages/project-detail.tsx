import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, Pencil, Trash2 } from 'lucide-react'
import { PageHeader } from '@/components/common/page-header'
import { ErrorState } from '@/components/common/states'
import { ProjectStatusBadge, TypeBadge } from '@/components/common/status-badge'
import { ConfirmDialog } from '@/components/common/confirm-dialog'
import { Button } from '@/components/ui/button'
import { Card, Skeleton } from '@/components/ui/misc'
import { ProcessingPanel } from '@/features/projects/processing-panel'
import { ResultPanel } from '@/features/projects/result-panel'
import { EditProjectDialog, useDeleteProject } from '@/features/projects/project-actions'
import { projectsApi } from '@/services/projects'
import { formatDate } from '@/utils/format'

export default function ProjectDetailPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const { data: p, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['project', id], queryFn: () => projectsApi.get(id),
    refetchInterval: (q) => (q.state.data?.status === 'processing' ? 1000 : false), retry: false,
  })
  const del = useDeleteProject(() => navigate('/projects', { replace: true }))

  if (isLoading) return <div className="space-y-4"><Skeleton className="h-10 w-1/3" /><Skeleton className="h-64" /></div>
  if (isError || !p) return <ErrorState message={(error as Error)?.message ?? 'Project not found'} onRetry={() => refetch()} />

  return (
    <div>
      <Button asChild variant="ghost" size="sm" className="mb-3 -ml-2"><Link to="/projects"><ArrowLeft className="h-4 w-4" />Back to projects</Link></Button>
      <PageHeader title={p.name} description={`${p.businessName} · created ${formatDate(p.createdAt)}`}
        actions={<><Button variant="secondary" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" />Edit details</Button><Button variant="danger" onClick={() => setDeleting(true)}><Trash2 className="h-4 w-4" />Delete</Button></>} />
      <div className="mb-5 flex gap-2"><TypeBadge type={p.type} /><ProjectStatusBadge status={p.status} /></div>
      <Card className="p-5">
        {p.status === 'processing' && <ProcessingPanel startedAt={p.createdAt} now={Date.now()} />}
        {p.status === 'failed' && <ErrorState message="Generation failed. Please start a new task." />}
        {p.status !== 'processing' && p.status !== 'failed' && <ResultPanel project={p} />}
      </Card>
      <EditProjectDialog project={editing ? p : null} onClose={() => setEditing(false)} />
      <ConfirmDialog open={deleting} onOpenChange={setDeleting} danger title="Delete this project?" description={`"${p.name}" will be permanently removed.`} confirmLabel="Delete project" loading={del.isPending} onConfirm={() => del.mutate(p.id)} />
    </div>
  )
}
