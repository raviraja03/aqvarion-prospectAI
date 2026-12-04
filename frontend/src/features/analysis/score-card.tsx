import { useEffect, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { SlidersHorizontal, Target } from 'lucide-react'
import { FormField } from '@/components/common/form-field'
import { Button } from '@/components/ui/button'
import { Input, Textarea } from '@/components/ui/form-controls'
import { Badge, Card } from '@/components/ui/misc'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { analysesApi } from '@/services/analyses'
import { ApiError } from '@/services/api'
import type { Score } from '@/types'

const LABELS: Record<keyof Score['dimensions'], string> = {
  businessActivity: 'Business activity', socialPresence: 'Social media presence', websiteRequirement: 'Website requirement',
  websiteQualityGap: 'Website quality gap', commercialPotential: 'Commercial potential',
}
type DimKey = keyof Score['dimensions']
const KEYS = Object.keys(LABELS) as DimKey[]

function OverrideDialog({ analysisId, score, open, onOpenChange }: { analysisId: string; score: Score; open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient()
  const [vals, setVals] = useState<Record<DimKey, string>>({} as Record<DimKey, string>)
  const [note, setNote] = useState('')
  const [err, setErr] = useState<string>()
  useEffect(() => {
    if (open) {
      setVals(Object.fromEntries(KEYS.map((k) => [k, String(score.dimensions[k].score)])) as Record<DimKey, string>)
      setNote(''); setErr(undefined)
    }
  }, [open, score])

  const parsed = KEYS.map((k) => ({ k, n: Number(vals[k]), max: score.dimensions[k].max }))
  const invalid = parsed.find((p) => !Number.isInteger(p.n) || p.n < 0 || p.n > p.max)
  const total = parsed.reduce((s, p) => s + (Number.isFinite(p.n) ? p.n : 0), 0)

  const save = useMutation({
    mutationFn: () => {
      const changed = Object.fromEntries(parsed.filter((p) => p.n !== score.dimensions[p.k].score).map((p) => [p.k, p.n]))
      return analysesApi.overrideScore(analysisId, { ...changed, note: note.trim() })
    },
    onSuccess: () => {
      toast.success('Score overridden')
      qc.invalidateQueries({ queryKey: ['analysis', analysisId] })
      qc.invalidateQueries({ queryKey: ['projects'] })
      onOpenChange(false)
    },
    onError: (e: Error) => setErr(e instanceof ApiError ? e.message : 'Could not save the override'),
  })
  const unchanged = parsed.every((p) => p.n === score.dimensions[p.k].score)
  const submit = () => {
    if (invalid) return setErr(`${LABELS[invalid.k]} must be a whole number from 0 to ${invalid.max}`)
    if (unchanged) return setErr('Change at least one factor')
    if (note.trim().length < 3) return setErr('Add a short note explaining the override')
    setErr(undefined)
    save.mutate()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle>Override opportunity score</DialogTitle>
        <DialogDescription>Adjust factor scores based on what you know. The AI’s original score is kept in history.</DialogDescription>
        <div className="mt-5 space-y-3">
          {KEYS.map((k) => (
            <div key={k} className="flex items-center gap-3">
              <label htmlFor={`o-${k}`} className="flex-1 text-sm">{LABELS[k]} <span className="text-xs text-muted">(0–{score.dimensions[k].max})</span></label>
              <Input id={`o-${k}`} type="number" min={0} max={score.dimensions[k].max} className="w-20" value={vals[k] ?? ''} onChange={(e) => setVals((v) => ({ ...v, [k]: e.target.value }))} />
            </div>
          ))}
          <p className="text-right text-sm text-muted">New total: <span className="font-semibold text-foreground">{total}</span> / 100</p>
          <FormField id="o-note" label="Reason for override" error={err}><Textarea id="o-note" className="min-h-16" value={note} onChange={(e) => setNote(e.target.value)} /></FormField>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <DialogClose asChild><Button variant="ghost">Cancel</Button></DialogClose>
          <Button onClick={submit} loading={save.isPending}>Save override</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function ScoreCard({ analysisId, score }: { analysisId: string; score: Score }) {
  const [open, setOpen] = useState(false)
  const pct = score.total
  const tone = pct >= 70 ? 'text-success' : pct >= 40 ? 'text-warning' : 'text-danger'
  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h3 className="flex items-center gap-2 text-base font-semibold"><Target className="h-4 w-4 text-brand-cyan" /> Opportunity score</h3>
        <div className="flex items-center gap-2">
          <Badge tone={score.origin === 'manual' ? 'blue' : 'violet'}>{score.origin === 'manual' ? 'Manually adjusted' : 'AI estimate'}</Badge>
          <Button variant="secondary" size="sm" onClick={() => setOpen(true)}><SlidersHorizontal className="h-4 w-4" />Override</Button>
        </div>
      </div>
      <div className="mt-4 flex items-end gap-2">
        <span className={`font-display text-5xl font-bold ${tone}`}>{score.total}</span>
        <span className="pb-1.5 text-sm text-muted">/ 100</span>
      </div>
      <p className="mt-1 text-xs text-muted">Estimated by AI from the available information — not a verified business fact.</p>
      {score.adjustmentNote && <p className="mt-3 rounded-lg border border-brand-blue/30 bg-brand-blue/10 p-2.5 text-xs"><span className="font-medium">Override note:</span> {score.adjustmentNote}</p>}

      <ul className="mt-5 space-y-4">
        {KEYS.map((k) => {
          const d = score.dimensions[k]
          return (
            <li key={k}>
              <div className="flex justify-between text-sm"><span>{LABELS[k]}</span><span className="font-medium">{d.score}<span className="text-muted"> / {d.max}</span></span></div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-label={LABELS[k]} aria-valuenow={d.score} aria-valuemax={d.max}>
                <div className="h-full rounded-full bg-brand-gradient" style={{ width: `${(d.score / d.max) * 100}%` }} />
              </div>
              {d.reasoning && <p className="mt-1.5 text-xs text-muted">{d.reasoning}</p>}
            </li>
          )
        })}
      </ul>
      {score.recommendedApproach && (
        <div className="mt-5 rounded-xl border border-border bg-surface-2/50 p-3">
          <p className="text-xs font-medium uppercase tracking-wide text-brand-cyan">Recommended approach</p>
          <p className="mt-1 text-sm">{score.recommendedApproach}</p>
        </div>
      )}
      <OverrideDialog analysisId={analysisId} score={score} open={open} onOpenChange={setOpen} />
    </Card>
  )
}
