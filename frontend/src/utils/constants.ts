export const CATEGORIES = [
  'Restaurant & Café', 'Salon & Beauty', 'Fitness & Wellness', 'Clinic & Healthcare',
  'Retail & Fashion', 'Real Estate', 'Education & Coaching', 'Photography & Creative',
  'Home Services', 'Automotive', 'Events & Hospitality', 'Other',
] as const

export const GENERATION_STAGES = [
  'Reading source information',
  'Analyzing business and brand',
  'Planning website structure',
  'Generating content and design',
  'Running quality checks',
] as const

export const MOCK_GENERATION_MS = 10000

/** Mirrors the backend's allowed website section types. */
export const SECTION_TYPES = [
  'hero', 'about', 'services', 'products', 'menu', 'gallery', 'portfolio', 'testimonials', 'pricing', 'team',
  'faq', 'contact', 'location', 'booking', 'blog', 'events', 'certifications',
] as const
