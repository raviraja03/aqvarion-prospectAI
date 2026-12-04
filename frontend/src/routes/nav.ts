import { Bot, Globe2, FolderKanban, Camera, LayoutDashboard, RefreshCcw, Rocket, Settings, type LucideIcon } from 'lucide-react'

export interface NavItem { to: string; label: string; icon: LucideIcon; end?: boolean }

export const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/tools', label: 'AI Tools', icon: Bot, end: true },
  { to: '/tools/instagram', label: 'Instagram to Website', icon: Camera },
  { to: '/tools/redesign', label: 'Website Redesign', icon: RefreshCcw },
  { to: '/projects', label: 'My Projects', icon: FolderKanban },
  { to: '/demos', label: 'Published Demos', icon: Rocket },
  { to: '/settings', label: 'Settings', icon: Settings },
]

export const ROUTE_LABELS: Record<string, string> = {
  tools: 'AI Tools', instagram: 'Instagram to Website', redesign: 'Website Redesign',
  projects: 'My Projects', demos: 'Published Demos', settings: 'Settings',
}

export { Globe2 }
