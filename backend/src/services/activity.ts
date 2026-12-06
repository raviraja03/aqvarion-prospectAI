import type { Transaction } from 'sequelize'
import { ProjectActivity } from '../models'
import { logger } from '../config/logger'

export type ActivityKind =
  | 'project_created' | 'project_updated' | 'project_duplicated'
  | 'analysis_started' | 'analysis_completed' | 'analysis_failed' | 'analysis_edited'
  | 'generation_started' | 'generation_regenerated' | 'generation_completed' | 'generation_failed'
  | 'version_approved' | 'version_rejected' | 'version_edited' | 'version_restored'
  | 'demo_published' | 'demo_updated' | 'demo_unpublished' | 'demo_republished' | 'demo_extended' | 'demo_deleted'

/**
 * Appends to a project's activity log. Pass the surrounding transaction when there is one so the entry commits (or
 * rolls back) with the change it describes. Without a transaction a failure is logged and swallowed: a missing log
 * line must never fail the action the user asked for.
 */
export async function logActivity(
  prospectId: string, userId: string | null, kind: ActivityKind, message: string,
  meta: Record<string, unknown> = {}, transaction?: Transaction,
): Promise<void> {
  const row = { prospectId, userId, kind, message: message.slice(0, 300), meta }
  if (transaction) { await ProjectActivity.create(row, { transaction }); return }
  try { await ProjectActivity.create(row) } catch (err) { logger.warn({ err, prospectId, kind }, 'could not record project activity') }
}
