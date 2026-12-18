# Splendid Beauty — Complete Development History and Master Handover

Prepared 18 December 2026 for review by the project's senior technical supervisor and for any new AI development session.
Repository: `ameeralicareer-cpu/splendidbeauty-website` (public). Working branch: `luxury-redesign-preview`.
Status as of 18 December 2026 (later update): see section 18, which is the latest state and supersedes any earlier line in this file that it contradicts. Code commits since the first issue of this file: `c16f04b` (footer fix, migration 0041 prepared), `99f8d4b` (0041 hardening), `1acdfed` (0024 rollback, footer text size). A file cannot contain its own commit hash, so the commit that last edited it is reported separately.
`main`: `de8f684802f68b5c06d498c2dee7ae25aaaf87ca` (8 Dec 2026), unchanged by any work in this document. The live website is unchanged.

## How to read this document

- **Evidence rule.** Every status uses the classes in section 12. "Verified" always names where: local, staging, or deployed preview. Nothing is called operational unless it was exercised on the deployed preview or real staging.
- **Public repository rule.** This file lives in a public repository. By the owner's standing instruction it contains no credentials, no customer data, no cost, margin, wholesale or commercial-term figures, no statement of manufacturing origin and no exploit-level security detail. Those live in the private Project documents (named in section 16). Where a requested topic is held privately, this file says so rather than inventing content.
- **Record gaps.** This file was assembled from the repository (327 commits across both branches, 40 migrations, tests, the existing handover `PREVIEW-04-HANDOVER.md` of 574 lines), the private Project documents and the working sessions of 14–18 December. Records that do not exist are listed in section 17. Nothing was reconstructed from memory.
- **Where records conflict**, the latest verified state wins and the conflict is named (section 17).

---

## 1. Complete chronological development history

### 1.1 Original website (main branch, 28 Oct – 8 Dec 2026)

The live site is a static HTML site on Cloudflare Pages (no framework, no build step) with Pages Functions for PayPal. `main` holds 147 commits.

Original condition and technical architecture: hand-written HTML pages per product (95 pages under `products/`), category pages (`barber-scissors.html`, `sets-kits.html`, `razors.html`, `tweezers.html`), guides, policy pages, `cart.js` and `paypal-checkout.js` for the browser, `functions/api/*` for PayPal order creation, capture, webhook and wallet readiness, `google-merchant.xml`, `sitemap.xml`, `robots.txt`, a cookie-consent script with Google consent mode, and a consent-gated Meta Pixel.

Phases on main, taken from the commit history:

| Dates | Work |
|---|---|
| 28–30 Oct | Site built from uploads: Barber Scissors (34 pages), Razors (36), Sets and Kits (12 then 12 more), homepage, company pages, policies on separate pages, reviews block, favicon, newsletter form, sitemap/robots/canonical, Search Console and Bing verification, 404 page, Organization schema |
| 31 Oct – 3 Nov | Google Analytics (GA4), image and hero-video compression (8.3 MB to 2.1 MB), cookie-consent banner, consent-gated Meta Pixel and WhatsApp click events, steel options added to product pages |
| 10–14 Nov | SEO phases 1 and 2: keyword titles and descriptions on all 95 product pages, UK intro, five buying and care guides, left-handed guide, FAQ page, image sitemap entries; the owner's retail price and steel decisions were applied to product pages |
| 15 Nov | PayPal and card checkout on product pages, shopping cart, Google Merchant Centre feed, stock states and back-in-stock form |
| 18–24 Nov | Returns wording, Apple Pay and Google Pay through PayPal (behind a switch), SEO landing pages, shipping and return-policy structured data |
| 28 Nov – 1 Dec | Ambassador promo code recorded on orders, Apple Pay domain file, PayPal webhook alerts (Telegram, then Resend email), buyer confirmation emails, shared UX stylesheet, wallet-order fixes |
| 8 Dec | Meta domain verification tag (last commit on main) |

### 1.2 Luxury redesign preview branch (30 Nov 2026 onward)

`luxury-redesign-preview` diverges from main at `de8f684802` and carries 180 commits not on main.

- **30 Nov – 1 Dec — design phase.** First luxury homepage preview, shared luxury styling across internal templates, then repeated "Preview 04" refinements (refinements 06–13: compact silver hero, muted autoplay videos, OEM video framing, collection imagery proportions, original logo). Private Label and OEM page developed and reviewed. See section 2 for the Preview 01–04 question.
- **9 Dec — backend milestones A, B, C.** `main` merged into the branch; real side effects blocked on preview hosts; migrations 0001–0011; catalogue import dry run; admin dashboard; storefront, checkout and PayPal sandbox APIs; business modules (CRM, wholesale, quotations, partners, warranty, reports, marketing); photo upload; request limits; server secrets generated in the database.
- **10 Dec** — tax rules (no built-in rates), Cloudflare Turnstile, trade session refresh, PNG quotation pictures (0014).
- **11 Dec — first real staging verification.** Supabase staging project created (free plan, London); migrations applied; catalogue imported (94 products, 135 variants, 376 photograph records, draft prices only); admin and module checks run through the deployed preview with 2FA. Pricing controls (0017), delivery basis and profit targets (0018), parcel shipping rules (0019), content, agreements, shipments and OEM configurator (0020). Encrypted backup tooling.
- **12 Dec** — Turnstile verified on staging; owner setup screen; test-recipient allowlist for email; guided and Windows backup scripts.
- **13 Dec** — PayPal sandbox configured in Cloudflare Preview only; owner-reported Windows backup and disposable-database restore drill PASSED (reported by the owner, not run by Claude); backup format corrected after a genuine foreign-key finding (sign-in records included); expense ledger and profit report (0021), owner-controlled refunds (0022), customer accounts (0023), finance reporting (0024).
- **14 Dec** — security review round 1 (0025), marketing infrastructure (0026), migrations 0021–0030 applied to staging one by one from a verified backup; currency minor units (0027–0028); catalogue discovery and saved carts (0029); catalogue administration (0030). Preview 04 connected to the catalogue through a read-only adapter; the full set of customer pages (shop, product, category, collection, bag, checkout, account, enquiry, five business pages, five draft policy pages) built under `/preview/`. Admin session refresh with bounded refresh cookie. Unapproved warranty and ambassador wording neutralised.
- **15 Dec** — duplicate pages merged with redirects; approved photography on form and long-form pages; SEO preparation (`backend/src/seo.js`, canonical map; staging serves disallow-all robots and an empty sitemap); migration 0031 applied.
- **16 Dec** — sandbox payment and owner-run refunds verified for test order SB-100005; migrations 0032, 0033, 0034 prepared then applied; Merchant feed generator; admin session hardening.
- **17 Dec** — migrations 0035–0039 applied (test-activity views, overview speed, genuine-stock overview, low-stock alert split, least-privilege overview); measured role matrix; mobile performance work (hero film and image variants); storefront latency; guest tracking designed.
- **18 Dec** — guest order tracking built (migration 0040 applied to staging), expiring signed links, `Referrer-Policy` on all API JSON, SEO descriptions, keyboard accessibility fixes, deployed five-viewport regression, product page fixes.

### 1.3 Important problems and resolutions (selection)

| Problem | Resolution |
|---|---|
| Free-text quotation lines failed on real staging | Migration 0015, regression test |
| Windows restore drill failed on a foreign key to `auth.users` | Backup format now includes sign-in records; restore loads them first (genuine finding, not bypassed) |
| Replacement-advance function locked a row before checking the caller | Role check first (0025) and a mechanical test that checks every admin/account/trade function for an authorisation guard |
| Saved-bag API paths wrong, hidden by mocks | API contract check added to the visual test |
| Admin overview slow (counted thousands of draft prices row by row) | 0036; then least-privilege rework 0039 |
| Overview and low-stock emails counted sandbox stock as real | 0037, 0038 |
| Admin session logged out on transient faults | Quiet refresh, warning, safe re-sign-in; only reads repeat after re-sign-in |
| Guest tracking missing although the API existed | 0040, tracking page, signed email links |
| Mobile homepage slow on throttled phone profile | Smaller hero video and 900 px photo copies; LCP 10.1 s to 3.4 s (lab) |

### 1.4 Strategy changes

Backend-first order was adopted on 9 Dec (owner decision): Preview 04 was connected to the backend only after backend acceptance work. The original static product list inside Preview 04 was replaced by a catalogue adapter on 14 Dec. The design was frozen at Preview 04; later design work was limited to additive pages and fixes.

### 1.5 Approved and rejected decisions

Approved by the owner (recorded in sessions and private Project documents): branch-only work; Preview 04 as master design; least privilege for staff (0039); guest order tracking required before launch; each staging migration applied only after explicit written approval; sandbox-only payments; refunds only after the owner confirms each amount. Rejected or held back: any change to `main`, DNS, live payments or live pages; automated cart reminders (disabled); unapproved prices; unconfirmed ambassador "31 years" and "UK / Global" claims; unapproved warranty and return-window wording.

---

## 2. Master design and brand standards

- **Preview 01–03.** The repository contains no files or commits named Preview 01, 02 or 03. The first luxury commits (30 Nov: "Build first luxury homepage preview", "Extend luxury homepage editorial layout", "Apply consistent luxury styling") are the earliest design records; the later "Preview 04" commits ("Restore approved Preview 04 design", "Create preview04-approved") show that earlier variants were replaced. **The reasons Preview 04 was chosen over 01–03 are not recorded in the repository or Project documents available to this session.** What is documented: the owner approved Preview 04 and instructed that it is the master design, that the original craft film, silver-scissor hero and original product photography are preserved, and that nothing generic replaces it. The owner's brief should be consulted if the comparison history is needed.
- **Design architecture.** `preview-04.html` is the single-page homepage (about 72 KB after moving inline images to versioned files). Internal pages live in `preview/*.html` (40 files) and share `preview/pages.css`, `preview/preview.css`, `preview/shell.js` (header/menu behaviour) and `preview/app.js` (page logic keyed by `data-page`). Header groups: Shop, For business, Our brand, Support. Footer columns: Discover, Customer support, For business.
- **Visual standards.** Dark editorial theme, ivory and gold accents, Georgia-style serif headings with a clean sans body, 44 px minimum touch targets, 17 px reading text on long-form pages, equal-weight Accept and Decline on the consent banner (nothing preselected). Exact colour tokens are CSS variables in `preview/pages.css`; they were not re-specified here to avoid drift.
- **Media.** Original product photographs only; illustrative AI-assisted images are labelled and never replace genuine photographs. Hero film: 4.2 MB desktop encode, 1.4 MB phone encode, loaded after the page load event. Editorial photographs have 900 px WebP copies in `images/m/` for phones. OEM film has versioned mobile and desktop encodes with poster.
- **Responsive design.** Desktop 1440/1366, tablet 834, phones 390/360 (the five approved viewports).
- **Remaining visual weaknesses.** Mobile LCP on the throttled lab profile is 3.4 s against a 2.5 s target. A full luxury design audit of the homepage, bag and checkout, wholesale/OEM/academy journeys after the latest changes has not yet been done. The `preview04.visual` comparison against the 14 Dec approved page reports differences in section heights that are probably caused by images not loading in the sandbox; this was not confirmed. A manual screen-reader pass has not been done.
- **Owner design approval.** Preview 04 was approved. The finished frontend and the final design are **not** accepted: neither frontend nor backend acceptance has been declared.

---

## 3. Technical architecture

| Layer | Implementation |
|---|---|
| Frontend | Static HTML, CSS and ES-module JavaScript; no build step. Storefront scripts in `store/`, preview app in `preview/app.js`, admin SPA in `admin/`, customer/trade portal in `portal/` |
| Backend | `backend/src`: a dependency-light API (`/api/v1/*`) shared by Cloudflare Pages Functions (`functions/api/v1`) and a local test server. Routes in `backend/src/api/` (`shop.js`, `admin.js`, `account.js`, `trade.js`, `public.js`, `auth.js`, `feed.js`, uploads) |
| Repository | GitHub, public. `main` = live site; `luxury-redesign-preview` = all new work |
| Hosting | Cloudflare Pages. `main` deploys the live domain automatically. The branch deploys to `luxury-redesign-preview.splendidbeauty-website.pages.dev` (about 90–120 s per deployment). CI never deploys production |
| Database and auth | Supabase staging project `splendid-beauty-staging` (free plan). No production Supabase project exists yet. Migrations in `backend/supabase/migrations`, rollbacks in `backend/supabase/rollback` |
| Storage | Public product media served under `/media/`; private buckets for return photographs and OEM attachments, accessed only through server functions |
| Server-side functionality | Pricing, stock reservation, order and payment verification, refunds, notification outbox with scheduler, Merchant feed, PDF quotations, Turnstile verification |
| Environment | Variables are set in Cloudflare (Preview scope) and are never committed. Server-generated secrets are created inside the database (`server_secret`) unless an environment variable overrides them. The admin Setup screen reports yes/no flags only |
| Integrations | PayPal (sandbox on staging), Resend (not authenticated on staging), Cloudflare Turnstile, Google Analytics and Meta Pixel on the live site only |
| Production/staging separation | Preview hosts block real side effects (payments, email, enquiries); `NOTIFY_MODE=sink` by default with an optional exact-address allowlist; staging pages are noindex with a disallow-all robots file; GB is the only enabled market; no product price is approved |

Data flow in short: the browser sends only SKU and quantity; the server resolves approved prices per country, reserves stock, creates the order, and verifies the payment provider's amount and currency before recording payment. Browser-submitted prices are ignored.

---

## 4. Database development (migrations 0001 to 0040)

Backend totals from the migration files: 85 `create table` statements, 49 policies, 54 `enable row level security` statements, 39 rollback files (all migrations except 0024). Staging reported 72–75 tables at backup time.

**Status vocabulary.** *Committed* = in GitHub. *Applied* = executed on `splendid-beauty-staging` (never on production; no production database exists). *Verified* = checked on staging after applying. Rollback files exist for every migration 0001 to 0041. 0024's rollback was added on 18 Dec (see section 18) and must be run after 0034's. Rollback files were verified by running them in the local test database only; none has been run on staging.

| No. | Purpose (from file header) | Applied to staging | Evidence and notes |
|---|---|---|---|
| 0001 | Identity, roles, businesses, trade applications, audit; deny by default | Yes (9–11 Dec) | RLS on all tables; staff roles require second factor |
| 0002 | Catalogue tables | Yes | 94 products imported 11 Dec |
| 0003 | Independent price per country (no conversion) | Yes | GB only enabled; all prices draft |
| 0004 | Inventory, locations, movements | Yes | Unknown stock distinguished from zero |
| 0005 | Admin: materials, collections, pre-orders, media, price lifecycle, CSV import | Yes | Import preview then apply, 0 errors |
| 0006 | Orders, payment verification, notification outbox | Yes | Sandbox order flow verified 13 and 16 Dec |
| 0007 | Explicit grants | Yes | Anonymous can run only four storefront functions |
| 0008 | Product media, request limits, storefront read | Yes | |
| 0009 | CRM, enquiries, trade accounts, quotations, samples, bulk and private-label orders, mail queue | Yes | Quotation PDF checked |
| 0010 | Partners, referrals, commissions, payouts, warranty and return cases | Yes | Record-keeping only; moves no money |
| 0011 | Reporting, low-stock notices, consent, back-in-stock, review requests, scheduled sweep | Yes | Scheduler runs every five minutes |
| 0012 | Server secrets generated inside the database | Yes | Rotation by one SQL update verified |
| 0013 | Private case photographs | Applied by 11 Dec | Handover 10 Dec lists it as not yet applied then; later records show applied |
| 0014 | Tax rules (no built-in rates; none approved) | Yes (11 Dec) | Inclusive pricing only |
| 0015 | Fix: free-text quotation lines | Yes (11 Dec) | Found on real staging; regression test |
| 0016 | Owner-only private cost reference | Yes | Figures are not in the repository |
| 0017 | Quantity discounts, one discount only, margin guard, availability states | Yes | 57 tests at the time |
| 0018 | Delivery basis and profit targets | Yes | |
| 0019 | Parcel-level shipping rules | Yes | Owner-confirmed postage structure entered privately |
| 0020 | Content, agreements, shipments with partial dispatch, replacements, evidence, OEM configurator, ops alerts | Yes | Private `oem-attachments` bucket |
| 0021 | Expense ledger and profit report | Yes (14 Dec) | Applied one by one from backup `sb-staging-20261213T013232Z` |
| 0022 | Owner-controlled refunds | Yes (14 Dec) | Real sandbox refunds on 16 Dec |
| 0023 | Customer accounts (own orders only) | Yes (14 Dec) | Customer session refused every admin function |
| 0024 | Finance reporting | Yes (14 Dec) | |
| 0025 | Security review fixes | Yes (14 Dec) | `audit-all` test checks every admin/account/trade function |
| 0026 | Marketing infrastructure; double opt-in; cart reminders disabled | Yes (14 Dec) | Reminders cannot be enabled without four written checks |
| 0027 | Currency minor units (ISO 4217) | Yes (14 Dec) | Existing markets unchanged |
| 0028 | Price-suggestion rounding by minor units | Yes (14 Dec) | |
| 0029 | Catalogue discovery, saved carts, attribution | Yes (14 Dec) | |
| 0030 | Catalogue administration, SEO text, steel certificate record | Yes (14 Dec) | |
| 0031 | Configurable voluntary returns policy | Yes (15 Dec) | Voluntary period left unset: every case goes to manual review |
| 0032 | Controlled restock after cancellation or inspected return | Yes (16 Dec) | Refunds never restock |
| 0033 | Product SEO title and description | Yes (16 Dec) | |
| 0034 | Synthetic test orders excluded from reports | Yes (16 Dec) | |
| 0035 | Test activity views and contacts | Yes (17 Dec) | |
| 0036 | Faster admin overview | Yes (17 Dec) | Overview about 0.4 s median after |
| 0037 | Genuine stock reported separately from sandbox stock | Yes (17 Dec) | 68 genuine, 4 sandbox units |
| 0038 | Low-stock alert split for sandbox items | Yes (17 Dec, hash ea8c69b826e4) | Dedupe verified; backup schema `backup_pre0038` |
| 0039 | Overview by role (least privilege) | Yes (17 Dec, hash 73ed43dd791a) | Role results verified in rolled-back test; `backup_pre0039` |
| 0041 | Per-order tracking-link revocation (counter, atomic lookup, audited staff action) | NO. Local only; not approved | Section 18 |
| 0040 | Guest order tracking function | Yes (18 Dec, hash 92bdd6bc1c99, 2572 B) | `track_order_details`, server-only; `backup_pre0040`; see section 8 |

Migrations committed but never applied: none at this checkpoint. No migration has been applied anywhere other than the staging project. Migration 0041 (per-order tracking-link revocation) is prepared and tested locally only; it is NOT applied to staging and staging application is NOT APPROVED (section 18).

Backup and rollback arrangements: encrypted backups are made outside the repository on the owner's Windows machine; `backup_preNNNN` schemas on staging hold function definitions and baseline counts (RLS on) for 0033 and later; rollback SQL files exist in `backend/supabase/rollback`. A test backup is never restored over staging or production.

Known limitation: the repository does not hold per-migration application timestamps for 0001–0013; the dates above come from handover entries and may be off by a day.

---

## 5. Website functionality audit

Classes: **IV** completed and independently verified (deployed preview or real staging); **LT** completed and locally tested; **IN** implemented, not fully verified; **PI** partially implemented; **PE** pending; **OD** owner-dependent.

| Feature | Actual implementation | Status |
|---|---|---|
| Homepage (`preview-04.html`) | Approved design, catalogue adapter, collections, hero film | IV for layout (deployed regression); design not accepted by owner as final |
| Navigation and mega menus | Four details groups, mobile menu, skip link, focus handling | IV (deployed interaction checks; keyboard script) |
| Collections and categories | `category.html`, `collection.html`, breadcrumbs; five collections published on staging | IV |
| Product pages and galleries | Gallery with zoom, specs table, steel-as-listed badge, related tiles, compare, trade enquiry | IV (deployed); related-tile layout fixed 18 Dec |
| Search, filters, comparison | Live search, filters, comparison from `storefront/compare` | IV (deployed interaction suite) |
| Shopping bag | Server-priced bag, saved bags with recovery and deletion | LT / IV for empty-bag and disabled-add states; cannot add unpriced items |
| Checkout and guest checkout | Server-side pricing, PayPal sandbox return page | IV for sandbox payment (order SB-100005); no approved price exists, so no ordinary order can be placed |
| Customer accounts | Registration, email confirmation, password reset, own-orders view (0023) | LT; email links and registration form not completed on real accounts with human Turnstile; OD |
| Staff accounts and permissions | Roles owner, admin, staff_catalogue, staff_orders; all require second factor; `admin_set_role` owner-only | LT for 146 admin functions (measured matrix: owner 144, catalogue 26, orders 47, strict subsets); live role checks need real staff accounts: OD |
| Admin dashboard | Overview, catalogue, stock, orders, pricing, finance, CRM, partners, content, setup | IV on staging (owner session) for most screens; keyboard reachability audited |
| Product and inventory management | Draft prices, import/export, controlled restock, stock reasons | IV (staging) |
| Order management | Order list, status, shipments, restock panel | IV for sandbox order; shipment happy path pending (needs a paid order) |
| Payment | PayPal sandbox capture and refund | IV sandbox only. Live PayPal not configured |
| Discount codes | Quantity discount or code, never both; codes cannot exceed limits | IV (staging admin) / LT (flow) |
| Shipping and delivery | Free delivery included in selling price; parcel rules affect margin checks only | IV (rules) / policy wording draft |
| Order tracking (signed-in) | `account_order` composes shipments and events | LT |
| Guest order tracking | `/preview/track`; API `checkout/track`; section 8 | IV for negative paths on deployed; positive path PENDING |
| Shipment management | `shipments`, `shipment_items`, `tracking_events` entered by staff | LT; no courier live feed exists |
| Refunds and returns | Owner-controlled refunds with PayPal; voluntary return policy table | IV (sandbox refunds); return period unset |
| Customer notifications | Outbox with `sink` mode and exact-address allowlist | LT; Resend not authenticated, so no real delivery |
| Confirmation and dispatch emails | Templates in `backend/src/notifications.js`, with tracking link added 18 Dec | LT in sink mode |
| Wholesale | Bespoke page and enquiry, trade accounts, quotations, PDF | IV for pages; trade flows LT/IV on staging partly |
| Distributors | Page, agreement records (non-exclusive by default) | IV (page) / LT |
| Private Label and OEM | Merged page, optimised film, configurator requests with private attachments | IV (page) / PI (public submit needs human Turnstile) |
| Academies and student kits | Page and partner kind; student kit landing page on live site | IV (page); commission model provisional |
| Ambassador programme | Page with unapproved claims removed; promo code GAVIN15 preserved on live | PI |
| Contact and WhatsApp | Contact page, WhatsApp link | IV (page) |
| Warranty | Draft warranty page; unapproved wording neutralised | OD: legal wording undecided |
| FAQs and guides | FAQ page, seven guides | IV (page rendering) |
| Privacy, terms, delivery, returns | Five draft policy pages with visible draft banner | OD: owner and legal review needed |
| SEO | Descriptions, `seo.js`, `seo-pack.mjs`, canonical map | See section 9 |

---

## 6. Business rules and commercial decisions

Owner-approved (as recorded in the Master Blueprint v1.1 of 2 Dec 2026 and later session approvals):

- **Catalogue.** One SKU and shared stock; independent prices per country (GBP, USD, EUR, CAD, AUD supported as market currencies); no currency conversion; no silent fallback. Currently 94 products, 135 variants; 12 genuine products published on staging; one labelled test item (SB-ZZ-TEST-A) kept in draft.
- **Pricing.** No commercial prices are approved on staging; all imported prices are drafts; only approved prices can be sold; browser prices are never trusted. The authoritative pricing workbook is **not stored in this repository** (by design); it was imported as private drafts and is held in the private Project documents.
- **Shipping.** Free standard delivery worldwide with the delivery cost built into the selling price. Delivery windows noted in the Blueprint (UK, international, pre-order) are storefront wording that still needs an owner decision on the working-day basis for international orders.
- **Returns and warranty.** Statutory cancellation and voluntary returns are kept as separate clauses. The voluntary return period is unset on staging. A lifetime-warranty promise and a fixed 30-day window were removed from preview and quotation wording until confirmed.
- **Trade.** Retail prices are public; approved trade accounts see trade prices or request quotations. One discount applies at a time. Trade and OEM orders use an advance before production starts, with no automatic credit. Quantity bands are not approved.
- **Distributors.** Non-exclusive initially; exclusivity only after performance, a purchasing commitment and a separate contract.
- **OEM and custom branding.** Structured enquiry; owner approves every quotation before it is sent; no free samples promised by default.
- **Inventory.** Unknown stock is not zero; refunds never restock; restock only through the controlled workflow; stock total is 72 units on staging (68 genuine, 4 sandbox) and must not be changed merely to reconcile reports.
- **Customer service.** Warranty and return cases with private photo upload; replacement orders; all legal wording awaits owner approval.

Developer assumptions and recommendations are labelled as such wherever they appear (for example the 180-day link lifetime and the per-order revocation proposal). All commercial figures, margin targets, wholesale prices and costs are in private Project documents only.

---

## 7. Payment and third-party integrations

| Integration | Exact status |
|---|---|
| PayPal (live site) | Live on `main` since 15 Nov (PayPal and card on product pages and cart; webhook alerts by email). Not touched |
| PayPal (staging) | Sandbox only. One sandbox order captured once (12.34 GBP); two owner-run refunds (5.00 and 7.34) completed; two genuine refund webhooks accepted with signature verification and stored as duplicates; forged posts rejected. **Capture webhook (PAYMENT.CAPTURE.COMPLETED) never observed**: pending. PayPal Developer dashboard access is deferred by the owner |
| Debit and credit cards | Through PayPal on the live site; on staging only sandbox card testing through PayPal |
| Apple Pay, Google Pay | Live site has them behind PayPal readiness checks; not implemented in the preview checkout; not tested on staging |
| Resend email | Live site uses Resend for order alerts. Staging has no Resend key; `NOTIFY_MODE=sink`; owner authentication pending; no real email has been delivered from staging |
| Cloudflare Turnstile | Server verification verified on staging; human timing tests pending (sandbox cannot reach the Turnstile host) |
| Google Analytics, Meta Pixel | On the live site only, consent-gated. Preview pages carry no analytics (CSP allows only self and Turnstile) |
| Google Merchant Centre | Live feed exists on `main`. Local feed generator and id map preserve existing ids; nothing published from the branch |
| Search Console | Verification file on live site. Production indexing not activated for the preview |
| WhatsApp | Click-to-chat link only |
| Courier integrations | None. Tracking events are entered by staff; the tracking page says so |
| Others | Web3Forms newsletter and back-in-stock on the live site |

---

## 8. Security and privacy audit (public summary)

Implemented controls: row-level security on every table (checked mechanically); deny-by-default grants with explicit function grants; server-only functions revoked from `public`, `anon` and `authenticated`; second factor for all staff; role matrix measured for all 146 admin functions; sensitive actions need a fresh second factor; refresh cookies bounded (idle 2 h, absolute 8 h); constant-time token comparison; request-size limits; per-route and per-key rate limits (including per-IP and per-order limits on tracking); Turnstile on public forms; idempotency keys on orders; payment amount and currency verified server-side; webhook signatures verified; private buckets with server-only access; encrypted backups outside the repository; security headers on every page; staging closed to search engines; secret scan in the test suite.

**Guest order tracking (migration 0040).** Access needs the order number and a code. The code is the checkout token or a signed email-link token `v1.<expiry>.<signature>` valid for 180 days. Every failure returns the same 404. The response excludes names, addresses, emails, phone numbers, prices and payment data (database test asserts this). The page reads the code from the URL fragment, removes it from the address bar, sets `no-referrer`, and loads no third-party script. API responses are `no-store` with `Referrer-Policy: no-referrer`. Verified on the deployed preview: missing, short, wrong, malformed and upper-case codes all give the same 404; rate limit returned 429 after 14 bad attempts; the code never appeared in a request address at five viewport widths.

Known limitations (summary; detail is held privately): per-order link revocation does not exist (needs a migration); the live site's content-security policy is report-only; the preview has no real-user monitoring; Turnstile human timing and real email-link flows are untested; the staging project is on a free plan without platform backups, so backup quality depends on the owner's manual runs; staff accounts for live role testing have not been created.

---

## 9. SEO, accessibility and performance

**SEO.** Every preview page has one title and a unique description of 50–170 characters (static test `backend/test/preview-seo.test.mjs`, which also checks noindex, no canonical and no social tags on staging). The homepage description and 14 short descriptions were rewritten on 18 Dec. `backend/tools/seo-pack.mjs` builds production canonical, Open Graph, Twitter and breadcrumb data without changing any page; only the homepage address is settled, so 39 pages wait for approved live addresses. Product structured data builders and the canonical map are in `backend/src/seo.js` and `backend/seo/canonical-map.json`. The live site keeps its own sitemap, robots, canonical tags and product schema (shipping and return-policy properties added 24 Nov). Staging serves a disallow-all robots file and an empty sitemap. URL preservation: preview business pages redirect old duplicate URLs with 301; live product URLs are preserved through the canonical map (no redirects are active on production).

**Images and video.** Phone and Save-Data connections load the 1.4 MB hero film instead of the 4.2 MB one; 900 px photograph copies cut photograph weight from 3.5 MB to 0.9 MB; inline base64 images moved to versioned files (HTML 307 KB to 72 KB).

**Performance (lab, throttled phone profile: 1.6 Mbit/s, 150 ms, 4x CPU).** Homepage LCP 10.1 s, then 4.7 s, then 3.4 s; transfer 5.5 MB to 2.1 MB; hero text paints at about 0.8 s. Target of 2.5 s not reached. Storefront API calls fell from 1.1–1.7 s to 0.5–1.1 s. Admin overview median 401 ms. These are lab figures, not real-user Core Web Vitals; none exist yet.

**Accessibility.** Earlier deployed regressions on 14–16 Dec included axe runs that were clean; axe-core could not be obtained in the later sandbox, so no axe run exists after 16 Dec. The 18 Dec keyboard script (`test/visual/a11y-keyboard.visual.mjs`, 40 pages at 390 and 1440) passed after two real fixes (skip link now moves focus into `main`; homepage skip target made focusable). It checks skip link, focus order and visibility, traps, names on fields, buttons, links and images, and menu state. **This is not full accessibility compliance:** manual screen-reader testing has not been done.

**Five-viewport regression.** 18 Dec deployed run at 1440, 1366, 834, 390 and 360: 210 page loads, 48 interaction checks, all passed; the only reported items were sandbox Turnstile blocking and the expected 401 on the signed-out account page.

---

## 10. Testing history

Latest local figures (18 Dec): 61 unit tests, 151 database/API/security tests (146 role-matrix measurements are inside this suite), typecheck clean, e2e suites (admin, audit, shop, business) PASSED, secret scan clean, preview-pages visual test (fixture API, three widths) passed.

| Date | Level | Result (from the handover) |
|---|---|---|
| 13 Dec | Local | unit 15, database 75, e2e pass |
| 14 Dec | Local | `npm test` 110 passing |
| 11–18 Dec | Staging | Real checks per migration as listed in section 4; rolled-back behaviour tests with synthetic data |
| 14–16 Dec | Deployed | Full five-viewport runs: 43/5 failed (shop showed 13 products during test window), 47/0, 48/0, axe clean |
| 16 Dec | Staging + PayPal sandbox | Capture, two refunds, duplicate and forged webhook handling |
| 17 Dec | Staging/deployed | Token expiry (admin refreshed silently after about 62 min); unsaved-form test with stubbed 401; 0039 timing |
| 18 Dec | Deployed | Guest tracking negative tests, rate limit, five-viewport page test; full storefront regression 210/48 |

Distinction. *Local* = Postgres test database with simulated Auth, email and PayPal. *Staging* = real Supabase project. *Deployed* = the Cloudflare preview host, usually with the real staging API. **No end-to-end deployed test of a successful guest lookup, a real email link, a real email delivery, a real staging customer registration, or a capture webhook has been done.** Simulated functionality is not presented as operational.

---

## 11. GitHub development history

- Repository: `ameeralicareer-cpu/splendidbeauty-website` (public).
- Current branch: `luxury-redesign-preview` (180 commits ahead of main; 327 total in its history).
- Main: `de8f684802f68b5c06d498c2dee7ae25aaaf87ca`, verified unchanged after every push in this period.
- Notable commits: `aeef071` first luxury preview; `22944fc` approved Preview 04 reference for visual comparison; `d0128e9` block side effects on preview hosts; `2358172` first migrations; `2371c9d` admin/storefront/checkout/PayPal sandbox APIs; `7a13e5c` migration 0020; `e72de90` catalogue adapter; `cc7279e` SEO preparation; `cdda025` role matrix test; `1064035`/`8e5941d` mobile media; `477fa79` guest tracking; `4e55da0` expiring link tokens; `fe03248` product page tile fixes.
- Repository structure: root static pages and assets; `products/` (95 pages); `preview/` (40 pages); `store/`, `admin/`, `portal/`, `functions/`; `backend/` with `src`, `supabase`, `test`, `tools`, `docs`, `seo`, `catalogue`.
- Handover records: `PREVIEW-04-HANDOVER.md` (dated entries from 9 Dec) and this file. Backend docs: `backend/docs/ARCHITECTURE.md`, `AUDIT.md`, `BACKUP-AND-RECOVERY.md`, `MIGRATIONS-AND-RECOVERY.md`, `openapi.yaml`.
- Deployment history: `main` deploys live automatically (not used by this work); the preview branch redeploys on every push.
- Confirmation: main and the live website are unchanged by any work after 8 Dec.

---

## 12. Master status matrix

Classes: CV completed and independently verified; CL completed and locally tested; IN implemented, not fully verified; PI partially implemented; PE pending; OD owner-dependent; DF deferred; RJ rejected.

| Feature or task | Implementation | Testing | Deployment | Evidence | Remaining | Dependencies | Priority | Owner approval |
|---|---|---|---|---|---|---|---|---|
| Database migrations 0001–0040 | CV | Staging verified | Staging only | Section 4 | Production database does not exist | Production project | High | Required to create production |
| Storefront browsing, search, compare | CV | Deployed five-viewport | Preview | 18 Dec run | Real-user metrics | — | Medium | No |
| Product pages | CV | Deployed | Preview | 18 Dec | Gallery/spec content depends on owner data | Owner specs | Medium | No |
| Shopping bag | CL | Deployed for empty/disabled states | Preview | | Unpriced items cannot be added; positive journey untested | Approved prices | High | Prices need owner approval |
| Checkout (PayPal sandbox) | CV sandbox | Staging + sandbox | Preview | SB-100005 | Capture webhook; live PayPal | PayPal access (DF) | High | Yes |
| Customer accounts | CL | Local + partial | Preview | | Real registration, email links, isolation test | Resend (OD), Turnstile human test | High | No |
| Staff permissions | CL | Measured matrix | Staging | 146 functions | Live staff accounts | Owner creates staff | High | Owner grants roles |
| Admin dashboard | CV | Staging (owner session) | Preview | Handover | Re-auth recovery test with password and second factor | Owner session | Medium | No |
| Guest order tracking | CV negative paths; positive PENDING | Deployed + local | Preview | Section 8 | Real token lookup and email link | Safe authorised method | High | Yes for any test order |
| Order tracking revocation | Implemented locally (0041), not applied | Local unit 64, database 156 | Not deployed | Section 18 | Staging approval, backup, deployed verification | Owner approval | High | Required |
| Confirmation/dispatch emails | CL (sink) | Local | — | | Real delivery | Resend (OD) | High | Yes |
| Wholesale, distributors, OEM, academy pages | CV layout | Deployed | Preview | 18 Dec | Journey review and polish; content approvals | Owner content | Medium | No |
| Policy pages | PI | Layout only | Preview | | Final wording | Owner and legal | High | Yes |
| SEO descriptions | CL | Static test | Preview | `preview-seo.test.mjs` | Production canonicals for 39 pages | Approved live URLs | Medium | Yes at launch |
| Accessibility | PI | Script audit | Preview | 40 pages x 2 | axe re-run, screen reader | Tooling, owner | Medium | No |
| Mobile performance | PI | Lab only | Preview | LCP 3.4 s | Reach 2.5 s; real-user data | — | Medium | No |
| Backups | OD | Owner-reported 13 Dec | Owner PC | Handover | New backup incl. 0039/0040, private storage, drill | Owner | High | Owner runs |
| Production launch | PE | — | — | — | Section 15 | Many | — | Explicit final approval |
| Automated cart reminders | DF | — | Disabled | | — | Four written checks | Low | Yes |
| Apple Pay / Google Pay in preview | DF | — | — | | — | PayPal access | Low | Yes |

---

## 13. Remaining development work and order

1. **Critical security and functionality (first).** Positive guest-tracking test by an authorised safe method; per-order link revocation (proposal: `orders.tracking_epoch` included in the signature plus an audited staff action; needs a separate approval); capture-webhook diagnosis from staging configuration; live role tests with real staff accounts.
2. **Backend completion.** Customer-account and trade journeys on real accounts; shipment happy path once a paid order legitimately exists; production Supabase project design (not created).
3. **Frontend completion.** Bag and checkout polish; wholesale, distributor, OEM and academy journey review; customer account and order tracking visual review.
4. **Luxury design improvements.** Full audit of homepage, mobile menus, collection and product pages, footer and support pages at five viewports.
5. **Mobile experience.** Phone navigation checks; lazy loading of editorial photographs; reach 2.5 s lab LCP.
6. **Payment integrations.** PayPal capture webhook, Apple Pay and Google Pay in the preview checkout, live PayPal (only after final approval).
7. **SEO and accessibility.** Approved production URLs, canonical and social tags, structured data switch-on at launch only; axe re-run; manual screen-reader pass.
8. **Performance.** Real-user monitoring after launch; image and video budgets.
9. **Testing.** Full deployed regression after every change; end-to-end checks of email links once Resend is authenticated.
10. **Production deployment preparation.** Production Supabase project, secrets, domains, redirects, backups, rollback plan, final owner approval.
11. **Post-launch.** Courier integration, per-order revocation, monitoring, review requests.

Dependencies: owner-approved prices before any ordinary sale; Resend before real emails; PayPal access before live payments; final policy wording before launch.

---

## 14. Owner-dependent actions (consolidated)

Not repeating what has been provided already (admin second factor, Auth redirect, Cloudflare Preview variables, PayPal sandbox keys, Turnstile keys).

- **Backups (Windows).** From the repository folder on the existing machine: `git pull`, then `powershell -ExecutionPolicy Bypass -File backend\tools\backup-windows.ps1 -SslRootCert "<certificate path>"`; verify with `-Verify`; then a private storage backup; then an optional drill with `restore-test-windows.ps1 -File`. Type the database password and passphrase locally; never share them in chat. Backups stay outside the repository; never upload them to GitHub. The next backup should include 0039 and 0040.
- Re-sign-in recovery test on the admin (password and second factor) in the next owner-assisted session.
- Create restricted staff test accounts (register on the preview account page, owner grants a role with a fresh second factor, staff sign in to the admin and enrol their authenticator).
- Human Turnstile timing tests on a normal device.
- Resend authentication (the owner signs in and pastes the key into the Cloudflare Preview variables; mode stays sink until a controlled test is authorised).
- PayPal Developer access (deferred).
- Business decisions: approved prices, policy wording (returns, warranty, delivery), voluntary return period, commission rates, international working-day basis, steel certificates, ambassador claims, approved production URLs, any original media or specifications still missing.

---

## 15. Final production-readiness assessment

**Completed.** A complete backend on real staging (40 migrations), admin, catalogue, orders, refunds, finance, CRM, partners, notifications in sink mode, a 40-page luxury preview connected to the catalogue, guest tracking, SEO preparation, role matrix, role-aware overview, mobile media work, and deployed five-viewport regression.

**Operational (verified on deployed preview or staging).** Browsing, search, compare, bag (empty and disabled states), sandbox payment and refund path, admin with second factor, staff role restrictions at the database level, tracking negative paths and rate limiting, backups made by the owner on 13 Dec.

**Untested.** Successful guest lookup with a real token; real email delivery and links; real customer registration with human Turnstile; capture webhook; live staff accounts; screen-reader use; real-user performance; restore of a fresh backup including 0039/0040.

**Preventing launch.** No approved prices; draft policy wording; no production database or production configuration; Resend and live PayPal not set up; no explicit final owner approval; frontend and backend not formally accepted; production URL mapping unapproved.

**Can continue independently.** Design and page review, accessibility and performance work, SEO preparation, tests, documentation, product page and journey polish.

**Needs the owner.** Items in section 14.

**Exact recommended next task.** Run a complete luxury design and customer-journey audit of the bag, checkout, account, tracking and business pages at all five viewports, fix what it finds, then re-run the deployed regression. In parallel, when the owner is available, run the backup and staff-account tasks above.

No completion percentage is given because none is supported by the records.

---

## 16. Permanent project continuity

Master execution instructions that remain active for every future session:

- Work only on `luxury-redesign-preview`. Preserve the approved Preview 04 design. Never modify `main`, production, the live website, DNS or live payment settings, and never merge or deploy to production. Verify main is still `de8f684802` after each push.
- Protect existing products, prices, inventory, customer data, orders and payment integrations. Never trust browser-submitted prices. Do not claim completion unless implemented and verified.
- No unapproved expenditure, real payment, refund, shipment or email delivery. Sandbox only; refunds only after the owner confirms each amount; never use live PayPal credentials.
- Keep staging isolated; never request or store passwords, tokens, keys, passphrases or authenticator codes in chat or in the repository. Encrypted backups stay outside the repository; never restore a test backup over staging or production.
- Each staging migration needs explicit owner approval, a verified backup and a rollback. Never reapply a completed migration.
- Do not weaken the content-security policy, security headers, Turnstile, authentication or role checks.
- Keep staging noindex; GB only; unapproved commercial prices unavailable; 12 genuine products published; no further products published; SB-ZZ-TEST-A stays draft; voluntary return period stays unset; stock quantities are not edited to reconcile reports.
- Customer copy is British English; money is integer minor units; no card storage; do not invent specifications, stock, prices, tax rates, certificates, registration or VAT numbers, addresses or retention periods. Illustrative images must be labelled; genuine photographs are never replaced; unverified ambassador claims are not published.
- Marketing consent is never preselected (double opt-in); automated cart reminders stay disabled.
- Commercial terms, costs, margins, manufacturing origin and security findings stay in private Project documents only, never in the repository, tests, comments or commit messages.
- Commits end with the co-author and session trailer; no force pushes.

Private Project documents (claude.ai Project "Splendid Beauty — UK Shopify Store and Business Growth") hold: the Master Blueprint v1.1, the backend master prompt v1.2, the compliance audits (11 and 13 Dec, updated 14–16 Dec), policy decision and drafts, product data reports, owner checklists, PayPal sandbox verification, staging verification records for each migration, role matrix and staff instructions, current status files (`CURRENT-STATUS-2026-12-17-b.md` and later), and wholesale and affiliate scenarios (provisional).

---

## 17. Missing records and conflicts

- **Preview 01–03:** no repository or Project record; reasons for choosing Preview 04 are unrecorded (section 2).
- **Pricing workbook, costs, margins, wholesale prices:** held privately; deliberately not reproduced.
- **Master Blueprint line-by-line audit:** the 11 Dec audit notes that the Blueprint and prompt were not then stored in the Project; they were attached later (`sources/`). The 13 Dec update re-classified items; later work changed many statuses, so use this file's matrix as the latest state.
- **Migration application dates 0001–0013:** inferred from handover entries.
- **Conflict — migration 0013:** the 10 Dec entry lists 0013 as not applied; later entries (staging "0001 to 0015" on 11 Dec) show it applied. Latest verified state: applied.
- **Conflict — admin session length:** older entries mention a 1-hour access cookie only; the current design is access cookie up to 1 hour, refresh cookie idle 2 h, absolute 8 h.
- **Conflict — handover status headers:** the "CURRENT STATUS" block at the top of `PREVIEW-04-HANDOVER.md` was last rewritten on 14 Dec and states "migrations 0021 to 0031 are applied" and 110 tests; later dated sections supersede it. This master file supersedes both.
- **`preview04.visual` differences:** 14 section-height differences against the 14 Dec approved page were observed on 18 Dec; the cause is unconfirmed.
- **Resend / PayPal dashboards:** not accessible to the development sessions; their state is known only from staging configuration flags and owner reports.
- **Production environment:** no record exists because no production backend has been created.

---

## 18. Latest status update (18 December 2026, later) — authoritative

This section is the latest verified state; where it differs from an earlier line, this section wins.

- **Homepage height differences explained.** The 14 differences against the approved baseline come from deliberate changes: 44px touch-target rules, removal of unapproved "31 years" and "UK / Global" claims, the new Track link, reserved image heights and lazy loading. They are not caused by missing images. A real defect was found and fixed: from 901 px wide the footer links ran together. Verified on the deployed preview at 1440, 1366, 834, 390 and 360: links separate, text at least 12 px, 44 px targets under 900 px, visible keyboard focus, no sideways scroll. Product-card availability text was raised from 10 px to 12 px.
- **Migration 0041 (local, hardened; staging NOT approved).** Counter `orders.tracking_epoch` (0 to 999,999,999) in the signature of new v2 links; v1 links work only while the counter is 0. Atomic server-only lookup `track_order_by_link`; staff action `admin_revoke_tracking_links` (owner, admin, staff_orders; fresh second factor; written reason; row lock; audited). Fallback to old behaviour only for a database answer naming `order_tracking_epoch` as missing; all other errors fail closed, in the API and in email building. The admin control shows "not available yet" until installed. Two-step rollback that never silently restores revoked links. Tests: unit 64, database 156 pass (role matrix 147 functions: owner 145, catalogue 26, orders 48). Backup requirement before applying: fresh encrypted backup plus a `backup_pre0041` schema.
- **Checkout-token limitation (verified).** Rotating `ORDER_TOKEN_SECRET` ends all signed email links but not issued checkout tokens (the database stores only their SHA-256). No current mechanism revokes a checkout token. This is documented, not built. This corrects the statement made when 0041 was first proposed.
- **Migration 0024 recovery.** Backup-only recovery was judged not sufficient; `rollback/0024_finance_reporting.down.sql` was added and tested locally (refuses while 0034 is installed or if new expense categories are used). Not run on staging.
- **Apple Pay and Google Pay.** Live site: via PayPal script components (unchanged). New checkout: redirect to PayPal's hosted page; no wallet buttons of its own. In-page wallets need CSP changes and a sandbox test (PayPal Developer access deferred), so they remain deferred.
- **Still unverified:** successful guest lookup and real email link on the deployed preview, capture webhook, live staff and customer accounts, screen-reader testing, axe (not available in this environment), mobile LCP target (3.4 s lab vs 2.5 s).
- **Staging migrations applied remain 0001 to 0040 only.**

### 18.1 Storefront batch (18 December 2026)

- **Product page:** calmer spacing under the title; instruments that cannot be bought online yet lead with an "Ask about this instrument" enquiry button, and "Add to bag" appears only when the selected option is buyable; related tiles fill the width. Verified on the deployed preview at all five widths.
- **Business journeys:** wholesale, distributors, private label, academy, students, trade and ambassador pages now open with next-step actions and a route list to each other (previously the only action sat about 3000 px down the wholesale page). No terms or claims added. `preview/build.py` still holds the older templates and would remove these blocks if rerun.
- **Deployed test:** challenge requests are refused immediately (no faked verification); `ONLY`/`SIZE` filters allow parallel widths. Targeted run: 45 loads, 48 interaction checks, no failures.
- **Statuses changed in section 12:** product page and business journeys remain "Completed and independently verified" for layout only; checkout, bag, account and tracking journeys, mobile LCP (3.4 s), backend acceptance review, axe and screen-reader testing remain open.
- **Latest code commit at this point:** `f864075`.

### 18.2 Generator synchronisation, bag wording and mobile LCP (18 Dec 2026)

Commits 415f9ff (generator is the source of truth, regression test added), 580b316 (empty bag and checkout wording and next steps), 7b47f72 (lighter responsive photo variants on the home page). Mobile LCP on the throttled profile moved from 3.40-4.06 s to 2.46-2.98 s; the 2.5 s target is not yet reliably met. Main remains de8f684802. Migration 0041 remains prepared and not applied. Details are in PREVIEW-04-HANDOVER.md.

### 18.3 Consolidated verification and admin gaps (18 Dec 2026)

Local evidence: 67 unit tests, 159 database and API tests, four browser end-to-end suites, five-viewport fixture storefront regression, keyboard check on 40 pages, typecheck, secret scan and OpenAPI check all pass. These are fixture or local-database results, not staging or deployed results. Admin order page gained refund-request handling and the Returns screen the voluntary return period control. Mobile LCP median 2.52 s (range 2.47 to 2.94 s, nine runs). axe and screen-reader testing remain acceptance requirements and have not been done. Main remains de8f684802; migration 0041 is prepared and not applied.

### 18.4 Admin completion and release-checkpoint regression (18 Dec 2026, evening)

Commits b736916 and e0a1bb7. Admin now covers the former API-only functions: per-SKU low-stock level, confirm-zero (counted zero versus not counted), trade specification editing, partner referral assignment, refund requests and the voluntary return period. Migration 0042 (stock list shows counted state and level) is prepared and tested locally only; not approved, not applied. Account page defects fixed (order history on phones, tab order). Local evidence: 67 unit, 163 database/API, four browser suites, five-width fixture regression, keyboard check, typecheck, OpenAPI and secret scan all pass. Deployed regression at commit e0a1bb7: 42 pages x 5 widths = 210 loads, 47 checks passed, no failures; the 17 Dec run was 41 pages x 5 = 205 loads. axe and screen reader remain outstanding; accessibility is not accepted. Main is de8f684802. Details in PREVIEW-04-HANDOVER.md.

## 19. Development freeze checkpoint and final independent quality audit (18-19 December 2026) — authoritative

**Independent development is frozen at the code checkpoint c6624ae** (branch `luxury-redesign-preview`). Only documentation commits follow it. `main` is unchanged (de8f684802). Staging has migrations 0001 to 0040 only. No live, staging, payment, stock, price or publication change was made during the audit. No new feature is to be started before owner-assisted acceptance resumes.

### 19.1 Final independent quality audit (deployed preview, 18 Dec 2026 evening)

Scope: 40 pages (`/preview-04` and 39 `/preview/*` pages) at 1440x900 and 390x844 on the deployed preview, with reduced motion, analytics consent denied and the Turnstile script blocked (test-environment limit), plus 68 unique internal links.

Passed on every page: one h1; no skipped heading levels; one main landmark; language set; unique title; meta description of 50 to 170 characters; `noindex`; no image without an alt attribute; no duplicate ids; every visible link and button has an accessible name; no sideways scrolling at either width; no JavaScript errors; no unexpected HTTP errors; all 68 internal links resolve; computed text contrast meets 4.5:1 (3:1 for large text) on flat backgrounds.

One flagged item was judged not a defect: seven form pages carry one unlabelled input, the off-screen spam-trap field, hidden from people and assistive technology by design.

Limits of this audit: it is a script check. It is not axe-core, not a screen-reader test, and it does not measure text over photographs or gradients. Accessibility is **not accepted**.

### 19.2 Status in five classes (use this when resuming)

**A. Completed development (code exists, committed, local or fixture tested):** luxury Preview 04 storefront and about 40 generated pages; checkout, bag, account, tracking journeys; backend through migration 0040 (on staging); admin screens for every previously API-only function (low-stock level, confirm-zero, trade specification, partner referral, refund requests, voluntary return period); migrations 0041 (tracking-link revocation) and 0042 (stock list counted state) written with rollbacks and local tests, **not applied**; backup and restore tooling and documentation; OpenAPI regenerated; handovers.

**B. Verified functionality (with evidence class):**
- Local only: 67 unit tests; 163 database and API tests; four browser end-to-end suites (admin, audit, shop, business); fixture storefront regression at five widths; keyboard check on 40 pages at two widths; typecheck; secret scan; OpenAPI check.
- Deployed preview (e0a1bb7, identical front end at c6624ae): five-viewport regression of 42 pages, 210 loads, 47 checks, 0 failures; files matched the repo by hash; final audit in 19.1.
- Real staging: migrations 0001 to 0040; PayPal sandbox capture and refund (order SB-100005); sink-mode notifications; role-based dashboard; reversible catalogue tests.
- Performance: mobile LCP on the throttled lab profile median 2.52 s over nine runs (range 2.47 to 2.94 s); owner accepted this for now.

**C. Outstanding acceptance tests (not yet passed):** axe-core run; manual screen-reader pass; contrast over photographic areas; real-device Turnstile timing; real-user performance monitoring; the consolidated sandbox journey (procedure written, not executed); shipment and tracking happy path on staging; affiliate attribution and commissions on staging; restricted staff accounts on staging; real Auth email links; admin password plus MFA recovery test; PayPal capture webhook event; controlled real-email test; restore test of fresh backups; a deployed five-viewport regression on the final commit.

**D. Owner-dependent tasks (nothing here may be started without the owner):** say "backup" to run fresh encrypted database and private-storage backups (one Windows command at a time; the first discovery command was issued and its result is outstanding); separate approval of 0041 and then 0042 on staging (only after backup); PayPal Developer access and sandbox webhook subscription; Resend authentication; restricted staff test accounts; phone and laptop Turnstile timing (5 fresh loads, stopwatch to the verification tick, no submit); approved prices and stock, voluntary return period, policies, commercial terms; separate approval of each restricted operation in the sandbox journey (A1 to A7 in the private procedure).

**E. Production launch requirements (none started):** production Supabase project and secrets; live PayPal and live webhook; real email domain authentication; final policies, company, VAT and address details; approved prices and stock; real-user monitoring; backups scheduled and restore-tested; accessibility accepted; owner design review; DNS and `main` change only with separate explicit final owner approval.

### 19.3 Standing rules a new session must keep (summary; the full list is in section 16)

Work only on `luxury-redesign-preview`; never touch `main`, DNS, live site or live payments; no staging migration, spend, payment, refund, shipment or real email without separate explicit approval; no secrets in chat, repo or logs; commercial terms, costs, margins, manufacturing origin and security findings stay in private Project documents only (the repository is public); do not invent business details; 12 original products stay published, SB-ZZ-TEST-A stays draft, staging stays noindex and GB only, voluntary return period stays unset, stock stays 72 (68 genuine plus 4 sandbox) and is never changed to demonstrate interfaces. Replies to the owner: short Roman Urdu, answer first.

### 19.4 Where to find detail

Private Project documents (not in the repository): `claude/final-independent-quality-audit-2026-12-18.md`, `claude/final-development-completion-report-2026-12-18.md`, `claude/backend-acceptance-matrix-and-final-checklist-2026-12-18.md` (updated 19 Dec), `claude/consolidated-sandbox-acceptance-journey-PROCEDURE-2026-12-18.md`, `claude/owner-step-by-step-instructions-2026-12-17.md`, `claude/staff-role-matrix-and-owner-actions-2026-12-17.md`. Repository: `PREVIEW-04-HANDOVER.md`, `backend/docs/BACKUP-AND-RECOVERY.md`, `backend/docs/openapi.yaml`, migrations 0001 to 0042 and rollbacks.
