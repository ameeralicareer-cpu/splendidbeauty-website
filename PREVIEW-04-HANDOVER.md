# Splendid Beauty — development checkpoint

## CURRENT STATUS (authoritative; updated 14 Dec 2026 late evening, commit after 3793962)
Everything below this section is dated history. Where it disagrees with this section, this section wins.

Branch `luxury-redesign-preview` only. `main` is unchanged (de8f684802). Staging is noindex; GB is the only market; no product has an approved price; automated cart reminders are off.

Verification levels (kept separate):
- Local tests: `npm test` (110 passing), typecheck, OpenAPI check, secret scan, preview-pages visual test (fixture API, 3 widths, includes checkout, bag, saved bags, email-link landing and the business pages).
- Deployed tests: Playwright against the preview host at 1440, 1366, 834, 390 and 360 px (`backend/test/visual/deployed.visual.mjs`). A full run after commit 7614427 passed 42 interactions; later fixes were re-checked with targeted axe and touch-target runs, not a full run.
- Staging database: migrations 0021 to 0031 are applied. Five category collections are published on staging. 12 products are published; no prices.
- Owner-dependent and not yet done: admin MFA sign-in, Catalogue admin tests, PayPal sandbox buyer approval and capture/refund/webhook checks, second customer and trade accounts, human Turnstile submissions, Resend delivery check, private storage backup, Supabase Auth redirect entry, policy and product-data decisions.

Frontend: 40 preview pages under /preview/ (shop, category, collection, product with gallery and comparison, bag with saved bags, checkout, account, enquiry and business pages, five bespoke business pages, five draft policy pages, guides). The new checkout uses the existing server-side pricing and payment logic; it cannot place an order until a product has an approved price.

Latest round (14 Dec, evening): staging counts re-verified (95 products, 12 published; test product is draft). Notification wording neutralised (staff return notice no longer states a fixed window; rejection notice preserves statutory rights). Staging test items are labelled on product pages. Layout shift and 44px touch targets measured in the lab and fixed (lab figures only, not real-user data). Remaining: full deployed suite re-run, manual screen-reader pass, lighter mobile hero video (needs approval), owner decisions listed in the private Project documents.

Late-evening round: owner approvals received (Auth redirect URL added, admin MFA signed in, temporary publish of the labelled test item SB-ZZ-TEST-A for a PayPal sandbox test, optimised video). The test item was returned to draft on 15 Dec and can be reopened for the sandbox payment on request. Optimised OEM video, poster and inline images are versioned files (originals untouched); Preview 04 first load is about 1.4 MB in the lab. Email links now carry an allow-listed redirect (backend landingQuery). Full five-viewport deployed regression: 43 passed, 5 failed only because the shop showed 13 products during the test window (test now tolerates that); axe clean. Admin catalogue, collection create and edit, and session refresh verified. Not accepted: design, frontend, backend.

Round of 15 Dec: duplicate Private label and Craftsmanship pages merged into one page each (old URLs redirect with 301); approved photography added to long-form and form pages; wider 17px reading text; compact consent banner (Accept and Decline equal, nothing preselected). The five category collections are published on staging (12 existing products only). Migration 0031 (voluntary returns policy) was applied to staging on 15 Dec at the owner's approval (rollback script and tests exist; the voluntary period is unset, so every case goes to manual review). Deployed five-viewport regression after these changes: 47 passed, 0 failed, axe clean on all pages; keyboard pass on seven key pages showed visible focus and no traps. Manual screen-reader testing, real-user metrics, real auth email links and PayPal capture/refund remain pending. Not accepted: design, frontend, backend.

Later on 15 Dec: SEO preparation added (backend/src/seo.js, backend/seo/canonical-map.json; staging serves a disallow-all robots.txt and an empty sitemap; nothing enabled for production). Visual review at 1440 and 390 fixed mobile layout of policy and guide pages. Admin session expired and must be renewed by the owner for the remaining live admin tests. Not accepted: design, frontend, backend.



Not accepted yet: neither the backend nor the frontend acceptance tests have been completed, so neither is declared accepted.

Neutralised in this round: the quotation PDF and portal no longer promise a lifetime warranty or a 30-day window; the ambassador "31 years" and "UK / Global" claims are removed from the preview until confirmed.

Known gaps: see the private Project documents product-data-report, policy-drafts and owner-checklist-consolidated (commercial detail is kept out of this public file).


## 10 December 2026 — tax, bot protection, session refresh, PNG quotations
Branch: `luxury-redesign-preview` only. `main` and the live site not modified.

Implemented (local tests with stand-ins only): migration `0014` tax rules (no built-in rates; owner enters a
rate from his accountant, approves it; tax-inclusive only; each new order records its tax part; admin Tax tab);
Cloudflare Turnstile check on public forms, trade register/login/forgot and admin sign-in (off until
`TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` are set; health reports it); trade session refresh with rotating
refresh cookie; PNG pictures in quotation PDFs (WebP is not embedded).

NOT done: anything on real staging. Chrome was not connected, so Supabase/Cloudflare could not be used: keys,
redeploy, live connectivity, admin login with 2FA, catalogue import, module tests on staging, migrations
`0013` and `0014` on staging, email confirmation/reset checks, backup and restore checks, Turnstile keys.
Not production-ready.

---

## 9 December 2026 — staging set-up
Branch: `luxury-redesign-preview` only. `main` and the live site not modified.

Done on real staging: free Supabase project (London); migrations `0001` to `0011` applied and permissions
checked against the local result; storage bucket; non-secret Cloudflare Preview variables.
Code: migration `0012` lets the database generate the order-link and scheduler secrets (environment
variables still take priority); `scheduler.sql` uses them. Local tests pass (typecheck, unit, database,
browser).

Also done on staging: migration `0012`; five-minute scheduler (both jobs running and reaching the preview);
owner account created and owner role assigned; email confirmation and authenticator-app two-step sign-in on.

Added: migration `0013` with private photograph upload for returns and warranty; trade password reset.
Local tests pass. Migration `0013` is applied to staging separately.

Not yet verified on staging: database connection from the preview (needs the two Supabase keys), admin
sign-in with two-step verification, catalogue import, modules, uploads, email retry, PayPal sandbox.

---

## 9 December 2026 — backend milestone C, part 2: business modules
Branch: `luxury-redesign-preview` only. `main` (`de8f684`) and the live site not modified.
Start: `2c38d24b33e455482d1d2a004769e4ec12ae349e`. Final commit: the commit that adds this entry (see git log).

Implemented: CRM, trade accounts and private pricing, quotations with branded PDF and owner approval,
samples, wholesale and private-label orders, partners, discount codes, commissions and payout records,
returns and warranty cases, reports, business emails and consent; admin screens; `/portal/` customer pages;
referral links, back-in-stock requests and a country suggestion on preview product pages; UK preview pages
show database prices; migrations `0009` to `0011` with rollbacks.

Verified locally with stand-ins for Supabase sign-in, PayPal and email: typecheck, unit, database, API,
security and browser tests, including page, structured data, feed and checkout price agreement.

NOT verified: anything on real Supabase, PayPal sandbox, Storage, email or the scheduler. Staging not created.
Next: create staging (migrations 0001-0011), owner account with two-step sign-in, real sandbox tests.

---

## 9 December 2026 — backend milestone C, part 1: shop connection, uploads, limits, country addresses
Branch: `luxury-redesign-preview` only. `main` (`de8f684`) and the live site not modified.
Start: `ff119304233ffd79126aeebfcf8d60ec325df225`. Final commit: the commit that adds this entry (see git log).

Implemented: photograph upload in the admin; request limits; scheduler SQL for email retries and stock
holds; preview-site bag, country prices and PayPal sandbox checkout on product pages, `/cart` and Preview 04;
country product addresses and per-country Merchant feed; migration `0008` with rollback.
Preview 04 design kept: two small edits (price formatting by currency, one script tag), plus a country
selector that appears only when the database is connected.

Verified locally with stand-ins for Supabase and PayPal: unit, database, API and security tests; browser
tests of the admin and of the shop on phone and desktop sizes; typecheck; all product pages render for
another country with no pound prices left.

NOT verified: real Supabase, real PayPal sandbox, real Supabase Storage, the scheduler. Supabase,
Cloudflare and PayPal Developer were signed out in the owner's Chrome, so staging has not been created.
Not to be described as complete until those are tested.

Owner actions: sign in to the three dashboards; paste secret values when asked; decide the pending items
recorded privately in the claude.ai Project. Existing UK product pages still say 4 to 5 days delivery and
14-day returns, which differs from the approved policy.
Next: create staging, apply migrations 0001-0008, first administrator with two-step sign-in, real sandbox
payment tests; then CRM, wholesale and OEM modules.

---

## 9 December 2026 — backend milestone B: admin, country pricing, checkout and orders
Branch: `luxury-redesign-preview` only. `main` (`de8f684`) and the live site not modified.
Start: `781dd88890d95886e996ff1475403f9f228352f4`. Final commit: the commit that adds this entry (see git log).
Commits: `14e706a` database, `2371c9d` APIs, `c0a66e1` admin screens and import files, `a2458f4` tests,
then permissions migration and docs. Preview 04 design not changed.

Implemented: `/admin/` dashboard with mandatory two-step verification and roles; products, variants,
categories, collections, existing-image management; country prices (draft, publish, stop) and market
switch; stock and pre-order; CSV import/export; orders and dispatch; activity log; team roles;
country price API; server-priced checkout, PayPal capture and webhook; order email outbox.

Verified locally: 8 unit and 30 database/API/security tests; browser test of the admin screens;
typecheck. Deployed preview at `a2458f4`: CI and Cloudflare checks succeeded, `/admin/` loads with strict
headers, legacy payment APIs 403, internal files 404, API 503 until settings exist.

NOT verified: against a real Supabase project or PayPal sandbox. No staging database exists, so nobody
can sign in on the deployed preview yet. Shop pages and Preview 04 do not yet use the new APIs.

Environment names changed to `SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_SECRET_KEY`.
Private security and Merchant Centre notes are in the claude.ai Project, not in this public repository.
Owner actions: follow the setup guide; confirm steel certificates; count UK stock.
Next: run on staging Supabase and PayPal sandbox, connect Preview 04 and product pages to country
prices and checkout, image upload, rate limiting.

---

## 9 December 2026 — backend milestone A and first part of B
Branch: `luxury-redesign-preview` only. `main` and the live site not modified.
Start: `85782074407b26a6164ae6efcabfd17fb0fe89e6`. Code end: `7955c64ead64a61ff8c291439a6809dc6ebbfa3c`
(`c812263` merge, `d0128e9` guard, `2358172` database, `4e6cd40` catalogue, `7955c64` docs and CI).
At `7955c64`: GitHub `backend-tests` and Cloudflare Pages checks both succeeded.
Deployed branch preview checked in a browser: `/api/create-order` and `/api/wallet-ready` 403,
`/backend/README.md` and this file 404, `/preview-04` 200, PayPal script not loaded on a product page,
`/api/v1/health` 503 until the Preview environment variables are set (expected).
Older deployments and other branches do not have this guard.

Changed: merged `main` (checkout and email fixes); preview safety guard (`functions/_middleware.js`,
`_routes.json`); `GET /api/v1/health`; `backend/` (environment rules, four migrations with rollbacks,
tests, catalogue dry run, docs); CI test workflow.

Checks run locally: `npm test` 7 unit and 9 database tests passed; `npm run typecheck` passed;
headless browser on four pages showed PayPal and analytics blocked behind the guard.

Not done: no Supabase project, no staging data, no PayPal sandbox run, no admin screens, no orders.
Known: preview pages that use PayPal or analytics now show them as unavailable, by design.

Owner actions: create a staging Supabase project; set Cloudflare Preview variables (see `backend/README.md`).
Next: admin sign-in with MFA and catalogue/price/stock APIs, then orders, PayPal sandbox and notification outbox.

---

# Splendid Beauty — Preview 04 development checkpoint
Updated: 30 November 2026

## Scope and safety
Repository: ameeralicareer-cpu/splendidbeauty-website
Branch: luxury-redesign-preview
Master design: preview-04.html
Never modify main or the live website without explicit final approval. Preview commerce remains a demo; no real transactions or customer data.

## Latest source checkpoint
- 55ba742281eaffe1c7df7daed61218a954f42420 — focused-view return navigation and category jumps.
- ad0ded614a2e2e7bed0d8a3e7a13044da5247d22 — compact homepage, original logo, OEM and craftsmanship focused views.
- Updated file: preview-04.html.
- Rollback reference before this refinement: 4806ab6c3c2fef2a9aa0f60b58829ff27c5cb5e5.

## Approved decisions and current state
- Continue original Preview 04. Dark obsidian, graphite, muted champagne gold and ivory typography; no generic template.
- User superseded the earlier silver hero decision: homepage opening is text-only. Keep the silver asset in the repository for suitable later placement.
- Collection overview and three category photographs use bounded, natural proportions. First category slightly larger on desktop.
- Original brand logo referenced from /images/logo.png, with a text fallback.
- Six existing sample products retained with unchanged source product data, including prices, steel, availability flags and SKUs.
- Compact material selection, original product film, trade, ambassador and support sections.
- OEM laser video /images/173824.mp4 moved to a focused view via #craft; craftsmanship illustrations available via #details. These are same-document views, not separately implemented HTML pages.
- Existing media assets are not deleted. Care/contact visuals and some other approved images are no longer displayed on the homepage; reserve for relevant future pages.
- Muted inline looping playback attempts retained, with reduced-motion consideration. Browser playback still requires verification.
- Illustrative manufacturing/wholesale imagery must not be presented as documentary evidence.

## Verification performed
- Fetched latest preview source before each write.
- Compared product data block before/after refinement: unchanged.
- Confirmed both video elements remain.
- Compiled all five inline scripts for syntax: passed.
- Checked source IDs for duplicates: none detected.
- GitHub writes successful on approved branch only.

## Pending / limitations
- No browser rendering, Cloudflare deployment, desktop/mobile screenshot comparison, media playback, runtime navigation or commerce end-to-end test verified in this refinement.
- Exact Cloudflare preview URL not recorded here.
- Actual logo appearance, image dimensions and responsive layout require visual review.
- Full dedicated shop/category/product, wholesale/OEM/academy, craftsmanship, education and support pages still need development. Focused views are interim.
- Production inventory, payment, checkout, analytics, SEO and policy integrations must be verified before deployment. Existing data and live functions remain untouched.
- Review existing detailed project master handover for business facts and pending commercial confirmations.

## Next action
Open the Cloudflare branch preview on desktop and mobile, test navigation into and out of OEM/craftsmanship, check image proportions and video playback, then address visual defects before building dedicated internal pages.

## 11 December 2026 — real staging verification (Supabase `splendid-beauty-staging`)

Everything below was run against the real staging database through the deployed preview, using the owner's authorised admin session (2FA enrolled). Nothing touched `main`, production or the live site.

**Real staging, verified**
- Preview redeployed with the Supabase keys; health reports database `configured`.
- Migration 0014 (tax rules) applied; migration 0015 (free-text quotation line fix, see below) applied. Staging now has 0001 to 0015; 47 public tables, none without row-level security; anonymous visitors can run only the four storefront functions and read only catalogue tables.
- Catalogue import: 94 products, 135 variants, 376 photograph records and 135 draft GB prices imported through Import / export (preview, then apply: 0 errors). No stock quantities were invented (0 balances); no price is approved or published.
- Admin dashboard reads and writes: products (create, edit, URL fields locked), variants (steel grade change refused without confirmation), draft prices (non-integer and negative refused, per-country drafts), stock (reasons restricted, below-zero refused, sale reason refused), locations, CRM accounts, notes and follow-ups, referral (self-referral refused), partners, discount codes (90 per cent refused), tax rules (inclusive only; approve, lock, retire), quotations (create, edit, approve, send, PDF download), samples (stage order enforced), exports (catalogue, prices, stock), public enquiry (queued owner and acknowledgement emails), honeypot, bad kind, cross-origin and no-cookie refusals.
- Email retry: a stuck "sending" row was picked up by the scheduled job and sent on the next five-minute run (attempts 2), after the outbox secret had been rotated in the database. Scheduler responses are 200.
- Secret rotation: `outbox_cron_secret` rotated with one SQL update; no redeploy needed.
- Exports were downloaded and counts match the database.

**Defect found and fixed on staging**: quotation lines with no SKU (free text and manual price) failed with a database error because an unassigned record variable was read. Fixed in `0015_quote_free_lines.sql`; regression test added to the local suite.

**Not yet verified on real staging**
- Orders, checkout, refunds and commissions from orders: need the PayPal sandbox (owner sign-in) or an order seed.
- Trade registration, email confirmation and password reset emails: Supabase's built-in mailer reaches team addresses only; a custom mail provider is needed.
- Return and warranty photo uploads (needs an order number).
- Turnstile: a free widget exists for the preview host; the secret key must be pasted into Cloudflare Preview by the owner, together with the site key.
- Backups: the free plan has no downloadable backups. Restore route proven in principle by CSV export and import and by re-running migrations; a scheduled external export is still to be set up.
- Admin pages were not checked on a real phone-width viewport in this environment; a CSS pass for small screens was added.

**Test records left on staging (labelled ZZ)**: product SB-ZZTEST1, stock location ZZTEST, accounts "ZZ Test Salon" and "ZZ Test Referred Salon", partner ZZTEST1, discount ZZTEST10, one sample request, one sent test quotation, one enquiry. Remove before any real use of staging. The GB market was switched on for testing.

## 11 December 2026 — pricing controls (migration 0017)

Commit `792d869cd51a51c89557be1ecb1bb4da3c5bf19b` on `luxury-redesign-preview`; `main` untouched. Applied to the staging database and covered by 57 local database/API tests (unit tests, typecheck and browser E2E also pass locally).

- **Quantity discounts:** rules per country and per product, draft until the owner approves (admin → Pricing). Two draft starter rules exist (2–4 pieces, 5–15 pieces); neither is live. Larger quantities and fixed wholesale prices stay in the private trade tier.
- **One discount only:** checkout gives the better of the quantity discount or a code, never both. An owner setting can instead refuse codes when a quantity discount applies. The order records which one was used.
- **Margin checks (owner only):** a private cost reference and settings feed a profit table. A price or rule below the owner's margin target cannot be approved without a written reason, which is audited. Nothing is approved automatically. Cost, margin and wholesale figures are not in this repository: they live only in the secured staging database.
- **Stock states:** storefront availability is `in_stock`, `preorder`, `out_of_stock` (counted zero) or `unconfirmed` (never counted; not sellable, never shown as ready to dispatch).
- **Staging data:** official prices are imported as drafts only; 96 catalogue variants are mapped to cost lines provisionally (steel-grade and kit mappings still need owner confirmation); website prices were added as GB drafts for razors, the 8-piece kit and the texturiser. Nothing is approved or published.
- **Pending (owner):** payment-fee rate, delivery-cost basis, margin target, exchange rates for USD/EUR/AUD, approval of discount rules, final price approval, Turnstile secret key in Cloudflare Preview variables.
- **Next development action:** trade registration and authentication emails (evaluate the existing Resend integration for Supabase auth SMTP), then partner/academy workflows with commission and refund adjustment tests, OEM order management, warranty uploads, backups and restore drill, Blueprint compliance report.

## 11 December 2026 — delivery basis and profit targets (migration 0018)

Commit `30c15056416fd033c27bf2262bddf7d2722ca80b`; applied to staging; 58 database/API tests, unit tests, typecheck and browser E2E pass locally. `main` untouched.

- Delivery cost can be charged per order, per parcel (with items per parcel) or per item, per destination country, and is never assumed. Until the owner sets and confirms the basis, margins use the dearest reading and are flagged.
- Profit target can be set globally and per country. Exchange rates, payment fees and delivery costs are all editable in admin → Pricing.
- All imported prices and both discount rules remain draft. Nothing was approved or published; original prices unchanged.
- Not yet verified: the admin Pricing screen in the real dashboard (owner sign-in needed), authentication emails through an isolated mail provider, Turnstile enforcement (secret key still to be added to Cloudflare Preview variables), backup restore drill, phone layout.
- Next development action: verify Pricing screen after owner sign-in; run trade registration, confirmation and password reset on staging once the staging mail sender is configured; then partner/commission/refund and OEM verification on staging.

## 11 December 2026 - parcel shipping rules, cost-mapping confirmation, storefront offers, backup drill (migration 0019)
- Branch luxury-redesign-preview. main untouched. Migration 0019 applied to the staging project only.
- New: shipping classes with parcel capacity, shipping methods per country, rates (per parcel, whole order, per item; confirmed flag; most-parcels limit), a basket cost function for mixed products, owner Shipping screen (rules, basket tester, cost-line confirmation and class assignment), admin order profit function, per-parcel margin checks. A quantity that no rule covers is reported as "no shipping rate", never guessed. Customer shipping stays free.
- Storefront: approved quantity offers appear on product pages; unconfirmed stock says "Stock being confirmed" and is never listed as in stock in the merchant feed.
- Backups: tools/backup.sh (encrypted, outside the repository) and tools/restore-drill.sh (local drill passed: 59 tables, 52 policies). Real staging backups need the owner's database secret.
- Tests: typecheck clean; 11 unit tests; 64 database/API/security tests; admin, shop and business browser suites pass locally.
- Real staging: 0019 applied; owner-confirmed postage structure entered; trade/retail rows recalculated (private doc has the numbers).
- Known gaps and next steps are in the private compliance audit (Project doc).

## Milestone 0020 + admin screens (11 Dec 2026)
- Migration 0020 applied to the staging database (12 tables, 10 functions, private `oem-attachments` bucket; row security on; no direct table grants). Rollback file in backend/supabase/rollback.
- Admin screens added (admin/operations.js): Content (with languages), Agreements, Price history, Replacements, Evidence, OEM requests, Alerts. Order screen now has profit (owner), shipments with partial dispatch and tracking updates.
- Sensitive owner actions need a second-factor sign-in within the last 15 minutes (gateway check plus database check).
- API contract: backend/docs/openapi.yaml, generated by `node backend/tools/openapi.mjs`, checked in CI. CI also runs a secret scan.
- `_headers`: security headers on every response; the Content-Security-Policy is REPORT-ONLY. Enforce only after checkout pages are tested with it.
- Bot check: non-production responses include Cloudflare's public error code (`reason`) when a Turnstile check fails.
- Tests: typecheck, unit (11), database (73), browser E2E (admin, shop, business) pass locally against simulated Auth/email/PayPal. Real-staging checks are listed in the private Project docs.

## Turnstile verification on staging (11 Dec 2026)
- Preview environment holds `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` (secret never shown or committed). `/api/v1/health` reports `bot_protection: configured`.
- Tested on the preview with real Cloudflare tokens: missing token rejected (403); invalid token rejected (`invalid-input-response`); valid token accepted (enquiry form saved, number SBE-1002, a test row for turnstile-test@example.test); reused token rejected (`timeout-or-duplicate`); token older than 5 minutes rejected (`timeout-or-duplicate`).
- An earlier wrong secret showed `invalid-input-secret`; that code now only appears if the secret is misconfigured, so it is the first thing to check if forms start failing.
- Non-production responses include Cloudflare's public error code as `reason`; production responses never do.
- The widget script is allowed on /admin and /portal pages only; the preview storefront CSP does not load it (storefront form pages are part of the later frontend phase).

## Storefront policy and bot check (12 Dec 2026)
- Preview storefront Content-Security-Policy now allows the exact host `https://challenges.cloudflare.com` for scripts and frames, nothing broader. Preview 04 is unchanged.
- Checked on a real preview product page: the Turnstile widget loads with no policy violations.
- The back-in-stock form (store/store.js) renders the widget when the form is shown and sends `turnstile_token`; the token is single use and the widget is reset after each send. Local browser tests pass. It cannot be seen on staging until prices are published.
- Compliance status is kept in the private Project docs (audit update of 12 Dec).

## Staging account and email verification (12 Dec 2026)

Real staging, authorised test mailbox, Resend custom SMTP in Supabase:
- Registration confirmation email delivered; the confirm link returned to /portal/trade with a session.
- Trade application submitted; it appeared in the admin Customers screen as pending, then approved by an admin ("Saved.", status approved).
- Approved account signed in and showed the trade dashboard (quotation request, orders).
- Password reset email delivered; the reset link opened "Choose a new password"; after saving, sign-in with the new password worked.
- Business emails (for example approval notices) are not sent: NOTIFY_MODE is `sink`. Real business email delivery is untested until the owner approves a mode change.
- Note for testers: the admin screens use `window.confirm`; browser automation must stub it.
- Not yet verified: partner commission, warranty and OEM uploads, shipments, PayPal sandbox, backup restore, back-in-stock submission.

## Admin walkthrough, link handling and backup tooling (12 Dec 2026, real staging)
- All 25 admin screens (Overview, Products, Prices, Stock, Orders, Customers, Quotations, Wholesale, Partners, Returns, Reports, Tax, Pricing, Shipping, Content, Agreements, Price history, Replacements, Evidence, OEM requests, Alerts, Setup, Import / export, Activity, Team) loaded against the real staging database for a signed-in owner with no errors. Setup shows live yes/no status (staging, sink mode, database and bot check set; app email sender, PayPal keys and webhook not set).
- Control observed: an admin cannot review a trade account registered under their own email (`cannot_review_own_business`). Not bypassed.
- Reused password-reset link on real staging: refused (`otp_expired`). The portal now shows a clear message for invalid, expired or reused links (test added, passes).
- Backup: `backend/tools/backup-interactive.sh`, `restore-test.sh`, `docs/BACKUP-AND-RECOVERY.md`. Restore test verified against an encrypted dump of the migrated schema in a disposable database. A real staging backup has NOT been taken yet (needs the owner's database password on the owner's computer).

## Real-staging business workflow tests and the test-recipient allowlist (12 Dec 2026, evening)
- Run against real staging through a signed-in owner session using isolated `ZZ` records (a test product with a test price, test partner and discount code, test content page, agreement, quotation, sample). No genuine product, price, stock or customer record was changed.
- Verified on staging: test price and market gate, invalid price/stock refused, price history and audited rollback (rollback creates a draft; reason required), content publishing (machine translation refused), agreement state machine and locking, partner commission rule, private wholesale price visible only to its account, quotation with PDF, CRM note validation, re-authentication refusal on a sensitive action.
- Not verifiable without PayPal sandbox: paid orders, commissions, refunds, profit, shipments. Bot-protected public forms (back-in-stock, warranty, OEM) need the real widget in a page; no scripted token use.
- New: `NOTIFY_MODE=allowlist` with `NOTIFY_ALLOWLIST` (exact addresses, at most five) sends real email only to listed addresses outside production, everything else is recorded. Default stays `sink`; production still needs `send`. Unit tests added; the Setup screen shows the mode.
- The full per-workflow table lives in the private Project audit (not in this repository).

## 12 Dec 2026 (late): test pages, branded email, backup hardening
- ZZ test product set back to draft and the ZZ discount deactivated on staging (public storefront shows none); re-publish only during authorised test sessions. GB market remains switched on for tests and must be restored at the end.
- New staging test pages `/portal/notify` (back-in-stock) and `/portal/oem` (OEM request with file attachment). Both use the Turnstile check in `portal/bot.js` (`public/configurator` added to the checked set). Local end-to-end tests pass with the test bypass; real human verification on staging is still to be done by the owner.
- Transactional emails now also carry a branded HTML part (customer text escaped, plain text still sent). Unit-tested; not yet viewed in a real inbox.
- Backup scripts: a backup is kept only after it decrypts and ends with the pg_dump completion marker; failed runs leave nothing and never trigger pruning; the storage key is read from a private header file, not process arguments; optional certificate-verified TLS (`SB_SSLROOTCERT` / `-SslRootCert`). Bash path tested locally against a throwaway database (success, wrong passphrase, failed connection). PowerShell scripts are still NOT tested on Windows.
- Backup scripts now require certificate-verified TLS (see BACKUP-AND-RECOVERY.md). Not yet exercised against Supabase.
- Owner Setup screen updated: backup guide now uses the certificate-verified Windows script; new guides for real test emails (allowlist mode variables in Cloudflare Preview), the second trade test account (`/portal/trade`, separate browser profile) and the staging test pages. Local end-to-end tests pass. Not yet verified on real staging: PayPal sandbox, two-account isolation, branded email in a real inbox, Windows backup.

## 13 Dec 2026: PayPal sandbox configuration (staging)
- PayPal sandbox variables set in Cloudflare Preview only (client id, client secret, webhook id, merchant id; environment `sandbox`). Preview redeployed; the admin Setup status reports the keys and webhook as set.
- Real sandbox order created from staging checkout, so the connection to PayPal sandbox works. Server-side price kept (browser-sent price ignored), stock reserved, repeated key returned the same order, over-quantity refused, capture before approval refused with nothing charged.
- Not yet verified: buyer approval and capture, webhook delivery, duplicate capture, refund and reversal, commissions, profit, shipments and tracking. Waiting for the owner to approve a sandbox payment with a sandbox buyer account.
- The two unpaid test orders were cancelled (stock released). The ZZ test product is back in draft.

## 13 Dec 2026: Windows staging backup (owner-run) and restore script rewrite
- Owner-reported result (not run by Claude): backup of the staging database created on Windows with certificate-verified TLS using the existing database password (no reset); file about 3.5 MB; `-Verify` decrypted it and found 72 tables. Private storage backup skipped for now.
- The first restore drill hung after the passphrase prompt. `restore-test-windows.ps1` was rewritten (timeouts, exit-code checks, progress, redacted diagnostics, guaranteed cleanup, direct server start). Not yet run on Windows.
- Database password audit: only the backup scripts use the direct database password; the application uses the Supabase API URL and secret key; CI uses its own disposable database; no GitHub or Vercel integration is connected to the staging project.
- 13 Dec 2026 (later): the Windows restore script falsely reported PostgreSQL as missing at its detection line. Detection rewritten (per-tool, explicit install-path fallback, visible `[ok]`/`[MISSING]` report), cleanup bounded, PG* environment isolated. Still unverified on Windows until the owner's next run output arrives.

## 13 Dec 2026: backup format corrected to include sign-in records
- Owner's Windows restore drill (commit c08928c) got past the earlier hang and failed with a foreign-key error on `business_memberships.user_id`: backups held only `public` and `app` while application tables reference `auth.users`. Genuine finding, not bypassed.
- New format (Linux and Windows scripts, shared `lib-backup.sh`): application section, marker line, then `auth.users`, `auth.identities`, `auth.mfa_factors`. Sessions and tokens excluded. Completeness check requires both sections. Restore loads sign-in records first with all foreign keys enforced; refuses old-format files with a clear message; failure output redacts row data.
- Local evidence (Linux, throw-away database, synthetic users): drill passes (71 tables, 52 policies, sign-in counts match 2/2/1, all foreign keys valid, no orphan references), wrong passphrase rejected, old-style backup refused, tampered backup (missing user) fails on the identities foreign key, owner-facing `restore-test.sh` passes, `backup-interactive.sh` writes a complete backup and `--verify` reports it, TLS gate refuses without a certificate.
- Not verified: Windows PowerShell scripts in the new format, `pg_dump` access to the auth tables with the staging database user, a new real staging backup, restore of real staging data, real disaster-recovery rehearsal. The existing encrypted backup is preserved and now counts as an old-format file.

## 13 Dec 2026: Windows backup and restore verified (owner-reported)
Owner ran commit 74fceec on Windows (PowerShell 7.7.1, PostgreSQL 17.12): real staging backup `sb-staging-20261213T013232Z.sql.enc` (3516 KB, certificate-verified TLS), checksum and decryption passed, 75 tables, application and authentication sections present (auth.users 2, identities 2, mfa_factors 1); restore drill into a disposable local database PASSED (8643 public rows, 399 s, temporary folder deleted). Reported by the owner, not run by Claude. Pending separately: private storage backup, secondary encrypted backup location, full Supabase disaster recovery rehearsal.

## 13 Dec 2026 (late): expense ledger and profit-and-loss report (migration 0021)
- Gap found by audit: only per-order margin existed; no expense ledger or period profit report. Added additive migration `0021_expenses_profit_report.sql` (rollback file included): `expenses` table (owner-only, audited, integer minor units, one currency per row, void with reason and fresh sign-in), `admin_expense_save/void/list`, `admin_profit_report(from,to)` per currency: revenue, refunds, net revenue, estimated order profit (only orders with a complete cost basis; the rest are counted, never guessed), expenses by category, profit after expenses.
- Admin: new owner-only "Finance" screen; API actions `expenses.save|void|list`, `profit.report`; OpenAPI regenerated. No figures seeded.
- Verified locally: typecheck clean; unit 15 pass; DB 75 pass (new `test/db/finance.test.mjs`: role denial, validation, audit, void rules, refunds subtracted, unassessable orders counted); E2E admin/shop/business PASSED (Finance screen records an expense); openapi up to date; secret scan clean; restore drill passed. NOT yet applied to real staging (migration needs the owner's approval/DB access path), so staging status: untested.
- `test/db.sh` accepts `DBTEST=<file>` to run one DB test file.

## 13 Dec 2026 (night): owner-controlled PayPal refunds (migration 0022)
- Migration `0022_owner_refunds.sql` (+ rollback that restores the 0006 `record_reversal`): `refund_requests` table (audited, no direct grants), `admin_refund_prepare` (owner, fresh sign-in, reason 10+ chars, order number typed again, order must be paid/fulfilled/partially refunded, amount reserved against captured minus refunded minus unfinished requests), `refund_finish` (server only), `admin_refund_resolve` (owner closes an unknown-result request after checking PayPal), `admin_refund_list`; `record_reversal` now also completes a matching request.
- API `POST /api/v1/admin/orders.refund` (owner only; sandbox unless production; PayPal-Request-Id = request id so a retry cannot double refund); `refunds.list`, `refunds.resolve`. Admin Order screen has a "Refund through PayPal" form (confirmation prompt). Commission give-back uses the existing refund trigger.
- Local tests: API test covers non-owner 403, wrong order number, short reason, over-balance, zero/fractional amount, unknown field, PayPal decline (nothing recorded), network failure (amount stays held, then owner resolves), partial then remaining refund, refund after full refund refused, duplicate webhook for a recorded refund changes nothing, audit entries. DB 76 pass, unit 15 pass, E2E admin/shop/business PASSED, openapi up to date, secret scan clean, restore drill passed.
- NOT verified on real staging: migrations 0021 and 0022 are not applied there yet (Supabase dashboard would not load in the automated browser), and no real sandbox refund exists because no sandbox payment has been captured (buyer approval pending). Classification: refunds = implemented, untested on staging.

## 13 Dec 2026 (night): customer account API (migration 0023)
- Migration `0023_customer_accounts.sql` (+ rollback): `customer_addresses` (RLS on, no direct grants, max 10 per person) and `account_*` functions (overview, profile save, marketing opt-in/out, orders, order detail with shipments and tracking events and refunds, cases, address list/save/delete, open return/warranty for an own order). Identity comes only from the session (`auth.uid()` -> confirmed email); no function takes a user id or email argument.
- API `/api/v1/account/*` (same sign-in cookie as `/trade`; no staff role needed). Other customers' or unknown orders both answer 404; writes are same-origin only; rate limited; responses `no-store`. OpenAPI regenerated (customerSession scheme).
- Local tests (DB 77 pass, unit 15 pass): unauthenticated 401, own orders only and never unpaid baskets, no secrets in detail, 404 for another customer's order, consent opt-in only and not changeable by another person, address isolation (cannot read, overwrite or delete), 10 address cap, bad country refused, returns/warranty only for own paid order, cross-site write refused, extra fields ignored.
- Not done and why: invoice download (orders hold no VAT/registration data; nothing is presented as a tax invoice - owner data needed); no customer UI yet (frontend phase, Preview 04 untouched). Not applied to staging (0021-0023 pending). Classification: implemented, untested on staging.

## 13 Dec 2026 (night): complete finance management (migration 0024)
- Migration `0024_finance_reporting.sql`: more expense categories (marketplace fees, operations, manufacturing, shipping...). Categories manufacturing, shipping and payment_fees are ORDER-LEVEL: shown but never deducted again, because `admin_order_margin` already includes them (prevents double counting). Partner commissions are read from the commission ledger (net of refund give-backs), never typed as expenses.
- `admin_profit_report(from,to,group)` groups by month/quarter/year/all, per currency, no exchange rates; orders counted in the period paid with every refund on them; profit only for orders with a complete cost basis. `admin_orders_profit` gives one row per paid order.
- CSV: `GET /api/v1/admin/finance.csv?kind=profit|orders|expenses&from&to&group` (owner only, formula-safe, negative amounts stay numeric). Finance screen shows grouped periods and the download links.
- Local tests: DB 78 pass (finance test covers grouping, order-level exclusion, commissions, currency separation, owner-only), API test for CSV access/validation, unit 15 pass, E2E admin/shop/business PASSED, openapi current, secret scan clean, restore drill passed.
- Staging: migrations 0021-0024 are NOT applied yet (only 0021 approved so far; Supabase dashboard would not load in the automated browser). Classification: implemented, untested on staging.

## Security review round 1 and migration 0025 (implemented; staging application pending backup)

- `admin_replacement_advance` checks the caller's role before touching any row.
- JSON bodies are refused on a too-large Content-Length before being read (413); back-in-stock requests are limited per email; upload tokens are compared in constant time.
- `test/db/audit-all.test.mjs` mechanically checks every `admin_*`, `account_*` and `trade_*` function for an authorisation guard, definer search paths, RLS on every table, anonymous grants and server-only functions.

## Marketing infrastructure (migration 0026; implemented, staging application pending backup, no storefront wiring)

- Double opt-in: a ticked box only creates a pending request and one transactional confirmation email; marketing is on only after the confirm button (`/api/v1/public/confirm-marketing`). Consent history is append-only; nothing is preselected.
- Saved carts and a cart-reminder queue that does nothing while `cart_reminders_enabled` is false (default). Enabling needs the owner, a fresh sign-in and four written confirmations (consent flow, sender, privacy notice, legal review), recorded in the activity log.
- Campaigns with first-touch UTM attribution, ad spend entered once into the expense ledger, per-currency ROAS, promo-code report, repeat-purchase cohorts, segments and consent summary (staff only).
- Not claimed: no storefront capture of UTM or saved carts, no Google/Meta API sync, no marketing email sent from staging.

Tests at this commit: typecheck clean; unit 15 pass; database suite 88 pass; admin, shop and business E2E pass; OpenAPI up to date; secret scan clean.

## Staging verification, migrations 0021-0026 (14 Dec 2026)

- Applied one by one to the isolated staging project (ref utjykzrxngazwftpqvby) through the Supabase SQL editor from commit 343cd66, using the verified backup sb-staging-20261213T013232Z (only 4 audit events had been added since it). Each migration reported success and was verified (RLS on, no browser-role table access, function grants, server-only functions) before the next.
- Self-rolling-back staging test (nothing kept): anonymous refused; owner can record, list and void expenses (void needs reason and fresh sign-in; double void refused; negative refused); profit, campaign, segment, retention, consent and discount reports run; a customer session is refused every admin function, including the replacement-advance fix; account overview works for the signed-in customer; double opt-in leaves a ticked address pending with one confirmation mail queued; cart reminders cannot be enabled without the four written checks and the queue reports disabled.
- Not yet tested on staging: admin screens and CSV exports in the browser (owner sign-in expired), PayPal sandbox refund (no captured sandbox payment), a second customer account isolation test, human Turnstile forms.

## Marketing screen, error codes, browser and API verification (14 Dec 2026)

- New admin Marketing screen (owner and admin): campaign results with ROAS, campaigns, ad spend (owner; written once to the expense ledger), promotional-code report, repeat-purchase cohorts, customer segments with a people list, consent history, and the cart-reminder switch (owner; four written checks; shows OFF). Added to the business E2E (passes).
- `preconditions_not_confirmed`, `bad_items`, `bad_quantity` and `bad_email` now map to clear errors instead of a generic database error (found on staging: enabling reminders without checks returned 502).
- Verified against the real staging API from the signed-in owner session: expenses (create, validation, list, audited void), profit reports for all, month, quarter and year, GBP and USD kept separate, manufacturing entry not added to overhead, three CSV exports (formula-safe, bad dates refused), campaigns, ad spend, campaign report, segments, retention, discount report, consent summary, reminders shown as off. All ZZ test entries were voided or archived afterwards.
- Reviewed and accepted: admin login and MFA flow, checkout, capture and webhook paths. Known low-risk gap: the refund webhook assumes two-decimal currencies (only GBP is enabled).

## 14 Dec 2026: currency minor units, security tests, admin browser audit (commits 611ad30, ed8e9e6)
- Migration 0027 (`app.iso_minor_units`, markets exponent guard, `capture_currency`) applied to the isolated staging database after pre-checks (project ref, HEAD 611ad30, seven existing markets all two-decimal and unchanged, dependencies present) and verified there (guard refuses a two-decimal JPY and special units, function grants, no market enabled or changed). The existing verified backup was reused.
- The PayPal refund webhook reads the refunded amount with the recorded capture's own currency and decimals; unknown capture stays a retryable 409; a different currency or too many decimals is refused (400).
- Admin screens take decimals from the currency (trade draft price and work-order total now follow the market currency). A guard test fails if a fixed two-decimal assumption returns in `admin/`.
- Migration 0028 (suggested-price rounding by minor units) is committed but NOT applied anywhere; rollback provided.
- Admin shows a plain sentence for every error code instead of a raw code (found by the new audit).
- New tests: parallel refunds and capture recording, role escalation, stale second factor and tampered cookies, CSV abuse and malformed files, trade write rate limit, upload byte checks and limits, and a browser audit of all 27 admin screens at desktop, tablet and phone width (forms submitted empty, search, destructive confirmations). Local results at ed8e9e6: unit 19, database/API 99, browser E2E (admin, audit, shop, business) pass, OpenAPI current, secret scan clean.
- Local tests do not prove staging behaviour. The evidence classification, the storefront integration matrix and the owner checklist are kept in the private Project docs.
- Known small items: five or six small tap targets and one unlabeled field remain in the admin (not yet itemised); two-decimal assumptions in admin text inputs are removed but only GBP is enabled.

## 14 Dec 2026: catalogue discovery, saved carts, attribution, catalogue administration (commits a65581b, d4697e3)
- Migration 0028 and migration 0029 are applied to the isolated staging database and verified there (project identity, HEAD, dependencies, rollback reviewed first). Migration 0030 (category and collection search text, collection descriptions, steel certificate register, staff catalogue tools) is committed with a rollback file and is NOT applied anywhere yet.
- Public discovery routes (GET only): `storefront/search`, `storefront/facets`, `storefront/compare`, `storefront/product`. Only published products with their approved country price are returned; draft and unpublished products never appear. Sizes come only from each product's own listing wording; steel is "verified" only while a certificate record exists; handedness and handle type appear only when staff mark them verified with a written source. No cost, margin or wholesale field is in any public payload. An explicit `?country=` allows a 30-second shared cache; otherwise answers are private and not cached.
- Saved carts: `public/cart/save|recover|delete`. The cart is held against a secret link that expires after 30 days; unknown and expired links look the same. An email is kept only if reminders are asked for (double opt-in); automated reminders remain disabled.
- Order attribution: checkout accepts a whitelisted `attribution` object (first touch wins; click ids are never stored); promotion codes and partner referral links map to campaigns.
- Four internal cost and discount helper functions are no longer executable by browser roles.
- Admin: new Catalogue screen (categories and subcategories, collections, steel certificate register, product assignment); product editor has picture ordering with descriptions and handedness / handle type with a verification source. The six small tap targets and the one unlabeled field found by the audit are fixed (audit: 28 screens at three widths, 0 small targets, 0 unlabeled fields).
- Expired session tokens are refused before any database call for admin, trade and account routes; the database still verifies the signature.
- Local tests: typecheck clean, unit 19, database and API suite 109, browser E2E (admin, audit, shop, business) pass, OpenAPI up to date, secret scan clean. Staging checks of 0029 were run as self-rolling-back database tests and public API calls; real-order attribution and the paid-order lifecycle are still unverified (owner sandbox payment needed).
- Preview 04 is unchanged. The plan for connecting it to these routes is kept in the private Project docs.

## 14 Dec 2026 (later): Preview 04 connected to the catalogue, customer pages, bag and consent-aware attribution

Commits on `luxury-redesign-preview` (main untouched, de8f684802): e72de90 catalogue adapter, b7cf407 states and visual test, 3e80146 admin session refresh, 2869e0a site pages, adaba2f search wording, ce239fa comparison fix, 99aa327 draft-wording banner, 24c93ec category/collection pages, 46f58b2 bag and attribution, 1623171 saved-bag path fix and API contract check.

Staging state: migrations 0029 and 0030 are applied. Twelve existing products are published on staging for frontend work; no prices are approved, so every product shows "Price on enquiry" and cannot be added to the bag. Staging stays noindex; marketing reminders stay disabled.

What was built:
- `store/catalogue-adapter.js`: Preview 04 reads published products from `storefront/search`; no static fallback. Loading, empty and unavailable states. Comparison uses `storefront/compare` and now labels columns from the order the API returns.
- `backend/src/api/auth.js` and `admin/admin.js`: admin session refresh with an HttpOnly `__Host-` cookie (2 h idle, 8 h absolute); refresh never raises the MFA level and sensitive actions still need fresh MFA. Test in `backend/test/db/api.test.mjs`. To be verified on real staging at the next owner sign-in.
- `preview/` (generated by `python3 preview/build.py`, 29 pages, all `noindex`): shop with live search, filters, sort and pagination; category and collection pages; product pages with gallery, zoom, related products and breadcrumbs; bag; account (sign-in, register, reset, overview, orders, addresses, returns and warranty, preferences); contact and enquiry forms; wholesale, academy, students, private label, craftsmanship, ambassador, guides, FAQs, shipping and returns.
- Policy pages (about, shipping, returns, FAQ, wholesale) reuse the current website wording behind a visible "Draft wording for owner review" notice. They are not final policy; decisions are tracked outside this repository.
- `preview/bag`: prices and availability come from the server; lines without a confirmed price block checkout; "Save my bag" uses `public/cart/save` (items and quantities only), recovery link `?recover=<token>`, deletion through `public/cart/delete`. Checkout still goes to the existing `/cart` staging checkout.
- `store/attr.js`: campaign tags, referral code, landing page and referring host are stored (first touch, 30 days) only after the visitor accepts; declining stores nothing. `store/store.js` sends attribution and referral with the order only with consent. Loaded by `functions/_lib/guard.js` on preview checkout pages.

Tests run (local, with a fixture API): `backend/test/visual/preview-pages.visual.mjs` (pages x 3 widths, filters, compare alignment, categories, related products, bag, saved-bag recovery and deletion, consent behaviour, API contract check against `docs/openapi.yaml`), `backend/test/visual/preview04.visual.mjs` (Preview 04 against the approved baseline), shop and admin browser tests, `npm test` (110 passed), typecheck, secret scan.

Deployed checks (real staging API, owner's Chrome at the browser's own 1366 px width): 50 internal URLs return 200; shop filters, search, comparison, category pages, product pages with related products and breadcrumbs; saved bag saved, recovered and deleted against real staging. Narrower deployed viewports could not be captured because the sandbox cannot reach the preview host and the browser window cannot be resized; narrow-width results are local only.

Known gaps: bag-to-checkout still uses the older `/cart` page; trade account and OEM configurator journeys still link to the portal test pages; accessibility audit of the new pages is pending; collections are empty until created in the admin; authenticated Catalogue administration tests wait for the owner's MFA sign-in.

## 16 Dec 2026: sandbox payment and refund verified; controlled restock and product SEO prepared (NOT applied)

Sandbox test order SB-100005 (labelled test item, staging only). Checked read-only against the staging database and the staging admin:
- Capture 12.34 GBP recorded once; two owner-run refunds (5.00 and 7.34 GBP) recorded and completed; net zero; order status refunded; audit events present; no reconciliation mismatch.
- Two genuine PAYMENT.CAPTURE.REFUNDED webhooks were delivered by PayPal, accepted by the signature check and stored as duplicates (the admin refund path had already recorded the reversal). Forged posts are rejected with bad_signature.
- No PAYMENT.CAPTURE.COMPLETED webhook row exists (the capture was recorded by the return flow). Still classed as pending: genuine capture-webhook delivery, live over-refund refusal, customer order view, shipment happy path, bag clearance, attribution and commission.
- Stock: sale deducted once; the abandoned reservation expired by itself; refunds do not restock. A shipment on the refunded order is refused (order_not_paid). The test item was returned to draft.
- Profit report groups are all, month, quarter and year. "day" is deliberately not supported (409 invalid_value).
- Setup screen now shows RESEND_API_KEY and NOTIFY_FROM as separate yes/no flags (both currently missing on Preview; notification mode stays sink).

Prepared on the branch, awaiting separate approval to apply to staging:
- 0032 controlled restock (backend/supabase/migrations/0032_controlled_restock.sql, rollback in backend/supabase/rollback): refunds never restock; cancellation before dispatch and inspected saleable returns can restore stock once, up to the quantity sold; damaged returns never enter saleable stock; owner or admin with a fresh second factor, written reason, audit. Admin API actions stock.restock and stock.restocklist. Tests: backend/test/db/restock.test.mjs.
- 0033 product SEO title and description (migration plus rollback, tests in backend/test/db/product-seo.test.mjs). The admin product form has two new fields; they are ignored until the migration is applied. The preview product page uses the SEO title when present.
- backend/seo/merchant-id-map.json: existing feed ids to preserve for the 36 razor products (plan only; the live feed is untouched).

Migrations applied to staging so far: 0021 to 0031. 0032 and 0033 are not applied. main, production and the live site are untouched.

Deployed five-viewport regression after the 16 Dec commits (desktop 1440, tablet 834, mobile 390, small 360, plus the interaction suite) against the staging preview: 48 pass, 0 fail, no axe violations. Checks not in the automated suite and still manual: reading-column width on phones, screen-reader pass, real-user performance.

## 16 Dec (afternoon): migrations 0032 and 0033 applied to staging and verified

- Staging only. `main` and production untouched. No payment, refund or shipment was made.
- 0032 (controlled restock): applied and tested through the admin API with fresh second-factor sign-in, using isolated test fixtures on the test item only. Refusals verified: unpaid order, dispatched order, line from another order, return without a case, case of another order, damaged cancellation, quantity above sold, short reason, generic stock adjustment with reason "return", no sign-in. Successes verified: cancellation restore, inspected saleable return, damaged return (recorded, no stock). Duplicate restoration refused. The register is append-only and audited. Refunds never restore stock. The test stock balance was restored through an audited correction; every ledger entry is kept.
- API fix found in testing: restock refusal codes now reach the admin as readable messages (commit 8008926).
- Admin order page has a controlled "Restore stock" panel for owner and admin on paid or refunded orders (commit f7b3ec2). The generic stock screen no longer offers "return".
- 0033 (product SEO): applied after a targeted backup of the affected objects. All product rows were unchanged except the two new empty fields. Save, length limits, reset and audit verified on the test product. The admin product form now shows character counters, a search-result preview and a clear button; the product page falls back to the product name and the start of the description when the fields are empty (commit 54eca71). Staging stays noindex; production SEO is not enabled.
- Backups: the staging plan has no automatic backups, and no paid upgrade is planned. An encrypted external backup of staging with a verified restore was completed on 13 December (set sb-staging-20261213T013232Z). It predates migrations 0032 and 0033, so it is not a backup of the current state. Before 0033 a targeted copy of the affected products and functions was kept inside the database. A fresh external encrypted backup will be taken before production approval.
- Local checks: 26 unit tests and 118 database tests pass; typecheck, OpenAPI check and secret scan are clean.

## 16 Dec (evening): test orders excluded from business reports (migration 0034 prepared, NOT applied)

- Prepared and tested locally: an `is_test` flag on orders, set automatically when an order contains a test instrument (SKU starting SB-ZZ-), permanent once set, backfilled for existing test orders. Test orders still work end to end, but the database itself leaves them out of revenue, profit, analytics (sales, best sellers, stock analytics), customer segments, campaign, discount and retention reports, partner balances and payouts, reconciliation and operational alerts. No manual filtering is relied on.
- Reporting functions are regenerated inside the migration from their current definitions and the migration fails loudly if any function does not change. A tested rollback restores them.
- Needs separate owner approval before it is applied to staging.

## 16 Dec (night): local tools and drafts added (staging untouched)

- `backend/tools/merchant-feed.mjs`: local Merchant feed generator and read-only comparison. It keeps the existing ids (including the 36 razor ids through `seo/merchant-id-map.json`), keeps live titles, descriptions, links and images, and never invents a listing for a variant that has none. Run on the current feed file: no differences and no problems. The live feed and Merchant Centre account are not touched.
- `backend/catalogue/import-enquiry-only.csv`: SB-TX-001 enquiry-only draft (original code, page text and four photographs, no price, steel grade or stock; variant code to be confirmed). Not imported anywhere; not eligible for the feed.
- Local checks: 33 unit and 126 database tests pass, secret scan clean.
- Still not applied to staging: migration 0034. Still untested on staging: a restricted staff account and a stale-MFA session (covered by local database tests).

## 16 Dec (night): migration 0034 applied to staging; admin session hardening

- Migration 0034 applied to staging with owner approval. Before: identity checked, SQL hash matched the repo file, a targeted in-database copy of the 11 reporting functions and the orders table was taken. After: all 9 staging orders are marked as test orders and are absent from the real-business views; order rows, payment records and audit history are unchanged; ordinary staff accounts have no right to change the test flag. Staging has no genuine orders, so the genuine-order behaviour is proven only by the local database tests. Live admin report output is not yet checked (needs an admin sign-in).
- Admin session (commit b862c9dd27): temporary network or server faults and tab races no longer end the session; warning before the sign-in ends; re-sign-in window keeps unsaved work; unsaved-change guard. Local tests pass; not yet tested on the deployed panel.
- Not done yet: applying the ten approved product titles and the SB-TX-001 draft (needs the audited admin workflow, i.e. an admin sign-in), Cloudflare challenge investigation, performance measurements, Resend/PayPal dashboard checks, backups, restricted-staff accounts.

## 17 Dec 2026 (staging work, no production changes)
- Admin session: deployed checks of network interruption, expired-session re-sign-in (reads retried, writes never replayed), expiry warning banner, parallel refresh. Fixes in commits b862c9dd27, 99afd7b646.
- audit.e2e timeout fixed (a5ec9f5ac1): the page waited for network-idle while an unauthenticated refresh call stayed pending. All four e2e suites pass.
- Migration 0034 live reports verified on staging. Migration 0035 is prepared and tested locally (b7530d3f08) and is NOT applied.
- Ten approved product titles applied on staging. SB-TX-001 imported as an enquiry-only draft (no price, stock or steel grade, 4 photos, not in feeds).
- Turnstile: the managed widget took about 27 s in an automated browser; this is not a representative human measurement. No security setting was changed.
- Migration 0035 applied to staging (owner-approved 17 Dec). SQL hash f4283f5b4e45 matched the repo; function-definition backup taken first. Verified: RLS and no grants on test_contacts, owner-only setter, test reconciliation view (9 test orders, net 0), two new alerts at 0, five owner test contacts marked so segments show 0 test contacts. Orders (9), payments (3) preserved. Not yet proven live: restricted-staff denial and a mixed genuine/test customer (no such data on staging; covered by local tests).

## 17 Dec 2026, performance
- Deployed admin API baseline (staging, 3 runs each): most actions 220 to 330 ms; the overview action 1340 to 2390 ms. The database itself takes about 6 ms, so the cost is row security checked row by row over about 3,200 draft prices. Reproduced locally (about 450 ms) and fixed in a scratch database (about 4.5 ms) by running the overview with definer rights after its staff check.
- Migration 0036 (admin_overview definer) is prepared with rollback and a DB test (3 tests). NOT applied; needs owner approval.
- Public pages: home 76 ms, config 79 ms, admin shell 62 ms, admin.js 365 ms (50 KB, Brotli).
- Stock figures (staging): 72 units reported = 68 genuine + 4 test units (SB-ZZ-TEST-A-1). No quantity was changed. Migration 0037 (prepared, tested, NOT applied) makes the overview report genuine units alone and test units on a separate line; analytics stock already excludes test SKUs.
- Migration 0036 approval received (conditional); not yet applied because the Supabase dashboard session expired and needs the owner to sign in. Pre-apply timing taken: overview median 1514 ms, slowest 2765 ms over 9 runs.

## 17 Dec 2026, migrations 0036 and 0037 applied to staging (owner-approved)
- 0036 (SQL hash beea55882fc7, 342 bytes): admin_overview now runs with definer rights after its staff and MFA check. Backup of the old definition: schema backup_pre0036. Security checked on staging: anon blocked (42501), a signed-in non-staff user blocked, owner without second factor blocked, owner with second factor allowed; unauthenticated API call 401; execute right held only by authenticated; search_path stays empty. Timing over 9 deployed calls: median 1514 to 230 ms, slowest 2765 to 853 ms; figures identical.
- 0037 (hash 9633bf3690d0, 1055 bytes): overview reports genuine units 68 and sandbox test units 4 separately. Backup: backup_pre0037 (function definition and a stock snapshot). Stock rows unchanged (snapshot checksum equal before and after), movements 19, restorations 4, reservations 9, orders 9, payments 3 unchanged. Analytics stock excludes test SKUs.
- Admin overview tile for test units added (admin.js); e2e suites pass.

## 17 Dec 2026, Cloudflare verification and admin audit
- Turnstile (commit ae6756ca6c): found the portal pages waited for the config call and the Cloudflare script before showing content (old timeline on the deployed enquiry page: script finished about 2.0 s, challenge request about 2.5 s more). Now the page shows at once, the site key and script are fetched once, a preconnect is added on portal pages, an old widget is removed when a form is replaced, and a form sent before the token is ready waits up to 10 s for it instead of failing. The server check, token single use and secret handling are unchanged. 5 unit tests added. The challenge itself runs on Cloudflare's side (about 2.1 to 2.5 s in the automated browser); a human-device timing is still to be measured by the owner.
- Admin read sweep on the deployed panel: 45 of 53 read actions answer in a median 233 ms, slowest 746 ms (overview, cold). 8 actions answered 502 because my probe sent no parameters; the gateway now maps a missing or misnamed argument to 400 bad_request (test added).
- Migration 0038 prepared, NOT applied: genuine low-stock email excludes SB-ZZ items, sandbox items get their own low_stock_test alert; rollback and 4 DB tests; notification text added.

## 17 Dec 2026 (afternoon): migration 0038 applied to staging
- 0038 (low-stock alert split) applied to the staging project only, with owner approval. Genuine low-stock email now excludes sandbox SB-ZZ items; sandbox items get a separate "low_stock_test" alert. Notification delivery stays in sink mode.
- Verified on staging: SQL hash ea8c69b826e4 (1767 bytes); function backup schema backup_pre0038; function still SECURITY DEFINER with empty search_path and no anon/authenticated execute; stock rows, quantities and mail queue unchanged; alert behaviour tested inside a rolled-back transaction (genuine alert lists only genuine SKUs, sandbox alert separate, second run adds nothing).
- Rollback file: backend/supabase/rollback/0038_low_stock_test_split.down.sql (tested locally, not run on staging).
- Genuine access-token expiry verified: 401 after real cookie expiry, silent refresh on next navigation, no sign-in prompt.

## 17 Dec 2026: homepage speed on phones, role matrix test
- Commit 1064035: Preview 04 hero video: phones (<800 px), Save-Data and 2G/3G connections load the 1.4 MB file instead of 4.2 MB; other devices unchanged.
- Commit 8e5941d: 900 px copies of the 13 editorial photographs in images/m/ (3.5 MB to 0.9 MB in total) used on screens up to 900 px wide; originals untouched.
- Measured on the deployed preview with a throttled phone profile (1.6 Mbit/s, 150 ms, 4x CPU): homepage transfer 5.5 MB to 2.1 MB, largest paint 10.1 s to 4.7 s. Desktop 1440 px homepage: largest paint about 0.8 s, unchanged design. Still open: shop page on desktop shows largest paint about 3.2 s and layout shift 0.069.
- Commit cdda025: backend/test/db/role-matrix.test.mjs measures all 146 admin functions for owner, catalogue staff and order staff (local database only; staging has no staff accounts yet).

## 17 Dec 2026 (later): migration 0039 prepared, hero film start
- Migration 0039 PREPARED, NOT APPLIED (commit 97a6ca2): admin overview by role. Catalogue staff see only product, published, variant and steel-review counts; order staff see only stock figures; owner/admin see all. Keeps 0036 (definer, empty search path, staff and second-factor check first), no grants changed. Rollback: backend/supabase/rollback/0039_overview_by_role.down.sql. Tests: backend/test/db/overview-roles.test.mjs (4) plus full suite and e2e green.
- Commit 45dd5f7: the hero film starts after the page has loaded; poster shows meanwhile. Verified on the deployed preview: desktop plays the full file, phone plays the small file. Throttled-phone homepage largest paint 10.1 s, then 4.7 s, now 3.4 s (the hero text itself paints at about 0.8 s). Target 2.5 s not yet reached; the remaining delay is the large editorial photographs sharing the slow link.
- Shop page: the storefront catalogue calls take about 1.3 s from the test machine (health check 0.16 s), so the product grid waits for the database round trip. The heading paints at about 0.8 s and layout shift is 0.001 in this run.

## 17 Dec 2026 (afternoon): migration 0039 applied to staging; storefront latency
- Migration 0039 APPLIED to staging only (owner approval 17 Dec 14:27 PKT). SQL hash 73ed43dd791a (1908 bytes); function definition saved in schema backup_pre0039 with a figures baseline. After: still SECURITY DEFINER with empty search_path; execute rights unchanged (authenticated and owner role only, not anon).
- Verified on staging inside a rolled-back test transaction using temporary accounts (none persisted): owner receives all eight figures identical to the baseline (68 genuine, 4 sandbox, 3,206 draft prices, 10 ms); catalogue staff receive only products, variants, published and steel_to_review; order staff receive only units_on_hand and test_units_on_hand; catalogue staff without the second factor and an account with no role are refused (not_authorised). Orders (9), genuine stock (68), sandbox stock (4) and draft prices unchanged. The admin screen already omits tiles whose figure is absent (nothing shows as zero or undefined). Not yet measured: the deployed overview through the signed-in admin (needs the owner's sign-in).
- Commit bb3437d: storefront search, filters, comparison and product lookups run the request limit and the database lookup together, and the generated server secret is remembered for 5 minutes per project. Valid shop API calls went from about 1.1 to 1.7 s to about 0.5 to 1.1 s on the deployed preview. Prices and stock are not cached longer than before (browser cache stays at 30 s as already deployed; checkout recalculates from the database).
- Owner instructions revised (private doc): backup steps reuse the existing Windows setup; staff registration and role workflow verified in code (register at /preview/account, owner grants the role in admin with fresh two-step code, staff sign-in refused until then).

## 17 Dec 2026 (15:00 PKT): 0039 deployed overview, unsaved-form test on the deployed admin
- Deployed overview (signed-in owner, 9 calls each, same minute): overview median 401 ms, slowest 583 ms; control calls products.list median 509 ms and lookups median 875 ms. The overview is the fastest admin call, so no regression from 0039. The deployed owner response has all eight figures (68 genuine, 4 sandbox, 3,206 draft prices).
- Unsaved-form test on the deployed Products page (temporary text only; the browser fetch was stubbed to answer 401 for every API call, so nothing reached the server): after a read hit 401 and the refresh was refused, the "Sign in again" window opened over the page; the typed product code and search text were still in the fields. A change action (Create draft) was attempted once, one products.save request was made, it was not repeated, and one sign-in window stayed open. The page was then reloaded; the real session is intact and no product, price or stock record was touched. Completing the sign-in inside that window (password and code) was not tested; its rule (only reads repeat; changes need a second deliberate press) is in the code and covered by the earlier local tests.

## 17 Dec 2026 (16:00 PKT): accessibility, SEO and order tracking review
- Script-based accessibility audit of the deployed preview (39 pages at 390 px and 1440 px; checks: names on links and buttons, labelled form fields, duplicate ids, one main landmark, one h1, heading order, positive tabindex, skip link, text contrast against flat backgrounds). Result: no heading jumps, no duplicate ids, no positive tabindex, no low-contrast text found on flat backgrounds, skip link and main landmark present everywhere. The only reports were menu links inside closed drop-downs (not exposed to assistive technology while closed) and the hidden spam-trap field (aria-hidden). This is not a full axe or screen-reader audit: the axe library is not available in this environment, so a manual screen-reader pass is still owed.
- SEO tags (local files): every preview page has one title and a unique description; canonical and social tags are intentionally absent on the noindex staging pages (production SEO stays disabled until final approval). Fourteen pages have very short descriptions (under 50 characters); not a defect while the pages are noindex, to be rewritten with the owner when production SEO is approved. preview-04.html has no description.
- Order tracking: signed-in customers see their orders and tracking in the account page; the dispatch email carries carrier and tracking number. Guest checkout orders have an API (checkout/track with order number and token) but no guest page, and the confirmation email carries no tracking link. Not built (new feature); owner decision needed whether guest self-service tracking is required before launch.

## Guest order tracking (17 Dec 2026) – prepared, migration 0040 NOT yet applied to staging
- Page `/preview/track` (noindex, `no-referrer`). Links in the header Support group and footer of every preview page and Preview 04; a "Track this order" button on the payment confirmation.
- Access needs the order number AND a tracking code. The code is either the checkout token or a signed link token that only the server can make (HMAC of the order number with ORDER_TOKEN_SECRET). An order number alone shows nothing. Every failure (bad format, unknown order, wrong code) gives the same 404 `not_found`.
- Email links (customer confirmation and dispatch, sink mode in tests) put the code after the `#`, so it is never sent to a server, analytics or a Referer header. The page reads it once and removes it from the address bar.
- Rate limits: existing per-IP `track` plus new `track-order` per order number (30 per hour). Responses are `no-store`.
- Order status (our records) is shown separately from delivery notes entered by our dispatch team; the page says these are not a live courier feed. Carrier tracking page link only for known carriers.
- The response has no name, email, address, phone, price or payment detail (DB test asserts this).
- Needs migration `0040_guest_order_tracking.sql` (one new function, service role only; rollback file included). Local tests: 57 unit + 151 DB, e2e, visual (three widths), typecheck and secret scan all pass.
- Open: `TRACK_PATH` for production is `/preview/track` until the production address is approved; carrier links are limited to Evri, Royal Mail, Parcelforce and DHL, whose official pages were opened and checked on 17 Dec 2026; DPD, UPS and FedEx could not be verified and show name and number only.

## 17 Dec 2026 (evening): SEO, accessibility, carrier links
- Migration 0040 is owner-approved for staging but NOT yet applied: the owner's Chrome was not connected, so there was no way to reach the staging SQL editor. Apply steps and the deployed tracking tests are still to do.
- Homepage description added; the 14 short descriptions rewritten (British English, no invented claims, no manufacturing origin). New `test/preview-seo.test.mjs` checks one title and a unique 50–170 character description per page, noindex, and no canonical or social tags on staging.
- `tools/seo-pack.mjs` builds canonical, Open Graph, Twitter and breadcrumb data without changing any page. Only the homepage address is settled; every other page waits for an approved live address.
- Keyboard checks (`test/visual/a11y-keyboard.visual.mjs`, 40 pages at 390 and 1440): skip link, focus order and visibility, no trap, names on fields, buttons, links and images, menu button state. Fixes made: `main` and the homepage skip target are focusable so the skip link really moves focus. This is NOT an axe or screen-reader audit; axe-core could not be obtained here.
- Carrier links on the tracking page now only for Evri, Royal Mail, Parcelforce and DHL, after opening each on the carrier's own site. DPD (robots blocked the check), UPS and FedEx (error page) show name and number only.

## Migration 0040 applied to staging (18 Dec 2026)
- Project splendid-beauty-staging (utjykzrxngazwftpqvby). SQL hash 92bdd6bc1c99, 2572 B, checked in the browser against the file before running. Backup schema `backup_pre0040` (old `track_order` definition and baseline counts, RLS on). Baseline before and after: 9 orders (0 paid), 0 shipments, 0 tracking events; no stock or order rows were written.
- Function: security definer, stable, `search_path` empty; anon and authenticated cannot execute, service_role can. Old `track_order` still present.
- Rolled-back test on staging (synthetic shipment on an existing order, nothing kept): right token returns only the 8 expected keys with the carrier, number and delivery note; wrong token, missing token, unknown order and another order's token all return nothing; no personal or money fields; anon and authenticated refused. Afterwards shipments and events were still 0.
- Deployed API: missing, short, wrong, malformed and upper-case tokens all give the same 404 `not_found` with `Cache-Control: no-store`. Rate limit: 14 bad tries, then 429; health unaffected.
- Deployed page `/preview/track` at 1440, 1366, 834, 390 and 360: loads, no sideways scroll, shows the not-found message for a wrong code, removes the code from the address bar, and the code appears in no request address. Only the site's own host is contacted.
- Not tested on the deployed site: a successful lookup and a real email link, because staging has no paid or shipped order and no real order may be created for a test. The same code path is covered by the local API tests (valid checkout token, valid signed link, wrong secret, other order).
- Link tokens are stateless and have no expiry. Revoking them means changing ORDER_TOKEN_SECRET, which also invalidates checkout tokens. Per-order revocation would need another migration.
- The API response does not carry the Referrer-Policy header (the page itself has the no-referrer meta tag).

## 18 Dec 2026: tracking hardening, storefront regression, product page fixes
- Referrer-Policy: `no-referrer` now on every API JSON response (including errors); verified on deployed 404 answers.
- Signed email links now expire: token form `v1.<expiry>.<signature>`, signed over order number and expiry, 180 days from the day each email is made (a dispatch email carries a fresh link). Moving the expiry or using another order's link fails. Expired, forged and wrong links all give the same 404. Checkout tokens are unaffected. Tests: unit (expiry, tampering, other order/secret) and API (expired link refused).
- Per-order revocation is NOT built, because it needs stored state (a migration). Proposal, for separate approval: add `orders.tracking_epoch` (integer, default 0), include it in the link signature, and add a staff action that increases it for one order (audited). That cancels every earlier link for that order only; checkout tokens and other orders are untouched. Until then the only revocation is rotating ORDER_TOKEN_SECRET, which also invalidates checkout tokens.
- Carrier links: only Evri, Royal Mail, Parcelforce, DHL (opened on the carriers' own sites). DPD, UPS, FedEx are unverified, so name and number only.
- PENDING until a safe, authorised method exists: a successful deployed lookup with a real token and a real confirmation/dispatch email link. Staging has no paid or shipped order, and none may be created for testing.
- Deployed five-width regression (1440, 1366, 834, 390, 360): 210 page loads, 48 interaction checks all pass. Remaining reported items are the sandbox blocking Turnstile and the expected 401 on the signed-out account page.
- Product page fixes: the "More in" tiles had a stray dark strip (inherited list padding), the empty grid columns showed as dark cells, and on phones each tile filled the screen. Now tiles collapse cleanly and show two per row on phones. The delivery-country selector under the product now has a caption.

## 18 Dec 2026 (later): homepage height differences explained, footer fix, migration 0041 prepared (NOT applied)

**Homepage height differences (14 against the 22944fc baseline).** Cause established by measuring rendered pages with and without the 44px touch-target rules and by diffing the section text:
- Footer, trade, and part of discover/steel: the deliberate 44px touch-target rules (commit 8f6c637). With those rules removed, footer and trade heights equal the baseline at 1440, 834 and 390.
- Professionals: the unapproved "31 years" and "UK / Global" claims were removed on purpose (3118b61), so the section is shorter (about 43 px desktop, 130 px tablet, 370 px phone).
- Footer also gained the "Track your order" link. Remaining small differences in discover and steel come from reserved image heights and lazy loading (ca97b66, 76ab67f, 5ebdc9c). The earlier guess that missing images caused them was wrong.
- **Genuine defect found and fixed:** from 901 px wide, an old rule made the footer links inline, so they ran together ("CollectionsTrade partnerships"). Fixed in preview-04.html (links stay stacked; touch-target padding only on small screens). Desktop footer height is now 315 px, equal to the baseline. The preview04.visual test still lists these intended differences; it is a comparison aid, not a pass/fail gate.

**Migration 0041 (per-order tracking-link revocation). Prepared and tested locally only; not applied to staging or production.**
- `orders.tracking_epoch integer not null default 0`; `public.order_tracking_epoch(text)` (server role only); `public.admin_revoke_tracking_links(uuid, text)` (owner, admin or staff_orders with MFA; written reason of 5+ characters; fresh second factor within 15 minutes; audited in audit_events as `tracking_links_revoked`). API action `orders.revoketracking` is in the sensitive set; admin order page has a "Tracking links" card.
- Tokens: new emails carry `v2.<expiry>.<counter>.<signature>`; the counter is inside the signature. Existing `v1` links keep working while the counter is 0 and stop at the first revocation. Before the migration is applied, the API treats a missing function as counter 0 and emails keep `v1` links, so the code is safe to deploy first. Any other database fault fails closed.
- Unaffected: checkout tokens (a separate proof), other orders' links. Expired, revoked, forged and wrong links all return the same 404.
- **Remaining limitation:** the checkout token (SHA-256 stored in access_token_hash) is not revoked by this counter. Ending it would need a separate mechanism (for example replacing the stored hash), which would also break the customer's confirmation page link; not built. Global revoke of everything is rotating ORDER_TOKEN_SECRET.
- Rollback: `rollback/0041_tracking_link_revocation.down.sql` (warning in the file: revoked v1 links become valid again until expiry). Backup requirement before applying: fresh encrypted backup and a `backup_pre0041` schema with the current function definitions and the order count baseline.
- Local tests: unit 62 pass; database 155 pass (adds revocation flow, upgrade from a pre-0041 database, rollback, grants, role matrix now 147 functions: owner 145, catalogue 26, orders 48); e2e admin/audit/shop/business passed; typecheck clean; secret scan clean; preview pages visual test passed. Deployed and staging verification of 0041: NOT done (needs approval).

## 18 Dec 2026 (later still): migration 0041 hardened, 0024 rollback, footer verified on the deployed preview

**0041 hardening (local only; staging application remains NOT APPROVED).**
- Fallback to the old behaviour now happens only when the database answer names `order_tracking_epoch` as the missing function (the gateway records the missing function's name). Every other error, including a generic 400, a 502 or a timeout, fails closed in the tracking API and stops the email being built (the notification is retried later). Regression tests cover each case.
- New server-only function `track_order_by_link(number, counter)` compares the counter and reads the order in one database snapshot, so a revocation that lands between the signature check and the lookup still wins.
- The counter is bounded 0 to 999,999,999 (the most a link can carry); the staff action refuses past that with `revocation_limit`, row-locks the order, and rejects a second simultaneous change.
- The admin "Tracking links" card shows "not available yet" until the migration is installed (the order record has no counter before then) and shows how many times the order was revoked afterwards.
- Rollback is now two steps. Step 1 only removes the staff action; the counter and checks stay, so revoked links stay revoked. Step 2 (full removal) is skipped with a notice if any order has been revoked, unless `set sb.allow_unrevoke = 'yes'` is given on purpose. Tested.
- **Checkout token and secret rotation (verified, corrects an earlier note):** rotating `ORDER_TOKEN_SECRET` ends every signed email link but does NOT end checkout tokens already issued, because the database keeps only the token's SHA-256 and compares that. Tested through the API. A checkout token therefore cannot be revoked by any current mechanism; only a new stored hash (a future migration) would do it, and that would also break the customer's confirmation-page link. A retried checkout with the same idempotency key returns a newly computed token that no longer matches an order created before a rotation. Documented limitation, not built.
- Tests: unit 64 pass, database 156 pass, plus the 0041 upgrade/rollback/limit cases.

**Migration 0024 recovery assessment.** The existing backup-only recovery was not sufficient on its own. 0024 widens a constraint and replaces the profit report, and 0034 replaces the same report again, so a rollback has to run in reverse order. `rollback/0024_finance_reporting.down.sql` now exists: it refuses while 0034 is installed and refuses if any expense uses a category added by 0024; it restores the 0021 constraint and report and changes no data. Tested on a database holding 0001 to 0024 (refusal, restore, data kept, 0024 re-applied cleanly). Not run on staging.

**Footer on the deployed preview (five widths).** After the push, footer links on `/preview-04` and `/preview/shop` at 1440, 1366, 834, 390 and 360: no two links on the same row in a column, no sideways scroll, text 12 px or larger, touch targets at least 44 px high under 900 px wide (about 21 px high with wide spacing on desktop), visible focus ring on keyboard focus (2 px and 3 px outline).

**Homepage refinement.** Availability text on product cards raised from 10 px to 12 px. Product images on pale card backgrounds and the collection band were left as approved.

**Apple Pay and Google Pay review (no change made).** The live site gets wallets from the PayPal script components. The new checkout uses PayPal's hosted approval page after a server-priced order, so it embeds no PayPal script and shows no wallet buttons itself; whether wallets appear depends on PayPal's hosted page. Adding in-page wallet buttons would need the PayPal script and frames allowed in the preview's content-security policy and a sandbox test, both security-sensitive and dependent on PayPal Developer access, so this stays deferred. The live functionality is untouched.

**Deployed regression, targeted run (18 Dec, after commit 1acdfed).** `deployed.visual.mjs` gained `ONLY` (page list) and `SIZE` (one width) filters so the five widths can run side by side; a full 42-page by 5-width run takes over 90 minutes in this sandbox because the Turnstile host is unreachable. Run: 14 pages (homepage, shop, product, category, bag, checkout, track, account, wholesale, private label, academy, distributors) at 1440, 1366, 834, 390 and 360 = 70 page loads, 48 interaction checks, no failures, no sideways scroll or layout findings. Only reported items: sandbox network refusals on the academy and distributors pages (external script host blocked here) and the expected 401 on the signed-out account page. The full 210-load run was not repeated.

## 18 Dec 2026 (storefront batch): product page, business journeys, faster deployed test

**Product page (rendered at 1440 and 390 before and after).** Before: title, sub-brand, badge and price crowded together; an unpriced instrument showed a greyed-out "Add to bag"; related tiles stopped about 270 px short of the right edge. After: calmer spacing under the title; an instrument that cannot be bought online yet leads with a gold "Ask about this instrument" button (general enquiry with the product code), with Compare and Trade enquiry beside it, and "Add to bag" appears only when the selected option can really be bought; related tiles fill the width in four columns from 901 px. Customer-facing behaviour for priced products is unchanged (the add button returns automatically when a price is approved). Files: `preview/app.js`, `preview/pages.css`.

**Business journeys.** The wholesale page had its only calls to action at the very bottom, about 3000 px down. Seven pages (wholesale, distributors, private label, academy, students, trade, ambassador) now start with an action row (Apply for a trade account, Request a quotation, Send a business enquiry; omitted on trade, and on private label which already has its own) and a route list to the other business pages, with the current page marked. It is a `div role="navigation"` because the shared stylesheet hides every `nav` element on phones (found on the deployed phone render and fixed). No commercial terms or claims were added. **Note:** `preview/build.py` still contains the older page templates; regenerating pages from it would remove these blocks, so edit the committed pages or port the change into the script first.

**Deployed test speed.** `deployed.visual.mjs` now refuses Cloudflare challenge requests immediately (set `TURNSTILE=live` to let them through) instead of waiting about 30 s per page for the proxy to refuse them. The page gets no token, so no form can pass and no human verification is claimed; application security is not touched. A 3-page run takes 25 s. With `ONLY` and `SIZE`, the five widths run side by side.

**Verification.** Local: preview pages test passed; keyboard check passed (40 pages at two widths). Deployed targeted run after the push: product plus seven business pages at 1440, 1366, 834, 390 and 360 = 45 page loads, 48 interaction checks, no failures or layout findings.

**Not done in this batch:** mobile LCP work beyond the recorded 3.4 s; the remaining journeys (bag, checkout, account, tracking, support, collections, search); backend acceptance review; axe (not installable here); screen-reader testing.

## 2026-12-18 — Generator source of truth, bag wording, mobile LCP

- `preview/build.py` plus `preview/page-meta.json` are again the source of truth for the 40 `preview/*.html` pages and `preview.css`. Commit 415f9ff. Regenerating in a clean copy reproduces every committed page byte for byte; `backend/test/preview-generator.test.mjs` fails if a regeneration would remove tracking links, `main tabindex`, business route blocks or reviewed descriptions. Make page-structure changes in the generator, not in the generated HTML.
- Bag and checkout (commit 580b316): empty states now offer Browse instruments, Ask about an instrument and (bag) Wholesale and trade. Page lead text no longer says "come from the server".
- Mobile LCP (throttled 1.6 Mbit/s, 150 ms, 4x CPU, 3 runs on the deployed preview home page): before 3.40 / 3.72 / 4.06 s; after commit 7b47f72 2.46 / 2.67 / 2.98 s. LCP element is the approved collection photograph (`/images/m/collection.webp`). Bottleneck was bandwidth contention: first-screen placeholder photos loaded 1200 px JPEGs (about 90 KB and 150 KB) while the approved photograph waited. Fix: responsive `srcset` for SB-SC-033 (600 px WebP of the same photograph) and a 600 px WebP derivative of SB-DS-013-4 as placeholder. Original files and photographs are untouched. Target 2.5 s is not yet met on every run.
- Not done yet: remaining retail journey refinements (checkout with items, accounts, order confirmation), consolidated unit and database test count, full five-viewport regression, axe and screen-reader testing (axe not installable here; no screen reader available).

## 2026-12-18 (later) — Consolidated test counts, admin gaps, positive-state fixtures

Test evidence at commit 58dec3e (local, disposable PostgreSQL; none of this is staging or deployed evidence):
- Unit tests (`node --test backend/test/*.test.mjs`): 67 pass, 0 fail. Includes the page-generator regression (3), SEO (4), tracking links, gateway errors, guard, allow-list.
- Database and API tests (`bash backend/test/db.sh`): 159 pass, 0 fail, including security, role matrix, audit-all, concurrency, guest tracking, finance, returns, rollback of 0024.
- Browser end-to-end (admin, audit, shop, business): all four PASSED; admin screens at desktop, tablet and phone: 28 screens each, 0 layout problems, 0 small tap targets, 0 unlabeled fields.
- Fixture-based storefront regression (`ALLSIZES=1 node backend/test/visual/preview-pages.visual.mjs`): PASSED at 1440, 1366, 834, 390 and 360, including bag with items, checkout, payment-ready state, confirmation and guest tracking.
- Keyboard accessibility check: PASSED, 40 pages at two widths. Typecheck clean. Secret scan clean (1371 files). OpenAPI was stale and has been regenerated; `--check` now passes.
- `preview04.visual.mjs` is a comparison report against the approved design (13 differences, previously explained), not a pass/fail test.
- Not run in this checkpoint: deployed five-viewport regression (next release checkpoint), axe (not installable here), screen reader (not available). Accessibility is not declared accepted.

Changes: admin order page gained a Refund requests card (owner; close a stuck request with a written note) and the Returns screen gained the voluntary return period setting (owner edits, staff view; stays unset until the owner decides). Both existed only as API actions. Checkout confirmation now clears the header bag count and spaces its buttons (commit e9e4bad). Mobile LCP on the home page, nine runs under the established throttled profile: median 2.52 s, range 2.47 to 2.94 s (was 3.4 to 4.06 s before the 7b47f72 change).

## 2026-12-18 (evening) — Admin completion, account fixes, release-checkpoint regression

Commits: b736916 (admin screens, migration 0042 prepared), e0a1bb7 (account page fixes, signed-in fixtures).

- Admin: stock screen now has per-SKU low-stock level and Confirm zero (a counted zero is shown as "(counted)"; a variant with no stock row shows "Not counted yet... unknown, not zero"); the order specification can be edited on open wholesale and private-label orders; a customer can be assigned to or removed from an approved partner (admin and owner). Role checks, validation, audit and fresh sign-in rules are unchanged because the screens call the existing functions. The legacy "fulfil" action is NOT given a screen: the shipment workflow already records shipments, items and tracking, and `admin_mark_fulfilled` is only a whole-order shortcut into the same tables.
- Migration 0042 (prepared locally, NOT applied to staging, NOT approved): `admin_list_stock` also returns `counted` and `low_stock_at`. Read-only, rollback provided. Until it is applied the screens still work: the "not counted" notice and the current level simply do not appear. Test: `stock-counted.test.mjs` (4).
- Refund-requests card tested with populated fixtures (unfinished request closable, completed not, 5-character note refused, confirmation, audit trail). Fixture only; no refund was made anywhere.
- Account page: order history is a stacked list on phones (it scrolled sideways before), account tabs come before the content on phones (a global navigation rule had moved them to the bottom) and are no longer sticky. The signed-in dashboard (five tabs, filled and empty) is now in the regression at all five widths.
- Test counts (local): unit 67, database and API 163 (includes 0042), four browser end-to-end suites pass, fixture storefront regression passes at 1440, 1366, 834, 390 and 360, keyboard check 40 pages at two widths, typecheck clean, OpenAPI current, secret scan clean (1371 files).
- Deployed regression (preview, commit e0a1bb7, 18 Dec 18:50 PKT): five widths, 42 pages each, 210 page loads, 47 interaction checks passed, 0 failures. Reported items (18 per width) are all sandbox effects: Turnstile script blocked by this sandbox (7 form pages) and the expected 401 on the signed-out account page. axe: not available here. Deployed files were compared with the repository by hash and match.
- Evidence reconciliation: the 17 Dec run (commit ba3f9c5) loaded 41 pages per width = 205 loads with 47 checks; the 18 Dec 03:58 run (commit fe03248) and today's run load 42 pages per width = 210 loads. The page set grew by one page between the two. Earlier notes quoted 48 checks for 210 loads; today's logs count 47 and the 48 could not be reproduced, so 47 is the figure to rely on.
- Not verified: axe, screen reader, real-device Turnstile, contrast (reviewed by design tokens only, no automated measurement), anything needing a paid sandbox order (procedure prepared in the private Project).

## Freeze checkpoint (19 December 2026)

Independent development is frozen at code commit c6624ae. The final independent quality audit of the deployed preview (40 pages, two widths, 68 internal links) found no defects; seven form pages show one intentionally hidden spam-trap input. axe-core and screen-reader testing remain outstanding, so accessibility is not accepted. Full status classes and pending tasks are in section 19 of `SPLENDID-BEAUTY-COMPLETE-DEVELOPMENT-HISTORY-AND-MASTER-HANDOVER.md`.
