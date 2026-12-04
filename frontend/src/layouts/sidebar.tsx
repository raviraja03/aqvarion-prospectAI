import { NavLink, useNavigate } from 'react-router-dom'
import { ChevronsLeft, ChevronsRight, LogOut, UserCog } from 'lucide-react'
import { Logo } from '@/components/common/logo'
import { Tip } from '@/components/ui/tooltip'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown'
import { NAV_ITEMS } from '@/routes/nav'
import { useAuth } from '@/hooks/use-auth'
import { cn } from '@/lib/utils'
import { initials } from './topbar'

interface Props { collapsed: boolean; onToggle: () => void; onNavigate?: () => void; mobile?: boolean }

export function Sidebar({ collapsed, onToggle, onNavigate, mobile }: Props) {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const narrow = collapsed && !mobile

  return (
    <aside className={cn('flex h-full flex-col border-r border-border bg-surface transition-[width] duration-200', narrow ? 'w-[72px]' : 'w-64')}>
      <div className={cn('flex h-16 items-center border-b border-border px-4', narrow ? 'justify-center' : 'justify-between')}>
        <Logo collapsed={narrow} />
        {!mobile && !narrow && (
          <button aria-label="Collapse sidebar" onClick={onToggle} className="rounded-lg p-1.5 text-muted hover:bg-surface-2 hover:text-foreground cursor-pointer"><ChevronsLeft className="h-4 w-4" /></button>
        )}
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto p-3" aria-label="Main">
        {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => {
          const link = (
            <NavLink key={to} to={to} end={end} onClick={onNavigate}
              className={({ isActive }) => cn(
                'flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition',
                narrow && 'justify-center px-0',
                isActive ? 'bg-brand-blue/15 text-foreground ring-1 ring-brand-blue/30' : 'text-muted hover:bg-surface-2 hover:text-foreground',
              )}>
              {({ isActive }) => (<>
                <Icon className={cn('h-[18px] w-[18px] shrink-0', isActive && 'text-brand-cyan')} />
                {!narrow && <span className="truncate">{label}</span>}
              </>)}
            </NavLink>
          )
          return narrow ? <Tip key={to} label={label}>{link}</Tip> : link
        })}
        {narrow && (
          <button aria-label="Expand sidebar" onClick={onToggle} className="mt-2 flex w-full justify-center rounded-xl py-2.5 text-muted hover:bg-surface-2 hover:text-foreground cursor-pointer"><ChevronsRight className="h-4 w-4" /></button>
        )}
      </nav>

      <div className="border-t border-border p-3">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button className={cn('flex w-full items-center gap-3 rounded-xl p-2 text-left hover:bg-surface-2 cursor-pointer', narrow && 'justify-center')} aria-label="Account menu">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand-gradient text-xs font-bold text-white">{initials(user?.name)}</span>
              {!narrow && (
                <span className="min-w-0 leading-tight">
                  <span className="block truncate text-sm font-medium">{user?.name}</span>
                  <span className="block truncate text-xs text-muted">{user?.email}</span>
                </span>
              )}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start">
            <DropdownMenuLabel>Signed in as {user?.role}</DropdownMenuLabel>
            <DropdownMenuItem onSelect={() => { navigate('/settings'); onNavigate?.() }}><UserCog className="h-4 w-4" />Account settings</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem danger onSelect={() => { logout(); navigate('/login') }}><LogOut className="h-4 w-4" />Log out</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </aside>
  )
}
