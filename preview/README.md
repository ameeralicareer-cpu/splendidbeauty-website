# Splendid Beauty — premium redesign

## Development isolation
- Baseline: main commit 9997b55ce9cb1f33c1b0edeff1c46e7f8075f0a9.
- Work only on premium-redesign. Do not merge or deploy to production without the owner's explicit final approval.
- The original homepage, product pages, pricing, stock status, policies, checkout scripts, payment APIs, analytics and SEO URLs remain unchanged.
- Preview functionality must use isolated demo state, not production payments, forms, analytics or customer data.
- Before sharing a hosted preview, verify Cloudflare branch settings, access control and noindex headers; branch creation alone does not establish a private or safe hosted environment.

## Design review 02
The first interactive local prototype has a dark editorial hero with the original product video, ivory trade section, catalogue search/filter/compare, a demo bag and quote drawer, an original engraving video and Gavin Doe's original supplied portrait. The local HTML is an independent review artifact, not the branch homepage. The binary media and complete prototype source still need to be transferred into the branch before a hosted preview is ready.

## Design decisions
Use restrained champagne gold, obsidian, ivory and graphite, solid surfaces, editorial type, square image frames, varied section compositions and subtle interactions. Wholesale is primary; retail remains accessible. Use authentic photography and verified information, natural British English, keyboard accessibility, reduced motion and responsive layouts. Do not add fake reviews, unsupported claims or changed product specifications. Product selection for prototype is a subset, not a replacement for 95 product pages.

## Acceptance gates
- Owner reviews the initial design.
- Full catalogue and existing content comparison, verified media, policy confirmation and SEO migration.
- Browser/mobile/accessibility and performance tests; sandbox payment and form verification only.
- Production deployment and rollback plan explicitly approved by owner.
