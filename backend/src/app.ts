import cors from 'cors'
import express, { type Express } from 'express'
import rateLimit from 'express-rate-limit'
import helmet from 'helmet'
import pinoHttp from 'pino-http'
import { env } from './config/env'
import { logger } from './config/logger'
import { errorHandler, notFoundHandler } from './middleware'
import { buildRouter } from './modules/routes'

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
  app.use('/api/v1', buildRouter())
  app.use(notFoundHandler)
  app.use(errorHandler)
  return app
}
