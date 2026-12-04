import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Copy, ExternalLink, EyeOff, Rocket } from 'lucide-react'
import { PageHeader } from '@/components/common/page-header'
import { EmptyState, ErrorState } from '@/components/common/states'
import { DemoStatusBadge } from '@/components/common/status-badge'
import { ConfirmDialog } from '@/components/common/confirm-dialog'
import { Button } from '@/components/ui/button'
import { Card, Skeleton } from '@/components/ui/misc'
import { demosApi, demoUrl } from '@/services/demos'
import { daysUntil, formatDate } from '@/utils/format'
import type { PublishedDemo } from '@/types'

function expiryText(d: PublishedDemo) {
  const n = daysUntil(d.expiresAt)
  if (d.status === 'active') return n <= 0 ? 'Expires today' : `${formatDate(d.expiresAt)} (${n}d left)`
  return formatDate(d.expiresAt)
}

export default function DemosPage() {
  const qc = useQueryClient()
  const [target, setTarget] = useState<PublishedDemo | null>(null)
  const { data, isLoading, isError, error, refetch } = useQuery({ queryKey: ['demos'], queryFn: demosApi.list })
  const unpublish = useMutation({
    mutationFn: (id: string) => demosApi.unpublish(id),
    onSuccess: () => {
      toast.success('Demo unpublished')
      setTarget(null)
      qc.invalidateQueries({ queryKey: ['demos'] })
      qc.invalidateQueries({ queryKey: ['overview'] })
      qc.invalidateQueries({ queryKey: ['activity'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const copy = async (d: PublishedDemo) => {
    try { await navigator.clipboard.writeText(demoUrl(d.slug)); toast.success('Link copied to clipboard') }
    catch { toast.error('Could not copy — copy the link manually') }
  }

  return (
    <div>
      <PageHeader title="Published Demos" description="Manage the demo links you share with prospects." />
      {isError ? <ErrorState message={(error as Error).message} onRetry={() => refetch()} /> : isLoading ? (
        <Card className="divide-y divide-border">{[0, 1, 2].map((i) => <div key={i} className="p-4"><Skeleton className="h-12" /></div>)}</Card>
      ) : data?.length === 0 ? (
        <EmptyState icon={Rocket} title="No published demos" description="Approved websites you publish will show up here." />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm">
            <thead><tr className="border-b border-border text-left text-xs text-muted">
              <th className="px-4 py-3 font-medium">Business</th><th className="px-4 py-3 font-medium">Demo URL</th><th className="px-4 py-3 font-medium">Status</th><th className="px-4 py-3 font-medium">Created</th><th className="px-4 py-3 font-medium">Expires</th><th className="px-4 py-3 text-right font-medium">Actions</th>
            </tr></thead>
            <tbody className="divide-y divide-border">
              {data?.map((d) => (
                <tr key={d.id} className="hover:bg-surface-2/50">
                  <td className="px-4 py-3 font-medium">{d.businessName}</td>
                  <td className="max-w-56 truncate px-4 py-3 font-mono text-xs text-muted">{demoUrl(d.slug)}</td>
                  <td className="px-4 py-3"><DemoStatusBadge status={d.status} /></td>
                  <td className="px-4 py-3 text-muted">{formatDate(d.createdAt)}</td>
                  <td className="px-4 py-3 text-muted">{expiryText(d)}</td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-1">
                      <Button variant="ghost" size="sm" onClick={() => copy(d)}><Copy className="h-4 w-4" />Copy</Button>
                      <Button asChild variant="ghost" size="sm"><a href={demoUrl(d.slug)} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-4 w-4" />Open</a></Button>
                      <Button variant="ghost" size="sm" disabled={d.status !== 'active'} onClick={() => setTarget(d)}><EyeOff className="h-4 w-4" />Unpublish</Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      <ConfirmDialog open={!!target} onOpenChange={(o) => !o && setTarget(null)} danger title="Unpublish this demo?"
        description={`The link for ${target?.businessName} will stop working immediately.`} confirmLabel="Unpublish"
        loading={unpublish.isPending} onConfirm={() => target && unpublish.mutate(target.id)} />
    </div>
  )
}
