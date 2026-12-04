import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { FileText, Search } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { NAV_ITEMS } from '@/routes/nav'
import { projectsApi } from '@/services/projects'
import { useDebounce } from '@/hooks/use-debounce'

export function SearchDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [q, setQ] = useState('')
  const dq = useDebounce(q, 200)
  const navigate = useNavigate()
  const { data } = useQuery({ queryKey: ['search', dq], queryFn: () => projectsApi.list({ q: dq, pageSize: 5 }), enabled: open && dq.trim().length > 0 })
  const pages = NAV_ITEMS.filter((n) => n.label.toLowerCase().includes(q.trim().toLowerCase()))

  const go = (to: string) => { onOpenChange(false); setQ(''); navigate(to) }

  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) setQ('') }}>
      <DialogContent className="top-[20%] -translate-y-0 p-0">
        <DialogTitle className="sr-only">Search</DialogTitle>
        <DialogDescription className="sr-only">Search pages and projects</DialogDescription>
        <div className="flex items-center gap-2 border-b border-border px-4">
          <Search className="h-4 w-4 text-muted" />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search pages and projects…" aria-label="Search" className="h-12 flex-1 bg-transparent text-sm outline-none placeholder:text-muted" />
        </div>
        <div className="max-h-80 overflow-y-auto p-2">
          {pages.length > 0 && <p className="px-2 py-1 text-xs text-muted">Pages</p>}
          {pages.map((n) => (
            <button key={n.to} onClick={() => go(n.to)} className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-sm hover:bg-surface-2 cursor-pointer"><n.icon className="h-4 w-4 text-brand-cyan" />{n.label}</button>
          ))}
          {q.trim() && <p className="px-2 py-1 text-xs text-muted">Projects</p>}
          {data?.data.map((p) => (
            <button key={p.id} onClick={() => go(`/projects/${p.id}`)} className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left text-sm hover:bg-surface-2 cursor-pointer"><FileText className="h-4 w-4 text-brand-violet" /><span className="truncate">{p.name}</span><span className="ml-auto truncate text-xs text-muted">{p.businessName}</span></button>
          ))}
          {q.trim() && data && data.data.length === 0 && pages.length === 0 && <p className="px-2 py-8 text-center text-sm text-muted">No results for "{q}"</p>}
        </div>
      </DialogContent>
    </Dialog>
  )
}
