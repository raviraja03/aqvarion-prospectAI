import { PageHeader } from '@/components/common/page-header'
import { ToolCard } from '@/components/common/tool-card'
import { TOOLS } from '@/features/tools/tool-config'

export default function ToolsPage() {
  return (
    <div>
      <PageHeader title="AI Tools" description="Choose a tool to open its dedicated workspace." />
      <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
        {Object.values(TOOLS).map((t) => <ToolCard key={t.type} to={t.route} icon={t.icon} name={t.name} description={t.description} status={t.status} accent={t.accent} />)}
      </div>
    </div>
  )
}
