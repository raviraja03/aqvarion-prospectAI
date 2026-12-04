import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { Logo } from '@/components/common/logo'
import { FormField } from '@/components/common/form-field'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/form-controls'
import { useAuth } from '@/hooks/use-auth'
import { DEMO_CREDENTIALS } from '@/services/auth'

const schema = z.object({ email: z.email('Enter a valid email'), password: z.string().min(1, 'Enter your password') })
type V = z.infer<typeof schema>

export default function LoginPage() {
  const { user, login } = useAuth()
  const navigate = useNavigate()
  const from = (useLocation().state as { from?: string } | null)?.from ?? '/'
  const { register, handleSubmit, setValue, formState: { errors, isSubmitting } } = useForm<V>({ resolver: zodResolver(schema), defaultValues: { email: '', password: '' } })
  if (user) return <Navigate to={from} replace />

  const onSubmit = async (v: V) => {
    try { await login(v.email, v.password); navigate(from, { replace: true }) }
    catch (e) { toast.error((e as Error).message) }
  }

  return (
    <div className="relative grid min-h-full place-items-center overflow-hidden bg-navy-950 p-4">
      <div className="pointer-events-none absolute -left-32 -top-32 h-96 w-96 rounded-full bg-brand-blue/20 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-32 -right-32 h-96 w-96 rounded-full bg-brand-violet/20 blur-3xl" />
      <div className="relative w-full max-w-md rounded-3xl border border-border bg-surface p-8 shadow-2xl">
        <Logo />
        <h1 className="mt-6 text-2xl font-bold">Welcome back</h1>
        <p className="mt-1 text-sm"><span className="text-brand-gradient font-medium">Discover Businesses. Build Their Vision. Win Clients.</span></p>
        <form onSubmit={handleSubmit(onSubmit)} className="mt-6 space-y-4" noValidate>
          <FormField id="email" label="Email" error={errors.email?.message}><Input id="email" type="email" autoComplete="username" aria-invalid={!!errors.email} {...register('email')} /></FormField>
          <FormField id="password" label="Password" error={errors.password?.message}><Input id="password" type="password" autoComplete="current-password" aria-invalid={!!errors.password} {...register('password')} /></FormField>
          <Button type="submit" className="w-full" size="lg" loading={isSubmitting}>Sign in</Button>
        </form>
        <div className="mt-6 rounded-xl border border-border bg-surface-2/60 p-3 text-xs text-muted">
          <p className="font-medium text-foreground">Demo mode</p>
          <p className="mt-1">Backend auth is not connected yet. Use the demo account.</p>
          <button type="button" className="mt-2 text-brand-cyan hover:underline cursor-pointer" onClick={() => { setValue('email', DEMO_CREDENTIALS.email); setValue('password', DEMO_CREDENTIALS.password) }}>Fill demo credentials</button>
        </div>
      </div>
    </div>
  )
}
