# AQVARION ProspectAI

Discover Businesses. Build Their Vision. Win Clients.
c
Internal AI workspace for business prospecting and website demo generation.
Architecture and plans: see [docs/](docs/). Phase 2 API: [docs/api-phase2.md](docs/api-phase2.md). Test results: [docs/testing-phase2.md](docs/testing-phase2.md).

## Status
- Phase 1: workspace UI. Done.
- Phase 2: prospect input and AI business analysis (real backend). Done. Website generation is **not** implemented yet.
- Phase 3 and 4: generation, preview, quality validation, approval. Done.
- Phase 5: demo hosting and publishing (slugs, expiry, unpublish, Nginx/PM2 deploy files). Done, see [docs/phase5-publishing.md](docs/phase5-publishing.md) and [docs/deployment.md](docs/deployment.md).
- Phase 6: project management and generation history. Done, see [docs/phase6-projects.md](docs/phase6-projects.md).
- Phase 7: end-to-end QA, security review, constrained editor with autosave, original-vs-redesign view, production docs. Done, see [docs/milestone1-release.md](docs/milestone1-release.md). Reference: [API](docs/api-reference.md), [database](docs/database-schema-as-built.md), [environment](docs/environment-variables.md), [deployment](docs/deployment.md).

## Run locally

```bash
npm install
cp backend/.env.example backend/.env     # defaults to AI_PROVIDER=mock (no API key needed)

npm run dev:db        # terminal 1: embedded PostgreSQL on :54320 (skip if you have your own; set DATABASE_URL)
npm run migrate -w backend
npm run dev:api       # terminal 2: API on http://localhost:4000 (seeds the admin user in development)
npm run dev           # terminal 3: UI on http://localhost:5173 (proxies /api to :4000)
```

Login: `admin@aqvarion.com` / `prospect-demo` (from `SEED_ADMIN_*`, development only).

To use real Claude analysis set `AI_PROVIDER=anthropic` and `ANTHROPIC_API_KEY` in `backend/.env`. `AI_PROVIDER=mock` returns canned output and is refused in production.

## Checks
```bash
npm run test          # backend: vitest + supertest against a real embedded PostgreSQL
npm run typecheck     # backend tsc + frontend tsc -b
```

## Phase 7 – editor, QA and release
Constrained editor with autosave and version restore, original-vs-redesign view, security audit tests, and the release documentation (feature list, testing report, security review, known limitations). See [docs/milestone1-release.md](docs/milestone1-release.md).

## Phase 6 – projects
My Projects with search, filters and sorting, a project page (analysis, website configuration, versions, published URL and expiry, activity), duplicate, regenerate, publish and delete. See [docs/phase6-projects.md](docs/phase6-projects.md).

## Phase 5 – publishing
Approved sites are published to `PUBLIC_DEMO_BASE_URL/<slug>` from one shared renderer, noindex, with expiry (14 days default), unpublish, republish, extend and delete. Deployment and rollback: [docs/deployment.md](docs/deployment.md).

## Phase 3 – website generation
After an analysis completes, **Generate Website** builds a validated, template-based website (7 categories) from the verified facts, previewed in a sandboxed iframe. See [docs/api-phase3.md](docs/api-phase3.md) and [docs/testing-phase3.md](docs/testing-phase3.md). Demo data: `npx tsx backend/scripts/seed-demos.ts`.

## Phase 4 – preview, quality validation and approval
The generated site is reviewed (Phase 7 later added a constrained editor, see below): desktop/tablet/mobile/full-screen preview, a quality report (server checks plus layout, image, link and console checks measured in the browser), **Approve** (project becomes Ready to Publish) or **Reject**, and a one-click **Regenerate website** that keeps every earlier version. See [docs/phase4.md](docs/phase4.md).
