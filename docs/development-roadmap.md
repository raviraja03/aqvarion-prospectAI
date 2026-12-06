# Development Roadmap

No manual website editor in any phase. Each phase ends in something runnable; the **first milestone is an end-to-end MVP (end of Phase 4 + minimal publish)**, not static screens.

## Phase 0 — Architecture (this phase) ✅
Docs, schema, API, AI, rendering design. No app code.

## Phase 1 — Workspace foundation + app shell
Monorepo scaffolding (npm workspaces, TS configs, ESLint/Prettier, `.env.example`), Express app + health, Sequelize connection, **initial migrations + seeders** (users, templates, core tables), JWT auth end-to-end, Vite + Tailwind + shadcn workspace UI (sidebar nav: Overview, AI Tools, Instagram to Website, Website Redesign, My Projects, Published Demos, Settings), login, Overview wired to real counts.
*Exit:* log in, see live workspace, DB migrated.

## Phase 2 — Prospect input & AI business analysis
Prospect forms (RHF+Zod), Cloudinary uploads, SSRF-safe fetcher, IG public metadata best-effort, Redis+BullMQ, Claude client, analysis pipeline with provenance, lead scoring + manual adjust, ai logs and quotas.
*Exit:* enter IG/URL → get analysis + score with verified/user/inferred labels.

## Phase 3 — Generation engine & templates
`SiteConfig` schema (shared), content + design pipelines, fabrication guard, first 3–4 industry templates + generic fallback, redesign audit (Workflow B), versions.
*Exit:* a prospect yields a generated `SiteConfig` version.

## Phase 4 — Preview, responsive views, quality validation
`SiteRenderer`, desktop/tablet/mobile frames, original-vs-redesign view, quality report, approve/reject/regenerate. 
*Exit (MVP):* analyze → generate → preview → approve, end to end.

## Phase 5 — Demo hosting & publishing (done: docs/phase5-publishing.md)
Publish/unpublish, slugs, public route, noindex, expiry sweeper job, branding shell, optional access token.

## Phase 6 — Projects & history (done: docs/phase6-projects.md)
Note: the CRM pipeline, notes, follow-ups and outreach drafts listed below were **not** built in Milestone 1.
My Projects, version history, filters, Published Demos management; CRM pipeline, notes, follow-ups, outreach drafts (approval-gated, manual send).

## Phase 7 — Testing, security, deployment (done: docs/milestone1-release.md)
Unit/integration/e2e (Vitest, Supertest, Playwright), SSRF and authz test suites, dependency audit, Hostinger VPS: Nginx, TLS, PM2 ecosystem, backups, monitoring, runbook.

## Required packages (indicative)
**Backend:** express, cors, helmet, express-rate-limit, rate-limit-redis, zod, sequelize, sequelize-typescript, pg, pg-hstore, sequelize-cli, cls-hooked (or Sequelize CLS), jsonwebtoken, argon2 (or bcrypt), cookie-parser, pino, pino-http, bullmq, ioredis, @anthropic-ai/sdk, zod-to-json-schema, cloudinary, multer (or direct-to-Cloudinary), cheerio, ipaddr.js, undici, sanitize-html, nanoid; dev: typescript, tsx, vitest, supertest, eslint, prettier, @types/*.
**Frontend:** react, react-dom, react-router-dom, @tanstack/react-query, react-hook-form, @hookform/resolvers, zod, tailwindcss, shadcn/ui deps (radix-ui, class-variance-authority, clsx, tailwind-merge, lucide-react), sonner; dev: vite, @vitejs/plugin-react, typescript, vitest, @testing-library/react, playwright.
**Shared:** zod, typescript.
**Ops:** pm2, nginx, redis-server, postgresql.
