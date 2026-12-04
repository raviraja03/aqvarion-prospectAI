import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query'
import { Bell, ChevronRight, LogOut, Menu, Search, UserCog } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/misc'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown'
import { ROUTE_LABELS } from '@/routes/nav'
import { overviewApi } from '@/services/overview'
import { useAuth } from '@/hooks/use-auth'
import { timeAgo } from '@/utils/format'

export function initials(name?: string) {
  return (name ?? '?').split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase()
}

function Breadcrumb() {
  const { pathname } = useLocation()
  const segs = pathname.split('/').filter(Boolean)
  const crumbs = [{ label: 'Overview', to: '/' }]
  let acc = ''
  segs.forEach((s, i) => {
    acc += `/${s}`
    const isId = segs[i - 1] === 'projects' && i > 0
    crumbs.push({ label: isId ? 'Project details' : ROUTE_LABELS[s] ?? s, to: acc })
  })
  const shown = segs.length ? crumbs.slice(1) : crumbs
  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 overflow-hidden whitespace-nowrap text-sm">
      {segs.length > 0 && <><Link to="/" className="text-muted hover:text-foreground">Home</Link><ChevronRight className="h-3.5 w-3.5 text-muted" /></>}
      {shown.map((c, i) => (
        <span key={c.to} className="flex items-center gap-1.5 min-w-0">
          {i > 0 && <ChevronRight className="h-3.5 w-3.5 text-muted" />}
          {i === shown.length - 1 ? <span className="truncate font-medium" aria-current="page">{c.label}</span> : <Link to={c.to} className="text-muted hover:text-foreground">{c.label}</Link>}
        </span>
      ))}
    </nav>
  )
}

function Notifications() {
  const qc = useQueryClient()
  const { data = [] } = useQuery({ queryKey: ['activity', 'notifications'], queryFn: () => overviewApi.activity(8) })
  const markRead = useMutation({ mutationFn: overviewApi.markAllRead, onSuccess: () => qc.invalidateQueries({ queryKey: ['activity'] }) })
  const unread = data.filter((a) => !a.read).length
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`} className="relative">
          <Bell className="h-[18px] w-[18px]" />
          {unread > 0 && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-brand-cyan ring-2 ring-surface" />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-80">
        <div className="flex items-center justify-between px-2 py-1.5">
          <span className="text-sm font-semibold">Notifications</span>
          <button disabled={!unread} onClick={() => markRead.mutate()} className="text-xs text-brand-cyan disabled:text-muted cursor-pointer disabled:cursor-default">Mark all read</button>
        </div>
        <DropdownMenuSeparator />
        {data.length === 0 && <p className="px-2 py-6 text-center text-sm text-muted">You're all caught up.</p>}
        {data.map((a) => (
          <DropdownMenuItem key={a.id} className="items-start" onSelect={(e) => e.preventDefault()}>
            <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${a.read ? 'bg-transparent' : 'bg-brand-cyan'}`} />
            <span><span className="block text-sm">{a.message}</span><span className="text-xs text-muted">{timeAgo(a.at)}</span></span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function Topbar({ onMenu, onSearch }: { onMenu: () => void; onSearch: () => void }) {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  return (
    <header className="flex h-16 shrink-0 items-center gap-3 border-b border-border bg-background/80 px-4 backdrop-blur sm:px-6">
      <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open menu" onClick={onMenu}><Menu className="h-5 w-5" /></Button>
      <div className="min-w-0 flex-1"><Breadcrumb /></div>
      <Badge tone="warning" className="hidden md:inline-flex" title="Data is mocked locally until the backend is connected">Demo data</Badge>
      <button onClick={onSearch} aria-label="Search" className="hidden h-10 w-64 items-center gap-2 rounded-xl border border-border bg-surface-2/60 px-3 text-sm text-muted hover:border-brand-blue/50 cursor-pointer md:flex">
        <Search className="h-4 w-4" /> Search… <kbd className="ml-auto rounded border border-border px-1.5 text-[10px]">Ctrl K</kbd>
      </button>
      <Button variant="ghost" size="icon" className="md:hidden" aria-label="Search" onClick={onSearch}><Search className="h-[18px] w-[18px]" /></Button>
      <Notifications />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button aria-label="User menu" className="grid h-9 w-9 place-items-center rounded-full bg-brand-gradient text-xs font-bold text-white cursor-pointer">{initials(user?.name)}</button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuLabel>{user?.email}</DropdownMenuLabel>
          <DropdownMenuItem onSelect={() => navigate('/settings')}><UserCog className="h-4 w-4" />Account settings</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem danger onSelect={() => { logout(); navigate('/login') }}><LogOut className="h-4 w-4" />Log out</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  )
}
