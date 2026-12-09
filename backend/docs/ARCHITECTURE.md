# Architecture decision: keep the site, add a database behind Pages Functions

**Decision.** Keep static pages and Cloudflare Pages Functions. Add Supabase (PostgreSQL and Auth).
Business rules that must not race or be bypassed (price choice, stock reservation, approvals)
are database functions protected by row level security.

**Why.** Hosting and functions already work. A framework rewrite would risk URLs and SEO for no gain.
**Status.** Provisional until a staging Supabase project exists: migrations are tested on plain
PostgreSQL 16 with a stand-in for Supabase auth, not on Supabase itself.

R2, Turnstile and quote PDFs are deferred to the milestones that need them.

## Data model (so far)
```mermaid
erDiagram
  auth_users ||--o| profiles : has
  auth_users ||--o{ role_assignments : holds
  auth_users ||--o{ business_memberships : joins
  businesses ||--o{ business_memberships : has
  businesses ||--o{ trade_applications : submits
  categories ||--o{ products : groups
  products ||--o{ variants : has
  products ||--o{ product_media : shows
  markets ||--o{ market_prices : "country and currency"
  variants ||--o{ market_prices : priced
  variants ||--o{ inventory_balances : stocked
  stock_locations ||--o{ inventory_balances : holds
  inventory_balances ||--o{ reservations : reserves
  products }o--o{ collections : featured
  materials ||--o{ variants : confirms
  orders ||--o{ order_items : contains
  orders ||--o{ payment_transactions : paid_by
  orders ||--o{ notification_outbox : queues
  notification_outbox ||--o{ delivery_attempts : logs
  variants ||--o{ stock_movements : records
```

## Access matrix (deny by default)
"Admin" and "owner" mean signed in **with MFA**.

| Data | Visitor | Customer | Approved trade member | Staff | Admin | Owner |
|---|---|---|---|---|---|---|
| Published catalogue | read | read | read | read | write | write |
| Live retail prices | read | read | read | read | read, draft | publish |
| Trade prices | none | none | read | none | read, draft | publish |
| Own profile / business | none | own | own | own | read all | read all |
| Approve a business | none | none | none | none | not own | not own |
| Stock | none | none | none | stock staff: read, adjust | same | same |
| Roles | none | own | own | own | read | grant, revoke |
| Markets on/off | read | read | read | read | read | change |
| Audit trail | none | none | none | none | read | read |

Reserve, commit, release and expire are callable by the server key only.
Catalogue staff can edit catalogue records; stock staff are `staff_orders`.

## Orders and payments
Orders, items and payment records are permanent. An order is `paid` only when a completed capture matches
its exact amount and currency; anything else becomes `payment_review` and cannot be dispatched. Stock is
held while the buyer pays. Confirmation and owner messages go to an outbox in the same transaction,
then are sent with retries and a delivery log.

## Business records
Customers, enquiries, quotations, wholesale and private-label orders, partners, commissions, service cases and
consent records are closed tables: no direct access, only functions that check who is calling. Quotation lines
are locked once approved; payments received are append-only.

## Not built yet
Session refresh and trade password reset; bot challenge on sign-in, forms and checkout; tax handling;
customer photo upload for return evidence.
