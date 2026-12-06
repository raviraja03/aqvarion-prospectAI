# Database schema (as built, migrations 001-005)

PostgreSQL 16. `docs/database-schema.md` is the original design; **this file is what the migrations actually create.** Migrations are plain SQL in `backend/src/db/migrations/` and run with `npm run migrate -w backend` (umzug; each is reversible). Conventions: UUID primary keys (`gen_random_uuid()`), `timestamptz`, enums as `varchar` + `CHECK`, soft delete via `deleted_at` where noted.

| Table | Purpose | Key columns / constraints |
|---|---|---|
| `users` | Admin, member and viewer accounts | `email` (unique on `lower(email)` among non-deleted), `password_hash` (bcrypt), `role`, `is_active`, `last_login_at` |
| `prospects` | A project: one business (Instagram or existing website) | `owner_id`, `source_type` (`instagram` / `website_redesign`), `instagram_handle`, `website_url`, `website_host`, `category`, `manual_details` jsonb, `project_name`, `duplicated_from_id`, `deleted_at`. Partial unique indexes on `lower(instagram_handle)` and `lower(website_host)` (non-deleted rows) stop duplicate businesses |
| `prospect_assets` | Uploaded logo/photos, stock photos | `prospect_id`, `kind`, `storage_key` (unique), mime, size, `attribution` |
| `business_analyses` | One AI analysis run | `prospect_id`, `status`, `result` jsonb (validated by Zod), `field_sources`, audit findings, error fields; index `(prospect_id, created_at DESC)` |
| `lead_scores` | Scoring per analysis (5 capped factors, overrides with a note) | unique partial index `lead_scores_current_uq (prospect_id) WHERE is_current` |
| `ai_generation_logs` | Every model call: task, model, tokens, latency, outcome, `generation_id` | indexes on `(user_id, created_at)`, `(task, created_at)`, `generation_id`. Stores no prompts containing secrets; used for daily AI quotas |
| `website_generations` | One per prospect website; points at the current version | `prospect_id`, `analysis_id`, `template_id`, `status` (`queued/generating/ready/failed`), `current_version_id`, `approved_version_id`, `approved_at`, `deleted_at` |
| `website_versions` | Immutable history of a website | `(generation_id, version_number)` unique; `source` (`generate`, `regenerate_*`, `edit`, `restore`); `config` jsonb = the validated `SiteConfig`; `user_edits` (edited field keys); `quality_report`; `live_checks` (browser measurements); `approval_status` (`pending/approved/rejected`) plus who/when/why |
| `published_demos` | A published demo and its **frozen** snapshot | `slug` (unique forever, even after delete), `status` (`active/unpublished/expired/deleted`), `config` jsonb snapshot, `config_hash`, `expires_at`, `publish_count`. Unique partial index: one non-deleted demo per generation. Index `(status, expires_at)` serves the expiry sweeper |
| `published_demo_images` | WebP-optimised copies of the images a demo uses | PK `(demo_id, asset_id)`, `data bytea`, `etag`, width/height/bytes. Deleted with the demo, so a public demo never reads private upload storage |
| `project_activity` | Per-project timeline shown on the project page | `prospect_id`, `user_id`, `kind` (e.g. `analysis_completed`, `version_edited`, `version_restored`, `published`), `message`, `meta`; index `(prospect_id, created_at DESC)` |

## Relationships
```
users 1─< prospects 1─< prospect_assets
                 ├─< business_analyses 1─< lead_scores
                 ├─< website_generations 1─< website_versions   (current_version_id, approved_version_id -> versions)
                 │          └─1 published_demos 1─< published_demo_images
                 └─< project_activity
```
Deleting a prospect removes its dependants (`ON DELETE CASCADE`); user references on history rows use `SET NULL` so history survives a removed account. Analyses referenced by a generation are `RESTRICT`.

## How versioning maps to rows
- Generate / regenerate / edit / restore each append a `website_versions` row; nothing is rewritten.
- The editor's autosave updates one `edit` row in place while that draft is still pending, owned by the same user and not referenced by a published demo; the first change after any other version starts a new row.
- Publishing copies the approved `config` into `published_demos.config`. Later edits never change a live demo until it is republished.

## Indexes worth knowing
`prospects_owner_idx`, `prospects_created_idx`, `prospects_category_idx (lower(category))`, `business_analyses_prospect_idx`, `website_generations_prospect_idx`, `website_versions_approval_idx`, `published_demos_expiry_idx`, `project_activity_prospect_idx`. The My Projects list is one SQL query using `LATERAL` joins for the latest analysis, generation and demo, measured at about 50 ms for a page of 20 (see the release report).

## Backups
`pg_dump -Fc prospectai > prospectai-$(date +%F).dump` nightly (cron), keep 14 days, copy off the VPS, and test a restore. Uploaded originals live in `UPLOAD_DIR` (or Cloudinary): back that directory up too. See `docs/deployment.md`.
