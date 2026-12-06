import { Op } from 'sequelize'
import { logger } from '../config/logger'
import { env } from '../config/env'
import { PublishedDemo } from '../models'
import { releaseProspectStage } from '../modules/demos.service'

/**
 * Marks demos whose expiry has passed as `expired`. This is bookkeeping only: the public routes compare
 * `expires_at` with the clock on every request, so an expired demo is never served even if this job is late.
 */
export async function sweepExpiredDemos(now = new Date()): Promise<number> {
  const due = await PublishedDemo.findAll({ where: { status: 'active', expiresAt: { [Op.lte]: now } }, attributes: { exclude: ['config'] } })
  for (const d of due) {
    // Re-check in the UPDATE so a demo extended a moment ago is left alone.
    const [n] = await PublishedDemo.update({ status: 'expired' }, { where: { id: d.id, status: 'active', expiresAt: { [Op.lte]: now } } })
    if (n) await releaseProspectStage(d.prospectId, d.generationId)
  }
  return due.length
}

export function startExpirySweeper(): () => void {
  const run = () => sweepExpiredDemos().then((n) => { if (n) logger.info({ expired: n }, 'expired demos')} ).catch((err) => logger.error({ err }, 'expiry sweep failed'))
  void run()
  const timer = setInterval(run, env().DEMO_SWEEP_INTERVAL_MS)
  timer.unref()
  return () => clearInterval(timer)
}
