import { cn } from '@/lib/utils'

export function LogoMark({ className }: { className?: string }) {
  return (
    <div className={cn('grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-navy-900 ring-1 ring-white/10', className)}>
      <svg viewBox="0 0 32 32" className="h-6 w-6" aria-hidden>
        <defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#22d3ee" /><stop offset=".5" stopColor="#3b82f6" /><stop offset="1" stopColor="#8b5cf6" /></linearGradient></defs>
        <path d="M16 5l9 20h-4.4l-1.8-4.4h-5.6L11.4 25H7z" fill="url(#lg)" />
      </svg>
    </div>
  )
}

export function Logo({ collapsed }: { collapsed?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <LogoMark />
      {!collapsed && (
        <div className="leading-tight">
          <div className="font-display text-sm font-bold tracking-wide">AQVARION</div>
          <div className="text-[11px] text-brand-gradient font-medium">ProspectAI</div>
        </div>
      )}
    </div>
  )
}
