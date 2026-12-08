# Splendid Beauty backend

Development happens on `luxury-redesign-preview` only. Nothing here is released to the live shop.

## Run it
Needs Node 22+ and PostgreSQL 16 binaries. No npm packages.

    cd backend
    npm test            # unit tests, then database tests on a temporary PostgreSQL
    npm run typecheck   # needs TypeScript 6 on PATH
    npm run catalogue   # re-reads product pages into catalogue/

## Layout
| Path | Contents |
|---|---|
| `../functions/_middleware.js` | blocks internal files; switches off real side effects on non-shop hosts |
| `../functions/api/v1/health.js` | `GET /api/v1/health` |
| `src/env.js` | environment rules (`.env.example` lists the names) |
| `supabase/migrations`, `supabase/rollback` | schema and its reversal |
| `supabase/test-support` | local stand-in for Supabase auth, tests only |
| `tools/`, `catalogue/` | catalogue import dry run |
| `docs/` | audit, architecture, migration and recovery |

## Staging set-up (not done yet)
1. Create a Supabase project used only for staging.
2. In Cloudflare Pages, **Preview** environment, set `APP_ENV=staging`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (as a secret). Never paste keys into chat or commit them.
3. Apply the migrations in order, then check `/api/v1/health` reports `ok` with `database: configured`.
4. PayPal: sandbox keys only, with `PAYPAL_ENV=sandbox`.

## API so far
`GET /api/v1/health` returns `200 {status:"ok", environment, checks:{database, payments}}` or
`503 {status:"misconfigured", ...}`. It never returns values or error detail. `configured` means the
variables exist; it does not test the connection.
