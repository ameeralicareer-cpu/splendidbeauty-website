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
| `../admin/` | admin dashboard; `business.js` holds customers, quotations, wholesale, partners, returns and reports |
| `../portal/` | customer enquiry, trade account and return/warranty pages |
| `../functions/_middleware.js` | blocks internal files; strict admin headers; no real payments on non-shop hosts |
| `../functions/api/v1/` | health check and the API router entry |
| `src/api/` | `auth` (two-step sign-in), `admin`, `shop` (country prices, checkout, PayPal webhook), `public` (forms), `trade` (trade account) |
| `src/` | environment rules, database gateway, PayPal, notifications, CSV, quotation PDF |
| `supabase/migrations`, `supabase/rollback` | schema, permissions and reversal |
| `supabase/scheduler.sql` | timed email retries and stock-hold release (Supabase only) |
| `../store/store.js` | preview-site bag, country prices and PayPal sandbox checkout |
| `../functions/media/` | serves uploaded photographs |
| `supabase/test-support`, `test/support` | local stand-ins for Supabase and PayPal, tests only |
| `tools/`, `catalogue/` | catalogue mapping, discrepancy report and import files |

## Staging set-up (not done yet)
The owner follows the step-by-step setup guide kept in the claude.ai Project. In short: a staging-only
Supabase project; run `supabase/migrations` 0001 to 0013 in order; set `APP_ENV=staging`, `SUPABASE_URL`,
`SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `SITE_URL` (the preview address, used in email links) in Cloudflare Pages **Preview**; create the first owner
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
| `internal/outbox` | scheduler with secret | releases expired holds, runs reminders and retries emails |
| `public/enquiry`, `public/case`, `public/back-in-stock`, `public/unsubscribe` | anyone, rate limited | enquiries, return and warranty requests, stock alerts, opting out |
| `trade/register`, `login`, `apply`, `me`, `catalogue`, `quote`, `history`, `decide`, `quotation.pdf` | trade customer | private prices only after approval; own records only |

Outside production, PayPal is sandbox only and emails are recorded, not sent.
Pages Functions have no timer. `supabase/scheduler.sql` makes Supabase call `internal/outbox` every five
minutes; it has not yet run on a real project.

## Request limits
`src/limits.js`: sign-in, two-step code, checkout, capture, order lookup, webhook and upload. Counted in the
database; only salted hashes of addresses and emails are stored. A bot challenge is still advisable for production.

## Country addresses
`/products/<code>` stays the UK page. `/us/products/<code>` (and each other enabled country) is rendered from
the same page with that country's approved price, delivery wording, canonical link and structured data.
The visitor's location never changes a page; the UK page only offers a link to the visitor's country.
On preview sites the UK page also shows the approved database price, so page, structured data, feed and
checkout agree. The real shop's UK pages are unchanged. Preview sites always serve country addresses; the real shop only when
`COUNTRY_PAGES=on`. Before release: add the matching `hreflang` links to the UK pages and align their
delivery and returns wording with the approved policy.

## Preview shop
On non-shop hosts the middleware removes the live payment scripts from product and cart pages and loads
`store/store.js`. Preview 04 loads the same script. Buyers pay on PayPal's sandbox page and return to `/cart`.
If the database is not connected, pages look as before.

## Business modules
Quotations are drafted automatically and need the owner's approval before they can be sent. Production starts
only after the 50% advance is recorded and shipment only after full payment. Commissions, payouts and refunds
are records: no money is moved by this system.
Not built: photo evidence upload on return requests, trade password reset and session refresh, bot challenge,
tax handling. The PDF shows JPEG product photographs only.
