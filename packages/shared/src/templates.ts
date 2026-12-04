import type { PaletteBase } from './color'
import type { FontPairingKey, SectionType, TemplateId } from './site-config'
import { TEMPLATE_IDS } from './site-config'

/**
 * Template definitions are data: design tokens, section order, layout variants and claim-free fallback
 * copy. The visual components live in the frontend renderer and read these tokens, so adding a
 * template means adding an entry here (plus, optionally, new layout variants).
 */
export interface SectionPlan { type: SectionType; variant: string; navLabel: string }

export interface TemplateDef {
  id: TemplateId
  name: string
  categoryLabel: string
  description: string
  /** Intake categories (the dropdown in the UI) that map straight to this template. */
  intakeCategories: string[]
  keywords: string[]
  base: PaletteBase
  fontPairing: FontPairingKey
  radius: 'none' | 'sm' | 'md' | 'lg' | 'xl' | 'full'
  density: 'compact' | 'comfortable' | 'spacious'
  cardStyle: 'soft' | 'outline' | 'flat' | 'elevated'
  uppercaseHeadings: boolean
  sections: SectionPlan[]
  /** Voice guidance given to the model. Never a source of facts. */
  voice: string
  /** Neutral copy used when the model's text is missing or removed by the claim guard. Contains no claims. */
  fallback: {
    heroSubheading: string
    primaryCtaLabel: string
    aboutHeading: string
    servicesHeading: string
    productsHeading: string
    whyHeading: string
    featuredHeading: string
    galleryHeading: string
    testimonialsHeading: string
    contactHeading: string
    contactIntro: string
    locationHeading: string
    ctaHeading: string
    ctaBody: string
    ctaLabel: string
  }
}

const S = (type: SectionType, variant: string, navLabel: string): SectionPlan => ({ type, variant, navLabel })

export const TEMPLATES: Record<TemplateId, TemplateDef> = {
  'restaurant-v1': {
    id: 'restaurant-v1', name: 'Restaurant & Café', categoryLabel: 'Restaurant and Cafe',
    description: 'Warm, editorial layout with a full-bleed hero and a menu-style offering list.',
    intakeCategories: ['Restaurant & Café'],
    keywords: ['restaurant', 'cafe', 'café', 'coffee', 'bakery', 'bistro', 'pizza', 'kitchen', 'dining', 'diner', 'food', 'catering', 'eatery', 'brunch', 'tea', 'dessert', 'bar'],
    base: { mode: 'light', primary: '#B4532A', accent: '#B8862B', background: '#FBF6EE', surface: '#FFFFFF', text: '#2A1D14' },
    fontPairing: 'editorial-serif', radius: 'md', density: 'spacious', cardStyle: 'soft', uppercaseHeadings: false,
    sections: [S('hero', 'overlay', 'Home'), S('about', 'image-right', 'Our story'), S('featured', 'trio', 'Highlights'), S('products', 'list', 'Menu'), S('services', 'list', 'Offerings'),
      S('why', 'inline', 'Why us'), S('gallery', 'mosaic', 'Gallery'), S('testimonials', 'cards', 'Reviews'), S('contact', 'split', 'Visit'), S('location', 'card', 'Location'), S('cta', 'band', 'Book')],
    voice: 'Warm, inviting and sensory. Short sentences. Talks about food, drink and atmosphere only where the source material does.',
    fallback: {
      heroSubheading: 'Welcome. Take a look at what we offer and get in touch.', primaryCtaLabel: 'Get in touch', aboutHeading: 'Our story', servicesHeading: 'What we offer',
      productsHeading: 'From our menu', whyHeading: 'What to expect', featuredHeading: 'Highlights', galleryHeading: 'A look inside', testimonialsHeading: 'What guests say',
      contactHeading: 'Visit us', contactIntro: 'Get in touch to find out more.', locationHeading: 'Find us', ctaHeading: 'Come and see us', ctaBody: 'Get in touch to find out more.', ctaLabel: 'Get in touch',
    },
  },
  'travel-v1': {
    id: 'travel-v1', name: 'Travel & Tourism', categoryLabel: 'Travel and Tourism',
    description: 'Open, airy layout with a large hero image, rounded cards and a masonry gallery.',
    intakeCategories: ['Events & Hospitality'],
    keywords: ['travel', 'tour', 'tours', 'tourism', 'trip', 'trips', 'hotel', 'resort', 'holiday', 'vacation', 'adventure', 'hospitality', 'stay', 'safari', 'cruise', 'getaway', 'itinerary', 'trek', 'homestay'],
    base: { mode: 'light', primary: '#0E7490', accent: '#D97706', background: '#F3FAFB', surface: '#FFFFFF', text: '#0B2530' },
    fontPairing: 'modern-sans', radius: 'xl', density: 'spacious', cardStyle: 'elevated', uppercaseHeadings: false,
    sections: [S('hero', 'overlay', 'Home'), S('featured', 'banner', 'Highlights'), S('about', 'image-left', 'About'), S('services', 'cards', 'Experiences'), S('products', 'grid', 'Packages'),
      S('why', 'cards', 'Why us'), S('gallery', 'masonry', 'Gallery'), S('testimonials', 'cards', 'Reviews'), S('contact', 'split', 'Contact'), S('location', 'card', 'Location'), S('cta', 'card', 'Plan a trip')],
    voice: 'Inspiring and outward-looking, but concrete. Describes only destinations, trips and services that appear in the source material.',
    fallback: {
      heroSubheading: 'Explore what we offer and get in touch to start planning.', primaryCtaLabel: 'Start planning', aboutHeading: 'About us', servicesHeading: 'What we offer',
      productsHeading: 'Packages', whyHeading: 'Why travel with us', featuredHeading: 'Highlights', galleryHeading: 'Gallery', testimonialsHeading: 'Traveller stories',
      contactHeading: 'Get in touch', contactIntro: 'Tell us what you have in mind.', locationHeading: 'Find us', ctaHeading: 'Ready to plan your trip?', ctaBody: 'Tell us what you have in mind and we will get back to you.', ctaLabel: 'Start planning',
    },
  },
  'realestate-v1': {
    id: 'realestate-v1', name: 'Real Estate', categoryLabel: 'Real Estate',
    description: 'Calm, structured layout with a split hero, serif headings and outlined cards.',
    intakeCategories: ['Real Estate'],
    keywords: ['real estate', 'realestate', 'property', 'properties', 'realtor', 'broker', 'homes', 'apartment', 'apartments', 'rental', 'rentals', 'housing', 'estate agent', 'listing', 'listings', 'villa', 'plots', 'builder'],
    base: { mode: 'light', primary: '#1F3A5F', accent: '#A67C37', background: '#F7F6F3', surface: '#FFFFFF', text: '#14202E' },
    fontPairing: 'luxury-serif', radius: 'sm', density: 'comfortable', cardStyle: 'outline', uppercaseHeadings: false,
    sections: [S('hero', 'split', 'Home'), S('about', 'image-left', 'About'), S('services', 'columns', 'Services'), S('featured', 'trio', 'Featured'), S('products', 'grid', 'Properties'),
      S('why', 'numbered', 'Why us'), S('gallery', 'grid', 'Gallery'), S('testimonials', 'cards', 'Reviews'), S('contact', 'split', 'Contact'), S('location', 'card', 'Office'), S('cta', 'band', 'Enquire')],
    voice: 'Composed, precise and trustworthy. Plain language. No hype and no market claims.',
    fallback: {
      heroSubheading: 'Learn about our services and get in touch to discuss your requirements.', primaryCtaLabel: 'Enquire now', aboutHeading: 'About us', servicesHeading: 'Our services',
      productsHeading: 'Properties', whyHeading: 'Our approach', featuredHeading: 'Featured', galleryHeading: 'Gallery', testimonialsHeading: 'Client feedback',
      contactHeading: 'Contact us', contactIntro: 'Tell us what you are looking for.', locationHeading: 'Our office', ctaHeading: 'Talk to us about your plans', ctaBody: 'Tell us what you are looking for and we will respond.', ctaLabel: 'Enquire now',
    },
  },
  'fashion-v1': {
    id: 'fashion-v1', name: 'Fashion & Clothing', categoryLabel: 'Fashion and Clothing',
    description: 'Minimal, high-contrast editorial layout with uppercase headings and a product-led grid.',
    intakeCategories: ['Retail & Fashion'],
    keywords: ['fashion', 'clothing', 'apparel', 'boutique', 'wear', 'garment', 'garments', 'tailor', 'streetwear', 'jewelry', 'jewellery', 'saree', 'dress', 'dresses', 'footwear', 'accessories', 'menswear', 'womenswear'],
    base: { mode: 'light', primary: '#1A1A1A', accent: '#8C6B3F', background: '#FFFFFF', surface: '#F5F3EF', text: '#111111' },
    fontPairing: 'refined-light', radius: 'none', density: 'spacious', cardStyle: 'flat', uppercaseHeadings: true,
    sections: [S('hero', 'centered', 'Home'), S('featured', 'trio', 'Featured'), S('products', 'grid', 'Collection'), S('about', 'centered', 'About'), S('services', 'list', 'Services'),
      S('why', 'inline', 'Why us'), S('gallery', 'mosaic', 'Lookbook'), S('testimonials', 'cards', 'Reviews'), S('contact', 'centered', 'Contact'), S('location', 'card', 'Store'), S('cta', 'band', 'Shop')],
    voice: 'Understated, confident and editorial. Few words. Lets the product speak.',
    fallback: {
      heroSubheading: 'Discover the collection and get in touch.', primaryCtaLabel: 'View collection', aboutHeading: 'About', servicesHeading: 'Services',
      productsHeading: 'The collection', whyHeading: 'Our approach', featuredHeading: 'Featured', galleryHeading: 'Lookbook', testimonialsHeading: 'Customer words',
      contactHeading: 'Contact', contactIntro: 'Questions about an item or an order? Get in touch.', locationHeading: 'Visit the store', ctaHeading: 'Explore the collection', ctaBody: 'Get in touch to find out more.', ctaLabel: 'Get in touch',
    },
  },
  'fitness-v1': {
    id: 'fitness-v1', name: 'Fitness & Wellness', categoryLabel: 'Fitness and Wellness',
    description: 'High-energy dark layout with bold uppercase display type and a full-bleed hero.',
    intakeCategories: ['Fitness & Wellness'],
    keywords: ['gym', 'fitness', 'yoga', 'pilates', 'wellness', 'crossfit', 'trainer', 'training', 'workout', 'health club', 'martial', 'boxing', 'zumba', 'coaching', 'meditation', 'physio'],
    base: { mode: 'dark', primary: '#A3E635', accent: '#FB923C', background: '#0B0F14', surface: '#151B23', text: '#F1F5F9' },
    fontPairing: 'bold-display', radius: 'md', density: 'comfortable', cardStyle: 'outline', uppercaseHeadings: true,
    sections: [S('hero', 'overlay', 'Home'), S('about', 'image-right', 'About'), S('services', 'cards', 'Programs'), S('why', 'numbered', 'Why us'), S('products', 'grid', 'Plans'),
      S('featured', 'trio', 'Highlights'), S('gallery', 'grid', 'Gallery'), S('testimonials', 'cards', 'Results'), S('contact', 'split', 'Join'), S('location', 'card', 'Find us'), S('cta', 'band', 'Get started')],
    voice: 'Direct, energetic and motivating without exaggeration. Short, punchy lines. No promised results.',
    fallback: {
      heroSubheading: 'See what we offer and get in touch to get started.', primaryCtaLabel: 'Get started', aboutHeading: 'About us', servicesHeading: 'What we offer',
      productsHeading: 'Plans', whyHeading: 'What to expect', featuredHeading: 'Highlights', galleryHeading: 'Gallery', testimonialsHeading: 'Member stories',
      contactHeading: 'Get in touch', contactIntro: 'Ask us anything about getting started.', locationHeading: 'Find us', ctaHeading: 'Ready to start?', ctaBody: 'Get in touch and we will help you take the first step.', ctaLabel: 'Get started',
    },
  },
  'beauty-v1': {
    id: 'beauty-v1', name: 'Beauty & Lifestyle', categoryLabel: 'Beauty and Lifestyle',
    description: 'Soft, rounded layout with gentle colour, a split hero and airy spacing.',
    intakeCategories: ['Salon & Beauty'],
    keywords: ['salon', 'spa', 'beauty', 'makeup', 'skincare', 'barber', 'nails', 'cosmetic', 'cosmetics', 'lifestyle', 'hair', 'facial', 'massage', 'grooming', 'bridal', 'aesthetic', 'wellbeing'],
    base: { mode: 'light', primary: '#B5485D', accent: '#B98B5E', background: '#FFF8F6', surface: '#FFFFFF', text: '#3A2428' },
    fontPairing: 'friendly-rounded', radius: 'full', density: 'spacious', cardStyle: 'soft', uppercaseHeadings: false,
    sections: [S('hero', 'split', 'Home'), S('about', 'centered', 'About'), S('services', 'cards', 'Treatments'), S('featured', 'trio', 'Highlights'), S('products', 'grid', 'Products'),
      S('why', 'cards', 'Why us'), S('gallery', 'masonry', 'Gallery'), S('testimonials', 'cards', 'Reviews'), S('contact', 'split', 'Book'), S('location', 'card', 'Find us'), S('cta', 'card', 'Book now')],
    voice: 'Gentle, welcoming and refined. Focuses on care and the experience, never on guaranteed outcomes.',
    fallback: {
      heroSubheading: 'Discover what we offer and get in touch to book.', primaryCtaLabel: 'Get in touch', aboutHeading: 'About us', servicesHeading: 'What we offer',
      productsHeading: 'Products', whyHeading: 'What to expect', featuredHeading: 'Highlights', galleryHeading: 'Gallery', testimonialsHeading: 'Kind words',
      contactHeading: 'Book a visit', contactIntro: 'Get in touch to arrange an appointment.', locationHeading: 'Find us', ctaHeading: 'Treat yourself', ctaBody: 'Get in touch to arrange an appointment.', ctaLabel: 'Get in touch',
    },
  },
  'general-v1': {
    id: 'general-v1', name: 'General Business', categoryLabel: 'General Business',
    description: 'Clean, versatile layout that suits any small business, used when no category template fits.',
    intakeCategories: [],
    keywords: [],
    base: { mode: 'light', primary: '#2563EB', accent: '#0891B2', background: '#F8FAFC', surface: '#FFFFFF', text: '#0F172A' },
    fontPairing: 'clean-geometric', radius: 'lg', density: 'comfortable', cardStyle: 'soft', uppercaseHeadings: false,
    sections: [S('hero', 'centered', 'Home'), S('about', 'image-right', 'About'), S('services', 'cards', 'Services'), S('products', 'grid', 'Products'), S('featured', 'trio', 'Featured'),
      S('why', 'cards', 'Why us'), S('gallery', 'grid', 'Gallery'), S('testimonials', 'cards', 'Reviews'), S('contact', 'split', 'Contact'), S('location', 'card', 'Location'), S('cta', 'band', 'Get started')],
    voice: 'Clear, friendly and professional. Plain language, specific to the services described.',
    fallback: {
      heroSubheading: 'Learn what we do and get in touch.', primaryCtaLabel: 'Get in touch', aboutHeading: 'About us', servicesHeading: 'What we do',
      productsHeading: 'Products', whyHeading: 'Why work with us', featuredHeading: 'Featured', galleryHeading: 'Gallery', testimonialsHeading: 'Client feedback',
      contactHeading: 'Contact us', contactIntro: 'Tell us how we can help.', locationHeading: 'Find us', ctaHeading: 'Let us know how we can help', ctaBody: 'Get in touch and we will respond.', ctaLabel: 'Get in touch',
    },
  },
}

export const templateList = (): TemplateDef[] => TEMPLATE_IDS.map((id) => TEMPLATES[id])

export interface TemplateChoice { templateId: TemplateId; reason: string; score: number }

const norm = (s: string) => s.toLowerCase()
function keywordHits(text: string, kws: string[]): number {
  const t = ` ${norm(text).replace(/[^a-z0-9é&]+/g, ' ')} `
  return kws.reduce((n, k) => n + (t.includes(` ${k} `) || t.includes(` ${k}s `) ? 1 : 0), 0)
}

/**
 * Deterministic template choice. The category the admin selected at intake wins; otherwise keywords
 * in the analyzed category (weighted), services and description decide; otherwise the general template.
 */
export function selectTemplate(input: { intakeCategory?: string | null; analysisCategory?: string | null; services?: string[]; description?: string | null }): TemplateChoice {
  const intake = input.intakeCategory?.trim()
  if (intake) {
    const direct = templateList().find((t) => t.intakeCategories.some((c) => c.toLowerCase() === intake.toLowerCase()))
    if (direct) return { templateId: direct.id, score: 100, reason: `Matched the selected category "${intake}"` }
  }
  let best: TemplateChoice = { templateId: 'general-v1', score: 0, reason: 'No category template matched, using the general template' }
  for (const t of templateList()) {
    if (t.keywords.length === 0) continue
    const score =
      3 * keywordHits([intake, input.analysisCategory].filter(Boolean).join(' '), t.keywords) +
      keywordHits((input.services ?? []).join(' '), t.keywords) +
      keywordHits(input.description ?? '', t.keywords)
    if (score > best.score) best = { templateId: t.id, score, reason: `Matched ${score} keyword signal(s) for ${t.categoryLabel}` }
  }
  return best
}
