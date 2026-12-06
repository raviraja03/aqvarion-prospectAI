import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { CalendarPlus, Copy, ExternalLink, EyeOff, MoreHorizontal, Rocket, RotateCcw, Trash2 } from 'lucide-react'
import { PageHeader } from '@/components/common/page-header'
import { EmptyState, ErrorState } from '@/components/common/states'
import { DemoStatusBadge } from '@/components/common/status-badge'
import { ConfirmDialog } from '@/components/common/confirm-dialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown'
import { Label, Select } from '@/components/ui/form-controls'
import { Card, Skeleton } from '@/components/ui/misc'
import { copyDemoLink, demosApi } from '@/services/demos'
import { formatDate } from '@/utils/format'
import type { PublishedDemo } from '@/types'

const EXTEND_OPTIONS = [3, 7, 14, 30]
const REPUBLISH_OPTIONS = [3, 7, 14, 30, 60]

function expiryText(d: PublishedDemo) {
  if (d.status === 'active') return d.daysLeft <= 0 ? 'Expires today' : `${formatDate(d.expiresAt)} (${d.daysLeft}d left)`
  if (d.status === 'unpublished') return 'Offline'
  return `Expired ${formatDate(d.expiresAt)}`
}

type Action = { kind: 'unpublish' | 'delete' | 'extend' | 'republish'; demo: PublishedDemo }

export default function DemosPage() {
  const qc = useQueryClient()
  const [action, setAction] = useState<Action | null>(null)
  const [days, setDays] = useState(14)
  const { data, isLoading, isError, error, refetch } = useQuery({ queryKey: ['demos'], queryFn: demosApi.list })

  const done = (message: string) => {
    toast.success(message)
    setAction(null)
    for (const key of ['demos', 'overview', 'activity', 'generation', 'projects', 'project']) qc.invalidateQueries({ queryKey: [key] })
  }
  const fail = (title: string) => (e: Error) => toast.error(title, { description: e.message })
  const unpublish = useMutation({ mutationFn: (id: string) => demosApi.unpublish(id), onSuccess: () => done('Demo unpublished'), onError: fail('Could not unpublish') })
  const remove = useMutation({ mutationFn: (id: string) => demosApi.remove(id), onSuccess: () => done('Demo deleted'), onError: fail('Could not delete') })
  const extend = useMutation({ mutationFn: (v: { id: string; days: number }) => demosApi.extend(v.id, v.days), onSuccess: () => done('Expiry extended'), onError: fail('Could not extend') })
  const republish = useMutation({ mutationFn: (v: { id: string; days: number }) => demosApi.republish(v.id, v.days), onSuccess: () => done('Demo is live again'), onError: fail('Could not republish') })

  const copy = async (d: PublishedDemo) => (await copyDemoLink(d.url)) ? toast.success('Link copied to clipboard') : toast.error('Could not copy — copy the link manually')
  const ask = (kind: Action['kind'], demo: PublishedDemo) => { setDays(kind === 'extend' ? 7 : 14); setAction({ kind, demo }) }

  return (
    <div>
      <PageHeader title="Published Demos" description="Manage the demo links you share with prospects. Demos are temporary, hidden from search engines, and served from one shared site." />
      {isError ? <ErrorState message={(error as Error).message} onRetry={() => refetch()} /> : isLoading ? (
        <Card className="divide-y divide-border">{[0, 1, 2].map((i) => <div key={i} className="p-4"><Skeleton className="h-12" /></div>)}</Card>
      ) : data?.length === 0 ? (
        <EmptyState icon={Rocket} title="No published demos" description="Approve a generated website, then choose Publish demo on its review page." />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm" data-testid="demos-table">
            <thead><tr className="border-b border-border text-left text-xs text-muted">
              <th className="px-4 py-3 font-medium">Business</th><th className="px-4 py-3 font-medium">Demo URL</th><th className="px-4 py-3 font-medium">Status</th><th className="px-4 py-3 font-medium">Published</th><th className="px-4 py-3 font-medium">Expires</th><th className="px-4 py-3 text-right font-medium">Actions</th>
            </tr></thead>
            <tbody className="divide-y divide-border">
              {data?.map((d) => (
                <tr key={d.id} className="hover:bg-surface-2/50" data-testid="demo-row" data-status={d.status}>
                  <td className="px-4 py-3 font-medium">{d.businessName}<span className="ml-2 text-xs font-normal text-muted">v{d.versionNumber ?? '?'}</span></td>
                  <td className="max-w-64 truncate px-4 py-3 font-mono text-xs text-muted">
                    {d.status === 'active' ? <a href={d.url} target="_blank" rel="noopener noreferrer" className="hover:text-foreground hover:underline">{d.url}</a> : d.url}
                  </td>
                  <td className="px-4 py-3"><DemoStatusBadge status={d.status} /></td>
                  <td className="px-4 py-3 text-muted">{formatDate(d.publishedAt)}</td>
                  <td className="px-4 py-3 text-muted">{expiryText(d)}</td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-1">
                      <Button variant="ghost" size="sm" onClick={() => copy(d)} aria-label={`Copy link for ${d.businessName}`}><Copy className="h-4 w-4" />Copy</Button>
                      {d.status === 'active'
                        ? <Button asChild variant="ghost" size="sm"><a href={d.url} target="_blank" rel="noopener noreferrer" aria-label={`Open live demo of ${d.businessName}`}><ExternalLink className="h-4 w-4" />Open</a></Button>
                        : <Button variant="ghost" size="sm" disabled><ExternalLink className="h-4 w-4" />Open</Button>}
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label={`More actions for ${d.businessName}`}><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
                        <DropdownMenuContent>
                          {(d.status === 'active' || d.status === 'expired') && <DropdownMenuItem onSelect={() => ask('extend', d)}><CalendarPlus className="h-4 w-4" />Extend expiry</DropdownMenuItem>}
                          {d.status !== 'active' && <DropdownMenuItem onSelect={() => ask('republish', d)}><RotateCcw className="h-4 w-4" />Republish</DropdownMenuItem>}
                          {d.status === 'active' && <DropdownMenuItem onSelect={() => ask('unpublish', d)}><EyeOff className="h-4 w-4" />Unpublish</DropdownMenuItem>}
                          <DropdownMenuSeparator />
                          <DropdownMenuItem danger onSelect={() => ask('delete', d)}><Trash2 className="h-4 w-4" />Delete demo</DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <ConfirmDialog open={action?.kind === 'unpublish'} onOpenChange={(o) => !o && setAction(null)} danger title="Unpublish this demo?"
        description={`The link for ${action?.demo.businessName} will stop working immediately. You can republish it later at the same address.`} confirmLabel="Unpublish"
        loading={unpublish.isPending} onConfirm={() => action && unpublish.mutate(action.demo.id)} />
      <ConfirmDialog open={action?.kind === 'delete'} onOpenChange={(o) => !o && setAction(null)} danger title="Delete this demo?"
        description={`${action?.demo.businessName}'s demo and its stored images are removed for good, and the address ${action?.demo.slug ?? ''} is never reused. The website itself stays in its project.`} confirmLabel="Delete demo"
        loading={remove.isPending} onConfirm={() => action && remove.mutate(action.demo.id)} />

      <Dialog open={action?.kind === 'extend' || action?.kind === 'republish'} onOpenChange={(o) => !o && setAction(null)}>
        <DialogContent>
          <DialogTitle>{action?.kind === 'extend' ? 'Extend expiry' : 'Republish demo'}</DialogTitle>
          <DialogDescription>
            {action?.kind === 'extend'
              ? `Keep ${action.demo.businessName}'s demo online longer. The new time is added to the current expiry (or to today if it already expired).`
              : `Put ${action?.demo.businessName}'s demo back online at the same address, exactly as it was published.`}
          </DialogDescription>
          <div className="mt-4 space-y-2">
            <Label htmlFor="demo-days">{action?.kind === 'extend' ? 'Add' : 'Stay online for'}</Label>
            <Select id="demo-days" value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {(action?.kind === 'extend' ? EXTEND_OPTIONS : REPUBLISH_OPTIONS).map((n) => <option key={n} value={n}>{n} days</option>)}
            </Select>
          </div>
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setAction(null)}>Cancel</Button>
            <Button loading={extend.isPending || republish.isPending}
              onClick={() => action && (action.kind === 'extend' ? extend.mutate({ id: action.demo.id, days }) : republish.mutate({ id: action.demo.id, days }))}>
              {action?.kind === 'extend' ? 'Extend' : 'Republish'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
