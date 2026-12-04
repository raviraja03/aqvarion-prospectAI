import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft } from 'lucide-react'
import { PageHeader } from '@/components/common/page-header'
import { Button } from '@/components/ui/button'
import { AnalysisView } from '@/features/analysis/analysis-view'
import { analysesApi } from '@/services/analyses'

export default function AnalysisPage() {
  const { id = '' } = useParams()
  const { data } = useQuery({ queryKey: ['analysis', id], queryFn: () => analysesApi.get(id) })
  return (
    <div>
      <Button asChild variant="ghost" size="sm" className="mb-3 -ml-2"><Link to={data ? `/projects/${data.prospectId}` : '/projects'}><ArrowLeft className="h-4 w-4" />Back</Link></Button>
      <PageHeader title={data ? `${data.prospect.displayName} — business analysis` : 'Business analysis'} description="What the AI understood about this business, and where each fact came from." />
      <AnalysisView analysisId={id} />
    </div>
  )
}
