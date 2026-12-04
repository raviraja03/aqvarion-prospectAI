import { useEffect, useRef, useState } from 'react'
import type { SiteConfig } from '@prospectai/shared'
import { apiBlob } from '@/services/api'
import { MSG_READY, MSG_RENDER, parseMetrics, type FrameMetrics } from '@/site/protocol'
import type { AssetInfo, LiveChecks } from '@/types'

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

/** Loads the images a config references. `settled` is true once every request finished (successfully or not). */
function useSiteImages(config: SiteConfig, assets: AssetInfo[]) {
  const [state, setState] = useState<{ images: Record<string, string>; settled: boolean }>({ images: {}, settled: false })
  useEffect(() => {
    let cancelled = false
    const text = JSON.stringify(config)
    const wanted = assets.filter((a) => text.includes(a.id))
    setState((s) => ({ ...s, settled: false }))
    Promise.all(wanted.map(async (a) => [a.id, await loadImage(a).catch(() => '')] as const)).then((entries) => {
      if (!cancelled) setState({ images: Object.fromEntries(entries.filter(([, v]) => v)), settled: true })
    })
    return () => { cancelled = true }
  }, [config, assets])
  return state
}

/** Posts the config to a frame once it announced itself, and again whenever the config or images change. */
function useFrameChannel(ref: React.RefObject<HTMLIFrameElement | null>, config: SiteConfig, assets: AssetInfo[], onMetrics?: (m: FrameMetrics) => void) {
  const [ready, setReady] = useState(false)
  const { images, settled } = useSiteImages(config, assets)
  const cb = useRef(onMetrics); cb.current = onMetrics
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.source !== ref.current?.contentWindow) return
      if ((e.data as { type?: string })?.type === MSG_READY) setReady(true)
      const m = parseMetrics(e.data)
      if (m) cb.current?.(m)
    }
    window.addEventListener('message', onMsg)
    return () => window.removeEventListener('message', onMsg)
  }, [ref])
  useEffect(() => {
    if (ready) ref.current?.contentWindow?.postMessage({ type: MSG_RENDER, config, images, settled }, '*')
  }, [ready, config, images, settled, ref])
}

const SANDBOX = 'allow-scripts allow-popups allow-popups-to-escape-sandbox' // no allow-same-origin: opaque origin

/**
 * Renders a website inside a sandboxed iframe (scripts only; no same-origin, no forms, no top navigation),
 * so generated sites are isolated from the workspace app: separate origin, storage and DOM.
 */
export function PreviewFrame({ config, assets, device, title }: { config: SiteConfig; assets: AssetInfo[]; device: Device; title: string }) {
  const ref = useRef<HTMLIFrameElement>(null)
  const outer = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState({ w: 0, h: 0 })
  useFrameChannel(ref, config, assets)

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
          sandbox={SANDBOX}
          referrerPolicy="no-referrer"
          data-testid="site-preview"
          data-device={device}
          className="block rounded-md border-0 bg-white shadow-xl ring-1 ring-border"
          style={{ width: w, height: frameH, transform: `scale(${scale})`, transformOrigin: 'top left' }}
        />
      </div>
    </div>
  )
}

function ProbeFrame({ config, assets, device, onMetrics }: { config: SiteConfig; assets: AssetInfo[]; device: Device; onMetrics: (d: Device, m: FrameMetrics) => void }) {
  const ref = useRef<HTMLIFrameElement>(null)
  useFrameChannel(ref, config, assets, (m) => onMetrics(device, m))
  return <iframe ref={ref} title={`${device} layout check`} src="/site.html" sandbox={SANDBOX} referrerPolicy="no-referrer" tabIndex={-1} aria-hidden="true"
    style={{ position: 'fixed', left: -10000, top: 0, width: DEVICE_WIDTH[device], height: 900, border: 0, visibility: 'hidden', pointerEvents: 'none' }} />
}

/**
 * Renders the website offscreen at mobile, tablet and desktop widths and reports what the browser actually
 * measured: horizontal overflow, broken images, broken in-page links and runtime errors.
 */
export function ResponsiveProbe({ config, assets, onResult }: { config: SiteConfig; assets: AssetInfo[]; onResult: (r: LiveChecks & { perDevice: Record<Device, FrameMetrics> }) => void }) {
  const got = useRef<Partial<Record<Device, FrameMetrics>>>({})
  const cb = useRef(onResult); cb.current = onResult
  const key = JSON.stringify(config)
  useEffect(() => { got.current = {} }, [key])
  const onMetrics = (d: Device, m: FrameMetrics) => {
    got.current[d] = m
    const all = Object.values(got.current)
    if (all.length < 3) return
    cb.current({
      width: DEVICE_WIDTH.mobile,
      overflowX: all.some((x) => x.overflowX), brokenImages: Math.max(...all.map((x) => x.brokenImages)),
      brokenLinks: Math.max(...all.map((x) => x.brokenLinks)), errors: all.reduce((n, x) => n + x.errors, 0),
      perDevice: got.current as Record<Device, FrameMetrics>,
    })
  }
  return <>{(['mobile', 'tablet', 'desktop'] as const).map((d) => <ProbeFrame key={`${d}-${key.length}`} config={config} assets={assets} device={d} onMetrics={onMetrics} />)}</>
}
