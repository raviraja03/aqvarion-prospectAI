import { useEffect, useRef, useState } from 'react'
import type { SiteConfig } from '@prospectai/shared'
import { apiBlob } from '@/services/api'
import { MSG_READY, MSG_RENDER } from '@/site/protocol'
import type { AssetInfo } from '@/types'

export type Device = 'mobile' | 'tablet' | 'desktop'
/** Logical viewport width of each device; the frame is scaled down to fit when the panel is narrower. */
export const DEVICE_WIDTH: Record<Device, number> = { mobile: 390, tablet: 820, desktop: 1280 }

const cache = new Map<string, Promise<string>>()
const toDataUrl = (b: Blob) => new Promise<string>((resolve, reject) => {
  const r = new FileReader()
  r.onload = () => resolve(String(r.result)); r.onerror = () => reject(r.error); r.readAsDataURL(b)
})
/** Images sit behind auth, so the host fetches them and hands the frame data URLs (the frame has no credentials). */
function loadImage(a: AssetInfo): Promise<string> {
  let p = cache.get(a.id)
  if (!p) { p = apiBlob(a.url.replace(/^\/api\/v1/, '')).then(toDataUrl); cache.set(a.id, p); p.catch(() => cache.delete(a.id)) }
  return p
}

/**
 * Renders a website inside a sandboxed iframe (scripts only; no same-origin, no forms, no top navigation),
 * so generated sites are isolated from the workspace app: separate origin, storage and DOM.
 */
export function PreviewFrame({ config, assets, device, title }: { config: SiteConfig; assets: AssetInfo[]; device: Device; title: string }) {
  const ref = useRef<HTMLIFrameElement>(null)
  const outer = useRef<HTMLDivElement>(null)
  const [ready, setReady] = useState(false)
  const [images, setImages] = useState<Record<string, string>>({})
  const [box, setBox] = useState({ w: 0, h: 0 })

  useEffect(() => {
    const onMsg = (e: MessageEvent) => { if (e.source === ref.current?.contentWindow && (e.data as { type?: string })?.type === MSG_READY) setReady(true) }
    window.addEventListener('message', onMsg)
    return () => window.removeEventListener('message', onMsg)
  }, [])

  useEffect(() => {
    let cancelled = false
    const wanted = assets.filter((a) => JSON.stringify(config).includes(a.id))
    Promise.all(wanted.map(async (a) => [a.id, await loadImage(a).catch(() => '')] as const)).then((entries) => {
      if (!cancelled) setImages(Object.fromEntries(entries.filter(([, v]) => v)))
    })
    return () => { cancelled = true }
  }, [config, assets])

  useEffect(() => {
    if (ready) ref.current?.contentWindow?.postMessage({ type: MSG_RENDER, config, images }, '*')
  }, [ready, config, images])

  useEffect(() => {
    const el = outer.current
    if (!el) return
    const measure = () => setBox({ w: el.clientWidth, h: el.clientHeight })
    const ro = new ResizeObserver(measure)
    ro.observe(el); measure()
    return () => ro.disconnect()
  }, [])

  const w = DEVICE_WIDTH[device]
  const pad = box.w < 640 ? 0 : 32
  const scale = box.w ? Math.min(1, (box.w - pad) / w) : 1
  const frameH = box.h ? Math.max(480, (box.h - pad) / scale) : 600
  return (
    <div ref={outer} className="flex h-full w-full justify-center overflow-auto bg-surface-2 sm:p-4">
      <div style={{ width: w * scale, height: frameH * scale, flex: 'none' }}>
        <iframe
          ref={ref}
          title={title}
          src="/site.html"
          sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
          referrerPolicy="no-referrer"
          data-testid="site-preview"
          className="rounded-md border border-border bg-white shadow-xl"
          style={{ width: w, height: frameH, transform: `scale(${scale})`, transformOrigin: 'top left' }}
        />
      </div>
    </div>
  )
}
