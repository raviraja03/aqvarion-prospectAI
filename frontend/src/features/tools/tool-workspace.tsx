import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Controller, useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ArrowRight, History, Lightbulb, RotateCcw, Sparkles, Wand2 } from 'lucide-react'
import { PageHeader } from '@/components/common/page-header'
import { FormField } from '@/components/common/form-field'
import { FileDropzone } from '@/components/common/file-dropzone'
import { EmptyState, ErrorState } from '@/components/common/states'
import { ProjectStatusBadge } from '@/components/common/status-badge'
import { Button } from '@/components/ui/button'
import { Input, Select, Textarea } from '@/components/ui/form-controls'
import { Card, Skeleton } from '@/components/ui/misc'
import { ProcessingPanel } from '@/features/projects/processing-panel'
import { ResultPanel } from '@/features/projects/result-panel'
import { projectsApi } from '@/services/projects'
import { overviewApi } from '@/services/overview'
import { CATEGORIES } from '@/utils/constants'
import { timeAgo } from '@/utils/format'
import type { ToolConfig } from './tool-config'

function parseHttpUrl(v: string): URL | null {
  try {
    const u = new URL(v)
    return ['http:', 'https:'].includes(u.protocol) ? u : null
  } catch { return null }
}
const httpUrl = (msg: string) => z.string().trim().refine((v) => parseHttpUrl(v) !== null, msg)

function buildSchema(type: ToolConfig['type']) {
  const source = type === 'instagram'
    ? httpUrl('Enter a valid URL, e.g. https://instagram.com/business').refine((v) => /(^|\.)instagram\.com$/i.test(parseHttpUrl(v)?.hostname ?? ''), 'URL must be an instagram.com profile')
    : httpUrl('Enter a valid URL, e.g. https://www.example.com')
  return z.object({
    sourceUrl: source,
    instagramUrl: z.string().trim().refine((v) => v === '' || /^https?:\/\/(www\.)?instagram\.com\/.+/i.test(v), 'Enter a valid Instagram profile URL').optional(),
    category: z.string().min(1, 'Select a business category'),
    description: z.string().max(1000, 'Keep it under 1000 characters').optional(),
    instructions: z.string().max(1000, 'Keep it under 1000 characters').optional(),
    logo: z.array(z.custom<File>()).max(1),
    images: z.array(z.custom<File>()).max(8),
  })
}
type FormValues = z.infer<ReturnType<typeof buildSchema>>

export function ToolWorkspace({ tool }: { tool: ToolConfig }) {
  const qc = useQueryClient()
  const [activeId, setActiveId] = useState<string | null>(null)
  const [now, setNow] = useState(Date.now())
  const isRedesign = tool.type === 'redesign'

  const { register, control, handleSubmit, reset, formState: { errors } } = useForm<FormValues>({
    resolver: zodResolver(buildSchema(tool.type)),
    defaultValues: { sourceUrl: '', instagramUrl: '', category: '', description: '', instructions: '', logo: [], images: [] },
  })

  // Reset workspace when switching between tools (same component, different config).
  useEffect(() => { setActiveId(null); reset() }, [tool.type, reset])

  const active = useQuery({
    queryKey: ['project', activeId], queryFn: () => projectsApi.get(activeId!), enabled: !!activeId,
    refetchInterval: (q) => (q.state.data?.status === 'processing' ? 1000 : false),
  })
  const processing = active.data?.status === 'processing'
  useEffect(() => {
    if (!processing) return
    const t = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(t)
  }, [processing])

  const wasProcessing = useRef(false)
  useEffect(() => {
    if (processing) wasProcessing.current = true
    else if (wasProcessing.current && active.data?.status === 'ready') {
      wasProcessing.current = false
      toast.success(`Generation finished for ${active.data.businessName}`)
      qc.invalidateQueries({ queryKey: ['projects'] }); qc.invalidateQueries({ queryKey: ['overview'] }); qc.invalidateQueries({ queryKey: ['activity'] })
    }
  }, [processing, active.data, qc])

  const history = useQuery({ queryKey: ['projects', 'history', tool.type], queryFn: () => projectsApi.list({ type: tool.type, pageSize: 5 }) })
  const activity = useQuery({ queryKey: ['activity', tool.type], queryFn: () => overviewApi.activity(5) })

  const create = useMutation({
    mutationFn: (v: FormValues) => projectsApi.create({
      type: tool.type, sourceUrl: v.sourceUrl, instagramUrl: v.instagramUrl || undefined, category: v.category,
      description: v.description || undefined, instructions: v.instructions || undefined,
      assetNames: [...v.logo, ...v.images].map((f) => f.name),
    }),
    onSuccess: (p) => {
      setActiveId(p.id); setNow(Date.now())
      toast.success('AI task started', { description: `Working on ${p.businessName}…` })
      qc.invalidateQueries({ queryKey: ['projects'] }); qc.invalidateQueries({ queryKey: ['overview'] }); qc.invalidateQueries({ queryKey: ['activity'] })
    },
    onError: (e: Error) => toast.error('Could not start the task', { description: e.message }),
  })

  const startNew = () => { setActiveId(null); reset() }

  return (
    <div>
      <PageHeader title={tool.name} description={tool.tagline} />
      <div className="grid gap-6 xl:grid-cols-5">
        {/* Input */}
        <Card className="p-5 xl:col-span-2">
          <h2 className="mb-4 flex items-center gap-2 text-base font-semibold"><Wand2 className="h-4 w-4 text-brand-cyan" /> Business information</h2>
          <form onSubmit={handleSubmit((v) => create.mutate(v))} className="space-y-4" noValidate>
            <FormField id="sourceUrl" label={tool.urlLabel} error={errors.sourceUrl?.message}>
              <Input id="sourceUrl" inputMode="url" placeholder={tool.urlPlaceholder} aria-invalid={!!errors.sourceUrl} disabled={processing} {...register('sourceUrl')} />
            </FormField>
            {isRedesign && (
              <FormField id="instagramUrl" label="Instagram URL" optional error={errors.instagramUrl?.message}>
                <Input id="instagramUrl" inputMode="url" placeholder="https://instagram.com/yourbusiness" aria-invalid={!!errors.instagramUrl} disabled={processing} {...register('instagramUrl')} />
              </FormField>
            )}
            <FormField id="category" label="Business category" error={errors.category?.message}>
              <Select id="category" aria-invalid={!!errors.category} disabled={processing} {...register('category')}>
                <option value="">Select a category…</option>
                {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </Select>
            </FormField>
            {isRedesign ? (
              <FormField id="instructions" label="Redesign instructions" optional hint="e.g. modern look, focus on bookings, keep brand colours" error={errors.instructions?.message}>
                <Textarea id="instructions" disabled={processing} {...register('instructions')} />
              </FormField>
            ) : (
              <FormField id="description" label="Business description" optional hint="Anything the profile doesn't show: services, location, tone." error={errors.description?.message}>
                <Textarea id="description" disabled={processing} {...register('description')} />
              </FormField>
            )}
            <FormField id="logo" label="Logo" optional>
              <Controller control={control} name="logo" render={({ field }) => <FileDropzone id="logo" label="Upload logo" max={1} files={field.value} onChange={field.onChange} />} />
            </FormField>
            <FormField id="images" label="Business images" optional>
              <Controller control={control} name="images" render={({ field }) => <FileDropzone id="images" label="Upload images" max={8} files={field.value} onChange={field.onChange} />} />
            </FormField>
            <div className="flex gap-2 pt-1">
              <Button type="submit" className="flex-1" loading={create.isPending} disabled={processing}><Sparkles className="h-4 w-4" />{processing ? 'Working…' : 'Start AI task'}</Button>
              <Button type="button" variant="secondary" onClick={startNew} disabled={processing || create.isPending}><RotateCcw className="h-4 w-4" />Clear</Button>
            </div>
          </form>
        </Card>

        {/* Results */}
        <div className="space-y-6 xl:col-span-3">
          <Card className="p-5">
            <h2 className="mb-4 text-base font-semibold">Results</h2>
            {!activeId && (
              <EmptyState icon={Lightbulb} title="Your results will appear here" description="Fill in the business information and start the AI task. You'll see progress and then the analysis result." />
            )}
            {activeId && active.isLoading && <div className="space-y-3"><Skeleton className="h-4 w-1/2" /><Skeleton className="h-24 w-full" /></div>}
            {activeId && active.isError && <ErrorState message={(active.error as Error).message} onRetry={() => active.refetch()} />}
            {active.data && processing && <ProcessingPanel startedAt={active.data.createdAt} now={now} />}
            {active.data && !processing && (
              <div className="space-y-4">
                <ResultPanel project={active.data} />
                <div className="flex flex-wrap gap-2">
                  <Button asChild><Link to={`/projects/${active.data.id}`}>Open project <ArrowRight className="h-4 w-4" /></Link></Button>
                  <Button variant="secondary" onClick={startNew}>New task</Button>
                </div>
              </div>
            )}
          </Card>

          <div className="grid gap-6 md:grid-cols-2">
            <Card className="p-5">
              <h2 className="mb-3 flex items-center gap-2 text-base font-semibold"><History className="h-4 w-4 text-brand-cyan" /> Generation history</h2>
              {history.isLoading && <div className="space-y-2"><Skeleton className="h-10" /><Skeleton className="h-10" /></div>}
              {history.isError && <ErrorState onRetry={() => history.refetch()} />}
              {history.data?.data.length === 0 && <p className="py-4 text-sm text-muted">No generations yet.</p>}
              <ul className="space-y-1">
                {history.data?.data.map((p) => (
                  <li key={p.id}>
                    <Link to={`/projects/${p.id}`} className="flex items-center justify-between gap-2 rounded-lg px-2 py-2 hover:bg-surface-2">
                      <span className="min-w-0"><span className="block truncate text-sm font-medium">{p.businessName}</span><span className="text-xs text-muted">{timeAgo(p.createdAt)}</span></span>
                      <ProjectStatusBadge status={p.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
            <Card className="p-5">
              <h2 className="mb-3 text-base font-semibold">Recent activity</h2>
              {activity.isLoading && <div className="space-y-2"><Skeleton className="h-8" /><Skeleton className="h-8" /></div>}
              <ul className="space-y-3">
                {activity.data?.map((a) => (<li key={a.id} className="text-sm">{a.message}<span className="block text-xs text-muted">{timeAgo(a.at)}</span></li>))}
              </ul>
            </Card>
          </div>

          <Card className="p-5">
            <h2 className="mb-3 flex items-center gap-2 text-base font-semibold"><Lightbulb className="h-4 w-4 text-warning" /> Tips</h2>
            <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted">{tool.tips.map((t) => <li key={t}>{t}</li>)}</ul>
          </Card>
        </div>
      </div>
    </div>
  )
}
