# Phase 2 — Testing results

Run date: 2026-12-04. Everything below was executed, not inferred.

## 1. Automated backend suite — 137 / 137 passing
`npm run test` (vitest + supertest) against a **real embedded PostgreSQL 19**, so constraints, partial unique indexes, transactions and JSON columns are exercised for real. AI calls use a scripted `FakeAi`; website fetching uses a local fixture HTTP server.

| File | Tests | Covers |
|---|---|---|
| `tests/security.test.ts` | 40 | URL parsing and the SSRF guard: schemes, credentials, ports, blocked hostnames, IPv4/IPv6 private / loopback / link-local / CGNAT / mapped ranges (including `::ffff:127.0.0.1`), DNS-rebinding via the guarded lookup, redirect re-validation, size / type / timeout limits |
| `tests/units.test.ts` | 33 | Instagram URL parsing, HTML snapshot and audit, anti-fabrication guard, provenance, confidence cap, score clamping, image magic-byte sniffing |
| `tests/api.test.ts` | 64 | the scenarios below |

### Scenario coverage (api.test.ts)
| Requirement | Result |
|---|---|
| Invalid / empty / unsupported Instagram URLs (post, reel, story, other host, empty) | rejected with 400 and a field-level error |
| Duplicates (case-insensitive handle, `www.` host), including **concurrent** submissions | exactly one succeeds, the rest 409 `DUPLICATE_PROSPECT` |
| Upload validation (disguised file, oversize, too many) | rejected |
| SSRF at the API boundary (localhost, private IPs, metadata IP, odd ports, redirect into a private address) | blocked, nothing fetched |
| Valid Instagram analysis | completed; result, field provenance, score (sum of capped factors), recommended approach persisted; prospect stage `analyzed`; AI usage logged |
| Missing / incomplete data | `null` / `[]` and `unknown` provenance, listed in `missingInformation`, confidence capped by evidence |
| Fabricated emails / phones / prices / URLs / ratings from the model | stripped, warning recorded |
| AI failures (rate limit, unavailable, refusal, truncation, invalid output, auth) | retryable ones retried up to 3 times; terminal ones fail cleanly with `error.code`; failed calls are logged |
| Editing extracted information | partial PATCH, edited fields become `user_provided`, original kept, validation errors, 409 before completion |
| Score override | new `manual` score becomes current, AI score retained, note required |
| DB persistence | rows re-read from PostgreSQL, not only API responses; survives a simulated restart (queued / running analyses re-enqueued) |
| Authorisation and quotas | member isolation (404 on others' data), viewer read-only, daily quota 429 |
| Website redesign against a live fixture site | audit findings tagged `measured` vs `heuristic`, thin page → incomplete-extraction warning, unreachable site → `SOURCE_UNAVAILABLE`, truncated page recorded |
| Overview / activity / status filter | counts, newest-first, per-user scoping, `draft` / `completed` / `processing` filters |

Two real bugs were found and fixed by these tests: an IPv4-mapped IPv6 block rule that blocked all public IPv4 addresses, and a phone-number detector that flagged year ranges (plus its regexes had lost their backslashes).

## 2. Frontend
- `tsc -b` clean, `vite build` succeeds, backend `tsc --noEmit` clean.

## 3. Browser end-to-end (headless Chromium, real UI → Vite proxy → API → embedded PostgreSQL, `AI_PROVIDER=mock`)
Two runs; 21 checks, all passing across the runs (the second run's redesign step hit the duplicate guard because the first run had already analyzed `example.com`, which itself demonstrates website duplicate handling in the UI).

Login rejects a wrong password and accepts the right one · empty form shows field errors · a post URL is rejected with a field error from the backend · a valid Instagram analysis renders all 8 sections (Business overview, Brand identity, Services and products, Target audience, Website recommendations, Available assets, Missing information, Opportunity score) · a duplicate (`www.`, different case) is detected · edit dialog blocks a bad hex colour, saves a valid edit, shows the edited value and the "Edited by admin" badge · score override requires a change and a note, then shows "Manually adjusted" · a redesign URL on localhost is blocked · `https://example.com` produces a completed redesign analysis with "Current website findings" and an incomplete-extraction note · an invalid token sends the user back to the login page.

## 4. Not verified — read this
- **The real Claude path was never run.** No `ANTHROPIC_API_KEY` was available. The Anthropic client (structured output via the SDK, refusal / truncation / error mapping, cost logging) is implemented and unit-tested only through `FakeAi`. Browser and API runs above used `AI_PROVIDER=mock`, whose canned output is why names and scores look generic. Run one real analysis with a key before relying on analysis quality.
- Instagram public-profile reading (`INSTAGRAM_PUBLIC_FETCH=true`) was not exercised against instagram.com; it is off by default.
- The job queue is in-process (bounded concurrency, retries, restart recovery), not BullMQ/Redis.
- No load or concurrency testing beyond the duplicate-submission test.
