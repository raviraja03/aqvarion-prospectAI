// Creates demo prospects in several categories through the public API, runs analysis, enriches the
// analysis with facts "confirmed" by an admin, uploads generated placeholder images and generates a
// website for each. All businesses are fictional.
//
//   API_URL=http://localhost:4010/api/v1 SEED_ADMIN_EMAIL=... SEED_ADMIN_PASSWORD=... npx tsx scripts/seed-demos.ts
import zlib from 'node:zlib'

const API = process.env.API_URL ?? 'http://localhost:4000/api/v1'
const EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@aqvarion.com'
const PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? 'prospect-demo'

// ---- tiny PNG encoder for placeholder photos (no dependencies) ----
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
const chunk = (type: string, data: Buffer) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td))
  return Buffer.concat([len, td, c])
}
const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
function png(w: number, h: number, a: string, b: string, seed: number): Buffer {
  const [r1, g1, b1] = hex(a), [r2, g2, b2] = hex(b)
  const raw = Buffer.alloc((w * 3 + 1) * h)
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0
    for (let x = 0; x < w; x++) {
      const t = (x / w + y / h) / 2
      const wave = Math.sin((x + seed * 90) / 70) * Math.cos((y - seed * 40) / 55) * 0.12
      const k = Math.min(1, Math.max(0, t + wave))
      const o = y * (w * 3 + 1) + 1 + x * 3
      raw[o] = r1 + (r2 - r1) * k; raw[o + 1] = g1 + (g2 - g1) * k; raw[o + 2] = b1 + (b2 - b1) * k
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

interface Demo {
  handle: string; category: string; name: string; description: string; captions: string
  result: Record<string, unknown>; palette: [string, string]; images: number
}

const DEMOS: Demo[] = [
  {
    handle: 'olive.and.ember', category: 'Restaurant & Café', name: 'Olive & Ember',
    description: 'Olive & Ember is a neighbourhood restaurant cooking Mediterranean food over a wood fire. Seasonal vegetables, flatbreads and slow-cooked dishes.',
    captions: 'Fire is lit by 5pm.\nFlatbreads, charred vegetables and slow-cooked lamb.\nBrunch on weekends.',
    result: {
      businessName: 'Olive & Ember', businessCategory: 'Restaurant', brandColors: ['#9A3B26', '#C99A3B'], brandTone: 'Warm, relaxed and generous', visualStyle: 'Rustic, candle-lit, natural textures',
      businessDescription: 'Olive & Ember is a neighbourhood restaurant cooking Mediterranean food over a wood fire, with seasonal vegetables, flatbreads and slow-cooked dishes.',
      targetAudience: 'Local diners who enjoy sharing plates',
      services: [{ name: 'Dinner service', description: 'Wood-fired Mediterranean dishes for sharing.' }, { name: 'Weekend brunch', description: null }, { name: 'Private dining', description: null }],
      products: [{ name: 'Wood-fired flatbreads', description: 'Baked in the fire and served warm.' }, { name: 'Charred seasonal vegetables', description: null }, { name: 'Slow-cooked lamb', description: null }],
    },
    palette: ['#9A3B26', '#E8C27A'], images: 5,
  },
  {
    handle: 'northwind.treks', category: 'Events & Hospitality', name: 'Northwind Treks',
    description: 'Northwind Treks organises guided mountain treks and cultural walking tours for small groups.',
    captions: 'Small groups, local guides.\nSunrise ridge walks.\nVillage homestays on selected routes.',
    result: {
      businessName: 'Northwind Treks', businessCategory: 'Travel and tourism', brandColors: ['#0F5C73', '#E07A2F'], brandTone: 'Adventurous and welcoming', visualStyle: 'Big landscapes, natural light',
      businessDescription: 'Northwind Treks organises guided mountain treks and cultural walking tours for small groups, with local guides and village homestays on selected routes.',
      targetAudience: 'Travellers who like walking holidays in small groups',
      services: [{ name: 'Guided mountain treks', description: 'Multi-day routes led by local guides.' }, { name: 'Cultural walking tours', description: null }, { name: 'Sunrise ridge walks', description: null }, { name: 'Village homestays', description: 'Available on selected routes.' }],
      products: [],
    },
    palette: ['#0F5C73', '#9AD1C4'], images: 6,
  },
  {
    handle: 'pulse.strength.studio', category: 'Fitness & Wellness', name: 'Pulse Strength Studio',
    description: 'Pulse Strength Studio is a small training studio offering personal training, small-group strength classes and mobility sessions.',
    captions: 'Strength classes in groups of up to eight.\nOne-to-one coaching.\nMobility Monday.',
    result: {
      businessName: 'Pulse Strength Studio', businessCategory: 'Fitness studio', brandColors: ['#1F2937', '#F97316'], brandTone: 'Energetic, direct and encouraging', visualStyle: 'High contrast, dark interiors, motion',
      businessDescription: 'Pulse Strength Studio is a small training studio offering personal training, small-group strength classes and mobility sessions.',
      targetAudience: 'Adults who want structured strength training',
      services: [{ name: 'Personal training', description: 'One-to-one coaching.' }, { name: 'Small-group strength classes', description: 'Groups of up to eight.' }, { name: 'Mobility sessions', description: null }],
      products: [],
    },
    palette: ['#111827', '#F97316'], images: 4,
  },
  {
    handle: 'harbor.pine.realty', category: 'Real Estate', name: 'Harbor & Pine Realty',
    description: 'Harbor & Pine Realty is a boutique real estate agency helping people buy, sell and rent homes.',
    captions: 'Buying, selling and renting.\nNeighbourhood guides.',
    result: {
      businessName: 'Harbor & Pine Realty', businessCategory: 'Real estate agency', brandColors: ['#1E3A5F', '#B08D57'], brandTone: 'Calm, professional and trustworthy', visualStyle: 'Clean, architectural, natural light',
      businessDescription: 'Harbor & Pine Realty is a boutique real estate agency helping people buy, sell and rent homes.',
      targetAudience: 'Home buyers, sellers and renters',
      services: [{ name: 'Buying support', description: null }, { name: 'Selling and marketing', description: null }, { name: 'Rental management', description: null }],
      products: [],
    },
    palette: ['#1E3A5F', '#D9C6A5'], images: 4,
  },
  {
    handle: 'luma.skin.studio', category: 'Salon & Beauty', name: 'Luma Skin Studio',
    description: 'Luma Skin Studio is a skin and beauty studio offering facials, brow shaping and nail care.',
    captions: 'Facials tailored to your skin.\nBrow shaping.\nNail care.',
    result: {
      businessName: 'Luma Skin Studio', businessCategory: 'Beauty studio', brandColors: ['#B4637A', '#E9C9B5'], brandTone: 'Soft, calm and caring', visualStyle: 'Airy, neutral tones, close-up textures',
      businessDescription: 'Luma Skin Studio is a skin and beauty studio offering facials, brow shaping and nail care.',
      targetAudience: 'People looking for relaxed skin and beauty treatments',
      services: [{ name: 'Facials', description: 'Tailored to your skin.' }, { name: 'Brow shaping', description: null }, { name: 'Nail care', description: null }],
      products: [],
    },
    palette: ['#B4637A', '#F3DDD0'], images: 4,
  },
  {
    handle: 'brightline.accounting', category: 'Other', name: 'Brightline Accounting',
    description: 'Brightline Accounting provides bookkeeping, tax preparation and payroll support for small businesses.',
    captions: 'Bookkeeping, tax preparation and payroll.',
    result: {
      businessName: 'Brightline Accounting', businessCategory: 'Accounting', brandColors: ['#14532D'], brandTone: 'Clear and dependable', visualStyle: 'Simple, structured',
      businessDescription: 'Brightline Accounting provides bookkeeping, tax preparation and payroll support for small businesses.',
      targetAudience: 'Small business owners',
      services: [{ name: 'Bookkeeping', description: null }, { name: 'Tax preparation', description: null }, { name: 'Payroll support', description: null }],
      products: [],
    },
    palette: ['#14532D', '#86EFAC'], images: 0,
  },
]

async function call<T>(path: string, init: RequestInit & { token?: string } = {}): Promise<T> {
  const headers: Record<string, string> = { ...(init.headers as Record<string, string> | undefined) }
  if (init.token) headers.Authorization = `Bearer ${init.token}`
  const res = await fetch(`${API}${path}`, { ...init, headers })
  const text = await res.text()
  const json = text ? JSON.parse(text) : {}
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path} -> ${res.status} ${JSON.stringify(json.error ?? json)}`)
  return json.data as T
}
const json = (token: string, method: string, body: unknown): RequestInit & { token: string } => ({ method, token, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function until<T>(fn: () => Promise<T>, done: (v: T) => boolean, label: string): Promise<T> {
  for (let i = 0; i < 120; i++) { const v = await fn(); if (done(v)) return v; await sleep(700) }
  throw new Error(`Timed out waiting for ${label}`)
}

async function main() {
  const { token } = await call<{ token: string }>('/auth/login', json('', 'POST', { email: EMAIL, password: PASSWORD }))
  const out: Array<{ name: string; template: string; generationId: string; url: string }> = []
  for (const d of DEMOS) {
    const suffix = process.env.DEMO_SUFFIX ?? ''
    const form = new FormData()
    form.set('workflow', 'instagram'); form.set('sourceUrl', `https://instagram.com/${d.handle}${suffix}`); form.set('category', d.category)
    form.set('description', d.description); form.set('captions', d.captions)
    for (let i = 0; i < d.images; i++) {
      const buf = png(1200, 800, d.palette[i % 2], d.palette[(i + 1) % 2], i + 1)
      form.append('images', new Blob([new Uint8Array(buf)], { type: 'image/png' }), `${d.handle}-photo-${i + 1}.png`)
    }
    const prospect = await call<{ id: string }>('/prospects', { method: 'POST', body: form, token })
    const run = await call<{ analysisId: string }>(`/prospects/${prospect.id}/analyze`, { method: 'POST', token })
    const analysis = await until(() => call<{ status: string }>(`/analyses/${run.analysisId}`, { token }), (a) => a.status === 'completed' || a.status === 'failed', 'analysis')
    if (analysis.status !== 'completed') throw new Error(`Analysis failed for ${d.name}`)
    await call(`/analyses/${run.analysisId}/result`, json(token, 'PATCH', d.result)) // facts confirmed by an admin
    const gen = await call<{ generationId: string }>(`/analyses/${run.analysisId}/generate`, json(token, 'POST', {}))
    const g = await until(() => call<{ status: string; currentVersion: { config: { templateId: string } } | null }>(`/generations/${gen.generationId}`, { token }), (x) => x.status === 'ready' || x.status === 'failed', 'generation')
    if (g.status !== 'ready') throw new Error(`Generation failed for ${d.name}`)
    out.push({ name: d.name, template: g.currentVersion!.config.templateId, generationId: gen.generationId, url: `/generations/${gen.generationId}` })
    console.log(`${d.name.padEnd(24)} ${g.currentVersion!.config.templateId.padEnd(14)} /generations/${gen.generationId}`)
  }
  console.log(JSON.stringify(out))
}
main().catch((e) => { console.error(e); process.exit(1) })
