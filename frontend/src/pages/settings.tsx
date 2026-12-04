import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Moon, Sun } from 'lucide-react'
import { PageHeader } from '@/components/common/page-header'
import { FormField } from '@/components/common/form-field'
import { ConfirmDialog } from '@/components/common/confirm-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/form-controls'
import { Card } from '@/components/ui/misc'
import { useAuth } from '@/hooks/use-auth'
import { useTheme } from '@/hooks/use-theme'
import { resetDb } from '@/mocks/store'
import { cn } from '@/lib/utils'

const schema = z.object({ name: z.string().trim().min(2, 'Name is too short').max(60) })

export default function SettingsPage() {
  const { user, updateName } = useAuth()
  const { theme, setTheme } = useTheme()
  const qc = useQueryClient()
  const [confirmReset, setConfirmReset] = useState(false)
  const { register, handleSubmit, reset, formState: { errors, isDirty } } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), defaultValues: { name: user?.name ?? '' } })

  return (
    <div className="max-w-2xl space-y-6">
      <PageHeader title="Settings" description="Manage your profile and workspace preferences." />
      <Card className="p-5">
        <h2 className="mb-4 text-base font-semibold">Profile</h2>
        <form onSubmit={handleSubmit((v) => { updateName(v.name); reset({ name: v.name }); toast.success('Profile updated') })} className="space-y-4" noValidate>
          <FormField id="s-name" label="Full name" error={errors.name?.message}><Input id="s-name" {...register('name')} /></FormField>
          <FormField id="s-email" label="Email" hint="Email can't be changed in demo mode."><Input id="s-email" value={user?.email} disabled readOnly /></FormField>
          <Button type="submit" disabled={!isDirty}>Save changes</Button>
        </form>
      </Card>
      <Card className="p-5">
        <h2 className="mb-1 text-base font-semibold">Appearance</h2>
        <p className="mb-4 text-sm text-muted">Dark is the default AQVARION theme.</p>
        <div className="grid grid-cols-2 gap-3" role="radiogroup" aria-label="Theme">
          {([['dark', 'Dark', Moon], ['light', 'Light', Sun]] as const).map(([v, label, Icon]) => (
            <button key={v} role="radio" aria-checked={theme === v} onClick={() => setTheme(v)}
              className={cn('flex items-center gap-2 rounded-xl border p-3 text-sm cursor-pointer', theme === v ? 'border-brand-blue bg-brand-blue/10' : 'border-border hover:border-brand-blue/40')}><Icon className="h-4 w-4" />{label}</button>
          ))}
        </div>
      </Card>
      <Card className="p-5">
        <h2 className="mb-1 text-base font-semibold">Sample demo data</h2>
        <p className="mb-4 text-sm text-muted">Published demos are sample data stored in your browser until Phase 5. Prospects and analyses are real and stored on the server.</p>
        <Button variant="danger" onClick={() => setConfirmReset(true)}>Reset sample demos</Button>
      </Card>
      <ConfirmDialog open={confirmReset} onOpenChange={setConfirmReset} danger title="Reset sample demos?" description="Published demos shown in this browser (sample data until Phase 5) will be reset. Your prospects and analyses are stored on the server and are not affected." confirmLabel="Reset"
        onConfirm={() => { resetDb(); qc.invalidateQueries(); setConfirmReset(false); toast.success('Sample demos reset') }} />
    </div>
  )
}
