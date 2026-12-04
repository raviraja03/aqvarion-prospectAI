# Phase 2 API — Prospect Input & AI Business Analysis

Base URL: `/api/v1`. JSON unless noted. Auth: `Authorization: Bearer <JWT>` on everything except `POST /auth/login`.

**Envelope.** Success: `{ "data": … , "meta"?: { page, pageSize, total } }`. Error: `{ "error": { "code", "message", "details"? } }`.
Validation errors use `code: "VALIDATION_ERROR"` and `details: [{ path, message, reason? }]`.

**Roles.** `admin` sees every prospect. `member` sees only their own. `viewer` is read-only (write routes return 403). Other users' prospects return 404, not 403.

## Auth

| Method | Path | Body | Result |
|---|---|---|---|
| POST | `/auth/login` | `{ email, password }` | `{ token, user:{id,name,email,role} }`. 401 for any bad credential (same message for unknown email). Rate limited (20 / 15 min). |
| GET | `/auth/me` | — | current user |

## Prospects

### `POST /prospects` — create (multipart/form-data)
| Field | Rules |
|---|---|
| `workflow` | `instagram` \| `website_redesign` (required) |
| `sourceUrl` | required. Instagram: a profile URL (`instagram.com/<handle>`, `www.`/`m.` and `@handle` forms accepted). Posts, reels, stories, tags, explore, accounts, etc. are rejected. Redesign: public `http(s)` URL, ports 80/443 only, no credentials, no localhost / private / reserved addresses. |
| `instagramUrl` | optional, redesign workflow only (secondary profile) |
| `category` | required, ≤120 |
| `businessName` | optional, ≤200 |
| `description`, `instructions` | optional, ≤2000 |
| `captions` | optional, ≤5000. Captions the user is permitted to supply; the only post text the AI sees |
| `logo` | ≤1 file |
| `images` | ≤8 files. JPG / PNG / WebP only, content sniffed by magic bytes (the extension and the declared MIME are ignored), ≤ `UPLOAD_MAX_BYTES` each, ≤12 per prospect |

Returns **201** with the prospect and its `assets`. A prospect is created without starting an analysis.
**Duplicates:** the same Instagram handle (case-insensitive) or the same website host (`www.` stripped) → **409 `DUPLICATE_PROSPECT`**, `details: { existingProspectId, matchedOn, businessName, latestAnalysisId }`. Enforced by an application check and by partial unique indexes, so concurrent submissions cannot both succeed.

Errors: 400 `VALIDATION_ERROR` (with `reason` in `INSTAGRAM_URL_EMPTY|INVALID|UNSUPPORTED`, `URL_EMPTY|INVALID|SCHEME|PORT|BLOCKED_HOST|BLOCKED_IP|REJECTED`), 400 `INVALID_FILE`, 400 `UPLOAD_ERROR` (size / count / unexpected field), 400 `TOO_MANY_FILES`, 403 (viewer), 409 `DUPLICATE_PROSPECT`.

### `GET /prospects`
Query: `q` (name / handle / host / category), `workflow`, `status` (`draft` = never analyzed, `processing` = queued or running, `queued`, `running`, `completed`, `failed`), `page`, `pageSize` (≤100).
Each row: prospect fields plus `latestAnalysisId`, `latestAnalysisStatus` (`draft` when none), `scoreTotal`.

### `GET /prospects/:id` · `PATCH /prospects/:id` · `DELETE /prospects/:id`
`PATCH` accepts `businessName`, `category`, `description`, `instructions`, `captions` (unknown keys → 400). `DELETE` is a soft delete (204).

### `POST /prospects/:id/assets` (multipart: `logo`, `images`) · `DELETE /prospects/:id/assets/:assetId`
### `GET /assets/:id/file`
Authenticated image bytes with `nosniff` and a sandboxing CSP. The frontend fetches it with the token and renders an object URL, so files are never publicly addressable.

## Analysis

### `POST /prospects/:id/analyze` → **202** `{ analysisId, status:"queued" }`
Creates a new analysis row (history is kept) and enqueues a job. 409 `ANALYSIS_IN_PROGRESS` if one is already queued/running for that prospect. 429 `QUOTA_EXCEEDED` after `AI_DAILY_ANALYSES_PER_USER` analyses in 24 h.

Pipeline: gather sources → AI analysis → anti-fabrication guard → provenance reconcile → confidence cap → AI scoring → clamp & sum → one DB transaction (score, analysis, prospect stage `analyzed`).
Sources: *Instagram* — user description, captions, uploads, and (only if `INSTAGRAM_PUBLIC_FETCH=true`) the public profile's `og:` tags. No login, no scraping of private data. *Redesign* — the homepage through the SSRF-safe fetcher, parsed into title / meta / headings / services / nav / CTAs / images / logo / mobile signals, plus a measured-vs-heuristic audit.

### `GET /analyses/:id`
```jsonc
{
  "id", "prospectId", "workflow", "status": "queued|running|completed|failed",
  "result": {
    "businessName", "businessCategory", "businessDescription", "targetAudience",   // string | null
    "services": [{ "name", "description" }], "products": [{ "name", "description" }],
    "brandTone", "brandColors": ["#RRGGBB"], "visualStyle",
    "websiteRequirements": [], "recommendedSections": ["hero","about", …],
    "extractedContent": { "headings", "keyPhrases", "captions", "callsToAction" },
    "missingInformation": [], "confidenceScore": 0.0
  },
  "fieldSources": { "businessName": "extracted|user_provided|inferred|unknown", … },
  "audit": [{ "id", "severity", "evidence", "basis": "measured|heuristic" }],   // redesign only
  "warnings": [], "confidence": 0.0, "edited": false,
  "error": { "code", "message" } | null, "attempts": 1,
  "prospect": {…}, "assets": [{ id, kind, name, mimeType, bytes, url }],
  "score": { … see below } | null
}
```
`result` is `null` until completed. Unknown values are `null` / `[]`; the AI is instructed (and post-checked) never to invent contact details, prices, addresses, ratings or claims. Any email, URL, price, rating or phone number in the output that is not present in the source material is removed and reported in `warnings`. `confidence` is the model's claim capped by how much evidence existed.

### `GET /prospects/:id/analyses` — history (newest first)
`[{ id, status, createdAt, edited, confidence, error, score:{ id,total,origin } | null }]`

### `PATCH /analyses/:id/result` — admin edits
Body: any subset of `businessName, businessCategory, businessDescription, targetAudience, services, products, brandTone, brandColors, visualStyle, websiteRequirements, recommendedSections, missingInformation`. Edited fields become `user_provided`; the untouched AI output is kept in `originalResult`. 400 `NO_CHANGES` / `VALIDATION_ERROR` (unknown key, bad hex colour, unknown section type), 409 `ANALYSIS_NOT_READY`.

### Lead score
Total 0–100 = Business activity (0–20) + Social presence (0–15) + Website requirement (0–25) + Website quality gap (0–20) + Commercial potential (0–20). The model proposes factor scores with reasoning; the server clamps each to its cap and sums. `isEstimate` is always `true`.
```jsonc
{ "id", "total", "origin": "ai|manual", "isCurrent",
  "dimensions": { "businessActivity": { "score", "max": 20, "reasoning" }, … },
  "recommendedApproach", "adjustmentNote", "isEstimate": true, "createdAt" }
```
- `POST /analyses/:id/score/override` — body `{ businessActivity?, socialPresence?, websiteRequirement?, websiteQualityGap?, commercialPotential?, note }` (integers within caps, `note` required). Creates a new `manual` score and marks it current; the AI score is retained. 400 `NO_CHANGES`, 409 `SCORE_NOT_READY`.
- `GET /analyses/:id/scores` — all scores for the analysis, newest first.

### Failure codes (`analysis.error.code`)
`SOURCE_UNAVAILABLE` (site unreachable / blocked / too little content), `FETCH_TIMEOUT`, `FETCH_FAILED`, `URL_BLOCKED_IP` / `URL_BLOCKED_HOST` (blocked at fetch or on a redirect hop), `AI_UNAVAILABLE`, `AI_RATE_LIMITED`, `AI_UNREACHABLE` (retryable), `AI_AUTH_FAILED`, `AI_BAD_REQUEST`, `AI_REFUSED`, `AI_TRUNCATED`, `AI_INVALID_OUTPUT` (not retryable).
Retryable failures are retried up to 3 attempts (1 s, then 3 s back-off); the last error is stored on the analysis. Every AI call (success or failure) is written to `ai_generation_logs` with model, tokens, estimated cost, latency, prompt version and error code.

## Dashboard
- `GET /overview` → `{ totalProspects, totalGenerated (completed analyses), activeProjects (prospects whose latest analysis is queued/running/completed) }`
- `GET /activity?limit=8` (1–50) → `[{ id, kind: analysis_started|analysis_completed|analysis_failed, message, at }]`
Both are scoped to the caller's visible prospects.

## SSRF protections (redesign fetching)
Scheme allowlist (`http`, `https`); ports 80/443 only; no URL credentials; blocked hostnames (`localhost`, `*.local`, `*.internal`, …); IP literals and **every DNS answer** checked against loopback, private, link-local, CGNAT, multicast, reserved and IPv4-mapped IPv6 ranges — the check runs inside the connection's DNS lookup, so DNS-rebinding cannot swap in a private address after validation; redirects followed manually (max 3) with each hop re-validated; response type allowlist (`text/html`, `application/xhtml+xml`); byte cap (`FETCH_MAX_BYTES`, truncation recorded as a warning); timeout (`FETCH_TIMEOUT_MS`); `robots.txt` respected when `RESPECT_ROBOTS_TXT=true`.
