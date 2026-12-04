# AQVARION ProspectAI — Architecture

> Phase 0 document. No application code exists yet. Status: **proposed, awaiting approval**.

## 1. Repository baseline

Greenfield. One commit, `README.md` only (one line). No `package.json`, configs, CI or conventions to preserve. All structure below is therefore new; nothing is replaced.

Local toolchain: Node 22.14, npm 10.9, PostgreSQL 16.8 client. Redis is **not** installed locally (needed from Phase 3 for BullMQ; use Docker or Memurai on Windows).

## 2. Monorepo layout

npm workspaces (no Turborepo/pnpm needed for 3 packages; can be added later).

```
aqvarion-prospectAI/
├── package.json              # workspaces: frontend, backend, packages/*
├── .editorconfig, .gitignore, .nvmrc (22)
├── frontend/                 # Vite + React + TS (admin workspace AND demo renderer)
│   └── src/
│       ├── components/ui/    # shadcn/ui
│       ├── layouts/          # WorkspaceLayout (sidebar), DemoLayout
│       ├── pages/
│       ├── features/         # overview, ai-tools, instagram-to-website, website-redesign,
│       │                     # projects, demos, settings, auth
│       ├── site-engine/      # website rendering engine (see §6)
│       │   ├── templates/    # restaurant/, salon/, clinic/, retail/, generic/ ...
│       │   ├── sections/     # Hero, Services, About, Gallery, Contact ... (shared)
│       │   ├── renderer/     # SiteRenderer: config -> template -> sections
│       │   └── theme/        # design-token -> CSS variable mapping
│       ├── hooks/ services/ routes/ types/ utils/
├── backend/
│   └── src/
│       ├── config/           # env (zod-validated), db, redis, logger
│       ├── models/           # sequelize-typescript models
│       ├── migrations/ seeders/   # (.cjs/.js via sequelize-cli, compiled)
│       ├── modules/          # auth, users, prospects, assets, analyses, scoring,
│       │                     # projects, versions, templates, demos, crm, outreach, ai-logs
│       │                     #   each: *.routes.ts *.controller.ts *.service.ts *.schema.ts
│       ├── ai/               # client, prompts, schemas, pipelines (see §5)
│       ├── jobs/             # BullMQ queues, workers, processors
│       ├── middleware/       # auth, rbac, validate, rateLimit, error, upload
│       ├── services/         # cloudinary, ssrf-safe fetcher, html sanitizer, ig-metadata
│       ├── routes/ utils/
│       ├── app.ts            # express app (no listen)
│       └── server.ts         # listen + worker bootstrap
├── packages/
│   └── shared/               # zod schemas + TS types for SiteConfig, API DTOs, enums
├── docs/
└── README.md
```

**Change from the suggested structure:** add `packages/shared`. The `SiteConfig` JSON schema is the contract between the AI (backend), the DB (JSONB) and the renderer (frontend); a single Zod source of truth prevents drift. Add `server.ts` separate from `app.ts` for testability.

## 3. Runtime topology (single VPS)

```
Internet ─► Nginx (TLS, gzip, static cache)
              ├─ app.aqvarion.com        ─► frontend/dist (SPA, admin)  + /api ─► Express :4000
              └─ *.demo.aqvarion.com  or  demo.aqvarion.com/d/:slug ─► same SPA build,
                                           + /api/public/demos/:slug ─► Express
PM2:  prospectai-api (cluster x2)   prospectai-worker (BullMQ, fork x1)
Data: PostgreSQL (local), Redis (local, AOF on), Cloudinary (media)
```

Two PM2 processes total, regardless of demo count. The worker is a separate process so long AI jobs never block the API.

## 4. API module architecture

REST, `/api/v1`, JSON, JWT bearer (access 15 min) + refresh token (httpOnly cookie, 7 d, rotated, hash stored). Each module = routes → controller (thin) → service (logic, transactions) → models. Zod validation middleware on every route. Response envelope `{ data, meta }` / `{ error: { code, message, details } }`.

| Module | Key endpoints |
|---|---|
| auth | POST login, refresh, logout; GET me |
| users | CRUD (admin role only) |
| prospects | CRUD, list/filter, `POST /prospects/from-instagram`, `/from-website` |
| assets | upload (signed Cloudinary), list, delete |
| analyses | `POST /prospects/:id/analyze` (enqueue), GET latest |
| scoring | GET score, `PATCH` manual adjustment |
| projects | create (workflow A/B), list, GET, approve, reject, regenerate |
| versions | list versions, GET config, quality report |
| templates | list (read-mostly; seeded) |
| demos | publish, unpublish, extend expiry, list; **public** `GET /public/demos/:slug` |
| crm *(later)* | stage change, notes, follow-ups, activity timeline |
| outreach *(later)* | generate draft, approve, mark sent (never auto-send) |
| jobs | `GET /jobs/:id` status polling (SSE optional later) |
| ai-logs | admin read-only usage/cost |

Long-running work (`analyze`, `generate`, `redesign`) returns `202 { jobId }`; frontend polls via TanStack Query.

## 5. AI architecture

```
backend/src/ai/
├── client.ts          # thin Anthropic SDK wrapper: retries, timeout, usage capture
├── models.ts          # task -> model map, from env (ANTHROPIC_MODEL + optional per-task overrides)
├── prompts/           # versioned prompt builders: analyze, content, design, score, outreach
├── schemas/           # Zod output schemas (shared with packages/shared where relevant)
├── pipelines/         # businessAnalysis, siteGeneration, redesignAudit, leadScoring
└── guards/            # fabrication guard, claim-evidence check, PII/URL sanitizer
```

- **Structured output:** each task uses Claude tool-use (forced single tool whose `input_schema` is the Zod→JSON Schema) so responses are valid JSON; result is re-validated with Zod; one repair retry on failure.
- **Model flexibility:** business logic calls `ai.run('analysis', input)`; the task→model mapping lives only in `models.ts`/env. Swapping models is config, not code. (Confirm current model IDs from Anthropic docs at implementation time.)
- **Separate prompts/pipelines:** (1) business analysis, (2) website content, (3) design config, (4) lead scoring (+ outreach later). Content and design are separate calls so each is smaller, cacheable, and independently regenerable.
- **Provenance:** every extracted field is stored as `{ value, source: 'verified'|'user'|'inferred', evidence?, confidence }`. UI badges the three states. "Verified" is only for data fetched from the page/profile itself; model inference is always `inferred`.
- **Anti-fabrication:** prompt rules plus a post-generation guard. Contact details, addresses, prices, testimonials, ratings, certifications may only appear in `SiteConfig` if present in provenance as `verified`/`user`; otherwise the guard strips them or the template renders a neutral placeholder section/omits it. Redesign issues must cite measurable evidence (e.g. lighthouse-style metric, missing viewport meta, image without alt count, contrast ratio); issues without evidence are dropped.
- **Lead score:** model proposes sub-scores within caps (20/15/25/20/20) + reasoning; server clamps and sums. Stored with `origin: ai|manual`, manual adjustments recorded separately (never overwrite AI values). Labelled "estimated".
- **Limits and logging:** every call logs to `ai_generation_logs` (task, model, tokens, latency, cost estimate, status, prompt version). Per-user daily generation caps and a global monthly token budget are enforced before enqueue.
- **Credentials:** `ANTHROPIC_API_KEY` is a separate production key; the Claude Pro subscription is not used by the app.

## 6. Website rendering and demo hosting

**Principle:** the AI emits *data* (a `SiteConfig` JSON), never code/HTML. Templates are pre-built, reviewed React components. This removes XSS/code-injection risk from generated output and makes rendering deterministic.

`SiteConfig` (JSONB, Zod-validated, versioned `schemaVersion`):
```
{ templateId, theme: { palette, fonts, radius, density },
  seo: { title, description, ogImage, lang },
  business: { name, category, tagline, contact? },     // contact only if verified/user
  sections: [ { type: 'hero'|'services'|'about'|'gallery'|'testimonials'|'contact'|..., variant, props } ],
  media: [ { assetId|url, alt } ],
  provenance, quality }
```

Flow: Generate → `website_versions.config` stored → admin previews via `<SiteRenderer config>` in an iframe-sized frame (desktop/tablet/mobile = frame widths) → approve → Publish creates `published_demos` row with random unguessable slug → public route renders the same `SiteRenderer` from `GET /api/v1/public/demos/:slug`.

- **Template selection:** deterministic mapping category→template (table `website_templates`, `category_tags`), AI picks among candidates and a variant; fallback `generic`.
- **Multi-tenant, one deployment:** one SPA build; slug resolved at runtime (path `/d/:slug` for MVP; wildcard subdomain later). No per-demo process or VPS config.
- **SEO / noindex:** demos default `noindex,nofollow` via `X-Robots-Tag` header (Nginx/Express) and meta tag. Client-side rendered SPA is fine for demos shown to a single prospect; if indexable sites are ever required, add a small SSR/prerender step (out of scope).
- **Expiry & security:** `expires_at` (default 14 days), enforced in the public endpoint (410 Gone); optional password/token; slug ≥ 128-bit random; rate-limited; public API returns only the config, never prospect internals/analysis/CRM data. AQVARION branding footer/banner is rendered by the shell, not the template config.
- **Quality report:** automated checks run on the config (required sections present, contrast ratios of theme, image alt coverage, text length bounds, no un-provenanced contact data, template-schema validity) → stored in `website_versions.quality_report`.
- **Redesign (Workflow B):** original shown in a sandboxed `<iframe sandbox>` of the live URL (or stored screenshot if the site blocks framing); original is never modified or proxied-rewritten.

## 7. Ingestion and compliance

- **Instagram:** no scraping. Supported inputs: (a) public `og:` metadata/oEmbed-style fields fetched politely from the public URL if available, (b) manual business details, (c) uploads. Optional future: official Instagram Graph API for accounts that authorize AQVARION. UI always offers manual entry when auto-fetch yields little.
- **Websites:** fetch via an SSRF-safe fetcher: https/http only, DNS resolve then block private/loopback/link-local/metadata ranges (IPv4+IPv6), re-validate after every redirect (max 3), connect to the resolved IP, 10 s timeout, 2 MB cap, content-type allowlist, honour robots.txt, identifiable User-Agent. Parsing with cheerio; no JS execution in MVP (headless rendering is a later option, run in isolated worker).
- **Uploads:** type sniffing (magic bytes), size cap, allowlist jpeg/png/webp, direct-to-Cloudinary with server-signed params, strip EXIF.

## 8. Security summary

JWT access+refresh with rotation; bcrypt/argon2id password hashing; RBAC (`admin`, `member`; `viewer` reserved); Helmet; strict CORS; `express-rate-limit` (Redis store) with tighter limits on auth and AI routes; Zod validation; Sequelize parameterised queries only; React escaping + no `dangerouslySetInnerHTML` (renderer only accepts typed text, with URL-scheme allowlist for links/images); secrets only in server env; pino logging with redaction; BullMQ retries with exponential backoff and a dead-letter state surfaced in UI; centralized error handler; no client communication ever sent without an `approved` outreach status.

## 9. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Instagram blocks/forbids scraping; little data available | Manual-first input design; treat IG fetch as best-effort enrichment |
| AI hallucinated business facts | Provenance model + fabrication guard + omit-if-unknown rendering |
| AI cost/latency | Per-task model mapping, caps, caching, background jobs, usage logs |
| Template quality limits "wow" factor | Invest in a small number of excellent templates + variants; token-driven theming |
| SSRF / abuse of URL fetcher | Dedicated hardened fetcher, tests with malicious URLs |
| Public demos leaking / indexed | Random slugs, noindex, expiry, minimal public payload |
| Single VPS availability | PM2 restart, nightly `pg_dump` to off-box storage, health checks |
| Redis/BullMQ ops | Local Redis with AOF, bounded queues, worker concurrency limits |
| Sequelize + TS friction (decorators, migrations in JS) | Enable `experimentalDecorators`; migrations written as plain JS via sequelize-cli; `sync()` never used outside tests |
| Scope creep into editor/CRM | Explicit non-goals; CRM/outreach tables created now, UI later |

## 10. Decisions needing your input (defaults assumed if no answer)

1. Demo URL scheme: path `/d/:slug` on one domain (default, MVP) vs wildcard subdomains (needs wildcard DNS + cert).
2. Package manager: npm workspaces (default).
3. Redis locally on Windows: Docker (default) or Memurai.
4. Default demo expiry: 14 days.
5. Whether `outreach_messages` / CRM tables ship in the first migration (default: yes, UI later).
