import { useEffect } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { FormField } from '@/components/common/form-field'
import { Button } from '@/components/ui/button'
import { Input, Textarea } from '@/components/ui/form-controls'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { analysesApi } from '@/services/analyses'
import { ApiError } from '@/services/api'
import { SECTION_TYPES } from '@/utils/constants'
import type { Analysis, AnalysisResult, EditPatch, Offering } from '@/types'

const lines = (s: string) => s.split('\n').map((l) => l.trim()).filter(Boolean)
const parseOfferings = (s: string): Offering[] => lines(s).map((l) => {
  const [name, ...rest] = l.split('|')
  return { name: name.trim(), description: rest.join('|').trim() || null }
})
const offeringsText = (o: Offering[]) => o.map((x) => (x.description ? `${x.name} | ${x.description}` : x.name)).join('\n')
const colorList = (s: string) => s.split(/[\s,]+/).map((c) => c.trim()).filter(Boolean)

const schema = z.object({
  businessName: z.string().trim().max(200),
  businessCategory: z.string().trim().max(120),
  businessDescription: z.string().trim().max(2000),
  targetAudience: z.string().trim().max(1000),
  brandTone: z.string().trim().max(300),
  visualStyle: z.string().trim().max(300),
  brandColors: z.string().refine((s) => colorList(s).every((c) => /^#[0-9a-fA-F]{6}$/.test(c)), 'Use hex colours like #0B1530, separated by commas'),
  services: z.string().max(4000),
  products: z.string().max(4000),
  websiteRequirements: z.string().max(4000),
  missingInformation: z.string().max(4000),
  recommendedSections: z.array(z.string()),
})
type V = z.infer<typeof schema>

const toForm = (r: AnalysisResult): V => ({
  businessName: r.businessName ?? '', businessCategory: r.businessCategory ?? '', businessDescription: r.businessDescription ?? '',
  targetAudience: r.targetAudience ?? '', brandTone: r.brandTone ?? '', visualStyle: r.visualStyle ?? '',
  brandColors: r.brandColors.join(', '), services: offeringsText(r.services), products: offeringsText(r.products),
  websiteRequirements: r.websiteRequirements.join('\n'), missingInformation: r.missingInformation.join('\n'),
  recommendedSections: r.recommendedSections,
})

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

function buildPatch(v: V, r: AnalysisResult): EditPatch {
  const next: EditPatch = {
    businessName: v.businessName || null, businessCategory: v.businessCategory || null, businessDescription: v.businessDescription || null,
    targetAudience: v.targetAudience || null, brandTone: v.brandTone || null, visualStyle: v.visualStyle || null,
    brandColors: colorList(v.brandColors).map((c) => c.toUpperCase()), services: parseOfferings(v.services), products: parseOfferings(v.products),
    websiteRequirements: lines(v.websiteRequirements), missingInformation: lines(v.missingInformation),
    recommendedSections: v.recommendedSections,
  }
  const patch: Record<string, unknown> = {}
  for (const [k, val] of Object.entries(next)) if (!same(val, (r as unknown as Record<string, unknown>)[k])) patch[k] = val
  return patch as EditPatch
}

export function EditAnalysisDialog({ analysis, open, onOpenChange }: { analysis: Analysis; open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient()
  const result = analysis.result!
  const { register, handleSubmit, reset, watch, setValue, setError, formState: { errors } } = useForm<V>({ resolver: zodResolver(schema), defaultValues: toForm(result) })
  useEffect(() => { if (open) reset(toForm(result)) }, [open, result, reset])
  const sections = watch('recommendedSections')

  const save = useMutation({
    mutationFn: (patch: EditPatch) => analysesApi.edit(analysis.id, patch),
    onSuccess: () => {
      toast.success('Business information updated')
      qc.invalidateQueries({ queryKey: ['analysis', analysis.id] })
      qc.invalidateQueries({ queryKey: ['projects'] })
      onOpenChange(false)
    },
    onError: (e: Error) => {
      if (e instanceof ApiError) for (const [k, m] of Object.entries(e.fieldErrors)) setError(k.split('.')[0] as keyof V, { message: m })
      toast.error('Could not save changes', { description: e.message })
    },
  })

  const onSubmit = (v: V) => {
    const patch = buildPatch(v, result)
    if (Object.keys(patch).length === 0) { toast.info('No changes to save'); return onOpenChange(false) }
    save.mutate(patch)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogTitle>Edit business information</DialogTitle>
        <DialogDescription>Correct anything the AI got wrong. Edited fields are marked as user-provided. The original AI output is kept.</DialogDescription>
        <form onSubmit={handleSubmit(onSubmit)} className="mt-5 space-y-4" noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField id="a-name" label="Business name" error={errors.businessName?.message}><Input id="a-name" {...register('businessName')} /></FormField>
            <FormField id="a-cat" label="Category" error={errors.businessCategory?.message}><Input id="a-cat" {...register('businessCategory')} /></FormField>
          </div>
          <FormField id="a-desc" label="Description" error={errors.businessDescription?.message}><Textarea id="a-desc" {...register('businessDescription')} /></FormField>
          <FormField id="a-aud" label="Target audience" error={errors.targetAudience?.message}><Textarea id="a-aud" className="min-h-16" {...register('targetAudience')} /></FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField id="a-tone" label="Brand tone" error={errors.brandTone?.message}><Input id="a-tone" {...register('brandTone')} /></FormField>
            <FormField id="a-style" label="Visual style" error={errors.visualStyle?.message}><Input id="a-style" {...register('visualStyle')} /></FormField>
          </div>
          <FormField id="a-colors" label="Brand colours" hint="Hex values, comma-separated" error={errors.brandColors?.message}><Input id="a-colors" placeholder="#0B1530, #22D3EE" {...register('brandColors')} /></FormField>
          <FormField id="a-services" label="Services" hint="One per line. Optional description after “|”" error={errors.services?.message}><Textarea id="a-services" {...register('services')} /></FormField>
          <FormField id="a-products" label="Products" hint="One per line. Optional description after “|”" error={errors.products?.message}><Textarea id="a-products" {...register('products')} /></FormField>
          <FormField id="a-req" label="Website requirements" hint="One per line" error={errors.websiteRequirements?.message}><Textarea id="a-req" {...register('websiteRequirements')} /></FormField>
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium">Recommended sections</legend>
            <div className="flex flex-wrap gap-2">
              {SECTION_TYPES.map((s) => {
                const on = sections.includes(s)
                return (
                  <label key={s} className={`cursor-pointer rounded-full border px-3 py-1 text-xs capitalize transition ${on ? 'border-brand-blue bg-brand-blue/15 text-foreground' : 'border-border text-muted hover:border-brand-blue/40'}`}>
                    <input type="checkbox" className="sr-only" checked={on} onChange={() => setValue('recommendedSections', on ? sections.filter((x) => x !== s) : [...sections, s], { shouldDirty: true })} />
                    {s}
                  </label>
                )
              })}
            </div>
          </fieldset>
          <FormField id="a-missing" label="Missing information" hint="One per line" error={errors.missingInformation?.message}><Textarea id="a-missing" {...register('missingInformation')} /></FormField>
          <div className="flex justify-end gap-2 pt-2">
            <DialogClose asChild><Button type="button" variant="ghost">Cancel</Button></DialogClose>
            <Button type="submit" loading={save.isPending}>Save changes</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
