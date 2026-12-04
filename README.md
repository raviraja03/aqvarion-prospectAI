# AQVARION ProspectAI

Discover Businesses. Build Their Vision. Win Clients.
c
Internal AI workspace for business prospecting and website demo generation.
Architecture and plans: see [docs/](docs/). Phase 2 API: [docs/api-phase2.md](docs/api-phase2.md). Test results: [docs/testing-phase2.md](docs/testing-phase2.md).

## Status
- Phase 1: workspace UI. Done.
- Phase 2: prospect input and AI business analysis (real backend). Done. Website generation is **not** implemented yet.
- Published demos are still sample data (Phase 5).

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

## Phase 3 – website generation
After an analysis completes, **Generate Website** builds a validated, template-based website (7 categories), previewed in a sandboxed iframe with device toggle, quality report, section controls, content/contact editing, image replacement, regeneration (website / copy / hero / section / theme) and version history. See [docs/api-phase3.md](docs/api-phase3.md) and [docs/testing-phase3.md](docs/testing-phase3.md). Demo data: `npx tsx backend/scripts/seed-demos.ts`.
