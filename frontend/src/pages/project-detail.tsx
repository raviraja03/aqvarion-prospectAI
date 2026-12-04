import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ArrowLeft, Pencil, Trash2 } from 'lucide-react'
import { PageHeader } from '@/components/common/page-header'
import { ErrorState } from '@/components/common/states'
import { ProjectStatusBadge, TypeBadge } from '@/components/common/status-badge'
import { ConfirmDialog } from '@/components/common/confirm-dialog'
import { Button } from '@/components/ui/button'
import { Card, Skeleton } from '@/components/ui/misc'
import { AnalysisView } from '@/features/analysis/analysis-view'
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
  const qc = useQueryClient()
  const start = useMutation({
    mutationFn: () => projectsApi.reanalyze(id),
    onSuccess: () => { toast.success('Analysis started'); qc.invalidateQueries({ queryKey: ['project', id] }); qc.invalidateQueries({ queryKey: ['projects'] }) },
    onError: (e: Error) => toast.error('Could not start analysis', { description: e.message }),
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
      {p.analysisId ? <AnalysisView analysisId={p.analysisId} /> : (
        <Card className="p-5">
          <p className="text-sm text-muted">This prospect has not been analyzed yet.</p>
          <Button className="mt-3" onClick={() => start.mutate()} loading={start.isPending}>Start analysis</Button>
        </Card>
      )}
      <EditProjectDialog project={editing ? p : null} onClose={() => setEditing(false)} />
      <ConfirmDialog open={deleting} onOpenChange={setDeleting} danger title="Delete this project?" description={`"${p.name}" will be permanently removed.`} confirmLabel="Delete project" loading={del.isPending} onConfirm={() => del.mutate(p.id)} />
    </div>
  )
}
