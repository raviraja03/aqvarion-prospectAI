export type ToolType = 'instagram' | 'redesign'
export type ProjectStatus = 'draft' | 'processing' | 'ready' | 'approved' | 'rejected' | 'published' | 'failed'
export type DemoStatus = 'active' | 'expired' | 'unpublished'

/** A project is a prospect plus the state of its latest analysis. */
export interface Project {
  id: string
  name: string
  businessName: string
  type: ToolType
  status: ProjectStatus
  sourceUrl: string
  instagramUrl?: string
  category: string
  description?: string
  instructions?: string
  assetNames: string[]
  analysisId: string | null
  score: number | null
  createdAt: string
  updatedAt: string
}

export interface PublishedDemo {
  id: string
  prospectId: string
  generationId: string
  businessName: string
  slug: string
  /** Full public address, built by the server from PUBLIC_DEMO_BASE_URL. */
  url: string
  status: DemoStatus
  versionId: string | null
  versionNumber: number | null
  publishCount: number
  createdAt: string
  publishedAt: string
  expiresAt: string
  unpublishedAt: string | null
  daysLeft: number
  deployment: { configHash: string | null; templateId: string | null; qualityScore: number | null; imageCount: number; imageBytes: number; originalImageBytes: number }
}

export interface PreflightCheck { id: string; label: string; status: 'pass' | 'warn' | 'fail'; detail?: string }
export interface PublishPreview {
  canPublish: boolean
  checks: PreflightCheck[]
  business: { name: string }
  version: { id: string; number: number }
  slug: string
  url: string
  /** True when the URL already exists (republish): it will not change. */
  slugIsFinal: boolean
  existing: PublishedDemo | null
  updatesLiveDemo: boolean
  expiry: { defaultDays: number; maxDays: number }
  image: { count: number; bytes: number; originalBytes: number }
}

export interface ActivityItem {
  id: string
  kind: 'analysis_started' | 'analysis_completed' | 'analysis_failed' | 'demo_unpublished'
  message: string
  at: string
  read: boolean
}

export interface User {
  id: string
  name: string
  email: string
  role: 'admin' | 'member' | 'viewer'
}

export interface Paged<T> {
  data: T[]
  meta: { page: number; pageSize: number; total: number }
}

export interface OverviewStats {
  totalGenerated: number
  activeProjects: number
  publishedDemos: number
  totalProspects: number
}

// ---- Analysis (mirrors the backend API) ----
export type Source = 'extracted' | 'user_provided' | 'inferred' | 'unknown'
export type AnalysisStatus = 'queued' | 'running' | 'completed' | 'failed'

export interface Offering { name: string; description: string | null }

export interface AnalysisResult {
  businessName: string | null
  businessCategory: string | null
  businessDescription: string | null
  targetAudience: string | null
  services: Offering[]
  products: Offering[]
  brandTone: string | null
  brandColors: string[]
  visualStyle: string | null
  websiteRequirements: string[]
  recommendedSections: string[]
  extractedContent: { headings: string[]; keyPhrases: string[]; captions: string[]; callsToAction: string[] }
  missingInformation: string[]
  confidenceScore: number
}
export type EditableKey =
  | 'businessName' | 'businessCategory' | 'businessDescription' | 'targetAudience' | 'services' | 'products' | 'brandTone'
  | 'brandColors' | 'visualStyle' | 'websiteRequirements' | 'recommendedSections' | 'missingInformation'
export type EditPatch = Partial<Pick<AnalysisResult, EditableKey>>
export type FieldSources = Record<string, Source>

export interface AuditFinding { id: string; severity: 'high' | 'medium' | 'low'; evidence: string; basis: 'measured' | 'heuristic' }

export interface ScoreDimension { score: number; max: number; reasoning?: string }
export interface Score {
  id: string
  total: number
  origin: 'ai' | 'manual'
  dimensions: Record<'businessActivity' | 'socialPresence' | 'websiteRequirement' | 'websiteQualityGap' | 'commercialPotential', ScoreDimension>
  recommendedApproach: string | null
  adjustmentNote: string | null
  isEstimate: boolean
  createdAt: string
}

export interface AssetInfo { id: string; kind: string; name: string; mimeType: string; bytes: number; url: string }

export interface Analysis {
  id: string
  prospectId: string
  workflow: 'instagram' | 'website_redesign'
  status: AnalysisStatus
  result: AnalysisResult | null
  fieldSources: FieldSources | null
  audit: AuditFinding[]
  warnings: string[]
  confidence: number | null
  edited: boolean
  error: { code: string; message: string } | null
  attempts: number
  createdAt: string
  finishedAt: string | null
  prospect: {
    id: string; displayName: string; businessName: string | null; instagramUrl: string | null; websiteUrl: string | null
    category: string | null; details: { description?: string; instructions?: string; captions?: string }
  }
  assets: AssetInfo[]
  score: Score | null
}

export interface AnalysisSummary {
  id: string
  status: AnalysisStatus
  createdAt: string
  edited: boolean
  confidence: number | null
  error: { code: string; message: string } | null
  score: { id: string; total: number; origin: 'ai' | 'manual' } | null
}

// ---------- Phase 3: website generation ----------
export type GenerationStatus = 'queued' | 'generating' | 'ready' | 'failed'
export type VersionStatus = 'generating' | 'ready' | 'failed'
export type RegenScopeKind = 'website' | 'copy' | 'hero' | 'section' | 'theme'

export interface TemplateInfo {
  id: string; name: string; category: string; description: string
  theme: { mode: 'light' | 'dark'; primary: string; accent: string; background: string; text: string; fontPairing: string; radius: string }
  sections: string[]
}
export interface QualityCheck { id: string; label: string; status: 'pass' | 'warn' | 'fail'; detail?: string }
export interface LiveChecks { width?: number; overflowX: boolean; brokenImages: number; brokenLinks: number; errors: number }
export type ApprovalStatus = 'pending' | 'approved' | 'rejected'
export interface QualityReport { requiresRegeneration: boolean; score: number; checks: QualityCheck[]; summary: { pass: number; warn: number; fail: number }; generatedAt: string }
export interface VersionSummary {
  id: string; number: number; source: string; scope: Record<string, unknown>; status: VersionStatus; templateId: string
  edited: boolean; approval: ApprovalStatus; approvedAt: string | null; rejectedAt: string | null; createdAt: string; error: { code: string; message: string } | null
}
export interface WebsiteVersion extends VersionSummary {
  config: import('@prospectai/shared').SiteConfig | null
  qualityReport: QualityReport | null
  warnings: string[]
  userEdits: string[]
  attempts: number
  ai: Record<string, unknown> | null
  parentVersionId: string | null
  rejectionReason: string | null
  liveChecks: LiveChecks | null
}
export interface Generation {
  id: string; prospectId: string; analysisId: string; templateId: string; status: GenerationStatus; currentVersionId: string | null
  approvedVersionId: string | null; approvedAt: string | null; publishable: boolean
  error: { code: string; message: string } | null; busy: boolean; createdAt: string; updatedAt: string
  currentVersion: WebsiteVersion | null
  versions: VersionSummary[]
  prospect: { id: string; displayName: string; workflow: GenerationMode }
  assets: AssetInfo[]
  demo: PublishedDemo | null
}

// ---- Phase 6: project management ----
export type LifecycleStatus = 'draft' | 'analyzing' | 'analyzed' | 'analysis_failed' | 'generating' | 'generation_failed' | 'in_review' | 'approved' | 'rejected' | 'published'
export type PublishingStatus = 'not_published' | 'live' | 'expired' | 'unpublished'
export type GenerationMode = 'instagram' | 'website_redesign'
export type ProjectSort = 'newest' | 'oldest' | 'modified'

export interface ProjectSummary {
  id: string
  name: string
  businessName: string
  category: string | null
  generationMode: GenerationMode
  status: LifecycleStatus
  generationStatus: 'none' | GenerationStatus
  reviewStatus: ApprovalStatus | null
  publishingStatus: PublishingStatus
  createdAt: string
  lastModifiedAt: string
  duplicatedFromId: string | null
  score: number | null
  analysisId: string | null
  analysisStatus: string
  generationId: string | null
  currentVersionNumber: number | null
  versionCount: number
  demo: { id: string; slug: string; expiresAt: string } | null
  can: { preview: boolean; regenerate: boolean; generate: boolean; publish: boolean }
}

export interface ProjectActivityItem { id: string; kind: string; message: string; at: string; by: string | null; meta: Record<string, unknown> }
export interface ProjectVersion extends VersionSummary { isCurrent: boolean; isApproved: boolean; isPublished: boolean }

export interface ProjectDetails {
  project: ProjectSummary
  prospect: { id: string; displayName: string; instagramUrl: string | null; websiteUrl: string | null; details: { description?: string; instructions?: string }; assets: AssetInfo[] }
  analysis: (Analysis & { score: unknown }) | null
  latestAnalysis: { id: string; status: string } | null
  analyses: Array<{ id: string; status: string; createdAt: string; finishedAt: string | null; attempts: number; confidence: number | null; error: { code: string; message: string } | null }>
  website: (Omit<Generation, 'versions' | 'prospect' | 'assets' | 'demo'> & { config: import('@prospectai/shared').SiteConfig | null; versions: ProjectVersion[] }) | null
  demo: (PublishedDemo & { effectiveStatus: DemoStatus }) | null
  activity: ProjectActivityItem[]
}

export type OriginalSite =
  | { available: false; reason: string }
  | {
      available: true; url: string; analysedAt: string | null; title: string | null; description: string | null
      headings: { level: number; text: string }[]; nav: string[]; ctas: string[]; services: string[]; imageCount: number; colours: string[]
      facts: { https: boolean; viewportMeta: boolean; favicon: boolean; doctype: boolean; legacyTags: number; mediaQueries: number; textLength: number }
      findings: { id: string; severity: 'high' | 'medium' | 'low'; evidence: string; basis: 'measured' | 'heuristic' }[]
    }
