# Phase 3 testing

## Automated (`npm test`, 221 tests, real embedded PostgreSQL)
- `backend/tests/site.test.ts`: schema strictness (markup, unsafe hrefs, unknown keys, duplicate sections, testimonial/location rules), template selection for all 7 categories, palette contrast across brand colours, claim guard, assembler (omit-if-unknown, services only from analysis, no invented contact), edit preservation, quality report, Cloudinary driver and Unsplash provider against local stand-in servers.
- `backend/tests/generation.test.ts`: end-to-end generation with persistence (versions, AI logs with `generation_id`, prospect stage), unsupported-claim removal, retry/failure handling, all regeneration scopes, preserved edits, edit validation (`NO_CHANGES`, `STALE_VERSION`, `INVALID_ASSET`), restore, concurrency 409s, restart recovery, authorisation, quota.

## Manual / browser verification (done with Playwright against the dev stack)
`backend/scripts/seed-demos.ts` creates six fictional businesses (restaurant, travel, fitness, real estate, beauty, general) through the API and generates a site for each. For each demo at 390px and desktop: no horizontal overflow, no broken images or in-page links, mobile menu and hero CTA scroll to their sections, no console errors, and no emails, phone numbers, prices, ratings, testimonials or superlatives in the rendered text.

Run it: start `npm run dev:db -w backend`, `npm run migrate -w backend`, the API, then `npx tsx backend/scripts/seed-demos.ts` (set `API_URL`).

## Not covered
Real Claude output (needs `ANTHROPIC_API_KEY`; automated runs use the deterministic mock), real Cloudinary/Unsplash accounts, AI image generation (not implemented).
