# API reference (as built)

Base URL `/api/v1`, JSON. This lists every route the server registers (a test in `backend/tests/security-audit.test.ts` reads the router itself and fails if any route is added without authentication). `docs/api-design.md` is the original plan and is superseded by this file.

**Auth:** `Authorization: Bearer <JWT>` (HS256, `JWT_ACCESS_TTL`, default 12 h). The role is always read from the database, never from the token. There are no cookies, so cross-site request forgery has nothing to ride on; CORS only allows `CORS_ORIGIN`.
**Roles:** `admin` sees every project; `member` sees and changes only their own; `viewer` is read-only (every write returns 403). Another user's record answers **404**, never 403, so existence is not revealed.
**Success:** `{ "data": ..., "meta"?: ... }`. **Error:** `{ "error": { "code", "message", "details"? } }`. Codes used: `VALIDATION_ERROR` 400, `UPLOAD_ERROR` 400, `INVALID_JSON` 400, `UNAUTHORIZED` 401, `FORBIDDEN` 403, `NOT_FOUND` 404, `CONFLICT`-family 409 (`STALE_VERSION`, `ALREADY_CURRENT`, `PUBLISH_BLOCKED`, ...), `PAYLOAD_TOO_LARGE` 413, `RATE_LIMITED` 429, `INTERNAL_ERROR` 500 (no stack traces).

## Auth
| Method | Path | Notes |
|---|---|---|
| POST | `/auth/login` | `{ email, password }` → `{ token, user }`. 20 attempts / 15 min / IP. Same response for unknown user and wrong password |
| GET | `/auth/me` | current user |

## Overview and activity
`GET /overview` (counts, recent projects) · `GET /activity?limit=` (recent events).

## Projects (list and manage)
| Method | Path | Notes |
|---|---|---|
| GET | `/projects` | query `q, category, mode, status, publishing, sort, page, pageSize`; `meta.total` |
| GET | `/projects/:id` | analysis, website, versions, published URL and expiry, activity |
| PATCH | `/projects/:id` | rename / edit details (`projectName`, `businessName`, `category`, `description`, ...; strict, unknown keys rejected) |
| POST | `/projects/:id/duplicate` | copies details, images and finished analysis; not the website or demo |
| DELETE | `/projects/:id` | soft delete; takes any demo offline |

## Prospects and images
`POST /prospects` (multipart: workflow `instagram|website_redesign`, `sourceUrl`, `category`, description, `logo`, `images` up to 8) · `GET /prospects` · `GET|PATCH|DELETE /prospects/:id` · `POST /prospects/:id/assets` · `DELETE /prospects/:id/assets/:assetId` · `GET /assets/:id/file` (authenticated image bytes) · `GET /stock/search?q=` and `POST /prospects/:id/assets/stock` (only when `STOCK_PROVIDER` is configured).
Uploads: JPEG/PNG/WebP only, verified by content (magic bytes), `UPLOAD_MAX_BYTES` each (5 MB), 8 images; SVG and disguised files are rejected; stored names are generated.

## Analysis
`POST /prospects/:id/analyze` → 202 `{ analysisId }` (30/h and a daily quota, per user) · `GET /prospects/:id/analyses` · `GET /analyses/:id` · `PATCH /analyses/:id/result` (manual correction) · `GET /analyses/:id/scores` · `POST /analyses/:id/score/override` (needs a note). Website URLs are fetched only through the SSRF guard (public addresses, no redirects into private ranges, size and time caps, robots.txt).

## Website generation, editing, review
| Method | Path | Notes |
|---|---|---|
| GET | `/templates` | available templates |
| POST | `/analyses/:id/generate` | 202; `{ templateId? }` |
| GET | `/prospects/:id/generations` | |
| GET | `/generations/:id` | current version, history, quality report, `publishable` |
| GET | `/generations/:id/versions/:versionId` | any earlier version (read only) |
| POST | `/generations/:id/regenerate` | `{ scope: website\|copy\|hero\|section\|theme, section?, templateId?, preserveEdits? }` → new version |
| **PUT** | `/generations/:id/draft` | **editor autosave**: `{ baseVersionId, config }`. 201 when it created an `edit` version, 200 when it updated the open draft or nothing changed. 409 `STALE_VERSION` if `baseVersionId` is not current. The config is re-validated by the shared schema and quality checks; template, section types/order, links and images cannot be changed beyond what is allowed. 240/min/user |
| **POST** | `/generations/:id/versions/:versionId/restore` | copies an earlier version into a new `restore` version; 409 if it is already current |
| **GET** | `/generations/:id/original` | analysed facts and measured findings of the original website (redesign projects); `{ available:false, reason }` for Instagram projects. Never returns raw HTML |
| POST | `/generations/:id/approve` | `{ liveChecks }`; blocked if checks failed |
| POST | `/generations/:id/reject` | `{ reason? }` |

## Publishing and demos
| Method | Path | Notes |
|---|---|---|
| GET | `/generations/:id/publish-preview` | pre-publish checks and the URL it would get |
| POST | `/generations/:id/publish` | `{ expiresInDays? }`; 201 new, 200 update of the existing demo. 30/h/user |
| GET | `/demos` · `/demos/:id` | |
| POST | `/demos/:id/unpublish` · `/republish` · `/extend` `{ days }` | |
| DELETE | `/demos/:id` | 204; images purged; the slug is never reused |

## Public demo host (no login)
`GET /:slug` (and `/:slug/*`) serves the demo shell with `X-Robots-Tag: noindex`, a strict CSP and `Cache-Control: no-cache`, checking expiry on every request · `GET /api/public/demos/:slug/assets/:assetId` (WebP, ETag, cacheable) · `GET /robots.txt` (disallow all) · `GET /health`, `GET /health/ready` (database and bundle checks). 300 requests/min/client on pages; hashed assets are not limited. Unknown or malformed slugs return a branded 404 "Demo not found" page; expired, unpublished and deleted demos return a branded 410 page. Neither reveals which.
