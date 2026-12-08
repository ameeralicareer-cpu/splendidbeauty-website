# Splendid Beauty backend

Development happens on `luxury-redesign-preview` only. Nothing here is released to the live shop.

## Run it
Needs Node 22+ and PostgreSQL 16 binaries. No npm packages for the application.

    cd backend
    npm test             # unit tests, then database and API tests on a temporary PostgreSQL
    npm run test:e2e     # admin screens in a real browser (needs Playwright)
    npm run typecheck    # needs TypeScript 6 on PATH
    npm run catalogue    # re-reads product pages into catalogue/, including the import CSVs

## Layout
| Path | Contents |
|---|---|
| `../admin/` | admin dashboard (static files) |
| `../functions/_middleware.js` | blocks internal files; strict admin headers; no real payments on non-shop hosts |
| `../functions/api/v1/` | health check and the API router entry |
| `src/api/` | `auth` (two-step sign-in), `admin`, `shop` (country prices, checkout, PayPal webhook) |
| `src/` | environment rules, database gateway, PayPal, notifications, CSV |
| `supabase/migrations`, `supabase/rollback` | schema, permissions and reversal |
| `supabase/test-support`, `test/support` | local stand-ins for Supabase and PayPal, tests only |
| `tools/`, `catalogue/` | catalogue mapping, discrepancy report and import files |

## Staging set-up (not done yet)
The owner follows the step-by-step setup guide kept in the claude.ai Project. In short: a staging-only
Supabase project; run `supabase/migrations` 0001 to 0007 in order; set `APP_ENV=staging`, `SUPABASE_URL`,
`SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` in Cloudflare Pages **Preview**; create the first owner
in the Supabase SQL editor. All variable names are in `.env.example`. Never commit or paste keys.

## API (`/api/v1`)
| Path | Who | Purpose |
|---|---|---|
| `health` | anyone | settings check; does not test the database connection |
| `auth/login`, `auth/mfa/enroll`, `auth/mfa/verify`, `auth/me`, `auth/logout` | staff | HttpOnly cookie session, TOTP required |
| `admin/<action>`, `admin/import`, `admin/export` | staff with two-step verification | fixed list in `src/api/admin.js` |
| `storefront/context`, `storefront/prices?sku=` | anyone | country (choice, saved, detected) and its published price; never cached |
| `checkout/orders`, `checkout/capture`, `checkout/track` | buyer | totals from the database; amount, currency and payee checked |
| `payments/paypal/webhook` | PayPal | signature verified, facts re-read from PayPal, duplicates ignored |
| `internal/outbox` | scheduler with secret | releases expired holds and retries emails |

Outside production, PayPal is sandbox only and emails are recorded, not sent.
Pages Functions have no timer: emails are retried after later payment or dispatch actions, or when a
scheduler calls `internal/outbox`. One must be chosen before production.
