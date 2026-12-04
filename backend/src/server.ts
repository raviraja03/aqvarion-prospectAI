import { createApp } from './app'
import { env } from './config/env'
import { logger } from './config/logger'
import { db } from './db/sequelize'
import { seedAdmin } from './db/seed'
import { jobs } from './jobs/runner'
import { recoverAnalyses } from './services/analysis-pipeline'
import { recoverGenerations } from './services/generation-pipeline'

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

const server = createApp().listen(e.PORT, () => logger.info(`API listening on :${e.PORT} (AI provider: ${e.AI_PROVIDER})`))

async function shutdown(signal: string) {
  logger.info({ signal }, 'shutting down')
  server.close()
  await Promise.race([jobs.idle(), new Promise((r) => setTimeout(r, 15_000))])
  await sequelize.close()
  process.exit(0)
}
process.on('SIGINT', () => void shutdown('SIGINT'))
process.on('SIGTERM', () => void shutdown('SIGTERM'))
