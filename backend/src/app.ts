import cors from 'cors'
import express, { type Express } from 'express'
import rateLimit from 'express-rate-limit'
import helmet from 'helmet'
import pinoHttp from 'pino-http'
import { env } from './config/env'
import { logger } from './config/logger'
import { errorHandler, notFoundHandler } from './middleware'
import { buildRouter } from './modules/routes'
import { buildPublicRouter } from './modules/public-demos'
import { db } from './db/sequelize'
import { distDir } from './services/demo-shell'
import fs from 'node:fs'
import path from 'node:path'

export function createApp(): Express {
  const e = env()
  const app = express()
  app.disable('x-powered-by')
  app.set('trust proxy', 1) // behind Nginx on the VPS
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }))
  app.use(cors({ origin: e.CORS_ORIGIN.split(',').map((s) => s.trim()), credentials: true, allowedHeaders: ['Authorization', 'Content-Type'] }))
  app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === '/health' } }))
  app.use(express.json({ limit: '100kb' }))
  app.use(rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: true, legacyHeaders: false, skip: () => e.NODE_ENV === 'test' }))

  app.get('/health', (_req, res) => res.json({ status: 'ok' }))
  // Readiness: the database answers and the demo bundle is present. Liveness (/health) stays dependency-free.
  app.get('/health/ready', async (_req, res) => {
    const checks = { database: false, demoBundle: fs.existsSync(path.join(distDir(), 'demo.html')) }
    try { await db().query('SELECT 1'); checks.database = true } catch { /* reported below */ }
    const ok = checks.database && checks.demoBundle
    res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'degraded', checks })
  })
  app.use('/api/v1', buildRouter())
  app.use(buildPublicRouter()) // demo host: /<slug>, /api/public/demos/..., /assets/...
  app.use(notFoundHandler)
  app.use(errorHandler)
  return app
}
