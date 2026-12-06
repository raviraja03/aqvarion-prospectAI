# Database Schema (PostgreSQL 16, Sequelize + sequelize-typescript)

> **As built:** see [database-schema-as-built.md](database-schema-as-built.md) for the tables the migrations actually create. This file is the original design.

Conventions: UUID PKs (`gen_random_uuid()`, built in since PG13), `created_at`/`updated_at` on all tables, `deleted_at` (paranoid) where noted, snake_case columns (`underscored: true`), ENUMs implemented as `VARCHAR` + CHECK (easier to migrate than PG ENUM types), FKs explicit with `ON DELETE` behaviour, JSONB with GIN indexes only where queried. **Migrations are not created in this phase.**

## ER overview

```
users 1──< prospects 1──< prospect_assets
              │ 1──< business_analyses
              │ 1──< lead_scores
              │ 1──< website_projects 1──< website_versions >──1 website_templates
              │                │ 1──< published_demos  (version_id -> website_versions)
              │ 1──< crm_activities
              │ 1──< outreach_messages >── (optional) website_projects / published_demos
users 1──< ai_generation_logs (also refs prospect/project/version, nullable)
```

## Tables

### 1. users  *(paranoid)*
| col | type | notes |
|---|---|---|
| id | uuid PK | |
| email | citext, **unique** | lower-cased |
| password_hash | varchar | argon2id/bcrypt |
| name | varchar | |
| role | varchar | `admin`,`member`,`viewer` |
| is_active | bool default true | |
| last_login_at | timestamptz | |
| refresh_token_hash | varchar null | rotated; (later table `user_sessions` if multi-device needed) |
| ai_daily_quota | int null | per-user override |
Index: unique(email) where deleted_at is null.

### 2. prospects  *(paranoid)*
| col | type | notes |
|---|---|---|
| id | uuid PK | |
| owner_id | uuid FK users, SET NULL | |
| source_type | varchar | `instagram`,`website`,`manual` |
| business_name | varchar | user-provided or from analysis |
| instagram_url | text null | normalized |
| instagram_handle | varchar null | |
| website_url | text null | normalized |
| category | varchar null | |
| city / country | varchar null | |
| manual_details | jsonb | user-entered fields (each flagged `user`) |
| pipeline_stage | varchar | `new`,`analyzed`,`demo_generated`,`demo_approved`,`contacted`,`interested`,`meeting_scheduled`,`proposal_sent`,`converted`,`rejected` |
| next_follow_up_at | timestamptz null | |
| tags | text[] | |
Indexes: owner_id, pipeline_stage, next_follow_up_at, unique(lower(instagram_handle)) where not null and deleted_at null, unique(normalized website host) similarly (dedupe), GIN(tags).

### 3. prospect_assets
| col | type | notes |
|---|---|---|
| id | uuid PK | |
| prospect_id | uuid FK CASCADE | |
| kind | varchar | `logo`,`photo`,`screenshot`,`other` |
| origin | varchar | `upload`,`fetched` |
| cloudinary_public_id | varchar | |
| url | text | secure_url |
| width/height/bytes | int | |
| mime_type | varchar | |
| alt_text | text null | AI-generated, flagged inferred |
| meta | jsonb | |
Index: (prospect_id, kind), unique(cloudinary_public_id).

### 4. business_analyses
| col | type | notes |
|---|---|---|
| id | uuid PK | |
| prospect_id | uuid FK CASCADE | |
| workflow | varchar | `instagram`,`website_redesign` |
| status | varchar | `queued`,`running`,`completed`,`failed` |
| result | jsonb | business name, category, overview, audience, services, brand identity, colours, visual style, recommended sections, missing info — each field with `{value, source, evidence, confidence}` |
| audit | jsonb null | redesign evidence list (Workflow B) |
| confidence | numeric(4,3) | overall 0–1 |
| source_snapshot | jsonb | fetched metadata used (url, status, fetched_at, hash) |
| ai_log_id | uuid FK ai_generation_logs null | |
| error | text null | |
Index: (prospect_id, created_at desc). Append-only: re-analysis creates a new row.

### 5. lead_scores
| col | type | notes |
|---|---|---|
| id | uuid PK | |
| prospect_id | uuid FK CASCADE | |
| analysis_id | uuid FK business_analyses SET NULL | |
| business_activity | smallint | CHECK 0–20 |
| social_presence | smallint | CHECK 0–15 |
| website_requirement | smallint | CHECK 0–25 |
| website_quality_gap | smallint | CHECK 0–20 |
| commercial_potential | smallint | CHECK 0–20 |
| total | smallint | CHECK 0–100, equals sum (also enforced in service) |
| reasoning | jsonb | per-dimension text |
| origin | varchar | `ai`,`manual` |
| adjusted_by | uuid FK users null | |
| adjustment_note | text null | |
| is_current | bool | partial unique index: one current per prospect |
Append-only history; manual adjustment inserts a new row (`origin=manual`) leaving the AI row intact.

### 6. website_templates
| col | type | notes |
|---|---|---|
| id | uuid PK | |
| key | varchar **unique** | matches frontend template registry, e.g. `restaurant-v1` |
| name | varchar | |
| category_tags | text[] | industries |
| config_schema_version | int | |
| default_theme | jsonb | |
| supported_sections | jsonb | |
| preview_image_url | text null | |
| is_active | bool | |
Seeded; code lives in frontend, DB holds metadata only.

### 7. website_projects  *(paranoid)*
| col | type | notes |
|---|---|---|
| id | uuid PK | |
| prospect_id | uuid FK CASCADE | |
| created_by | uuid FK users SET NULL | |
| workflow | varchar | `instagram`,`website_redesign` |
| title | varchar | |
| status | varchar | `generating`,`ready_for_review`,`approved`,`rejected`,`published`,`failed` |
| current_version_id | uuid FK website_versions null | deferrable (circular) |
| approved_version_id | uuid null | |
| approved_by / approved_at | uuid / timestamptz | |
| rejection_reason | text null | |
Index: (prospect_id), (status), (created_by, created_at desc).

### 8. website_versions
| col | type | notes |
|---|---|---|
| id | uuid PK | |
| project_id | uuid FK CASCADE | |
| version_number | int | **unique(project_id, version_number)** |
| template_id | uuid FK website_templates RESTRICT | |
| config | jsonb | validated `SiteConfig` |
| quality_report | jsonb | checks, scores, warnings |
| status | varchar | `generating`,`ready`,`failed` |
| generation_input | jsonb | analysis id, prompt versions, seed (reproducibility) |
| ai_log_ids | uuid[] | |
| error | text null | |
Immutable once `ready`; regenerate = new version. GIN on config only if needed later.

### 9. published_demos
| col | type | notes |
|---|---|---|
| id | uuid PK | |
| project_id | uuid FK CASCADE | |
| version_id | uuid FK website_versions RESTRICT | must be approved version |
| slug | varchar(64) **unique** | ≥128-bit random, url-safe |
| status | varchar | `active`,`expired`,`unpublished` |
| noindex | bool default true | |
| access_token_hash | varchar null | optional gate |
| published_by | uuid FK users | |
| published_at / expires_at | timestamptz | |
| view_count / last_viewed_at | int / timestamptz | |
Indexes: unique(slug), (status, expires_at) for the expiry sweeper job. Unique partial: one `active` demo per project.

### 10. crm_activities
| col | type | notes |
|---|---|---|
| id | uuid PK | |
| prospect_id | uuid FK CASCADE | |
| actor_id | uuid FK users SET NULL | null = system |
| type | varchar | `stage_change`,`note`,`follow_up_set`,`analysis_run`,`demo_generated`,`demo_published`,`message_approved`,`message_sent`,… |
| from_stage / to_stage | varchar null | |
| body | text null | notes |
| due_at | timestamptz null | follow-ups |
| completed_at | timestamptz null | |
| meta | jsonb | |
Index: (prospect_id, created_at desc), (due_at) where completed_at is null. Append-only timeline.

### 11. outreach_messages
| col | type | notes |
|---|---|---|
| id | uuid PK | |
| prospect_id | uuid FK CASCADE | |
| project_id / demo_id | uuid FK null SET NULL | |
| channel | varchar | `instagram_dm`,`email` |
| kind | varchar | `initial`,`follow_up` |
| subject | varchar null | |
| body | text | |
| status | varchar | `draft`,`approved`,`sent`,`discarded` — **only `approved` may be marked sent; sending is manual** |
| approved_by / approved_at | uuid / timestamptz | |
| sent_at | timestamptz null | manually recorded |
| ai_log_id | uuid null | |
Index: (prospect_id, status).

### 12. ai_generation_logs
| col | type | notes |
|---|---|---|
| id | uuid PK | |
| user_id | uuid FK SET NULL | |
| prospect_id / project_id / version_id | uuid null (no hard FK on version to keep logs on delete → SET NULL) | |
| task | varchar | `analysis`,`content`,`design`,`scoring`,`outreach`,`audit` |
| model | varchar | |
| prompt_version | varchar | |
| input_tokens / output_tokens | int | |
| cost_usd | numeric(10,5) | estimated |
| latency_ms | int | |
| status | varchar | `success`,`error`,`invalid_output` |
| error | text null | |
| request_meta | jsonb | **no raw secrets; large prompts stored truncated/hashed** |
Index: (user_id, created_at), (task, created_at), (status). Used for daily quota queries.

## Relationship summary
- A **user** owns many prospects, creates many projects, triggers many AI calls.
- A **prospect** is the central entity: has assets, many analyses (history), many scores (history, one current), many projects, CRM timeline and messages.
- A **project** (one generation effort per workflow) holds many immutable **versions**; each version pins one **template** and a validated config. `current_version_id`/`approved_version_id` point at versions.
- A **published demo** exposes exactly one approved version at a unique slug; a project may have many demos over time, one active.
- **Logs** reference everything loosely so history survives deletions.

## Sequelize associations (sequelize-typescript)
`User @HasMany Prospect / WebsiteProject / AiGenerationLog`; `Prospect @BelongsTo User, @HasMany ProspectAsset, BusinessAnalysis, LeadScore, WebsiteProject, CrmActivity, OutreachMessage`; `WebsiteProject @BelongsTo Prospect, @HasMany WebsiteVersion, PublishedDemo`; `WebsiteVersion @BelongsTo WebsiteProject, WebsiteTemplate`; `PublishedDemo @BelongsTo WebsiteProject, WebsiteVersion`. Circular `current_version_id` is declared with `constraints: false` in the model and a deferrable FK in the migration.

## Transactions
Wrap in `sequelize.transaction()` (CLS enabled so services need not pass `t`): create-prospect+first-activity; save-analysis+score+stage-change; create-version+update `current_version_id`+project status; approve (project status + approved ids + activity); publish (deactivate prior demo + insert new + status + activity); manual score adjust. AI/HTTP calls are **never** inside a transaction.

## Soft deletion
`paranoid: true` on users, prospects, website_projects. Child rows of soft-deleted prospects are retained and hidden by queries joining on non-deleted parents. Logs, scores, analyses, activities, versions are append-only (no soft delete). Published demos of a deleted project are force-unpublished in the same transaction.

## Migration and seeder strategy
- Tooling: `sequelize-cli` with `.sequelizerc` pointing at compiled/plain-JS migrations (`backend/src/migrations/*.cjs`); `sync()` is never used outside tests.
- Order (one migration per concern, all reversible): 1) extensions (`citext`, `pgcrypto` optional) 2) users 3) website_templates 4) prospects 5) prospect_assets 6) ai_generation_logs 7) business_analyses 8) lead_scores 9) website_projects 10) website_versions 11) add circular FKs on projects 12) published_demos 13) crm_activities 14) outreach_messages 15) indexes/partial indexes.
- Seeders: (a) initial admin from `SEED_ADMIN_EMAIL`/`SEED_ADMIN_PASSWORD` env (never hard-coded; dev only prints a warning), (b) website_templates metadata (idempotent upsert by `key`), (c) optional dev-only demo prospect fixtures.
- Production deploys run `migrate` before PM2 reload; every migration has a working `down`.
