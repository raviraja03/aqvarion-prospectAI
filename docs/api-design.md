# API Design

> **Superseded:** the implemented API is documented in [api-reference.md](api-reference.md). This file is the original plan.

Base: `/api/v1`. JSON. Auth: `Authorization: Bearer <access JWT>`; refresh token in httpOnly, Secure, SameSite=Strict cookie. All inputs validated with Zod. Errors: `{ "error": { "code": "VALIDATION_ERROR", "message": "...", "details": [...] } }`. Lists: `?page&pageSize&sort&q` returning `{ data, meta: { page, pageSize, total } }`.

Roles: `admin` (everything), `member` (own prospects/projects, AI tools), `viewer` (read-only).

## Auth
`POST /auth/login` · `POST /auth/refresh` · `POST /auth/logout` · `GET /auth/me`
(no public registration; users created by admin / seeder)

## Prospects
`GET /prospects` · `POST /prospects` · `GET /prospects/:id` · `PATCH /prospects/:id` · `DELETE /prospects/:id` (soft)
`POST /prospects/:id/assets/sign` (Cloudinary signature) · `POST /prospects/:id/assets` (register uploaded asset) · `DELETE /prospects/:id/assets/:assetId`

## Analysis & scoring
`POST /prospects/:id/analyze` → 202 `{ jobId, analysisId }` (body: `{ workflow }`)
`GET /prospects/:id/analyses` · `GET /analyses/:id`
`GET /prospects/:id/score` · `POST /prospects/:id/score/adjust` `{ dimensions, note }`

## Projects & versions
`POST /prospects/:id/projects` `{ workflow }` → 202 (generation enqueued)
`GET /projects` · `GET /projects/:id`
`POST /projects/:id/regenerate` → 202 (new version)
`POST /projects/:id/approve` `{ versionId }` · `POST /projects/:id/reject` `{ reason? }`
`GET /projects/:id/versions` · `GET /versions/:id` (config + quality_report)

Explicitly absent: any endpoint that mutates a version's `config` (no editor).

## Demos
`POST /projects/:id/publish` `{ expiresInDays?, accessToken? }` (requires approved) · `POST /demos/:id/unpublish` · `PATCH /demos/:id` `{ expiresAt }` · `GET /demos`
Public (no auth, rate-limited, noindex): `GET /public/demos/:slug` → `{ config, template, branding, expiresAt }` or `404`/`410`.

## Templates
`GET /templates`

## Jobs
`GET /jobs/:id` → `{ state, progress, stage, error? }`

## CRM / outreach (architecture only, later phases)
`PATCH /prospects/:id/stage` · `GET|POST /prospects/:id/activities` · `PATCH /activities/:id` (complete follow-up)
`POST /prospects/:id/outreach/draft` · `POST /outreach/:id/approve` · `POST /outreach/:id/mark-sent` · `POST /outreach/:id/discard`
No send-to-Instagram/email endpoint exists; sending is performed by a human, then recorded.

## Admin / ops
`GET /admin/ai-usage` · `GET /health` (unauthenticated, no details) · `GET /admin/queues` (admin only)

## Rate limits (initial)
Global 300/min/IP · auth 10/15min/IP · AI-triggering routes 20/hour/user plus daily quota from `ai_daily_quota` · public demo 120/min/IP.
