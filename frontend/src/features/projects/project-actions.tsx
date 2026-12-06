import { useEffect } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { FormField } from '@/components/common/form-field'
import { Button } from '@/components/ui/button'
import { Input, Select } from '@/components/ui/form-controls'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { projectsApi } from '@/services/projects'
import { CATEGORIES } from '@/utils/constants'
import type { Project, ProjectSummary } from '@/types'

const editSchema = z.object({
  name: z.string().trim().min(2, 'Name is too short').max(80),
  businessName: z.string().trim().min(2, 'Business name is too short').max(80),
  category: z.string().min(1, 'Select a category'),
})
type EditValues = z.infer<typeof editSchema>

export function EditProjectDialog({ project, onClose }: { project: Pick<Project | ProjectSummary, 'id' | 'name' | 'businessName' | 'category'> | null; onClose: () => void }) {
  const qc = useQueryClient()
  const { register, handleSubmit, reset, formState: { errors } } = useForm<EditValues>({ resolver: zodResolver(editSchema) })
  useEffect(() => { if (project) reset({ name: project.name, businessName: project.businessName, category: project.category ?? 'Other' }) }, [project, reset])
  const save = useMutation({
    mutationFn: (v: EditValues) => projectsApi.update(project!.id, { projectName: v.name, businessName: v.businessName, category: v.category }),
    onSuccess: () => {
      toast.success('Project updated')
      qc.invalidateQueries({ queryKey: ['projects'] })
      qc.invalidateQueries({ queryKey: ['project'] })
      onClose()
    },
    onError: (e: Error) => toast.error(e.message),
  })
  return (
    <Dialog open={!!project} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogTitle>Edit project details</DialogTitle>
        <DialogDescription>Update the project's name and business details. Generated websites are never edited manually.</DialogDescription>
        <form onSubmit={handleSubmit((v) => save.mutate(v))} className="mt-5 space-y-4" noValidate>
          <FormField id="e-name" label="Project name" error={errors.name?.message}><Input id="e-name" {...register('name')} /></FormField>
          <FormField id="e-biz" label="Business name" error={errors.businessName?.message}><Input id="e-biz" {...register('businessName')} /></FormField>
          <FormField id="e-cat" label="Category" error={errors.category?.message}>
            <Select id="e-cat" {...register('category')}>{CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}</Select>
          </FormField>
          <div className="flex justify-end gap-2 pt-2">
            <DialogClose asChild><Button type="button" variant="ghost">Cancel</Button></DialogClose>
            <Button type="submit" loading={save.isPending}>Save changes</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function useDeleteProject(onDone?: () => void) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => projectsApi.remove(id),
    onSuccess: () => {
      toast.success('Project deleted')
      qc.invalidateQueries({ queryKey: ['projects'] })
      qc.invalidateQueries({ queryKey: ['overview'] })
      qc.invalidateQueries({ queryKey: ['activity'] })
      onDone?.()
    },
    onError: (e: Error) => toast.error(e.message),
  })
}
