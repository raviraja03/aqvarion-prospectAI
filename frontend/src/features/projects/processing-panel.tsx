import { Check, Loader2 } from 'lucide-react'
import { GENERATION_STAGES, MOCK_GENERATION_MS } from '@/utils/constants'
import { cn } from '@/lib/utils'

export function ProcessingPanel({ startedAt, now }: { startedAt: string; now: number }) {
  const elapsed = now - new Date(startedAt).getTime()
  const stage = Math.min(GENERATION_STAGES.length - 1, Math.floor((elapsed / MOCK_GENERATION_MS) * GENERATION_STAGES.length))
  const pct = Math.min(95, Math.round((elapsed / MOCK_GENERATION_MS) * 100))
  return (
    <div role="status" aria-live="polite" className="space-y-5 py-4">
      <div className="h-1.5 overflow-hidden rounded-full bg-surface-2"><div className="h-full rounded-full bg-brand-gradient transition-all duration-700" style={{ width: `${pct}%` }} /></div>
      <ul className="space-y-3">
        {GENERATION_STAGES.map((s, i) => (
          <li key={s} className={cn('flex items-center gap-3 text-sm', i > stage && 'text-muted/60')}>
            {i < stage ? <Check className="h-4 w-4 text-success" /> : i === stage ? <Loader2 className="h-4 w-4 animate-spin text-brand-cyan" /> : <span className="h-4 w-4 rounded-full border border-border" />}
            {s}
          </li>
        ))}
      </ul>
    </div>
  )
}
