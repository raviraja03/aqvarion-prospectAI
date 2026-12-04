import { Badge } from '@/components/ui/misc'
import type { Source } from '@/types'

const MAP: Record<Source, { label: string; tone: React.ComponentProps<typeof Badge>['tone']; hint: string }> = {
  extracted: { label: 'Extracted', tone: 'success', hint: 'Found in the website or public profile content' },
  user_provided: { label: 'User-provided', tone: 'blue', hint: 'Entered or edited by an admin' },
  inferred: { label: 'AI-inferred', tone: 'violet', hint: 'The AI’s inference — not a verified fact' },
  unknown: { label: 'Unknown', tone: 'neutral', hint: 'No information available' },
}

export function SourceBadge({ source }: { source?: Source }) {
  const m = MAP[source ?? 'unknown']
  return <Badge tone={m.tone} title={m.hint}>{m.label}</Badge>
}
