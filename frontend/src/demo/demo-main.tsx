import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { SiteConfigSchema, type SiteConfig } from '@prospectai/shared'
import { SiteView, type ImageMap } from '@/site/renderer'
import './demo.css'

/**
 * Entry of the public demo page (served by the API at /<slug>). One bundle renders every demo: the API puts
 * the demo's validated configuration into an inert JSON block, and this script re-validates it with the same
 * strict schema before rendering. The configuration is data only; nothing in it is ever executed.
 */
interface DemoData { config: SiteConfig; images: ImageMap; expiresAt: string }

/** Image URLs must be this demo's own optimised images; anything else in the payload is dropped. */
const IMAGE_URL = /^\/api\/public\/demos\/[a-z0-9-]{3,60}\/assets\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function readData(): DemoData | null {
  try {
    const raw = JSON.parse(document.getElementById('demo-data')?.textContent ?? '') as { config?: unknown; images?: Record<string, unknown>; demo?: { expiresAt?: unknown } }
    const parsed = SiteConfigSchema.safeParse(raw.config)
    if (!parsed.success) return null
    const images: ImageMap = {}
    for (const [id, url] of Object.entries(raw.images ?? {})) if (typeof url === 'string' && IMAGE_URL.test(url)) images[id] = url
    return { config: parsed.data, images, expiresAt: typeof raw.demo?.expiresAt === 'string' ? raw.demo.expiresAt : '' }
  } catch { return null }
}

const fmt = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat(undefined, { dateStyle: 'long' }).format(d) }

function DemoNotice({ expiresAt }: { expiresAt: string }) {
  const until = fmt(expiresAt)
  return (
    <aside className="demo-bar" aria-label="About this demo">
      <span><svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true"><path d="M16 5l9 20h-4.4l-1.8-4.4h-5.6L11.4 25H7z" fill="#22d3ee" /></svg><strong>AQVARION</strong> website demo</span>
      <span className="sep">·</span>
      <span>A preview, not a live website</span>
      {until && <><span className="sep">·</span><span>Available until {until}</span></>}
    </aside>
  )
}

const mount = document.getElementById('demo')!
const data = readData()
createRoot(mount).render(
  <StrictMode>
    {data
      ? <><SiteView config={data.config} images={data.images} /><DemoNotice expiresAt={data.expiresAt} /></>
      : <p className="boot err" role="alert">This demo could not be displayed.</p>}
  </StrictMode>,
)
