import { Badge } from '@/components/ui/misc'
import type { DemoStatus, ProjectStatus, ToolType } from '@/types'

const PROJECT: Record<ProjectStatus, { label: string; tone: React.ComponentProps<typeof Badge>['tone'] }> = {
  draft: { label: 'Not analyzed', tone: 'neutral' },
  processing: { label: 'Processing', tone: 'blue' },
  ready: { label: 'Analysis ready', tone: 'cyan' },
  approved: { label: 'Approved', tone: 'success' },
  rejected: { label: 'Rejected', tone: 'danger' },
  published: { label: 'Published', tone: 'violet' },
  failed: { label: 'Failed', tone: 'danger' },
}
const DEMO: Record<DemoStatus, { label: string; tone: React.ComponentProps<typeof Badge>['tone'] }> = {
  active: { label: 'Live', tone: 'success' },
  expired: { label: 'Expired', tone: 'warning' },
  unpublished: { label: 'Unpublished', tone: 'neutral' },
}

export const ProjectStatusBadge = ({ status }: { status: ProjectStatus }) => (
  <Badge tone={PROJECT[status].tone}>{status === 'processing' && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />}{PROJECT[status].label}</Badge>
)
export const DemoStatusBadge = ({ status }: { status: DemoStatus }) => <Badge tone={DEMO[status].tone}>{DEMO[status].label}</Badge>
export const TypeBadge = ({ type }: { type: ToolType }) => (
  <Badge tone={type === 'instagram' ? 'violet' : 'cyan'}>{type === 'instagram' ? 'Instagram → Website' : 'Redesign'}</Badge>
)
