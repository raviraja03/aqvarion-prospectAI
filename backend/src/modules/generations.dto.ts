import type { WebsiteGeneration, WebsiteVersion } from '../models'

export const versionSummaryDto = (v: WebsiteVersion) => ({
  id: v.id, number: v.versionNumber, source: v.source, scope: v.scope, status: v.status, templateId: v.templateId,
  edited: v.userEdits.length > 0, createdAt: v.createdAt, approval: v.approvalStatus, approvedAt: v.approvedAt, rejectedAt: v.rejectedAt, error: v.errorCode ? { code: v.errorCode, message: v.errorMessage } : null,
})

export const versionDto = (v: WebsiteVersion) => ({
  ...versionSummaryDto(v), config: v.config, qualityReport: v.qualityReport, warnings: v.warnings, userEdits: v.userEdits,
  attempts: v.attempts, ai: v.aiMetadata, parentVersionId: v.parentVersionId, rejectionReason: v.rejectionReason, liveChecks: v.liveChecks,
})

export const generationDto = (g: WebsiteGeneration, versions: WebsiteVersion[], current: WebsiteVersion | null) => ({
  id: g.id, prospectId: g.prospectId, analysisId: g.analysisId, templateId: g.templateId, status: g.status,
  currentVersionId: g.currentVersionId, approvedVersionId: g.approvedVersionId, approvedAt: g.approvedAt,
  publishable: !!g.approvedVersionId && g.approvedVersionId === g.currentVersionId, error: g.errorCode ? { code: g.errorCode, message: g.errorMessage } : null,
  busy: versions.some((v) => v.status === 'generating'),
  createdAt: g.createdAt, updatedAt: g.updatedAt,
  currentVersion: current ? versionDto(current) : null,
  versions: versions.map(versionSummaryDto),
})
