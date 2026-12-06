# Phase 6 – Project management & generation history

A **project** is a prospect together with its analysis, website generation (and every version), published demo and activity log. There is no separate projects table: the list and details are computed from the real records, so they cannot drift out of step.

## Storage: PostgreSQL, not MongoDB
The Phase 6 brief says MongoDB. The application has used PostgreSQL since Phase 2 (Sequelize, migrations, transactions, JSONB for website configs), and projects, analyses, versions and demos reference each other with foreign keys and are changed together in transactions. Adding MongoDB would split one project across two databases. Phase 6 therefore persists in the existing PostgreSQL. Persistence across logout/login is covered by tests and a browser run (below). If MongoDB is a hard requirement, that is a separate migration decision.

## Data model (migration `005_projects`)
- `prospects.project_name` (editable; defaults to "<business> website/redesign"), `prospects.duplicated_from_id`.
- The unique "already in your workspace" indexes on Instagram handle and website host now apply to **original** projects only (`duplicated_from_id IS NULL`), so a duplicate can share its source's handle while new originals are still blocked.
- `project_activity` (prospect, user, kind, message, meta, created_at), appended in the same transaction as the change it describes.

## API (`/api/v1`, authenticated)
| Method | Path | Purpose |
|---|---|---|
| GET | `/projects` | List. Query: `q` (business/project name, handle, host), `category`, `mode` (`instagram`\|`website_redesign`), `status`, `publishing`, `sort` (`newest`\|`oldest`\|`modified`), `page`, `pageSize` |
| GET | `/projects/:id` | Details: project summary, prospect + images, latest completed analysis + score, analysis runs, website (current config, all versions), published demo (URL, expiry), activity |
| PATCH | `/projects/:id` | Rename / edit business name, category, notes |
| POST | `/projects/:id/duplicate` | Copy (see below) |
| DELETE | `/projects/:id` | Soft-delete; any live demo goes offline in the same transaction; its slug is never reused |

Regenerate, approve/reject, publish and demo management reuse the Phase 3-5 endpoints.

**Project status** (one value, in-progress states win): `draft`, `analyzing`, `analyzed`, `analysis_failed`, `generating`, `generation_failed`, `in_review`, `approved`, `rejected`, `published`. **Publishing status**: `not_published`, `live`, `expired`, `unpublished` (expiry is evaluated at query time). **Generation status**: `none`, `queued`, `generating`, `ready`, `failed`. "Last modified" is the latest of the project, analysis, generation, version, demo and activity timestamps.

Filtering, sorting and paging run in SQL (LATERAL joins pick the latest analysis, generation and demo). Every user value is a bound parameter; `ORDER BY` comes from a fixed map; `%` and `_` in searches are escaped.

## Actions
- **Open / Continue**: Continue goes to the next step the project is waiting on (start analysis, generate, review, publish, open website).
- **Preview**: opens the review page (desktop/tablet/mobile preview).
- **Regenerate**: new version from the saved analysis; earlier versions stay.
- **Publish**: the Phase 5 dialog (only offered once the current version is approved).
- **Duplicate**: copies details, uploaded images (as separate files, so deleting one project never removes the other's images) and the latest finished analysis with its current score, so the copy can generate a website without another AI analysis. Websites, versions and demos are **not** copied (a demo URL belongs to one website). Named "<name> (copy)" unless a name is given.
- **Delete**: confirmation dialog.

### "Continue editing"
Websites are never edited by hand (a standing product rule), so "continue editing" means reopening the project and continuing its workflow: edit the analysis facts, regenerate the website or a section, approve, republish. Project name, business name, category and notes remain editable.

## Access control
Members see and change only their own projects; admins see all; viewers can read their own but get 403 on duplicate/rename/delete. Another user's project is reported as 404, not 403, so its existence is not revealed. Covered for list, details, patch, duplicate, delete, search and filters.

## UI
`/projects`: search, five filters and sort, all stored in the URL (bookmarkable, survives refresh); columns for project, business + category, mode, created/modified, status, generation, publishing (with days left); Continue and a menu for the other actions. `/projects/:id`: tabs for Overview (facts, published URL, expiry, copy/open), Business analysis (the existing editable analysis view), Website configuration (template, theme, palette, sections, SEO, JSON), Generation history (versions with Current/Published markers, analysis runs) and Activity.

## Activity log
Recorded: project created/updated/duplicated, analysis started/edited/completed/failed, generation started/regenerated/completed/failed, version approved/rejected, demo published/updated/unpublished/republished/extended/deleted. Entries made by background jobs show as "automatic". Activity from before migration 005 does not exist (history starts at the migration).

## Testing
- `backend/tests/projects.test.ts`: 24 tests covering list fields, the lifecycle, rejected/unpublished/expired states, search (case, wildcards, injection attempt), each filter and combinations, sort and paging, invalid queries, details, failure history, rename, duplicate (including image independence and generating from a copy), delete (demo goes 410), persistence across a new login, auth, owner/admin/viewer access.
- Full backend suite: 286 tests pass; `npm run typecheck` is clean.
- Real browser (Edge, against a running API and the dev DB): every filter, sort, search, URL persistence across refresh, details tabs, duplicate, delete, logout, login again, reopen project and published demo still live, with no console errors.

## Not done / limits
- MongoDB (see above).
- Duplicates do not copy generated websites or demos.
- The list is not virtualised (paged at 10; fine for hundreds of projects).
- Activity before Phase 6 is not backfilled.
- Phase 4's original-vs-redesign view is still open.
