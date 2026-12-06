# Phase 4 – website preview, quality validation, approval

**Product decision (superseded in Phase 7):** Phase 4 shipped with no editor: the AI generated the site and people only reviewed it. Phase 7 added a deliberately constrained editor (text, visibility, theme, SEO, contact details) with autosave and versioning, plus an original-vs-redesign view; see [milestone1-release.md](milestone1-release.md) and `PUT /generations/:id/draft` in [api-reference.md](api-reference.md). The notes below describe the Phase 4 review flow, which is unchanged.

## Review workspace (`/generations/:id`)
Top toolbar (device toggle 390 / 820 / 1280px, full-screen, generation status, version and approval badges, Regenerate, Reject, Approve), live preview of the real generated site (sandboxed iframe, not a screenshot), quality report and version history. Earlier versions can be viewed read-only. Rendering only includes sections the data supports (Phase 3 assembler); unknown contact details, prices, testimonials, ratings, awards and certifications are never invented.

## Quality validation
Server checks (`site-quality.ts`, rebuilt at approval time): schema, hero, contact/CTA, contrast, alt text, **broken image references**, SEO length, **broken in-page links**, **unsupported claims**, testimonials rule, **empty sections**, **metadata**, plus warnings for missing contact/real content. Any failing check sets `requiresRegeneration`.

Browser checks (`ResponsiveProbe`): the site is rendered offscreen at mobile, tablet and desktop widths in sandboxed frames and measures horizontal overflow, broken images, broken in-page links and runtime/console errors. Images the config references that do not exist are also counted. Results are sent with the approval and stored in `website_versions.live_checks`.

If anything critical fails, Approve is disabled and the page asks for regeneration; the API also refuses (`409 QUALITY_BLOCKED`).

## API
| Endpoint | Behaviour |
|---|---|
| `POST /generations/:id/approve` `{ versionId?, liveChecks? }` | Current, ready, pending version only. Re-validates against the saved analysis. Saves approval (`approval_status`, `approved_at`, `approved_by`), sets `website_generations.approved_version_id`, moves the prospect to `ready_to_publish`. Errors: `QUALITY_BLOCKED`, `VERSION_REJECTED`, `ALREADY_APPROVED`, `NOT_CURRENT_VERSION`, `GENERATION_IN_PROGRESS`. |
| `POST /generations/:id/reject` `{ versionId?, reason? }` | Stores rejection (and reason); clears the approved pointer if needed; stage returns to `generated`. A rejected version is never publishable and cannot be approved. |
| `POST /generations/:id/regenerate` `{ scope: "website" }` | Fresh version from the existing analysis; earlier versions kept; the new version starts `pending`. |
| `GET /generations/:id` | Adds `approvedVersionId`, `approvedAt`, `publishable` and per-version `approval`. |

`publishable` is true only when the **current** version is the approved one. A regeneration after approval keeps the old approval recorded but requires the new version to be approved.

## Database (migration `003_website_review`)
`website_versions`: `approval_status`, `approved_at/by`, `rejected_at/by`, `rejection_reason`, `live_checks`. `website_generations`: `approved_version_id`, `approved_at`. (Version number, generation id, config, status, quality report and created date already exist from Phase 3.)

## Testing
Backend (`generation.test.ts`, 224 tests total): pending default, approve persistence and stage change, quality blocking (client-measured and server-detected), rejection, regeneration after rejection keeps history, regeneration after approval, non-current/in-progress guards, authorisation, edit endpoints gone.
Browser (Playwright, 23 checks): device widths 390/820/1280, burger menu on mobile, full-screen and Esc, quality report with live checks, approve (DB + project stage), reject with reason, regenerate to v2 with v1 kept as rejected and viewable, critical issue blocks approval in UI and API and regeneration clears it, no app console errors.
Not covered: real Claude copy, publishing itself (next phase).
