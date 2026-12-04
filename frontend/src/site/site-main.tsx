import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { SiteConfig } from '@prospectai/shared'
import { SiteView, type ImageMap } from './renderer'
import { MSG_READY, parseRender } from './protocol'

/**
 * Entry of the isolated website frame. It runs inside <iframe sandbox="allow-scripts ..."> without
 * allow-same-origin, so it has an opaque origin: no access to the app's storage, cookies or DOM.
 * It only accepts messages from its parent window.
 */
function Frame() {
  const [state, setState] = useState<{ config: SiteConfig; images: ImageMap } | null>(null)
  const [invalid, setInvalid] = useState(false)
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== window.parent) return
      const r = parseRender(e.data)
      if (!r) { setInvalid(true); return }
      setInvalid(false)
      setState(r)
    }
    window.addEventListener('message', onMessage)
    window.parent.postMessage({ type: MSG_READY }, '*')
    return () => window.removeEventListener('message', onMessage)
  }, [])
  if (invalid) return <div style={{ padding: 32, font: '15px system-ui', color: '#b00020' }}>This website configuration is not valid and was not rendered.</div>
  if (!state) return <div style={{ padding: 32, font: '15px system-ui', color: '#667' }}>Loading preview…</div>
  return <SiteView config={state.config} images={state.images} />
}

createRoot(document.getElementById('site')!).render(<StrictMode><Frame /></StrictMode>)
