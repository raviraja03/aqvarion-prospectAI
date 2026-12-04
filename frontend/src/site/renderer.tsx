import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { FONT_PAIRINGS, isSafeHref, type ImageRef, type Section, type SectionOf, type SiteConfig } from '@prospectai/shared'
import './site.css'

/**
 * Renders a validated SiteConfig. Nothing here evaluates config as code or markup: every value is
 * placed as React text or into a known attribute, links are re-checked, and images come only from the
 * `images` map (asset id -> data URL) supplied by the host.
 */
export type ImageMap = Record<string, string>

const safe = (href: string) => (isSafeHref(href) ? href : '#')
const external = (href: string) => /^https?:\/\//i.test(href)

function A({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  const h = safe(href)
  return <a href={h} className={className} {...(external(h) ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{children}</a>
}

function Img({ r, images, eager }: { r: ImageRef; images: ImageMap; eager?: boolean }) {
  if (r.kind !== 'asset') return null
  const src = images[r.assetId]
  if (!src) return <div className="hero-placeholder" role="img" aria-label={r.alt || 'Image unavailable'} />
  return <img src={src} alt={r.alt} loading={eager ? 'eager' : 'lazy'} decoding="async" />
}
const has = (r: ImageRef, images: ImageMap) => r.kind === 'asset' && !!images[r.assetId]
const credit = (refs: ImageRef[]) => [...new Set(refs.flatMap((r) => (r.kind === 'asset' && r.attribution ? [r.attribution] : [])))]

const ICONS = {
  mail: 'M4 6h16v12H4zM4 7l8 6 8-6',
  phone: 'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A15 15 0 0 1 3 6a2 2 0 0 1 2-2',
  pin: 'M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11zM12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4',
  clock: 'M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0',
  insta: 'M7 3h10a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4zM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM17.5 6.5h.01',
  globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
  menu: 'M4 7h16M4 12h16M4 17h16',
  close: 'M6 6l12 12M18 6L6 18',
} as const
function Icon({ name }: { name: keyof typeof ICONS }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[name]} /></svg>
}

const SectionHead = ({ eyebrow, title, intro, center }: { eyebrow?: string; title: string; intro?: string | null; center?: boolean }) => (
  <div className={`sec-head${center ? ' center' : ''}`}>
    {eyebrow && <span className="eyebrow">{eyebrow}</span>}
    <h2>{title}</h2>
    {intro && <p>{intro}</p>}
  </div>
)

// ---------------- sections ----------------

function Hero({ s, images }: { s: SectionOf<'hero'>; images: ImageMap }) {
  const c = s.content
  const img = has(c.image, images)
  const v = !img && (s.variant === 'overlay' || s.variant === 'split') ? (s.variant === 'overlay' ? 'minimal' : 'centered') : s.variant
  const copy = (
    <div>
      {c.eyebrow && <span className="eyebrow">{c.eyebrow}</span>}
      <h1>{c.heading}</h1>
      <p className="lead">{c.subheading}</p>
      <div className="actions">
        <A href={c.primaryCta.href} className="btn btn-primary">{c.primaryCta.label}</A>
        {c.secondaryCta && <A href={c.secondaryCta.href} className="btn btn-ghost">{c.secondaryCta.label}</A>}
      </div>
    </div>
  )
  const cr = credit([c.image])
  const note = cr.length > 0 ? <div className="wrap"><p className="credit">{cr.join(' · ')}</p></div> : null
  if (v === 'overlay') return (
    <section id="hero" className="hero hero-overlay on-image"><div className="bg"><Img r={c.image} images={images} eager /></div><div className="wrap">{copy}{cr.length > 0 && <p className="credit" style={{ color: 'rgba(255,255,255,.7)' }}>{cr.join(' · ')}</p>}</div></section>
  )
  if (v === 'split') return (<section id="hero" className="hero hero-split"><div className="wrap">{copy}<div className="media"><Img r={c.image} images={images} eager /></div></div>{note}</section>)
  if (v === 'centered') return (<section id="hero" className="hero hero-centered"><div className="wrap">{copy}{img && <div className="media"><Img r={c.image} images={images} eager /></div>}</div>{note}</section>)
  return (<section id="hero" className="hero hero-minimal"><div className="wrap">{copy}</div></section>)
}

function About({ s, images }: { s: SectionOf<'about'>; images: ImageMap }) {
  const c = s.content
  const img = has(c.image, images)
  const cls = !img ? 'noimg' : s.variant === 'centered' ? 'centered' : s.variant === 'image-left' ? 'left' : ''
  return (
    <section id="about" className="sec alt"><div className="wrap"><div className={`about ${cls}`}>
      <div>
        <h2>{c.heading}</h2>
        <div className="body">{c.paragraphs.map((p, i) => <p key={i}>{p}</p>)}</div>
        {c.highlights.length > 0 && <div className="chips">{c.highlights.map((h, i) => <span key={i} className="chip">{h}</span>)}</div>}
      </div>
      {img && <div className="media"><Img r={c.image} images={images} /></div>}
    </div></div></section>
  )
}

function Services({ s }: { s: SectionOf<'services'> }) {
  const c = s.content
  const head = <SectionHead title={c.heading} intro={c.intro} />
  if (s.variant === 'list') return (
    <section id="services" className="sec"><div className="wrap">{head}<div className="rows">{c.items.map((it, i) => <div className="row" key={i}><h3>{it.title}</h3>{it.description ? <p>{it.description}</p> : <span />}</div>)}</div></div></section>
  )
  if (s.variant === 'columns') return (
    <section id="services" className="sec"><div className="wrap">{head}<div className="inline-list">{c.items.map((it, i) => <div key={i}><h3>{it.title}</h3>{it.description && <p>{it.description}</p>}</div>)}</div></div></section>
  )
  return (
    <section id="services" className="sec"><div className="wrap">{head}<div className={`grid ${c.items.length === 2 ? 'g2' : 'g3'}`}>{c.items.map((it, i) => (
      <div className="card" key={i}><div className="dot">{String(i + 1).padStart(2, '0')}</div><h3>{it.title}</h3>{it.description && <p>{it.description}</p>}</div>
    ))}</div></div></section>
  )
}

function Products({ s, images }: { s: SectionOf<'products'>; images: ImageMap }) {
  const c = s.content
  const head = <SectionHead title={c.heading} intro={c.intro} />
  if (s.variant === 'list') return (
    <section id="products" className="sec alt"><div className="wrap">{head}<div className="rows">{c.items.map((it, i) => <div className="row" key={i}><h3>{it.name}</h3>{it.description ? <p>{it.description}</p> : <span />}</div>)}</div></div></section>
  )
  return (
    <section id="products" className="sec alt"><div className="wrap">{head}<div className="grid g3">{c.items.map((it, i) => (
      <article className="prod" key={i}>
        <div className="pimg">{has(it.image, images) && <Img r={it.image} images={images} />}</div>
        <div className="pbody"><h3>{it.name}</h3>{it.description && <p>{it.description}</p>}</div>
      </article>
    ))}</div>{credit(c.items.map((i) => i.image)).length > 0 && <p className="credit">{credit(c.items.map((i) => i.image)).join(' · ')}</p>}</div></section>
  )
}

function Featured({ s, images }: { s: SectionOf<'featured'>; images: ImageMap }) {
  const c = s.content
  const imgs = c.images.filter((r) => has(r, images))
  if (imgs.length === 0) return null
  const cr = credit(imgs)
  return (
    <section id="featured" className="sec"><div className="wrap">
      <SectionHead title={c.heading} />
      {s.variant === 'banner'
        ? <div className="banner"><figure><Img r={imgs[0]} images={images} /></figure></div>
        : <div className="trio">{imgs.map((r, i) => <figure key={i}><Img r={r} images={images} /></figure>)}</div>}
      {cr.length > 0 && <p className="credit">{cr.join(' · ')}</p>}
    </div></section>
  )
}

function Why({ s }: { s: SectionOf<'why'> }) {
  const c = s.content
  const head = <SectionHead title={c.heading} center />
  if (s.variant === 'inline') return <section id="why" className="sec alt"><div className="wrap">{head}<div className="inline-list">{c.items.map((it, i) => <div key={i}><h3>{it.title}</h3><p>{it.description}</p></div>)}</div></div></section>
  return (
    <section id="why" className="sec alt"><div className="wrap">{head}<div className={`grid ${c.items.length === 2 ? 'g2' : c.items.length === 4 ? 'g4' : 'g3'}`}>{c.items.map((it, i) => (
      <div className="card" key={i}>{s.variant === 'numbered' ? <span className="num">{String(i + 1).padStart(2, '0')}</span> : <div className="dot">✓</div>}<h3>{it.title}</h3><p>{it.description}</p></div>
    ))}</div></div></section>
  )
}

function Gallery({ s, images }: { s: SectionOf<'gallery'>; images: ImageMap }) {
  const c = s.content
  const imgs = c.images.filter((r) => has(r, images))
  if (imgs.length === 0) return null
  const cls = s.variant === 'mosaic' ? 'mosaic' : s.variant === 'masonry' ? 'masonry' : 'grid-v'
  const cr = credit(imgs)
  return (
    <section id="gallery" className="sec"><div className="wrap">
      <SectionHead title={c.heading} />
      <div className={`gal ${cls}`}>{imgs.map((r, i) => <figure key={i}><Img r={r} images={images} /></figure>)}</div>
      {cr.length > 0 && <p className="credit">{cr.join(' · ')}</p>}
    </div></section>
  )
}

function Testimonials({ s }: { s: SectionOf<'testimonials'> }) {
  const c = s.content
  if (c.items.length === 0) return null
  return (
    <section id="testimonials" className="sec alt"><div className="wrap"><SectionHead title={c.heading} center /><div className="grid g3">{c.items.map((t, i) => (
      <figure className="card quote" key={i} style={{ margin: 0 }}><p className="q">“{t.quote}”</p><div className="by">{t.author}</div><div className="src">{t.source}</div></figure>
    ))}</div></div></section>
  )
}

function Contact({ s, cfg }: { s: SectionOf<'contact'>; cfg: SiteConfig }) {
  const { contact: k, business: b } = cfg
  const rows: Array<{ icon: keyof typeof ICONS; label: string; value: string; href?: string }> = []
  if (k.email) rows.push({ icon: 'mail', label: 'Email', value: k.email, href: `mailto:${k.email}` })
  if (k.phone) rows.push({ icon: 'phone', label: 'Phone', value: k.phone, href: `tel:${k.phone.replace(/[^+\d]/g, '')}` })
  if (k.address) rows.push({ icon: 'pin', label: 'Address', value: k.address })
  if (b.instagramUrl) rows.push({ icon: 'insta', label: 'Instagram', value: b.instagramUrl.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''), href: b.instagramUrl })
  if (b.websiteUrl) rows.push({ icon: 'globe', label: 'Website', value: b.websiteUrl.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''), href: b.websiteUrl })
  if (k.hours.length > 0) rows.push({ icon: 'clock', label: 'Opening hours', value: k.hours.join(' · ') })
  const c = s.content
  const centered = s.variant === 'centered'
  return (
    <section id="contact" className="sec"><div className="wrap"><div className={`contact${centered ? ' centered' : ''}`}>
      <div><span className="eyebrow">{s.navLabel}</span><h2>{c.heading}</h2>{c.intro && <p style={{ color: 'var(--muted)', marginTop: 16, fontSize: '1.08rem' }}>{c.intro}</p>}</div>
      <div className="channels">{rows.map((r, i) => {
        const inner = <><span className="ico"><Icon name={r.icon} /></span><span><small>{r.label}</small><strong>{r.value}</strong></span></>
        return r.href ? <A key={i} href={r.href} className="channel">{inner}</A> : <div key={i} className="channel">{inner}</div>
      })}</div>
    </div></div></section>
  )
}

function Location({ s, cfg }: { s: SectionOf<'location'>; cfg: SiteConfig }) {
  const k = cfg.contact
  if (!k.address || !k.addressVerified) return null
  const map = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(k.address)}`
  return (
    <section id="location" className="sec alt"><div className="wrap"><div className="loc">
      <h2>{s.content.heading}</h2>
      <p style={{ fontSize: '1.15rem' }}>{k.address}</p>
      {s.content.note && <p className="note">{s.content.note}</p>}
      <div><A href={map} className="btn btn-primary">Open in maps</A></div>
    </div></div></section>
  )
}

function Cta({ s }: { s: SectionOf<'cta'> }) {
  const c = s.content
  const btn = <A href={c.button.href} className="btn btn-light">{c.button.label}</A>
  if (s.variant === 'card') return <section id="cta" className="sec"><div className="wrap"><div className="cta-card"><h2>{c.heading}</h2>{c.body && <p>{c.body}</p>}{btn}</div></div></section>
  return <section id="cta" className="cta-band"><div className="wrap"><h2>{c.heading}</h2>{c.body && <p>{c.body}</p>}{btn}</div></section>
}

// ---------------- chrome ----------------

function Nav({ cfg, images }: { cfg: SiteConfig; images: ImageMap }) {
  const [open, setOpen] = useState(false)
  const links = cfg.sections.filter((s) => s.visible && s.type !== 'hero' && s.type !== 'cta' && !(s.type === 'featured') && !(s.type === 'testimonials' && s.content.items.length === 0))
  const logo = cfg.business.logo
  const close = () => setOpen(false)
  return (
    <header className="nav">
      <div className="wrap nav-in">
        <a href="#hero" className="brand" onClick={close}>
          {logo.kind === 'asset' && images[logo.assetId] && <img src={images[logo.assetId]} alt={logo.alt || `${cfg.business.name} logo`} />}
          <span>{cfg.business.name}</span>
        </a>
        <nav className="nav-links" aria-label="Main">
          {links.map((s) => <a key={s.type} href={`#${s.type}`}>{s.navLabel}</a>)}
          {cfg.nav.cta && <A href={cfg.nav.cta.href} className="btn btn-primary">{cfg.nav.cta.label}</A>}
        </nav>
        <button className="burger" aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open} onClick={() => setOpen(!open)}><Icon name={open ? 'close' : 'menu'} /></button>
      </div>
      <div className="mobile-menu" data-open={open}>
        {links.map((s) => <a key={s.type} href={`#${s.type}`} onClick={close}>{s.navLabel}</a>)}
        {cfg.nav.cta && <A href={cfg.nav.cta.href} className="btn btn-primary">{cfg.nav.cta.label}</A>}
      </div>
    </header>
  )
}

function Footer({ cfg }: { cfg: SiteConfig }) {
  return (
    <footer className="footer"><div className="wrap">
      <div className="top">
        <div><div className="name">{cfg.business.name}</div>{cfg.footer.blurb && <p>{cfg.footer.blurb}</p>}</div>
        {cfg.footer.links.length > 0 && <nav aria-label="Footer">{cfg.footer.links.map((l, i) => <A key={i} href={l.href}>{l.label}</A>)}</nav>}
      </div>
      <div className="legal"><span>© {new Date().getFullYear()} {cfg.business.name}</span><span>Demo website prepared by AQVARION</span></div>
    </div></footer>
  )
}

function renderSection(s: Section, cfg: SiteConfig, images: ImageMap): ReactNode {
  switch (s.type) {
    case 'hero': return <Hero key={s.type} s={s} images={images} />
    case 'about': return <About key={s.type} s={s} images={images} />
    case 'services': return <Services key={s.type} s={s} />
    case 'products': return <Products key={s.type} s={s} images={images} />
    case 'featured': return <Featured key={s.type} s={s} images={images} />
    case 'why': return <Why key={s.type} s={s} />
    case 'gallery': return <Gallery key={s.type} s={s} images={images} />
    case 'testimonials': return <Testimonials key={s.type} s={s} />
    case 'contact': return <Contact key={s.type} s={s} cfg={cfg} />
    case 'location': return <Location key={s.type} s={s} cfg={cfg} />
    case 'cta': return <Cta key={s.type} s={s} />
  }
}

const fontHref = (key: keyof typeof FONT_PAIRINGS) => `https://fonts.googleapis.com/css2?${FONT_PAIRINGS[key].google}&display=swap`

export function SiteView({ config, images }: { config: SiteConfig; images: ImageMap }) {
  const { theme } = config
  const font = FONT_PAIRINGS[theme.fontPairing]
  useEffect(() => {
    const id = 'site-fonts'
    let link = document.getElementById(id) as HTMLLinkElement | null
    if (!link) { link = document.createElement('link'); link.id = id; link.rel = 'stylesheet'; document.head.appendChild(link) }
    link.href = fontHref(theme.fontPairing)
    document.title = config.seo.title
    document.documentElement.lang = config.seo.lang
  }, [theme.fontPairing, config.seo.title, config.seo.lang])

  const style = useMemo(() => ({
    '--primary': theme.palette.primary, '--primaryText': theme.palette.primaryText, '--onPrimary': theme.palette.onPrimary,
    '--accent': theme.palette.accent, '--onAccent': theme.palette.onAccent, '--background': theme.palette.background,
    '--surface': theme.palette.surface, '--text': theme.palette.text, '--muted': theme.palette.muted, '--border': theme.palette.border,
    '--font-heading': font.heading, '--font-body': font.body,
  }) as CSSProperties, [theme, font])

  return (
    <div className="ws" style={style} data-density={theme.density} data-radius={theme.radius} data-card={theme.cardStyle} data-mode={theme.mode} data-upper={theme.uppercaseHeadings}>
      <Nav cfg={config} images={images} />
      <main>{config.sections.filter((s) => s.visible).map((s) => renderSection(s, config, images))}</main>
      <Footer cfg={config} />
    </div>
  )
}
