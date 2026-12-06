import 'dotenv/config'
import { z } from 'zod'

const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1')

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  /** Interface to bind. Defaults to loopback in production (Nginx is the only public listener) and to all interfaces otherwise. */
  HOST: z.string().optional(),
  LOG_LEVEL: z.string().default('info'),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  DB_SSL: bool.default(false),

  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_ACCESS_TTL: z.string().default('12h'),

  FRONTEND_URL: z.string().default('http://localhost:5173'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),

  // AI
  AI_PROVIDER: z.enum(['anthropic', 'mock']).default('anthropic'),
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_MODEL: z.string().default('claude-opus-5-5'),
  ANTHROPIC_EFFORT: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).default('medium'),
  AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().default(16000),
  AI_DAILY_ANALYSES_PER_USER: z.coerce.number().int().default(30),
  AI_MAX_IMAGES: z.coerce.number().int().default(4),
  AI_DAILY_GENERATIONS_PER_USER: z.coerce.number().int().default(40),

  // Fetching / SSRF
  FETCH_TIMEOUT_MS: z.coerce.number().int().default(10_000),
  FETCH_MAX_BYTES: z.coerce.number().int().default(2 * 1024 * 1024),
  FETCH_MAX_REDIRECTS: z.coerce.number().int().default(3),
  RESPECT_ROBOTS_TXT: bool.default(true),
  INSTAGRAM_PUBLIC_FETCH: bool.default(false),

  // Uploads
  UPLOAD_DIR: z.string().default('./uploads'),
  UPLOAD_MAX_BYTES: z.coerce.number().int().default(5 * 1024 * 1024),

  // Image storage: local disk (default) or Cloudinary
  STORAGE_DRIVER: z.enum(['local', 'cloudinary']).default('local'),
  CLOUDINARY_CLOUD_NAME: z.string().optional(),
  CLOUDINARY_API_KEY: z.string().optional(),
  CLOUDINARY_API_SECRET: z.string().optional(),
  CLOUDINARY_FOLDER: z.string().default('prospectai'),
  CLOUDINARY_API_BASE: z.string().default('https://api.cloudinary.com'),
  CLOUDINARY_DELIVERY_BASE: z.string().default('https://res.cloudinary.com'),

  // Optional licensed stock photos (Unsplash). Off unless configured.
  STOCK_PROVIDER: z.enum(['none', 'unsplash']).default('none'),
  UNSPLASH_ACCESS_KEY: z.string().optional(),
  UNSPLASH_API_BASE: z.string().default('https://api.unsplash.com'),

  // Demo hosting (Phase 5). The demo host serves every published demo from this one process.
  /** Public origin of the demo host, without a trailing slash, e.g. https://demo.aqvarion.com */
  PUBLIC_DEMO_BASE_URL: z.string().url().default('http://localhost:4000'),
  /** Built frontend (contains demo.html and assets/). Relative paths resolve from the backend working directory. */
  DEMO_DIST_DIR: z.string().default('../frontend/dist'),
  DEMO_DEFAULT_EXPIRY_DAYS: z.coerce.number().int().min(1).max(365).default(14),
  DEMO_MAX_EXPIRY_DAYS: z.coerce.number().int().min(1).max(365).default(90),
  DEMO_SWEEP_INTERVAL_MS: z.coerce.number().int().min(1000).default(10 * 60_000),
  PUBLISH_RATE_LIMIT_PER_HOUR: z.coerce.number().int().min(1).default(30),
  DEMO_PUBLIC_RATE_LIMIT_PER_MIN: z.coerce.number().int().min(1).default(300),

  // Seeding
  SEED_ADMIN_EMAIL: z.string().optional(),
  SEED_ADMIN_PASSWORD: z.string().optional(),
})

export type Env = z.infer<typeof schema>

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = schema.safeParse(source)
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n')
    throw new Error(`Invalid environment configuration:\n${msg}`)
  }
  const env = parsed.data
  if (env.AI_PROVIDER === 'anthropic' && !env.ANTHROPIC_API_KEY && env.NODE_ENV !== 'test') {
    throw new Error('ANTHROPIC_API_KEY is required when AI_PROVIDER=anthropic (use AI_PROVIDER=mock for local dev without a key)')
  }
  if (env.AI_PROVIDER === 'mock' && env.NODE_ENV === 'production') {
    throw new Error('AI_PROVIDER=mock is not allowed in production')
  }
  if (env.STORAGE_DRIVER === 'cloudinary' && !(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET)) {
    throw new Error('STORAGE_DRIVER=cloudinary requires CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET')
  }
  if (env.DEMO_DEFAULT_EXPIRY_DAYS > env.DEMO_MAX_EXPIRY_DAYS) throw new Error('DEMO_DEFAULT_EXPIRY_DAYS cannot exceed DEMO_MAX_EXPIRY_DAYS')
  if (env.NODE_ENV === 'production' && !env.PUBLIC_DEMO_BASE_URL.startsWith('https://')) throw new Error('PUBLIC_DEMO_BASE_URL must be an https:// URL in production')
  if (env.STOCK_PROVIDER === 'unsplash' && !env.UNSPLASH_ACCESS_KEY) throw new Error('STOCK_PROVIDER=unsplash requires UNSPLASH_ACCESS_KEY')
  return env
}

let cached: Env | null = null
export function env(): Env {
  return (cached ??= loadEnv())
}
/** For tests: replace the cached environment. */
export function setEnvForTests(e: Env | null) {
  cached = e
}
