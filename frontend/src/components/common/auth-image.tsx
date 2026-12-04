import { useEffect, useState } from 'react'
import { apiBlob } from '@/services/api'

/** Images are served behind auth, so fetch them with the token and render from an object URL. */
export function AuthImage({ path, alt, className }: { path: string; alt: string; className?: string }) {
  const [src, setSrc] = useState<string>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let url: string | undefined
    let cancelled = false
    apiBlob(path.replace(/^\/api\/v1/, '')).then((b) => {
      if (cancelled) return
      url = URL.createObjectURL(b)
      setSrc(url)
    }).catch(() => !cancelled && setFailed(true))
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url) }
  }, [path])
  if (failed) return <div className={`grid place-items-center bg-surface-2 text-xs text-muted ${className ?? ''}`}>Unavailable</div>
  if (!src) return <div className={`animate-pulse bg-surface-2 ${className ?? ''}`} />
  return <img src={src} alt={alt} className={className} />
}
