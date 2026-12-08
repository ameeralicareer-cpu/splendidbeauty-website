# Splendid Beauty backend

Development happens on `luxury-redesign-preview` only. Nothing here is released to the live shop.

## Run it
Needs Node 22+ and PostgreSQL 16 binaries. No npm packages for the application.

    cd backend
    npm test             # unit tests, then database and API tests on a temporary PostgreSQL
    npm run test:e2e     # admin screens, then shop pages on phone and desktop sizes (needs Playwright)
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
| `supabase/scheduler.sql` | timed email retries and stock-hold release (Supabase only) |
| `../store/store.js` | preview-site bag, country prices and PayPal sandbox checkout |
| `../functions/media/` | serves uploaded photographs |
| `supabase/test-support`, `test/support` | local stand-ins for Supabase and PayPal, tests only |
| `tools/`, `catalogue/` | catalogue mapping, discrepancy report and import files |

## Staging set-up (not done yet)
The owner follows the step-by-step setup guide kept in the claude.ai Project. In short: a staging-only
Supabase project; run `supabase/migrations` 0001 to 0008 in order; set `APP_ENV=staging`, `SUPABASE_URL`,
`SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` in Cloudflare Pages **Preview**; create the first owner
in the Supabase SQL editor. All variable names are in `.env.example`. Never commit or paste keys.

## API (`/api/v1`)
| Path | Who | Purpose |
|---|---|---|
| `health` | anyone | settings check; does not test the database connection |
| `auth/login`, `auth/mfa/enroll`, `auth/mfa/verify`, `auth/me`, `auth/logout` | staff | HttpOnly cookie session, TOTP required |
| `admin/<action>`, `admin/import`, `admin/export` | staff with two-step verification | fixed list in `src/api/admin.js` |
| `storefront/context`, `storefront/markets`, `storefront/prices?sku=`, `storefront/catalogue?code=` | anyone | country (choice, saved, detected) and published prices; never cached |
| `feeds/merchant.xml?country=XX` | anyone | Merchant feed from approved prices only |
| `admin/media.upload?product=` | catalogue staff | JPG, PNG or WebP, 5 MB, type decided by the file's bytes |
| `checkout/orders`, `checkout/capture`, `checkout/track` | buyer | totals from the database; amount, currency and payee checked |
| `payments/paypal/webhook` | PayPal | signature verified, facts re-read from PayPal, duplicates ignored |
| `internal/outbox` | scheduler with secret | releases expired holds and retries emails |

Outside production, PayPal is sandbox only and emails are recorded, not sent.
Pages Functions have no timer. `supabase/scheduler.sql` makes Supabase call `internal/outbox` every five
minutes; it has not yet run on a real project.

## Request limits
`src/limits.js`: sign-in, two-step code, checkout, capture, order lookup, webhook and upload. Counted in the
database; only salted hashes of addresses and emails are stored. A bot challenge is still advisable for production.

## Country addresses
`/products/<code>` stays the UK page. `/us/products/<code>` (and each other enabled country) is rendered from
the same page with that country's approved price, delivery wording, canonical link and structured data.
The visitor's location never changes a page. Preview sites always serve these; the real shop only when
`COUNTRY_PAGES=on`. Before release: add the matching `hreflang` links to the UK pages and align their
delivery and returns wording with the approved policy.

## Preview shop
On non-shop hosts the middleware removes the live payment scripts from product and cart pages and loads
`store/store.js`. Preview 04 loads the same script. Buyers pay on PayPal's sandbox page and return to `/cart`.
If the database is not connected, pages look as before.
