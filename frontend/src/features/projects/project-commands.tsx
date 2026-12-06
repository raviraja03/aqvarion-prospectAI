import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Copy, Eye, FolderOpen, MoreHorizontal, Pencil, PlayCircle, RefreshCw, Rocket, Trash2 } from 'lucide-react'
import { ConfirmDialog } from '@/components/common/confirm-dialog'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown'
import { PublishDialog } from '@/features/generation/publish-dialog'
import { EditProjectDialog, useDeleteProject } from '@/features/projects/project-actions'
import { generationsApi } from '@/services/generations'
import { projectsApi } from '@/services/projects'
import type { ProjectSummary } from '@/types'

/** Where "Continue" takes you: the next step this project is waiting on. */
export function continueTarget(p: ProjectSummary): { to: string; label: string } {
  switch (p.status) {
    case 'draft': case 'analysis_failed': return { to: `/projects/${p.id}`, label: 'Start analysis' }
    case 'analyzing': return { to: `/analyses/${p.analysisId}`, label: 'Watch analysis' }
    case 'analyzed': return p.analysisId ? { to: `/analyses/${p.analysisId}`, label: 'Generate website' } : { to: `/projects/${p.id}`, label: 'Continue' }
    case 'generation_failed': return p.analysisId ? { to: `/analyses/${p.analysisId}`, label: 'Retry generation' } : { to: `/projects/${p.id}`, label: 'Continue' }
    case 'generating': return { to: `/generations/${p.generationId}`, label: 'Watch generation' }
    case 'in_review': return { to: `/generations/${p.generationId}`, label: 'Review website' }
    case 'rejected': return { to: `/generations/${p.generationId}`, label: 'Regenerate' }
    case 'approved': return { to: `/generations/${p.generationId}`, label: 'Publish' }
    default: return { to: `/generations/${p.generationId}`, label: 'Open website' }
  }
}

/**
 * Every project action in one place, used by the list (menu) and the project page (bar). The server re-checks
 * permissions and state for each one; the flags in `project.can` only decide what is offered.
 */
export function ProjectCommands({ project: p, layout, onDeleted }: { project: ProjectSummary; layout: 'menu' | 'bar'; onDeleted?: () => void }) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [regenerating, setRegenerating] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const refresh = () => { qc.invalidateQueries({ queryKey: ['projects'] }); qc.invalidateQueries({ queryKey: ['project'] }); qc.invalidateQueries({ queryKey: ['overview'] }) }

  const del = useDeleteProject(() => { setDeleting(false); qc.removeQueries({ queryKey: ['project', 'details', p.id] }); refresh(); onDeleted?.() })
  const dup = useMutation({
    mutationFn: () => projectsApi.duplicate(p.id),
    onSuccess: (copy) => { toast.success('Project duplicated', { description: 'Its analysis was copied, so you can generate a website right away.' }); refresh(); navigate(`/projects/${copy.id}`) },
    onError: (e: Error) => toast.error('Could not duplicate', { description: e.message }),
  })
  const regen = useMutation({
    mutationFn: () => generationsApi.regenerate(p.generationId!),
    onSuccess: () => { setRegenerating(false); toast.success('Generating a fresh website', { description: 'The earlier versions stay in the history.' }); refresh(); navigate(`/generations/${p.generationId}`) },
    onError: (e: Error) => toast.error('Could not regenerate', { description: e.message }),
  })

  const next = continueTarget(p)
  const dialogs = (
    <>
      <EditProjectDialog project={editing ? p : null} onClose={() => setEditing(false)} />
      <ConfirmDialog open={deleting} onOpenChange={setDeleting} danger title="Delete this project?"
        description={`"${p.name}" will be removed${p.demo ? ' and its published demo will go offline' : ''}. This can't be undone.`}
        confirmLabel="Delete project" loading={del.isPending} onConfirm={() => del.mutate(p.id)} />
      <ConfirmDialog open={regenerating} onOpenChange={setRegenerating} title="Regenerate the website?"
        description="A new version is generated from the saved analysis. Earlier versions are kept, and a published demo stays unchanged until you publish again."
        confirmLabel="Regenerate" loading={regen.isPending} onConfirm={() => regen.mutate()} />
      {p.generationId && <PublishDialog generationId={p.generationId} open={publishing} onOpenChange={(o) => { setPublishing(o); if (!o) refresh() }} />}
    </>
  )

  if (layout === 'bar') {
    return (
      <>
        <div className="flex flex-wrap gap-2">
          <Button asChild><Link to={next.to}><PlayCircle className="h-4 w-4" />{next.label}</Link></Button>
          {p.can.preview && <Button asChild variant="secondary"><Link to={`/generations/${p.generationId}`}><Eye className="h-4 w-4" />Preview</Link></Button>}
          {p.can.regenerate && <Button variant="secondary" onClick={() => setRegenerating(true)}><RefreshCw className="h-4 w-4" />Regenerate</Button>}
          {p.can.publish && <Button variant="secondary" onClick={() => setPublishing(true)}><Rocket className="h-4 w-4" />Publish</Button>}
          <Button variant="secondary" onClick={() => dup.mutate()} loading={dup.isPending}><Copy className="h-4 w-4" />Duplicate</Button>
          <Button variant="secondary" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" />Rename</Button>
          <Button variant="danger" onClick={() => setDeleting(true)}><Trash2 className="h-4 w-4" />Delete</Button>
        </div>
        {dialogs}
      </>
    )
  }
  return (
    <>
      <div className="flex justify-end gap-1">
        <Button asChild variant="ghost" size="sm"><Link to={next.to}><PlayCircle className="h-4 w-4" />Continue</Link></Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label={`More actions for ${p.name}`}><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem asChild><Link to={`/projects/${p.id}`}><FolderOpen className="h-4 w-4" />Open project</Link></DropdownMenuItem>
            {p.can.preview && <DropdownMenuItem asChild><Link to={`/generations/${p.generationId}`}><Eye className="h-4 w-4" />Preview</Link></DropdownMenuItem>}
            {p.can.regenerate && <DropdownMenuItem onSelect={() => setRegenerating(true)}><RefreshCw className="h-4 w-4" />Regenerate website</DropdownMenuItem>}
            {p.can.publish && <DropdownMenuItem onSelect={() => setPublishing(true)}><Rocket className="h-4 w-4" />Publish</DropdownMenuItem>}
            <DropdownMenuItem onSelect={() => dup.mutate()}><Copy className="h-4 w-4" />Duplicate</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setEditing(true)}><Pencil className="h-4 w-4" />Rename / edit details</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem danger onSelect={() => setDeleting(true)}><Trash2 className="h-4 w-4" />Delete</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {dialogs}
    </>
  )
}
