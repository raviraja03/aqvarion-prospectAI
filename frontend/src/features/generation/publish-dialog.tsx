import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { AlertTriangle, CheckCircle2, Copy, ExternalLink, Globe, Rocket } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Label, Select } from '@/components/ui/form-controls'
import { ApiError } from '@/services/api'
import { copyDemoLink, demosApi } from '@/services/demos'
import { cn } from '@/lib/utils'
import { formatDate } from '@/utils/format'
import type { PublishedDemo } from '@/types'

const CHOICES = [1, 3, 7, 14, 30, 60, 90]
const kb = (n: number) => `${Math.max(1, Math.round(n / 1024))} KB`

/**
 * The publishing confirmation. It first asks the server to run every pre-publish check (schema, required
 * fields, markup, quality, images, size) and shows the result and the exact URL; only then can the user
 * confirm. The server repeats all checks when publishing.
 */
export function PublishDialog({ generationId, open, onOpenChange }: { generationId: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient()
  const [days, setDays] = useState<number | null>(null)
  const [result, setResult] = useState<(PublishedDemo & { created?: boolean }) | null>(null)
  const preview = useQuery({ queryKey: ['publish-preview', generationId], queryFn: () => demosApi.preview(generationId), enabled: open && !result, staleTime: 0, gcTime: 0, retry: false })
  const p = preview.data

  useEffect(() => { if (!open) { setResult(null); setDays(null) } }, [open])
  const expiry = days ?? p?.expiry.defaultDays ?? 14
  const choices = [...new Set([...CHOICES, p?.expiry.defaultDays ?? 14])].filter((n) => n <= (p?.expiry.maxDays ?? 90)).sort((a, b) => a - b)

  const publish = useMutation({
    mutationFn: () => demosApi.publish(generationId, expiry),
    onSuccess: (demo) => {
      setResult(demo)
      for (const key of ['generation', 'demos', 'overview', 'projects', 'project']) qc.invalidateQueries({ queryKey: [key] })
    },
    onError: (e: Error) => {
      toast.error('Could not publish', { description: e.message })
      if (e instanceof ApiError && (e.code === 'PUBLISH_BLOCKED' || e.code === 'NOT_APPROVED')) preview.refetch()
    },
  })

  const copy = async (url: string) => (await copyDemoLink(url)) ? toast.success('Link copied to clipboard') : toast.error('Could not copy — copy the link manually')

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        {result ? (
          <div data-testid="publish-success">
            <div className="flex items-center gap-2"><CheckCircle2 className="h-5 w-5 text-success" /><DialogTitle>{result.created ? 'Demo published' : 'Demo updated'}</DialogTitle></div>
            <DialogDescription>Share this link with {result.businessName}. It is live now and stays online until {formatDate(result.expiresAt)}.</DialogDescription>
            <div className="mt-4 flex items-center gap-2 rounded-xl border border-border bg-surface-2 p-3">
              <Globe className="h-4 w-4 shrink-0 text-muted" />
              <a href={result.url} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate font-mono text-sm hover:underline" data-testid="demo-url">{result.url}</a>
            </div>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <Button variant="ghost" onClick={() => onOpenChange(false)}>Done</Button>
              <Button variant="secondary" onClick={() => copy(result.url)}><Copy className="h-4 w-4" />Copy link</Button>
              <Button asChild><a href={result.url} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-4 w-4" />Open live demo</a></Button>
            </div>
          </div>
        ) : (
          <div>
            <DialogTitle>{p?.existing ? (p.updatesLiveDemo ? 'Update the live demo' : 'Republish demo') : 'Publish demo'}</DialogTitle>
            <DialogDescription>We check the website once more before it goes live.</DialogDescription>

            {preview.isLoading && <p className="mt-6 text-sm text-muted" role="status">Checking the website and optimising images…</p>}
            {preview.isError && (
              <div role="alert" className="mt-4 flex items-start gap-2 rounded-xl border border-danger/30 bg-danger/10 p-3 text-sm text-danger">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><span>{(preview.error as Error).message}</span>
              </div>
            )}
            {p && (
              <>
                <ul className="mt-4 space-y-2" data-testid="publish-checks">
                  {p.checks.map((c) => (
                    <li key={c.id} className="flex items-start gap-2 text-sm">
                      <span className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full', c.status === 'pass' ? 'bg-success' : c.status === 'warn' ? 'bg-warning' : 'bg-danger')} aria-label={c.status} />
                      <span>{c.label}{c.detail && <span className="block text-xs text-muted">{c.detail}</span>}</span>
                    </li>
                  ))}
                </ul>

                <div className="mt-4 rounded-xl border border-border bg-surface-2 p-3 text-sm">
                  <p className="text-xs text-muted">{p.slugIsFinal ? 'Address (stays the same)' : 'Address'}</p>
                  <p className="mt-0.5 break-all font-mono" data-testid="publish-url">{p.url}</p>
                  {!p.slugIsFinal && <p className="mt-1 text-xs text-muted">The address is fixed once published, so shared links keep working. It gets a short suffix only if the name is already taken.</p>}
                </div>

                {p.canPublish && (
                  <div className="mt-4 space-y-2">
                    <Label htmlFor="expiry">Keep it online for</Label>
                    <Select id="expiry" value={expiry} onChange={(e) => setDays(Number(e.target.value))}>
                      {choices.map((n) => <option key={n} value={n}>{n} {n === 1 ? 'day' : 'days'}{n === p.expiry.defaultDays ? ' (default)' : ''}</option>)}
                    </Select>
                    <p className="text-xs text-muted">
                      Anyone with the link can view it until it expires. It is marked noindex, so search engines won't list it, and it carries an AQVARION demo notice.
                      {p.image.count > 0 && ` ${p.image.count} image${p.image.count > 1 ? 's' : ''} optimised (${kb(p.image.originalBytes)} → ${kb(p.image.bytes)}).`}
                    </p>
                  </div>
                )}
                {!p.canPublish && <p role="alert" className="mt-4 text-sm text-danger">Fix the failed checks first. Regenerate the website and approve the new version.</p>}
              </>
            )}

            <div className="mt-6 flex justify-end gap-2">
              <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
              <Button onClick={() => publish.mutate()} loading={publish.isPending} disabled={!p?.canPublish} data-testid="confirm-publish">
                <Rocket className="h-4 w-4" />{p?.existing ? (p.updatesLiveDemo ? 'Update live demo' : 'Republish') : 'Publish demo'}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
