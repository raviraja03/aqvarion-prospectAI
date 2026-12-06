import { Badge } from '@/components/ui/misc'
import type { DemoStatus, GenerationMode, LifecycleStatus, ProjectSummary, ProjectStatus, PublishingStatus, ToolType } from '@/types'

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

type Tone = React.ComponentProps<typeof Badge>['tone']
export const LIFECYCLE: Record<LifecycleStatus, { label: string; tone: Tone }> = {
  draft: { label: 'Not analyzed', tone: 'neutral' },
  analyzing: { label: 'Analyzing', tone: 'blue' },
  analyzed: { label: 'Analysis ready', tone: 'cyan' },
  analysis_failed: { label: 'Analysis failed', tone: 'danger' },
  generating: { label: 'Generating', tone: 'blue' },
  generation_failed: { label: 'Generation failed', tone: 'danger' },
  in_review: { label: 'In review', tone: 'warning' },
  approved: { label: 'Approved', tone: 'success' },
  rejected: { label: 'Rejected', tone: 'danger' },
  published: { label: 'Published', tone: 'violet' },
}
const PUBLISHING: Record<PublishingStatus, { label: string; tone: Tone }> = {
  not_published: { label: 'Not published', tone: 'neutral' },
  live: { label: 'Live', tone: 'success' },
  expired: { label: 'Expired', tone: 'warning' },
  unpublished: { label: 'Unpublished', tone: 'neutral' },
}
const GENERATION: Record<ProjectSummary['generationStatus'], { label: string; tone: Tone }> = {
  none: { label: 'Not generated', tone: 'neutral' },
  queued: { label: 'Queued', tone: 'blue' },
  generating: { label: 'Generating', tone: 'blue' },
  ready: { label: 'Ready', tone: 'success' },
  failed: { label: 'Failed', tone: 'danger' },
}
const pulse = <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />
export const LifecycleBadge = ({ status }: { status: LifecycleStatus }) => <Badge tone={LIFECYCLE[status].tone}>{(status === 'analyzing' || status === 'generating') && pulse}{LIFECYCLE[status].label}</Badge>
export const PublishingBadge = ({ status }: { status: PublishingStatus }) => <Badge tone={PUBLISHING[status].tone}>{PUBLISHING[status].label}</Badge>
export const GenerationBadge = ({ status }: { status: ProjectSummary['generationStatus'] }) => <Badge tone={GENERATION[status].tone}>{(status === 'queued' || status === 'generating') && pulse}{GENERATION[status].label}</Badge>
export const ModeBadge = ({ mode, short }: { mode: GenerationMode; short?: boolean }) => <Badge tone={mode === 'instagram' ? 'violet' : 'cyan'} className="whitespace-nowrap">{mode === 'instagram' ? (short ? 'Instagram' : 'Instagram → Website') : (short ? 'Redesign' : 'Website redesign')}</Badge>
