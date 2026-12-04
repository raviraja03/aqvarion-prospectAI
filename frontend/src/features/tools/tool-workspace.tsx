import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Controller, useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ArrowRight, History, Lightbulb, RotateCcw, Sparkles, Wand2 } from 'lucide-react'
import { PageHeader } from '@/components/common/page-header'
import { FormField } from '@/components/common/form-field'
import { FileDropzone } from '@/components/common/file-dropzone'
import { EmptyState } from '@/components/common/states'
import { ProjectStatusBadge } from '@/components/common/status-badge'
import { Button } from '@/components/ui/button'
import { Input, Select, Textarea } from '@/components/ui/form-controls'
import { Card, Skeleton } from '@/components/ui/misc'
import { ErrorState } from '@/components/common/states'
import { AnalysisView } from '@/features/analysis/analysis-view'
import { analysesApi } from '@/services/analyses'
import { ApiError } from '@/services/api'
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
    captions: z.string().max(5000, 'Keep it under 5000 characters').optional(),
    logo: z.array(z.custom<File>()).max(1),
    images: z.array(z.custom<File>()).max(8),
  })
}
type FormValues = z.infer<ReturnType<typeof buildSchema>>

export function ToolWorkspace({ tool }: { tool: ToolConfig }) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [activeId, setActiveId] = useState<string | null>(null) // analysis id
  const isRedesign = tool.type === 'redesign'

  const { register, control, handleSubmit, reset, setError, formState: { errors } } = useForm<FormValues>({
    resolver: zodResolver(buildSchema(tool.type)),
    defaultValues: { sourceUrl: '', instagramUrl: '', category: '', description: '', instructions: '', captions: '', logo: [], images: [] },
  })

  // Reset workspace when switching between tools (same component, different config).
  useEffect(() => { setActiveId(null); reset() }, [tool.type, reset])

  // Shares its cache entry with <AnalysisView>, which does the visible polling.
  const active = useQuery({
    queryKey: ['analysis', activeId], queryFn: () => analysesApi.get(activeId!), enabled: !!activeId,
    refetchInterval: (q) => (q.state.data && (q.state.data.status === 'queued' || q.state.data.status === 'running') ? 1500 : false),
  })
  const status = active.data?.status
  const busy = status === 'queued' || status === 'running'

  const wasBusy = useRef(false)
  useEffect(() => {
    if (busy) { wasBusy.current = true; return }
    if (!wasBusy.current || !status) return
    wasBusy.current = false
    if (status === 'completed') toast.success(`Analysis ready for ${active.data?.prospect.displayName}`)
    else if (status === 'failed') toast.error('Analysis failed', { description: active.data?.error?.message })
    qc.invalidateQueries({ queryKey: ['projects'] }); qc.invalidateQueries({ queryKey: ['overview'] }); qc.invalidateQueries({ queryKey: ['activity'] })
  }, [busy, status, active.data, qc])

  const history = useQuery({ queryKey: ['projects', 'history', tool.type], queryFn: () => projectsApi.list({ type: tool.type, pageSize: 5 }) })
  const activity = useQuery({ queryKey: ['activity', tool.type], queryFn: () => overviewApi.activity(5) })

  const create = useMutation({
    mutationFn: (v: FormValues) => projectsApi.create({
      type: tool.type, sourceUrl: v.sourceUrl, instagramUrl: v.instagramUrl || undefined, category: v.category,
      description: v.description || undefined, instructions: v.instructions || undefined, captions: v.captions || undefined,
      logo: v.logo, images: v.images,
    }),
    onSuccess: ({ project, analysisId }) => {
      setActiveId(analysisId)
      toast.success('Analysis started', { description: `Working on ${project.businessName}…` })
      qc.invalidateQueries({ queryKey: ['projects'] }); qc.invalidateQueries({ queryKey: ['overview'] }); qc.invalidateQueries({ queryKey: ['activity'] })
    },
    onError: (e: Error) => {
      if (e instanceof ApiError && e.code === 'DUPLICATE_PROSPECT') {
        const d = (e.details ?? {}) as { existingProspectId?: string; businessName?: string }
        toast.warning('This business is already in your workspace', {
          description: d.businessName ?? undefined,
          action: d.existingProspectId ? { label: 'Open existing', onClick: () => navigate(`/projects/${d.existingProspectId}`) } : undefined,
        })
        setError('sourceUrl', { message: 'This business already exists in your workspace' })
        return
      }
      if (e instanceof ApiError && Object.keys(e.fieldErrors).length) {
        for (const [k, m] of Object.entries(e.fieldErrors)) {
          const field = k === 'sourceUrl' || k === 'websiteUrl' || k === 'instagramUrl' ? (k === 'instagramUrl' ? 'instagramUrl' : 'sourceUrl') : (k as keyof FormValues)
          setError(field, { message: m })
        }
      }
      toast.error('Could not start the analysis', { description: e.message })
    },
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
              <Input id="sourceUrl" inputMode="url" placeholder={tool.urlPlaceholder} aria-invalid={!!errors.sourceUrl} disabled={busy} {...register('sourceUrl')} />
            </FormField>
            {isRedesign && (
              <FormField id="instagramUrl" label="Instagram URL" optional error={errors.instagramUrl?.message}>
                <Input id="instagramUrl" inputMode="url" placeholder="https://instagram.com/yourbusiness" aria-invalid={!!errors.instagramUrl} disabled={busy} {...register('instagramUrl')} />
              </FormField>
            )}
            <FormField id="category" label="Business category" error={errors.category?.message}>
              <Select id="category" aria-invalid={!!errors.category} disabled={busy} {...register('category')}>
                <option value="">Select a category…</option>
                {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </Select>
            </FormField>
            {isRedesign ? (
              <FormField id="instructions" label="Redesign instructions" optional hint="e.g. modern look, focus on bookings, keep brand colours" error={errors.instructions?.message}>
                <Textarea id="instructions" disabled={busy} {...register('instructions')} />
              </FormField>
            ) : (
              <>
                <FormField id="description" label="Business description" optional hint="Anything the profile doesn't show: services, location, tone." error={errors.description?.message}>
                  <Textarea id="description" disabled={busy} {...register('description')} />
                </FormField>
                <FormField id="captions" label="Post captions" optional hint="Paste captions you have permission to use. The AI only reads what you provide here." error={errors.captions?.message}>
                  <Textarea id="captions" disabled={busy} {...register('captions')} />
                </FormField>
              </>
            )}
            <FormField id="logo" label="Logo" optional>
              <Controller control={control} name="logo" render={({ field }) => <FileDropzone id="logo" label="Upload logo" max={1} files={field.value} onChange={field.onChange} />} />
            </FormField>
            <FormField id="images" label="Business images" optional>
              <Controller control={control} name="images" render={({ field }) => <FileDropzone id="images" label="Upload images" max={8} files={field.value} onChange={field.onChange} />} />
            </FormField>
            <div className="flex gap-2 pt-1">
              <Button type="submit" className="flex-1" loading={create.isPending} disabled={busy}><Sparkles className="h-4 w-4" />{busy ? 'Analyzing…' : 'Start analysis'}</Button>
              <Button type="button" variant="secondary" onClick={startNew} disabled={busy || create.isPending}><RotateCcw className="h-4 w-4" />Clear</Button>
            </div>
          </form>
        </Card>

        {/* Results */}
        <div className="space-y-6 xl:col-span-3">
          <Card className="p-5">
            <h2 className="mb-4 text-base font-semibold">Results</h2>
            {!activeId && (
              <EmptyState icon={Lightbulb} title="Your results will appear here" description="Fill in the business information and start the analysis. You'll see progress and then the business analysis." />
            )}
            {activeId && (
              <div className="space-y-4">
                <AnalysisView analysisId={activeId} />
                {active.data && !busy && (
                  <div className="flex flex-wrap gap-2">
                    <Button asChild><Link to={`/projects/${active.data.prospectId}`}>Open project <ArrowRight className="h-4 w-4" /></Link></Button>
                    <Button variant="secondary" onClick={startNew}>New analysis</Button>
                  </div>
                )}
              </div>
            )}
          </Card>

          <div className="grid gap-6 md:grid-cols-2">
            <Card className="p-5">
              <h2 className="mb-3 flex items-center gap-2 text-base font-semibold"><History className="h-4 w-4 text-brand-cyan" /> Analysis history</h2>
              {history.isLoading && <div className="space-y-2"><Skeleton className="h-10" /><Skeleton className="h-10" /></div>}
              {history.isError && <ErrorState onRetry={() => history.refetch()} />}
              {history.data?.data.length === 0 && <p className="py-4 text-sm text-muted">No analyses yet.</p>}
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
              {activity.data?.length === 0 && <p className="py-4 text-sm text-muted">No activity yet.</p>}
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
