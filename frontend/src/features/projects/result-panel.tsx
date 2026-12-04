import { CheckCircle2, FlaskConical, Layers } from 'lucide-react'
import { Badge, Card } from '@/components/ui/misc'
import type { Project } from '@/types'

const SECTIONS: Record<string, string[]> = {
  default: ['Hero', 'About', 'Services', 'Gallery', 'Contact'],
  'Restaurant & Café': ['Hero', 'Menu highlights', 'About', 'Gallery', 'Location & hours'],
  'Real Estate': ['Hero', 'Featured listings', 'About', 'Services', 'Contact'],
}

/** Placeholder result view. Real AI output is introduced in Phase 2+. */
export function ResultPanel({ project }: { project: Project }) {
  const sections = SECTIONS[project.category] ?? SECTIONS.default
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3 rounded-xl border border-warning/30 bg-warning/5 p-3 text-sm">
        <FlaskConical className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
        <p className="text-muted"><span className="font-medium text-foreground">Sample output.</span> AI analysis and website generation are not connected yet — this is placeholder content for the Phase 1 experience.</p>
      </div>
      <Card className="p-4">
        <h4 className="flex items-center gap-2 text-sm font-semibold"><CheckCircle2 className="h-4 w-4 text-success" /> Detected business</h4>
        <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
          <div><dt className="text-xs text-muted">Business</dt><dd>{project.businessName}</dd></div>
          <div><dt className="text-xs text-muted">Category</dt><dd>{project.category}</dd></div>
          <div className="col-span-2"><dt className="text-xs text-muted">Source</dt><dd className="truncate">{project.sourceUrl}</dd></div>
          {project.description && <div className="col-span-2"><dt className="text-xs text-muted">Description <Badge className="ml-1">user-provided</Badge></dt><dd>{project.description}</dd></div>}
          {project.instructions && <div className="col-span-2"><dt className="text-xs text-muted">Redesign instructions</dt><dd>{project.instructions}</dd></div>}
          {project.assetNames.length > 0 && <div className="col-span-2"><dt className="text-xs text-muted">Uploaded files</dt><dd>{project.assetNames.join(', ')}</dd></div>}
        </dl>
      </Card>
      <Card className="p-4">
        <h4 className="flex items-center gap-2 text-sm font-semibold"><Layers className="h-4 w-4 text-brand-cyan" /> Suggested sections</h4>
        <div className="mt-3 flex flex-wrap gap-2">{sections.map((s) => <Badge key={s} tone="blue">{s}</Badge>)}</div>
      </Card>
    </div>
  )
}
