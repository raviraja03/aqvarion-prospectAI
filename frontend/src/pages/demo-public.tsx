import { useEffect } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { demosApi } from '@/services/demos'
import { LogoMark } from '@/components/common/logo'

/** Placeholder for the public demo route. Real rendering arrives in Phases 4–5. */
export default function DemoPublicPage() {
  const { slug = '' } = useParams()
  const { data, isLoading, isError } = useQuery({ queryKey: ['demo', slug], queryFn: () => demosApi.getBySlug(slug), retry: false })
  useEffect(() => {
    const m = document.createElement('meta')
    m.name = 'robots'
    m.content = 'noindex,nofollow'
    document.head.appendChild(m)
    return () => { m.remove() }
  }, [])

  const unavailable = isError || (data && data.status !== 'active')
  return (
    <div className="grid min-h-full place-items-center bg-navy-950 p-6 text-center text-white">
      <div className="max-w-md">
        <LogoMark className="mx-auto mb-5" />
        {isLoading && <p className="text-white/60">Loading demo…</p>}
        {unavailable && <><h1 className="text-2xl font-bold">Demo unavailable</h1><p className="mt-2 text-white/60">This demo has expired, was unpublished, or doesn't exist.</p></>}
        {data && !unavailable && <><h1 className="text-2xl font-bold">{data.businessName}</h1><p className="mt-2 text-white/60">Website demo preview — the generated website renders here once the demo engine is built.</p></>}
        <p className="mt-8 text-xs text-white/40">Demo by AQVARION</p>
      </div>
    </div>
  )
}
