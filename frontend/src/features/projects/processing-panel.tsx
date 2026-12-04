import { Loader2 } from 'lucide-react'

/** Real jobs report only queued/running, so progress is shown honestly as indeterminate with elapsed time. */
export function ProcessingPanel({ startedAt, now, status = 'running' }: { startedAt: string; now: number; status?: string }) {
  const secs = Math.max(0, Math.floor((now - new Date(startedAt).getTime()) / 1000))
  return (
    <div role="status" aria-live="polite" className="space-y-4 py-4">
      <div className="h-1.5 overflow-hidden rounded-full bg-surface-2">
        <div className="h-full w-1/3 animate-[slide_1.6s_ease-in-out_infinite] rounded-full bg-brand-gradient" />
      </div>
      <div className="flex items-center gap-3 text-sm">
        <Loader2 className="h-4 w-4 animate-spin text-brand-cyan" />
        <span>{status === 'queued' ? 'Waiting in the queue…' : 'Reading the source and analyzing the business…'}</span>
        <span className="ml-auto text-xs text-muted">{secs}s</span>
      </div>
      <p className="text-xs text-muted">This usually takes under a minute. You can leave this page — the analysis keeps running and appears in My Projects.</p>
    </div>
  )
}
