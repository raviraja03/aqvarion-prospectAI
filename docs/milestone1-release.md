# Milestone 1 release report (Phase 7: final QA and production readiness)

Status: **both workflows work end to end against a real PostgreSQL database, the real API and a real browser.** Real Claude calls and a real Nginx/HTTPS host were **not** exercised (see "Not verified").

## 1. Completed features
Every item below is backed by server code, a database table and tests. Nothing is a static screen or mocked API.

| Area | What exists |
|---|---|
| Authentication | Email/password login (bcrypt), JWT, roles admin/member/viewer, disabled accounts lose access at once, login rate limit |
| Prospect input | Instagram workflow (URL, category, description, captions, logo, photos) and existing-website workflow (URL, redesign instructions, images); duplicate-business detection; image upload with content verification |
| Business analysis | Claude structured analysis (Zod-validated), SSRF-safe website fetch with robots.txt, measured website audit (HTTPS, viewport, favicon, doctype, legacy markup, responsive rules), improvement findings, lead score with explained, overridable factors, manual correction of results |
| Website generation | Template-based, schema-validated `SiteConfig` (7 categories, 11 section types); never invents contact details, prices, testimonials or awards; copy / hero / section / theme / whole-site regeneration |
| Rendering and preview | One shared renderer for preview and public demo; sandboxed iframe preview at desktop/tablet/mobile/full screen; browser-measured layout, image, link and console checks |
| **Editor (new in Phase 7)** | Constrained editor: text, section visibility and menu labels, theme (mode, corners, spacing, cards, fonts, 10 colours), SEO, contact details and hours. Live preview, validation as you type, **autosave** (900 ms debounce) |
| **Version management** | Every generate/regenerate/edit/restore is a new immutable version; autosave updates a single open edit draft rather than flooding history; restore creates a new version; stale-save protection (409); edits survive regeneration except in the section you regenerate |
| **Original vs redesign (new)** | Side-by-side view of the analysed facts and measured findings of the original website next to the redesign |
| Quality and approval | Server quality report, approve/reject with reasons; edits return a site to "awaiting approval" |
| Publishing | Frozen snapshot, WebP-optimised images, unique permanent slug, 14-day default expiry enforced on every request, unpublish, republish, extend, delete; noindex, strict CSP, branded notice bar |
| Project management | My Projects (search, filters, sorting, paging), project page (analysis, website, versions, URL, expiry, activity), rename, duplicate, delete, activity log |
| Operations | Nginx configs with a non-destructive installer, PM2 ecosystem, smoke test, browser check, health endpoints |

## 2. End-to-end results (real UI in Microsoft Edge, real API, real database, mock AI)
Script: a Playwright run driving only the UI. **All checks passed for both scenarios** (run once end to end, then Scenario B again after a fix to the script's data):

| Step | A: Instagram | B: Existing website |
|---|---|---|
| Upload business info and images (logo and photo) | pass | pass |
| Analyze, results shown (B also shows audit findings) | pass | pass |
| Generate and render | pass | pass |
| Compare original and redesign | n/a (not applicable) | pass |
| Edit with live preview; invalid markup flagged and not saved | pass | pass |
| Autosave; edit survives page reload | pass | pass |
| History: AI version plus one edit version; restore adds a version | pass | pass |
| Approve and publish | pass | pass |
| Public URL opens logged out, shows the edited copy, noindex, demo notice bar | pass | pass |
| No horizontal scroll on a 390 px phone; console clean (admin app and public page) | pass | pass |
| Both demos appear on Published Demos and My Projects | pass | pass |

## 3. Automated test report
`npm run test -w backend`: **315 tests, 9 files, all passing** (embedded PostgreSQL, supertest). `npm run typecheck`: clean (backend and frontend).

| File | Covers |
|---|---|
| `api.test.ts` | auth, prospects, uploads, analysis pipeline, AI failures and retries, scoring |
| `generation.test.ts` | generation, regeneration scopes, AI JSON invalid / non-retryable failure, review and approval |
| `editing.test.ts` (new, 12) | autosave, versioning, 15 invalid-edit cases, stale saves, restore, access control, original-site endpoint |
| `publishing.test.ts` | publish, slugs, expiry enforcement and sweeper, unpublish/republish/extend/delete, rate limits, script breakout |
| `projects.test.ts` | list, filters, sorting, details, duplicate, delete, persistence, access control |
| `security.test.ts` | SSRF syntax, blocked IP ranges, DNS rebinding guard, redirect SSRF, robots.txt, size and time caps |
| `security-audit.test.ts` (new, 17) | see section 4 |
| `site.test.ts`, `units.test.ts` | schema, assembler, quality checks, utilities |

## 4. Security review
| Check | Result |
|---|---|
| Authentication | Every route except login requires a token. The test reads the router itself, so a new unprotected route fails the build. Forged, unsigned (`alg:none`), expired, wrong-secret and wrong-algorithm tokens are rejected. A token cannot raise its own role |
| Authorization | Viewers get 403 on **every** write route (enumerated automatically). Another member's data returns 404 on 27 id-taking endpoints and nothing was changed. Lists never include other users' data |
| SSRF | Public-IP only, DNS-rebinding-safe lookup, redirect re-validation, size/time caps, robots.txt; loopback allowed only through a test override |
| XSS | Config text rejects `<>` and control characters; colours are hex-only; links are scheme-checked; React escapes output; the preview is a sandboxed iframe; the public page embeds data with a script-breakout-safe encoder; strict CSP |
| CSRF | Not applicable by design: Bearer-header authentication, no auth cookies, CORS limited to `CORS_ORIGIN`. Tested that a cookie never authenticates |
| Input validation | Zod on every body and query; `strict()` rejects unknown keys (mass assignment); non-UUID ids give 404; SQL metacharacters in search are data; malformed JSON gives 400 |
| File uploads | Content (magic-byte) verification and real decode, SVG and disguised files rejected, size and count limits, generated storage names, EXIF/GPS stripped on publish, files never served statically |
| Rate limiting | Login 20/15 min; analysis 30/h; generation 60/h; autosave 240/min; publish 30/h; public demos 300/min/client; global 600/min. Per-user daily AI quotas |
| Secrets | `JWT_SECRET` must be 32+ chars (boot fails otherwise); mock AI and non-https demo URL refused in production; no hashes or keys in any response (tested across 9 endpoints); `.env` is git-ignored; provider keys only read server-side |
| Public demo rendering | Frozen snapshot, never the live row; expiry checked per request; noindex; cannot be framed; path traversal and bad slugs refused |
| Data isolation | See Authorization; demo images are copied into the demo's own table, so the public host never touches private uploads |

**Defect found and fixed in this phase:** a request body over the 100 KB JSON limit returned **500** instead of **413**. The error handler now maps it to 413 `PAYLOAD_TOO_LARGE` (covered by a test).
**Dependency audit:** `npm audit` reports 4 moderate findings, all from `uuid` (buffer bounds check in v3/v5/v6 **when a buffer argument is passed**) pulled in by `sequelize`. Sequelize calls `uuid` without that argument, so it is not reachable here. The only offered fix downgrades Sequelize to 3.x, a breaking change, so it was not applied. Revisit when Sequelize updates.

## 5. Error handling coverage
| Failure | Behaviour | Test |
|---|---|---|
| Claude API failure (transient / permanent) | Retries with backoff, then marks the analysis or version failed with a clear message; the previous website stays live; a retry is allowed | `api.test.ts`, `generation.test.ts` |
| Invalid AI JSON | Output must pass the schema; it is rejected and not saved | `generation.test.ts` |
| Invalid / blocked business URL | Rejected before fetching, with a specific message | `security.test.ts`, `api.test.ts` |
| Missing images | Sites render without them; quality check flags broken references; publish works with no images | `publishing.test.ts`, `site.test.ts` |
| Generation failure | Version marked failed, error shown, retry works | `generation.test.ts` |
| Database failure | `/health/ready` returns 503; API returns generic 500 without internals | health check, error handler |
| Publishing failure | Blocked with the failed checks listed (409); nothing half-published | `publishing.test.ts` |
| Expired demo | 410 page immediately (checked per request, not only by the sweeper); extend or republish restores it | `publishing.test.ts` |

## 6. Performance
Measured on the development machine against the real API and database (median of 5 requests): overview 32 ms, projects list (20 rows) 48 ms, project detail 102 ms, website 55 ms, demos 46 ms, activity 39 ms, public demo page 44 ms.
Frontend (production build, gzip): main 104 KB, React 68.7 KB, schemas 23.6 KB, generation view with the editor 12.6 KB, projects 2.9 KB; every page is lazily loaded. Images are re-encoded to WebP with metadata stripped at publish and cached with ETags. List and dashboard queries are single SQL statements with supporting indexes. No change was needed.
AI generation time depends on the provider (mock: instant) and runs in a background job so requests return 202.

## 7. Known limitations
- **Real Claude was not called** (no API key in this environment). Prompts, schemas and failure paths are tested with a fake client; first real runs may need prompt tuning.
- **Nginx, HTTPS and certbot were not run** here (Windows machine). Configs, the installer's tests and the smoke test exist; run `deploy/scripts/smoke-test.sh --nginx` after deploying.
- The comparison shows the **analysed facts** of the original site, not a live screenshot or an embedded copy (embedding third-party sites is blocked by framing headers and is an SSRF/XSS risk).
- The editor changes text, visibility, theme, SEO and contact details only. It cannot add, remove or reorder sections, change links or images, or switch template (use regenerate for those). This is deliberate: every edit stays inside the validated schema.
- Demo slugs are readable and therefore guessable; demos are unlisted and noindex, not secret. No per-demo access token yet.
- Admin and demo pages are client-rendered; the demo shell injects title, description and Open Graph tags server-side, but link-preview bots that do not run scripts see only those tags.
- No in-app user management or password change; only an admin seed command (see deployment guide).
- No Redis/queue: background jobs run in the API process and are recovered at start-up (`recoverAnalyses`); single VPS, single process.
- Autosave is last-writer-wins per user with stale-version detection; two people editing the same site get a "reload" message rather than a merge.
- All testing ran on Windows. Linux specifics (file permissions, systemd/PM2 startup, Nginx) are unverified until the first VPS deploy.
- Moderate `npm audit` findings noted above.

## 8. Future improvements
Per-demo access tokens and view analytics; screenshot capture of the original site by a sandboxed headless browser for true visual comparison; user management and password reset; a job queue (BullMQ/Redis) and horizontal scaling; add/remove/reorder sections and image swapping in the editor; custom domains for demos; CRM pipeline and approval-gated outreach drafts (Phase 6 of the original roadmap, still not built); automated nightly backups and uptime/alerting; a Playwright suite wired into CI (the E2E here was run by hand).
