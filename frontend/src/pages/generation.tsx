import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft } from 'lucide-react'
import { PageHeader } from '@/components/common/page-header'
import { Button } from '@/components/ui/button'
import { GenerationView } from '@/features/generation/generation-view'
import { generationsApi } from '@/services/generations'

export default function GenerationPage() {
  const { id = '' } = useParams()
  const { data } = useQuery({ queryKey: ['generation', id], queryFn: () => generationsApi.get(id) })
  return (
    <div>
      <Button asChild variant="ghost" size="sm" className="mb-3 -ml-2">
        <Link to={data ? `/analyses/${data.analysisId}` : '/projects'}><ArrowLeft className="h-4 w-4" />Back to analysis</Link>
      </Button>
      <PageHeader title={data ? `${data.prospect.displayName} — website` : 'Website'} description="Review the automatically generated website, then approve or reject it. Every version is kept." />
      <GenerationView generationId={id} />
    </div>
  )
}
