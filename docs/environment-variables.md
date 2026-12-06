# Environment Variables

Backend validates env at boot with Zod and exits on missing mandatory values. Commit only `.env.example` files with placeholders. **Backend secrets never go in frontend env files** — anything prefixed `VITE_` is shipped to the browser.

## Frontend (`frontend/.env`)
| Var | Req | Notes |
|---|---|---|
| VITE_API_BASE_URL | Mandatory | e.g. `http://localhost:4000/api/v1` |
| VITE_DEMO_BASE_URL | Optional | for displaying demo links; defaults to current origin |

## Backend (`backend/.env`)
| Var | Req | Default / notes |
|---|---|---|
| NODE_ENV | Mandatory | `development`/`production`/`test` |
| PORT | Optional | `4000` |
| DATABASE_URL | Mandatory | `postgres://user:pass@host:5432/prospectai` (alt: `DB_HOST/DB_PORT/DB_NAME/DB_USER/DB_PASSWORD`) |
| DB_SSL | Optional | `false` |
| JWT_SECRET | Mandatory | ≥32 random chars |
| JWT_REFRESH_SECRET | Mandatory | different from JWT_SECRET |
| JWT_ACCESS_TTL / JWT_REFRESH_TTL | Optional | `15m` / `7d` |
| FRONTEND_URL | Mandatory | used for links/cookies |
| DEMO_BASE_URL | Mandatory (Phase 5) | public demo origin |
| CORS_ORIGIN | Mandatory | comma-separated allowlist |
| LOG_LEVEL | Optional | `info` |
| ANTHROPIC_API_KEY | Mandatory (Phase 2) | production API key, not a Pro subscription |
| ANTHROPIC_MODEL | Mandatory (Phase 2) | default model ID; confirm from Anthropic docs |
| ANTHROPIC_MODEL_ANALYSIS / _CONTENT / _DESIGN / _SCORING | Optional | per-task override |
| AI_DAILY_LIMIT_PER_USER | Optional | `25` |
| AI_MONTHLY_BUDGET_USD | Optional | hard stop |
| CLOUDINARY_CLOUD_NAME / _API_KEY / _API_SECRET | Mandatory (Phase 2) | uploads |
| REDIS_URL | Mandatory (Phase 2/3) | `redis://localhost:6379` |
| DEMO_DEFAULT_EXPIRY_DAYS | Optional | `14` |
| FETCH_TIMEOUT_MS / FETCH_MAX_BYTES | Optional | `10000` / `2097152` |
| SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD | Dev/first deploy only | remove after seeding |

Production: store `.env` outside the repo (`chmod 600`), loaded by PM2 `ecosystem.config.cjs`; rotate secrets on suspected exposure.

## Phase 2 as implemented (`backend/.env.example` is the source of truth)

Where this section differs from the planning tables above, this section wins.

| Var | Default | Notes |
|---|---|---|
| DATABASE_URL | — (required) | PostgreSQL. `npm run dev:db` provides `postgres://postgres:postgres@localhost:54320/prospectai` |
| JWT_SECRET | — (required, ≥32 chars) | `JWT_REFRESH_SECRET` is **not** used yet: access token only, refresh tokens deferred |
| JWT_ACCESS_TTL | `12h` | |
| AI_PROVIDER | `anthropic` | `mock` = canned output, development only, refused when `NODE_ENV=production` |
| ANTHROPIC_API_KEY | — | required when `AI_PROVIDER=anthropic` (outside tests) |
| ANTHROPIC_MODEL | `claude-opus-5-5` | one model for analysis and scoring (per-task overrides not implemented) |
| ANTHROPIC_EFFORT | `medium` | `low`…`max` |
| AI_MAX_OUTPUT_TOKENS | `16000` | |
| AI_DAILY_ANALYSES_PER_USER | `30` | 429 `QUOTA_EXCEEDED` beyond this per rolling 24 h |
| AI_MAX_IMAGES | `4` | uploaded images sent to the model |
| FETCH_TIMEOUT_MS / FETCH_MAX_BYTES / FETCH_MAX_REDIRECTS | `10000` / `2097152` / `3` | |
| RESPECT_ROBOTS_TXT | `true` | |
| INSTAGRAM_PUBLIC_FETCH | `false` | when true, reads `og:` tags of public profiles only. Off by default pending a terms-of-service decision |
| UPLOAD_DIR / UPLOAD_MAX_BYTES | `./uploads` / `5242880` | local disk. Cloudinary and Redis from the plan are **not** used in Phase 2 (in-process job queue, local storage) |
| SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD | — | seeded on boot outside production |

Frontend: `VITE_API_BASE_URL` (default `/api/v1`, proxied to `localhost:4000` by Vite in development).

## Phase 3
| Variable | Default | Purpose |
|---|---|---|
| `AI_DAILY_GENERATIONS_PER_USER` | 40 | Website generations and regenerations per user per rolling 24h |
| `STORAGE_DRIVER` | local | `local` or `cloudinary` |
| `CLOUDINARY_CLOUD_NAME` / `_API_KEY` / `_API_SECRET` | – | Required when `STORAGE_DRIVER=cloudinary` |
| `CLOUDINARY_FOLDER` | prospectai | Upload folder |
| `STOCK_PROVIDER` | none | `none` or `unsplash` |
| `UNSPLASH_ACCESS_KEY` | – | Required when `STOCK_PROVIDER=unsplash` |

## Phase 5 (demo publishing)
| Variable | Default | Purpose |
|---|---|---|
| `HOST` | `127.0.0.1` in production, all interfaces otherwise | Interface the API binds to. Keep loopback behind Nginx |
| `PUBLIC_DEMO_BASE_URL` | `http://localhost:4000` | Public origin of the demo host; live URLs are `<base>/<slug>`. Must be `https://` in production |
| `DEMO_DIST_DIR` | `../frontend/dist` | Built frontend; the API reads `demo.html` and serves `assets/` from it |
| `DEMO_DEFAULT_EXPIRY_DAYS` | 14 | Expiry applied at publish time (configurable per publish) |
| `DEMO_MAX_EXPIRY_DAYS` | 90 | Upper bound for publish and extend; the default may not exceed it |
| `DEMO_SWEEP_INTERVAL_MS` | 600000 | Bookkeeping sweep that marks expired demos. Expiry is enforced per request regardless |
| `PUBLISH_RATE_LIMIT_PER_HOUR` | 30 | Publishes per user per hour (previews allow 4x) |
| `DEMO_PUBLIC_RATE_LIMIT_PER_MIN` | 300 | Public demo requests per IP per minute |

A production example is in `deploy/backend.env.production.example`.
