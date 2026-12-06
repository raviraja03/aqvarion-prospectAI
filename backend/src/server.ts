import { createApp } from './app'
import { env } from './config/env'
import { logger } from './config/logger'
import { db } from './db/sequelize'
import { seedAdmin } from './db/seed'
import { jobs } from './jobs/runner'
import { recoverAnalyses } from './services/analysis-pipeline'
import { recoverGenerations } from './services/generation-pipeline'
import { startExpirySweeper } from './services/demo-expiry'

const e = env()
const sequelize = db()
await sequelize.authenticate()

if (e.NODE_ENV !== 'production') {
  const seeded = await seedAdmin(e.SEED_ADMIN_EMAIL, e.SEED_ADMIN_PASSWORD).catch((err) => { logger.warn({ err }, 'admin seed skipped (run migrations first?)'); return 'skipped' })
  if (seeded === 'created') logger.info('Seeded initial admin user')
}
const resumed = await recoverAnalyses().catch(() => 0)
if (resumed) logger.info({ resumed }, 'resumed pending analyses')
const resumedSites = await recoverGenerations().catch(() => 0)
if (resumedSites) logger.info({ resumed: resumedSites }, 'resumed pending website generations')

const stopSweeper = startExpirySweeper()
const host = e.HOST ?? (e.NODE_ENV === 'production' ? '127.0.0.1' : undefined)
const onListening = () => logger.info(`API listening on ${host ?? '*'}:${e.PORT} (AI provider: ${e.AI_PROVIDER})`)
const server = host ? createApp().listen(e.PORT, host, onListening) : createApp().listen(e.PORT, onListening)

async function shutdown(signal: string) {
  logger.info({ signal }, 'shutting down')
  server.close()
  stopSweeper()
  await Promise.race([jobs.idle(), new Promise((r) => setTimeout(r, 15_000))])
  await sequelize.close()
  process.exit(0)
}
process.on('SIGINT', () => void shutdown('SIGINT'))
process.on('SIGTERM', () => void shutdown('SIGTERM'))
