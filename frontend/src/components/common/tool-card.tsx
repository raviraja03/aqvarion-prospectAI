import { ArrowRight, type LucideIcon } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Badge, Card } from '@/components/ui/misc'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export interface ToolCardProps {
  to: string
  icon: LucideIcon
  name: string
  description: string
  status: 'Available' | 'Coming soon'
  accent: 'cyan' | 'violet'
  compact?: boolean
}

export function ToolCard({ to, icon: Icon, name, description, status, accent, compact }: ToolCardProps) {
  return (
    <Card className="group relative overflow-hidden p-5 transition hover:border-brand-blue/50 hover:glow">
      <div className={cn('pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full opacity-20 blur-2xl', accent === 'cyan' ? 'bg-brand-cyan' : 'bg-brand-violet')} />
      <div className="relative">
        <div className="flex items-start justify-between">
          <div className={cn('grid h-11 w-11 place-items-center rounded-xl', accent === 'cyan' ? 'bg-brand-cyan/15 text-brand-cyan' : 'bg-brand-violet/15 text-brand-violet')}>
            <Icon className="h-5 w-5" />
          </div>
          <Badge tone={status === 'Available' ? 'success' : 'neutral'}>{status}</Badge>
        </div>
        <h3 className="mt-4 text-lg font-semibold">{name}</h3>
        <p className={cn('mt-1.5 text-sm text-muted', compact && 'line-clamp-2')}>{description}</p>
        <Button asChild variant="secondary" size="sm" className="mt-5 group-hover:border-brand-blue/60">
          <Link to={to}>Start <ArrowRight className="h-4 w-4" /></Link>
        </Button>
      </div>
    </Card>
  )
}
