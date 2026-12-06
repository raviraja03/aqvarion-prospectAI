import type { ErrorRequestHandler, NextFunction, Request, RequestHandler, Response } from 'express'
import jwt from 'jsonwebtoken'
import multer from 'multer'
import { ZodError, type ZodType } from 'zod'
import { env } from '../config/env'
import { logger } from '../config/logger'
import { User } from '../models'
import { AppError, forbidden, unauthorized } from '../utils/errors'

export interface AuthUser { id: string; role: 'admin' | 'member' | 'viewer'; name: string; email: string }
declare module 'express-serve-static-core' {
  interface Request { user?: AuthUser }
}

export function signToken(user: Pick<User, 'id' | 'role'>): string {
  return jwt.sign({ sub: user.id, role: user.role }, env().JWT_SECRET, { expiresIn: env().JWT_ACCESS_TTL as never, algorithm: 'HS256' })
}

export const requireAuth: RequestHandler = async (req, _res, next) => {
  const header = req.headers.authorization
  if (!header?.startsWith('Bearer ')) throw unauthorized()
  let sub: string
  try {
    sub = (jwt.verify(header.slice(7), env().JWT_SECRET, { algorithms: ['HS256'] }) as { sub: string }).sub
  } catch {
    throw unauthorized('Invalid or expired token')
  }
  const user = await User.findByPk(sub)
  if (!user || !user.isActive) throw unauthorized('Account is disabled or no longer exists')
  req.user = { id: user.id, role: user.role, name: user.name, email: user.email }
  next()
}

/** Viewers are read-only. */
export const requireWrite: RequestHandler = (req, _res, next) => {
  if (req.user?.role === 'viewer') throw forbidden('Your role is read-only')
  next()
}

export const validateBody = <T>(schema: ZodType<T>): RequestHandler => (req, _res, next) => {
  req.body = schema.parse(req.body)
  next()
}

export const uploads = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env().UPLOAD_MAX_BYTES, files: 9, fields: 20, fieldSize: 20_000 },
})

export const errorHandler: ErrorRequestHandler = (err, req, res, _next: NextFunction) => {
  if (err instanceof ZodError) {
    return void res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR', message: err.issues[0]?.message ?? 'Invalid input',
        details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      },
    })
  }
  if (err instanceof multer.MulterError) {
    const msg = err.code === 'LIMIT_FILE_SIZE' ? `Each file must be smaller than ${Math.round(env().UPLOAD_MAX_BYTES / 1024 / 1024)} MB` : err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE' ? 'Too many files' : err.message
    return void res.status(400).json({ error: { code: 'UPLOAD_ERROR', message: msg } })
  }
  if (err instanceof AppError) {
    return void res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } })
  }
  if ((err as { type?: string }).type === 'entity.too.large') {
    return void res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' } })
  }
  if ((err as { type?: string }).type === 'entity.parse.failed') {
    return void res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Request body is not valid JSON' } })
  }
  logger.error({ err, path: req.path }, 'unhandled error')
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong' } })
}

export const notFoundHandler: RequestHandler = (_req: Request, res: Response) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } })
}
