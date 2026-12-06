import { Op } from 'sequelize'
import { BusinessAnalysis, Prospect, PublishedDemo } from '../models'
import type { AuthUser } from '../middleware'
import { scopeFor } from './prospects.service'

async function scopedProspectIds(user: AuthUser): Promise<string[]> {
  const rows = await Prospect.findAll({ where: scopeFor(user), attributes: ['id'] })
  return rows.map((r) => r.id)
}

export async function getOverview(user: AuthUser) {
  const ids = await scopedProspectIds(user)
  if (ids.length === 0) return { totalProspects: 0, totalGenerated: 0, activeProjects: 0, publishedDemos: 0 }
  const publishedDemos = await PublishedDemo.count({ where: { prospectId: { [Op.in]: ids }, status: 'active', expiresAt: { [Op.gt]: new Date() } } })
  const analyses = await BusinessAnalysis.findAll({ where: { prospectId: { [Op.in]: ids } }, attributes: ['prospectId', 'status', 'createdAt'], order: [['createdAt', 'DESC']] })
  const latest = new Map<string, string>()
  for (const a of analyses) if (!latest.has(a.prospectId)) latest.set(a.prospectId, a.status)
  return {
    totalProspects: ids.length,
    totalGenerated: analyses.filter((a) => a.status === 'completed').length,
    activeProjects: [...latest.values()].filter((s) => s === 'queued' || s === 'running' || s === 'completed').length,
    publishedDemos,
  }
}

export async function getActivity(user: AuthUser, limit: number) {
  const ids = await scopedProspectIds(user)
  if (ids.length === 0) return []
  const analyses = await BusinessAnalysis.findAll({
    where: { prospectId: { [Op.in]: ids } }, order: [['updatedAt', 'DESC']], limit,
    include: [{ model: Prospect, attributes: ['businessName', 'instagramHandle', 'websiteHost'] }],
  })
  return analyses.map((a) => {
    const p = a.prospect
    const name = p?.businessName ?? p?.instagramHandle ?? p?.websiteHost ?? 'a prospect'
    const kind = a.status === 'completed' ? 'analysis_completed' : a.status === 'failed' ? 'analysis_failed' : 'analysis_started'
    const message = kind === 'analysis_completed' ? `Analysis completed for ${name}` : kind === 'analysis_failed' ? `Analysis failed for ${name}` : `Analysis started for ${name}`
    return { id: a.id, kind, message, at: (kind === 'analysis_started' ? a.createdAt : a.updatedAt).toISOString() }
  })
}
