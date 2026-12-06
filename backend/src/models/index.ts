import {
  AllowNull, BelongsTo, Column, CreatedAt, DataType, Default, DeletedAt, ForeignKey, HasMany, Model, PrimaryKey, Table, UpdatedAt,
} from 'sequelize-typescript'
import type { SiteConfig } from '@prospectai/shared'
import type { AnalysisResult, FieldSources } from '../ai/schemas'

// Columns use explicit DataTypes (no emitDecoratorMetadata). Fields are `declare`d so
// class fields never shadow Sequelize's attribute accessors.

@Table({ tableName: 'users', paranoid: true })
export class User extends Model {
  @PrimaryKey @Default(DataType.UUIDV4) @Column(DataType.UUID) declare id: string
  @Column(DataType.STRING) declare email: string
  @Column({ type: DataType.STRING, field: 'password_hash' }) declare passwordHash: string
  @Column(DataType.STRING) declare name: string
  @Default('member') @Column(DataType.STRING) declare role: 'admin' | 'member' | 'viewer'
  @Default(true) @Column({ type: DataType.BOOLEAN, field: 'is_active' }) declare isActive: boolean
  @AllowNull @Column({ type: DataType.DATE, field: 'last_login_at' }) declare lastLoginAt: Date | null
  @CreatedAt declare createdAt: Date
  @UpdatedAt declare updatedAt: Date
  @DeletedAt declare deletedAt: Date | null
}

export type Workflow = 'instagram' | 'website_redesign'

export interface ManualDetails {
  description?: string
  instructions?: string
  captions?: string
  businessName?: string
}

@Table({ tableName: 'prospects', paranoid: true })
export class Prospect extends Model {
  @PrimaryKey @Default(DataType.UUIDV4) @Column(DataType.UUID) declare id: string
  @AllowNull @ForeignKey(() => User) @Column({ type: DataType.UUID, field: 'owner_id' }) declare ownerId: string | null
  @Column({ type: DataType.STRING, field: 'source_type' }) declare sourceType: Workflow
  @AllowNull @Column({ type: DataType.STRING, field: 'business_name' }) declare businessName: string | null
  @AllowNull @Column({ type: DataType.TEXT, field: 'instagram_url' }) declare instagramUrl: string | null
  @AllowNull @Column({ type: DataType.STRING, field: 'instagram_handle' }) declare instagramHandle: string | null
  @AllowNull @Column({ type: DataType.TEXT, field: 'website_url' }) declare websiteUrl: string | null
  @AllowNull @Column({ type: DataType.STRING, field: 'website_host' }) declare websiteHost: string | null
  @AllowNull @Column(DataType.STRING) declare category: string | null
  @Default({}) @Column({ type: DataType.JSONB, field: 'manual_details' }) declare manualDetails: ManualDetails
  @Default('new') @Column({ type: DataType.STRING, field: 'pipeline_stage' }) declare pipelineStage: string
  @AllowNull @Column({ type: DataType.STRING, field: 'project_name' }) declare projectName: string | null
  @AllowNull @Column({ type: DataType.UUID, field: 'duplicated_from_id' }) declare duplicatedFromId: string | null
  @CreatedAt declare createdAt: Date
  @UpdatedAt declare updatedAt: Date
  @DeletedAt declare deletedAt: Date | null

  @BelongsTo(() => User) declare owner?: User
  @HasMany(() => ProspectAsset) declare assets?: ProspectAsset[]
  @HasMany(() => BusinessAnalysis) declare analyses?: BusinessAnalysis[]
  @HasMany(() => LeadScore) declare scores?: LeadScore[]
}

@Table({ tableName: 'prospect_assets' })
export class ProspectAsset extends Model {
  @PrimaryKey @Default(DataType.UUIDV4) @Column(DataType.UUID) declare id: string
  @ForeignKey(() => Prospect) @Column({ type: DataType.UUID, field: 'prospect_id' }) declare prospectId: string
  @Column(DataType.STRING) declare kind: 'logo' | 'photo' | 'screenshot' | 'other'
  @Default('upload') @Column(DataType.STRING) declare origin: 'upload' | 'fetched' | 'stock'
  @AllowNull @Column(DataType.TEXT) declare attribution: string | null
  @Column({ type: DataType.STRING, field: 'storage_key' }) declare storageKey: string
  @Column({ type: DataType.STRING, field: 'original_name' }) declare originalName: string
  @Column({ type: DataType.STRING, field: 'mime_type' }) declare mimeType: string
  @Column(DataType.INTEGER) declare bytes: number
  @CreatedAt declare createdAt: Date
  @UpdatedAt declare updatedAt: Date

  @BelongsTo(() => Prospect) declare prospect?: Prospect
}

export type AnalysisStatus = 'queued' | 'running' | 'completed' | 'failed'

@Table({ tableName: 'business_analyses' })
export class BusinessAnalysis extends Model {
  @PrimaryKey @Default(DataType.UUIDV4) @Column(DataType.UUID) declare id: string
  @ForeignKey(() => Prospect) @Column({ type: DataType.UUID, field: 'prospect_id' }) declare prospectId: string
  @AllowNull @ForeignKey(() => User) @Column({ type: DataType.UUID, field: 'created_by' }) declare createdBy: string | null
  @Column(DataType.STRING) declare workflow: Workflow
  @Default('queued') @Column(DataType.STRING) declare status: AnalysisStatus
  /** Effective result (AI output + admin edits). */
  @AllowNull @Column(DataType.JSONB) declare result: AnalysisResult | null
  /** Immutable AI output, kept for audit / "reset to AI". */
  @AllowNull @Column({ type: DataType.JSONB, field: 'original_result' }) declare originalResult: AnalysisResult | null
  @AllowNull @Column({ type: DataType.JSONB, field: 'field_sources' }) declare fieldSources: FieldSources | null
  @AllowNull @Column(DataType.JSONB) declare audit: unknown
  @AllowNull @Column({ type: DataType.JSONB, field: 'source_snapshot' }) declare sourceSnapshot: unknown
  @Default([]) @Column(DataType.JSONB) declare warnings: string[]
  @AllowNull @Column(DataType.DECIMAL(4, 3)) declare confidence: number | null
  @AllowNull @Column({ type: DataType.STRING, field: 'error_code' }) declare errorCode: string | null
  @AllowNull @Column({ type: DataType.TEXT, field: 'error_message' }) declare errorMessage: string | null
  @Default(0) @Column(DataType.INTEGER) declare attempts: number
  @AllowNull @Column({ type: DataType.DATE, field: 'started_at' }) declare startedAt: Date | null
  @AllowNull @Column({ type: DataType.DATE, field: 'finished_at' }) declare finishedAt: Date | null
  @CreatedAt declare createdAt: Date
  @UpdatedAt declare updatedAt: Date

  @BelongsTo(() => Prospect) declare prospect?: Prospect
}

export interface ScoreReasoning {
  businessActivity: string
  socialPresence: string
  websiteRequirement: string
  websiteQualityGap: string
  commercialPotential: string
}

@Table({ tableName: 'lead_scores' })
export class LeadScore extends Model {
  @PrimaryKey @Default(DataType.UUIDV4) @Column(DataType.UUID) declare id: string
  @ForeignKey(() => Prospect) @Column({ type: DataType.UUID, field: 'prospect_id' }) declare prospectId: string
  @AllowNull @ForeignKey(() => BusinessAnalysis) @Column({ type: DataType.UUID, field: 'analysis_id' }) declare analysisId: string | null
  @Column({ type: DataType.SMALLINT, field: 'business_activity' }) declare businessActivity: number
  @Column({ type: DataType.SMALLINT, field: 'social_presence' }) declare socialPresence: number
  @Column({ type: DataType.SMALLINT, field: 'website_requirement' }) declare websiteRequirement: number
  @Column({ type: DataType.SMALLINT, field: 'website_quality_gap' }) declare websiteQualityGap: number
  @Column({ type: DataType.SMALLINT, field: 'commercial_potential' }) declare commercialPotential: number
  @Column(DataType.SMALLINT) declare total: number
  @Column(DataType.JSONB) declare reasoning: ScoreReasoning
  @AllowNull @Column({ type: DataType.TEXT, field: 'recommended_approach' }) declare recommendedApproach: string | null
  @Column(DataType.STRING) declare origin: 'ai' | 'manual'
  @AllowNull @ForeignKey(() => User) @Column({ type: DataType.UUID, field: 'adjusted_by' }) declare adjustedBy: string | null
  @AllowNull @Column({ type: DataType.TEXT, field: 'adjustment_note' }) declare adjustmentNote: string | null
  @Default(true) @Column({ type: DataType.BOOLEAN, field: 'is_current' }) declare isCurrent: boolean
  @CreatedAt declare createdAt: Date
  @UpdatedAt declare updatedAt: Date
}

@Table({ tableName: 'ai_generation_logs' })
export class AiGenerationLog extends Model {
  @PrimaryKey @Default(DataType.UUIDV4) @Column(DataType.UUID) declare id: string
  @AllowNull @Column({ type: DataType.UUID, field: 'user_id' }) declare userId: string | null
  @AllowNull @Column({ type: DataType.UUID, field: 'prospect_id' }) declare prospectId: string | null
  @AllowNull @Column({ type: DataType.UUID, field: 'analysis_id' }) declare analysisId: string | null
  @AllowNull @Column({ type: DataType.UUID, field: 'generation_id' }) declare generationId: string | null
  @Column(DataType.STRING) declare task: string
  @Column(DataType.STRING) declare model: string
  @Column({ type: DataType.STRING, field: 'prompt_version' }) declare promptVersion: string
  @Default(0) @Column({ type: DataType.INTEGER, field: 'input_tokens' }) declare inputTokens: number
  @Default(0) @Column({ type: DataType.INTEGER, field: 'output_tokens' }) declare outputTokens: number
  @AllowNull @Column({ type: DataType.DECIMAL(10, 5), field: 'cost_usd' }) declare costUsd: number | null
  @Column({ type: DataType.INTEGER, field: 'latency_ms' }) declare latencyMs: number
  @Column(DataType.STRING) declare status: 'success' | 'error' | 'invalid_output' | 'refused'
  @AllowNull @Column(DataType.TEXT) declare error: string | null
  @CreatedAt declare createdAt: Date
  @UpdatedAt declare updatedAt: Date
}

export type GenerationStatus = 'queued' | 'generating' | 'ready' | 'failed'
export type VersionSource = 'generate' | 'regenerate_website' | 'regenerate_copy' | 'regenerate_hero' | 'regenerate_section' | 'regenerate_theme' | 'edit' | 'restore'

@Table({ tableName: 'website_generations', paranoid: true })
export class WebsiteGeneration extends Model {
  @PrimaryKey @Default(DataType.UUIDV4) @Column(DataType.UUID) declare id: string
  @ForeignKey(() => Prospect) @Column({ type: DataType.UUID, field: 'prospect_id' }) declare prospectId: string
  @ForeignKey(() => BusinessAnalysis) @Column({ type: DataType.UUID, field: 'analysis_id' }) declare analysisId: string
  @AllowNull @Column({ type: DataType.UUID, field: 'created_by' }) declare createdBy: string | null
  @Column({ type: DataType.STRING, field: 'template_id' }) declare templateId: string
  @Default('queued') @Column(DataType.STRING) declare status: GenerationStatus
  @AllowNull @Column({ type: DataType.UUID, field: 'current_version_id' }) declare currentVersionId: string | null
  @AllowNull @Column({ type: DataType.UUID, field: 'approved_version_id' }) declare approvedVersionId: string | null
  @AllowNull @Column({ type: DataType.DATE, field: 'approved_at' }) declare approvedAt: Date | null
  @AllowNull @Column({ type: DataType.STRING, field: 'error_code' }) declare errorCode: string | null
  @AllowNull @Column({ type: DataType.TEXT, field: 'error_message' }) declare errorMessage: string | null
  @CreatedAt declare createdAt: Date
  @UpdatedAt declare updatedAt: Date
  @DeletedAt declare deletedAt: Date | null

  @BelongsTo(() => Prospect) declare prospect?: Prospect
  @HasMany(() => WebsiteVersion) declare versions?: WebsiteVersion[]
}

export interface RegenScope {
  kind: 'website' | 'copy' | 'hero' | 'section' | 'theme'
  section?: string
  templateId?: string
  preserveEdits?: boolean
}

@Table({ tableName: 'website_versions' })
export class WebsiteVersion extends Model {
  @PrimaryKey @Default(DataType.UUIDV4) @Column(DataType.UUID) declare id: string
  @ForeignKey(() => WebsiteGeneration) @Column({ type: DataType.UUID, field: 'generation_id' }) declare generationId: string
  @Column({ type: DataType.INTEGER, field: 'version_number' }) declare versionNumber: number
  @AllowNull @Column({ type: DataType.UUID, field: 'analysis_id' }) declare analysisId: string | null
  @AllowNull @Column({ type: DataType.UUID, field: 'parent_version_id' }) declare parentVersionId: string | null
  @AllowNull @Column({ type: DataType.UUID, field: 'created_by' }) declare createdBy: string | null
  @Column({ type: DataType.STRING, field: 'template_id' }) declare templateId: string
  @Column(DataType.STRING) declare source: VersionSource
  @Default({}) @Column(DataType.JSONB) declare scope: Partial<RegenScope>
  @Default('generating') @Column(DataType.STRING) declare status: 'generating' | 'ready' | 'failed'
  @AllowNull @Column(DataType.JSONB) declare config: SiteConfig | null
  @Default([]) @Column({ type: DataType.JSONB, field: 'user_edits' }) declare userEdits: string[]
  @AllowNull @Column({ type: DataType.JSONB, field: 'quality_report' }) declare qualityReport: unknown
  @Default({}) @Column({ type: DataType.JSONB, field: 'ai_metadata' }) declare aiMetadata: Record<string, unknown>
  @Default([]) @Column(DataType.JSONB) declare warnings: string[]
  @AllowNull @Column({ type: DataType.STRING, field: 'error_code' }) declare errorCode: string | null
  @AllowNull @Column({ type: DataType.TEXT, field: 'error_message' }) declare errorMessage: string | null
  @Default(0) @Column(DataType.INTEGER) declare attempts: number
  @Default('pending') @Column({ type: DataType.STRING, field: 'approval_status' }) declare approvalStatus: 'pending' | 'approved' | 'rejected'
  @AllowNull @Column({ type: DataType.DATE, field: 'approved_at' }) declare approvedAt: Date | null
  @AllowNull @Column({ type: DataType.UUID, field: 'approved_by' }) declare approvedBy: string | null
  @AllowNull @Column({ type: DataType.DATE, field: 'rejected_at' }) declare rejectedAt: Date | null
  @AllowNull @Column({ type: DataType.UUID, field: 'rejected_by' }) declare rejectedBy: string | null
  @AllowNull @Column({ type: DataType.TEXT, field: 'rejection_reason' }) declare rejectionReason: string | null
  @AllowNull @Column({ type: DataType.JSONB, field: 'live_checks' }) declare liveChecks: unknown
  @CreatedAt declare createdAt: Date
  @UpdatedAt declare updatedAt: Date
}

export type DemoStatus = 'active' | 'unpublished' | 'expired' | 'deleted'

export interface DemoDeployment {
  configHash: string
  sourceVersionId: string
  templateId: string
  schemaVersion: number
  imageCount: number
  imageBytes: number
  originalImageBytes: number
  checks: Array<{ id: string; status: 'pass' | 'warn' | 'fail'; label: string }>
  qualityScore: number
  baseUrl: string
  publishedAt: string
}

@Table({ tableName: 'published_demos' })
export class PublishedDemo extends Model {
  @PrimaryKey @Default(DataType.UUIDV4) @Column(DataType.UUID) declare id: string
  @ForeignKey(() => Prospect) @Column({ type: DataType.UUID, field: 'prospect_id' }) declare prospectId: string
  @ForeignKey(() => WebsiteGeneration) @Column({ type: DataType.UUID, field: 'generation_id' }) declare generationId: string
  @AllowNull @Column({ type: DataType.UUID, field: 'version_id' }) declare versionId: string | null
  @AllowNull @Column({ type: DataType.INTEGER, field: 'version_number' }) declare versionNumber: number | null
  @Column(DataType.STRING) declare slug: string
  @Column({ type: DataType.STRING, field: 'business_name' }) declare businessName: string
  @Default('active') @Column(DataType.STRING) declare status: DemoStatus
  @AllowNull @Column(DataType.JSONB) declare config: SiteConfig | null
  @AllowNull @Column({ type: DataType.STRING, field: 'config_hash' }) declare configHash: string | null
  @Default({}) @Column(DataType.JSONB) declare deployment: Partial<DemoDeployment>
  @Default(1) @Column({ type: DataType.INTEGER, field: 'publish_count' }) declare publishCount: number
  @AllowNull @Column({ type: DataType.UUID, field: 'published_by' }) declare publishedBy: string | null
  @Column({ type: DataType.DATE, field: 'published_at' }) declare publishedAt: Date
  @Column({ type: DataType.DATE, field: 'expires_at' }) declare expiresAt: Date
  @AllowNull @Column({ type: DataType.DATE, field: 'unpublished_at' }) declare unpublishedAt: Date | null
  @AllowNull @Column({ type: DataType.DATE, field: 'deleted_at' }) declare deletedAt: Date | null
  @CreatedAt declare createdAt: Date
  @UpdatedAt declare updatedAt: Date
}

@Table({ tableName: 'published_demo_images', timestamps: false })
export class PublishedDemoImage extends Model {
  @PrimaryKey @Column({ type: DataType.UUID, field: 'demo_id' }) declare demoId: string
  @PrimaryKey @Column({ type: DataType.UUID, field: 'asset_id' }) declare assetId: string
  @Column(DataType.STRING) declare mime: string
  @Column(DataType.INTEGER) declare width: number
  @Column(DataType.INTEGER) declare height: number
  @Column(DataType.INTEGER) declare bytes: number
  @Column(DataType.STRING) declare etag: string
  @Column(DataType.BLOB) declare data: Buffer
}

@Table({ tableName: 'project_activity', updatedAt: false })
export class ProjectActivity extends Model {
  @PrimaryKey @Default(DataType.UUIDV4) @Column(DataType.UUID) declare id: string
  @ForeignKey(() => Prospect) @Column({ type: DataType.UUID, field: 'prospect_id' }) declare prospectId: string
  @AllowNull @Column({ type: DataType.UUID, field: 'user_id' }) declare userId: string | null
  @Column(DataType.STRING) declare kind: string
  @Column(DataType.STRING) declare message: string
  @Default({}) @Column(DataType.JSONB) declare meta: Record<string, unknown>
  @CreatedAt declare createdAt: Date
}

export const models = [User, Prospect, ProspectAsset, BusinessAnalysis, LeadScore, AiGenerationLog, WebsiteGeneration, WebsiteVersion, PublishedDemo, PublishedDemoImage, ProjectActivity]
