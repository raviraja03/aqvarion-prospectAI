# Phase 3 API – website generation

All routes are under `/api/v1`, require a bearer token, and follow the Phase 2 response envelope (`{ data }` / `{ error: { code, message, details } }`). Members only see their own prospects; viewers are read-only (403 on writes).

| Method & path | Purpose |
|---|---|
| `GET /templates` | The 7 templates (id, name, category, theme preview, section plan). |
| `POST /analyses/:id/generate` | "Generate Website". Body `{ templateId? }`. 202 `{ generationId, versionId, status }`. 409 `ANALYSIS_NOT_READY`, `GENERATION_IN_PROGRESS`; 429 `QUOTA_EXCEEDED`. A second call creates a new version of the same generation. |
| `GET /prospects/:id/generations` | Generations of a prospect. |
| `GET /generations/:id` | Generation, current version (config, quality report, warnings), version summaries, prospect assets. Poll while `busy`. |
| `GET /generations/:id/versions/:versionId` | One full version. |
| `POST /generations/:id/regenerate` | `{ scope: website\|copy\|hero\|section\|theme, section?, templateId?, preserveEdits? }` → 202. |
| `GET /stock/search?q=` | `{ enabled, photos }`; disabled unless `STOCK_PROVIDER=unsplash`. |
| `POST /prospects/:id/assets/stock` | `{ photoId }` imports a stock photo (credit stored on the asset). |

## Workflow
analysis (saved) → category/template selection (intake category → keywords → General) → brand palette from analysed colours (WCAG-corrected) → Claude writes copy from *verified* facts only (structured output) → claim guard removes unsupported sentences/tokens → deterministic assembly of the `SiteConfig` → strict schema validation → quality report → saved as an immutable version.

## SiteConfig (`packages/shared/src/site-config.ts`)
Strict zod schema shared by backend (validation), database (JSONB) and renderer. No markup characters, links limited to `#anchor`, `mailto:`, `tel:`, `http(s)`; images only by prospect asset id; colours hex; fonts/variants from allowlists. Invariants: unique sections, visible hero, testimonials only with real items, location only with a verified address. AI never emits HTML, CSS or JS, and never writes contact details or testimonials.

## Regeneration
Every regeneration creates a new immutable version; earlier versions stay available. There is deliberately **no manual editing** (see Phase 4); the earlier edit/restore endpoints were removed. A failed regeneration leaves the previous version live.

## Rendering isolation
The renderer (`frontend/src/site/`, entry `site.html`) runs in `<iframe sandbox="allow-scripts allow-popups …">` without `allow-same-origin`: opaque origin, no access to app storage/cookies/DOM. The host posts the config and image data-URLs; the frame re-validates both. **Deployment note:** because the frame has an opaque origin, `/site.html` and `/assets/*` must be served with `Access-Control-Allow-Origin: *` (Vite dev/preview are configured for this).

## Storage
`STORAGE_DRIVER=local|cloudinary`. Cloudinary uses signed REST uploads (`cld:` keys); reads are proxied through the authenticated `/assets/:id/file`. Optional Unsplash import is by photo id with an allowlisted CDN host and SSRF-safe download.

## Database
Migration `002_website_generation`: `website_generations` (prospect, analysis, template, status, current version) and `website_versions` (version number, parent, source, scope, config, user_edits, quality_report, ai_metadata, warnings, error, attempts); `prospect_assets.attribution`; `ai_generation_logs.generation_id`.
