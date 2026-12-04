import { StrictMode, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { SiteConfig } from '@prospectai/shared'
import { SiteView, type ImageMap } from './renderer'
import { MSG_METRICS, MSG_READY, parseRender } from './protocol'

/**
 * Entry of the isolated website frame. It runs inside <iframe sandbox="allow-scripts ..."> without
 * allow-same-origin, so it has an opaque origin: no access to the app's storage, cookies or DOM.
 * It only accepts messages from its parent window, and reports measured layout health back to it.
 */
let runtimeErrors = 0
window.addEventListener('error', () => { runtimeErrors++ })
window.addEventListener('unhandledrejection', () => { runtimeErrors++ })
const nativeError = console.error
console.error = (...a: unknown[]) => { runtimeErrors++; nativeError(...a) }

async function measure(): Promise<void> {
  document.querySelectorAll('img').forEach((i) => { i.loading = 'eager' }) // lazy images are only checkable once requested
  await new Promise((r) => setTimeout(r, 500))
  const de = document.documentElement
  const ids = new Set(Array.from(document.querySelectorAll('[id]')).map((e) => e.id))
  const imgs = Array.from(document.images)
  window.parent.postMessage({
    type: MSG_METRICS,
    width: de.clientWidth,
    overflowX: de.scrollWidth > de.clientWidth + 1,
    brokenImages: imgs.filter((i) => i.complete && !i.naturalWidth).length + document.querySelectorAll('.hero-placeholder[role="img"]').length,
    brokenLinks: Array.from(document.querySelectorAll('a[href^="#"]')).filter((a) => { const h = a.getAttribute('href')!.slice(1); return h.length > 0 && !ids.has(h) }).length,
    errors: runtimeErrors,
  }, '*')
}

function Frame() {
  const [state, setState] = useState<{ config: SiteConfig; images: ImageMap; settled: boolean } | null>(null)
  const [invalid, setInvalid] = useState(false)
  const timer = useRef<number>(undefined)
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== window.parent) return
      const r = parseRender(e.data)
      if (!r) { setInvalid(true); runtimeErrors++; return }
      setInvalid(false)
      setState(r)
    }
    window.addEventListener('message', onMessage)
    window.parent.postMessage({ type: MSG_READY }, '*')
    return () => window.removeEventListener('message', onMessage)
  }, [])
  useEffect(() => {
    if (!state?.settled) return
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => { void measure() }, 300)
    return () => window.clearTimeout(timer.current)
  }, [state])
  if (invalid) return <div role="alert" style={{ padding: 32, font: '15px system-ui', color: '#b00020' }}>This website configuration is not valid and was not rendered.</div>
  if (!state) return <div style={{ padding: 32, font: '15px system-ui', color: '#667' }}>Loading preview…</div>
  return <SiteView config={state.config} images={state.images} />
}

createRoot(document.getElementById('site')!).render(<StrictMode><Frame /></StrictMode>)
