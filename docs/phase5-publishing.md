# Phase 5 – Demo hosting & publishing

One Node process serves every published demo from `PUBLIC_DEMO_BASE_URL/<slug>`. A demo is a database row (a frozen config snapshot plus optimised images), never a process or a deployment. Nginx fronts it.

## Workflow
1. An approved generation shows **Publish demo**. The dialog calls `GET /api/v1/generations/:id/publish-preview`, which returns a plan of seven checks: approved, schema valid, required fields, sanitized, quality report, images resolvable, size budget.
2. **Publish** (`POST /generations/:id/publish`, body `{slug?, expiresInDays?}`) re-runs the checks under a row lock, freezes the config, converts images to WebP, picks a unique slug (retrying with a random suffix), stores `deployment` info and returns the live URL. The prospect moves to the published stage.
3. Later: unpublish, republish (reactivates the snapshot), extend expiry (capped by `DEMO_MAX_EXPIRY_DAYS`), publish an update (new snapshot, same slug), delete (tombstones the slug so it is never reissued).

## API (all under `/api/v1`, authenticated)
| Method | Path | Purpose |
|---|---|---|
| GET | `/generations/:id/publish-preview` | Pre-publish checks and proposed slug |
| POST | `/generations/:id/publish` | Publish or update |
| GET | `/demos`, `/demos/:id` | List, detail |
| POST | `/demos/:id/unpublish`, `/republish`, `/extend` | Lifecycle |
| DELETE | `/demos/:id` | Delete |

Public (no auth, demo host): `GET /:slug` and `/:slug/*` (SPA fallback), `GET /api/public/demos/:slug/assets/:assetId` (ETag/304), `/robots.txt`, `/favicon.svg`, `/assets/*`. Health: `/health` and `/health/ready` (database and demo bundle).

## Status codes of the public page
200 live; 404 unknown or malformed slug, or deleted; 410 unpublished or expired; 503 bundle missing; 429 rate limited. All error pages are noindex.

## Security model
- Slugs: `^[a-z0-9]+(-[a-z0-9]+)*$`, 3-60 chars, reserved words blocked, DB CHECK constraint. Anything else is 404 before touching the database.
- Config is validated by the shared Zod schema and sanitized at publish; AI output is data only. No AI-generated code is ever executed. The page embeds config as an escaped inert JSON block (`<`, `>`, `&`, U+2028/9 escaped).
- Responses carry a strict CSP (`script-src 'self'`), `X-Frame-Options: DENY`, `X-Robots-Tag: noindex`, `nosniff`, `Referrer-Policy`, and `Cache-Control: no-cache` for pages so expiry applies immediately.
- Images are re-encoded by sharp (EXIF stripped, pixel limit) and served by asset id only; no filesystem paths are involved, so path traversal has nothing to hit.
- Admin endpoints require auth; publish is rate limited per user; public routes per IP; Nginx adds `limit_req`, blocks `/api/v1` on the demo host and rejects writes.
- Admin app and demos use different origins so they never share storage or cookies.
- Known trade-off: slugs are readable and therefore guessable. Mitigated by noindex, expiry, and rate limiting, not by secrecy.

## Data model (migration `004_published_demos`)
`published_demos` (slug unique, status active|unpublished|expired|deleted, `config` jsonb, `config_hash`, `deployment` jsonb, `publish_count`, `expires_at`, ...; one non-deleted demo per generation) and `published_demo_images` (WebP bytea, etag, size).

## Frontend
`demo.html` + `src/demo/` is a separate Vite entry (about 102 KB gzip) that renders the shared `SiteRenderer` with a fixed AQVARION demo notice bar. The admin Demos page and generation view manage the lifecycle.

## Testing
- `backend/tests/publishing.test.ts` (39 tests) plus the existing suite; run `npm run test`.
- `deploy/scripts/smoke-test.sh <base-url> [slug] [--nginx]`: health, TLS/HSTS, redirects, 404s, traversal probes, headers, nested-route refresh, bundle and image delivery.
- `deploy/scripts/browser-check.mjs <slug>...`: real browser at 390/820/1280 px, overflow, notice bar, images, console/CSP errors, nested refresh, 404 page.
- `deploy/scripts/nginx-install.test.sh`: installer behaviour against a fake nginx.

## Verified vs not verified
Verified locally: API and unit tests, real-browser layouts at three widths, smoke test against the running API, PM2 start from the release layout, installer logic with a fake nginx.
**Not verified**: real Nginx, certbot and HTTPS on the VPS; symlink release switching and PM2 graceful shutdown on Windows. Run the smoke test with `--nginx` on the server after deploy.

## Limitations
Pages are client-rendered (metadata is server-injected, content is not SSR, so link previews work but crawlers see little, which is intended). Expired demos are kept, not purged. Single PM2 instance by design (in-memory job queue and rate limiters). The Phase 4 original-vs-redesign view is still open.
