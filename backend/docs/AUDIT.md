# Backend audit, 9 December 2026

This repository is public. Security findings and commercial terms are recorded privately, not here.

## Verified starting point
| Item | Value |
|---|---|
| `luxury-redesign-preview` | `85782074407b26a6164ae6efcabfd17fb0fe89e6` |
| `main` (read only) | `de8f684802f68b5c06d498c2dee7ae25aaaf87ca` |
| Common ancestor | `9997b55ce9cb1f33c1b0edeff1c46e7f8075f0a9` |
| Branch preview | https://luxury-redesign-preview.splendidbeauty-website.pages.dev (from the Cloudflare check run) |

## What exists
- Static HTML, CSS and JavaScript; no build step; no package manifest; Cloudflare Pages deploys from GitHub.
- Pages Functions: PayPal order create, capture, webhook, wallet readiness.
- Order alert and customer confirmation email through Resend (arrived on this branch with the merge of `main`).
- Catalogue lives in the HTML of `/products/*`. Cart and promo code live in the browser.

## What was missing before this work
Database, accounts, roles, admin, server-side price list, stock quantities, order records,
notification retry, automated tests, CI.

## Missing order notification (traced by reading code; not reproduced)
There is no order record or retry queue. The webhook is the main trigger for the alert, it reports
success to PayPal even when an email send fails, and it does nothing if its settings are absent.
Any of these loses a notification permanently. The fix is a database outbox written with the
order (milestone D). Whether the live settings are complete is **unverified**: it needs the
Cloudflare, PayPal and Resend dashboards.

## Branch divergence (resolved on this branch)
`main` was nine commits ahead with checkout and email fixes. They were merged into
`luxury-redesign-preview`; only the `cart.js` cache version conflicted. `preview-04.html` is unchanged.

## Catalogue
See `../catalogue/REPORT.md`. Stock is only an in/out flag on each page; there are no quantities,
so none were imported.

## Not verified
Cloudflare dashboard variables, PayPal account settings and sandbox, Resend domain status,
live site behaviour, certificates behind the steel wording.

## Costs and limits to confirm before launch
- Cloudflare Pages Functions free allowance is shared by all function requests; the new middleware
  runs on page requests (images excluded). Check current limits against traffic.
- Supabase free projects have size, backup and inactivity limits. Check the current terms
  before choosing a production plan. No paid plan has been taken.
