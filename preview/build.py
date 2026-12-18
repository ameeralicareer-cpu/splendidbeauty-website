#!/usr/bin/env python3
"""Builds the Preview 04 content pages (run from the repository root: python3 preview/build.py).
Page bodies come from (a) sections of the approved preview-04.html and (b) the existing live pages' own text.
Anything with a price, a manufacturing location or an unreviewed claim is dropped, never rewritten.
Dynamic pages (shop, product, account, trade, contact) are hand-written HTML in preview/.
Source of truth (18 Dec 2026): this script plus preview/page-meta.json (reviewed SEO descriptions) reproduce every committed page byte for byte; the final pass at the end adds the
tracking links, focus targets, descriptions and business route blocks. backend/test/preview-generator.test.mjs fails if a run would change any page. Edit page-meta.json or this
script, then run it, rather than editing generated pages by hand."""
import re, html, os

P4 = open('preview-04.html').read()
CSS = re.search(r'<style[^>]*>(.*?)</style>', P4, re.S).group(1)
open('preview/preview.css', 'w').write(CSS)

NAV = '''<header class="nav"><div class="wrap navin"><a class="logo brand-logo" href="/preview-04" aria-label="Splendid Beauty home"><img src="/images/logo.png" alt="Splendid Beauty" width="150" height="60" onerror="this.hidden=true;this.nextElementSibling.hidden=false"><span hidden>SPLENDID BEAUTY<small>PROFESSIONAL INSTRUMENTS</small></span></a><nav aria-label="Main navigation" id="nav"><details class="nav-group"><summary>Shop</summary><div class="nav-panel"><a href="/preview/shop">All instruments</a><a href="/preview/shop?kind=cutting">Cutting scissors</a><a href="/preview/shop?kind=thinning">Thinning &amp; texturising</a><a href="/preview/shop?kind=set">Scissor sets</a><a href="/preview/shop?kind=kit">Kits</a><a href="/preview/shop?kind=razor">Razors</a><a href="/preview/category">By category</a><a href="/preview/collection">Collections</a><a href="/preview/students">Student kits</a></div></details><details class="nav-group"><summary>For business</summary><div class="nav-panel"><a href="/preview/wholesale">Wholesale &amp; distribution</a><a href="/preview/distributors">International distributors</a><a href="/preview/custom-branding">Custom branding &amp; packaging</a><a href="/preview/private-label">Private label &amp; OEM</a><a href="/preview/academy">Academy partnerships</a><a href="/preview/trade">Trade account &amp; quotation</a></div></details><details class="nav-group"><summary>Our brand</summary><div class="nav-panel"><a href="/preview/about">About Splendid Beauty</a><a href="/preview/craftsmanship">Craftsmanship &amp; quality</a><a href="/preview/steel-quality">Steel &amp; quality control</a><a href="/preview/demonstrations">Demonstration film</a><a href="/preview/ambassador">Our ambassador</a><a href="/preview/guides">Guides &amp; care</a></div></details><details class="nav-group"><summary>Support</summary><div class="nav-panel"><a href="/preview/track">Track your order</a><a href="/preview/faq">FAQs</a><a href="/preview/shipping">Shipping</a><a href="/preview/returns">Returns &amp; warranty</a><a href="/preview/support">Help &amp; warranty</a><a href="/preview/policy-delivery">Delivery (draft)</a><a href="/preview/policy-returns">Cancellation &amp; returns (draft)</a><a href="/preview/policy-warranty">Warranty (draft)</a><a href="/preview/policy-privacy">Privacy (draft)</a><a href="/preview/policy-terms">Terms (draft)</a><a href="/preview/contact">Contact</a></div></details></nav><div class="tools"><a class="nav-search" href="/preview/shop#search" aria-label="Search instruments">Search</a><button aria-controls="nav" aria-expanded="false" class="btn ghost mini menu-toggle" id="menu">Menu</button><a class="btn ghost mini" href="/preview/account">Account</a><a class="btn ghost mini" href="/preview/bag" id="bagLink">Bag <span id="ccount">0</span></a></div></div></header>'''

FOOT = '''<footer class="footer"><div class="wrap"><div class="footgrid"><div><a class="logo" href="/preview-04">SPLENDID BEAUTY</a><p>Professional instruments. Global partnerships.</p><p><a href="mailto:sales@splendidbeauty.co.uk">sales@splendidbeauty.co.uk</a><a href="https://wa.me/447946633362" target="_blank" rel="noopener noreferrer">WhatsApp +44 7946 633362 ↗</a></p></div><div><h2 class="fh">Discover</h2><a href="/preview/shop">Collections</a><a href="/preview/wholesale">Trade partnerships</a><a href="/preview/ambassador">Our ambassador</a><a href="/preview/craftsmanship">Craftsmanship</a><a href="/preview/guides">Guides &amp; care</a></div><div><h2 class="fh">Customer support</h2><a href="/preview/track">Track your order</a><a href="/preview/faq">FAQs</a><a href="/preview/shipping">Shipping</a><a href="/preview/returns">Returns &amp; warranty</a><a href="/preview/contact">Contact</a><a href="/preview/account">Your account</a><a href="/preview/policy-privacy">Privacy (draft)</a></div><div><h2 class="fh">For business</h2><a href="/preview/wholesale">Wholesale</a><a href="/preview/distributors">Distributors</a><a href="/preview/academy">Academies</a><a href="/preview/custom-branding">Custom branding</a><a href="/preview/trade">Trade account</a></div></div><p class="footnote">Test site. Product information is from the existing listings; prices are not yet approved and nothing here takes real payment.</p></div></footer>'''

def page(slug, title, lead, body, extra_head='', extra_body='', eyebrow='', data=None, head=True, mode=''):
    HEAD = f'<header class="pg-head"><span class="eyebrow">{html.escape(eyebrow)}</span><h1>{html.escape(title)}</h1><p class="pg-lead">{html.escape(lead)}</p></header>' if head else ''
    out = f'''<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>{html.escape(title)} | Splendid Beauty</title><meta name="description" content="{html.escape(lead)}"><link rel="stylesheet" href="/preview/preview.css"><link rel="stylesheet" href="/preview/pages.css">{extra_head}</head><body{(' data-page="'+data+'"') if data else ''}{(' data-mode="'+mode+'"') if mode else ''}><a class="skip" href="#main">Skip to content</a><div class="preview" role="region" aria-label="Test site notice">Test site · product information from existing listings · prices not yet approved</div>{NAV}<main id="main" class="pg" tabindex="-1"><div class="wrap">{HEAD}{body}</div></main>{FOOT}<script src="/store/attr.js" defer></script><script src="/preview/shell.js" defer></script>{('<script type="module" src="/preview/app.js"></script>') if data else ''}{extra_body}</body></html>'''
    open(f'preview/{slug}.html', 'w').write(out)

# ---------- reuse of live-page prose, conservative -------------
BAD = re.compile(r'confirm availability|arrange payment|£|\$|€|sialkot|pakistan|from our (own|modern) factory|our own factory|years of experience|lifetime|100%|⭐|🔒|manufactur', re.I)
def live_sections(path, drop_cta=True):
    h = open(path).read()
    m = re.search(r'<main[^>]*>(.*?)</main>', h, re.S) or re.search(r'<body[^>]*>(.*?)</body>', h, re.S)
    main = m.group(1)
    main = re.sub(r'<script.*?</script>|<div class="cta">.*?</div>', '', main, flags=re.S)
    parts = re.split(r'(?=<h2)', main)
    lead = ''
    first = parts[0]
    s = re.search(r'<p class="sub">(.*?)</p>', first, re.S)
    if s: lead = re.sub(r'<[^>]+>', '', s.group(1)).strip()
    secs, dropped = [], []
    for part in parts[1:]:
        if BAD.search(re.sub(r'<[^>]+>', ' ', part)): dropped.append(re.sub(r'<[^>]+>', '', part)[:60].strip()); continue
        secs.append(part)
    return lead, secs, dropped

DROPPED = {}
REVIEW = {'about', 'shipping', 'returns', 'faq', 'wholesale'}
REVIEW_NOTE = '<p class="pg-review" role="note"><strong>Draft wording for owner review.</strong> This page reuses the current website text while delivery, returns, warranty and trade terms are being finalised. It is not final policy.</p>'

# Live-site wording that contradicts the owner's working policy directions is neutralised on the preview only.
RECON = [('4 to 5 working days', '3 to 5 working days'),
 ('we accept the return within 5 to 7 days of delivery.', 'tell us and we will put it right. Your legal rights are not affected.'),
 ('Return shipping for these returns is paid by the buyer.', 'We pay the reasonable cost of returning faulty or incorrect goods.'),
 ('The customer pays the postage to return an item.', 'If you change your mind, you pay the postage to return an item.'),
 ('your refund is processed within 2 to 4 days', 'we aim to refund within 2 to 4 working days'),
 ('All our products come with a warranty.', 'Warranty terms are being finalised. Your legal rights always apply.'),
 ('Yes, all our products come with a warranty.', 'Warranty terms are being finalised. Your legal rights always apply.')]
def reconcile(x):
    for a, c in RECON: x = x.replace(a, c)
    return x
def prose(slug, src, title, lead_default, eyebrow, aside='', data=None):
    lead, secs, dropped = live_sections(src)
    DROPPED[slug] = dropped
    secs = [reconcile(x) for x in secs]
    body = (REVIEW_NOTE if slug in REVIEW else '') + '<div class="pg-prose">' + ''.join(f'<section class="pg-sec">{s}</section>' for s in secs) + '</div>'
    if aside: body += aside
    page(slug, title, lead or lead_default, body, eyebrow=eyebrow, data=data)

CTA = '<div class="pg-cta"><a class="btn" href="/preview/contact">Contact us</a><a class="btn ghost" href="https://wa.me/447946633362" target="_blank" rel="noopener noreferrer">WhatsApp +44 7946 633362 ↗</a></div>'
prose('about', 'about.html', 'About Splendid Beauty', 'Professional instruments for barbers, hairdressers and salons.', 'Our brand', CTA)
prose('shipping', 'shipping.html', 'Shipping and delivery', 'How orders reach you.', 'Customer support', CTA)
prose('returns', 'returns.html', 'Returns, cancellation and warranty', 'Your rights and how to use them.', 'Customer support', '<section class="pg-sec"><h2>Start a return or warranty request</h2><div id="form"></div></section>', data='service')
prose('faq', 'faq.html', 'Frequently asked questions', 'Answers about ordering, delivery and returns.', 'Customer support', CTA)
prose('wholesale', 'wholesale.html', 'Wholesale and distribution', 'Supply for salons, barbershops, retailers and distributors.', 'For business',
      '<div class="pg-cta"><a class="btn" href="/preview/trade">Apply for a trade account</a><a class="btn ghost" href="/preview/contact">Ask a question</a></div>')
for g, t in [('guide-choose-barber-scissors', 'How to choose barber scissors'), ('guide-scissor-care', 'Oiling and caring for scissors'),
             ('guide-cutting-vs-thinning-scissors', 'Thinning and texturising scissors'), ('guide-hairdressing-scissors-size', 'Which size of scissors'),
             ('guide-left-handed-barber-scissors-uk', 'Left-handed scissors'), ('guide-barber-scissor-set-uk', 'Scissor sets and kits explained'),
             ('guide-shavette-razor-uk', 'Shavette razors explained')]:
    prose(g, g + '.html', t, '', 'Guides & care', '<p class="pg-back"><a href="/preview/guides">← All guides</a></p>')

# ---------- pages built from approved Preview 04 sections -------------
def section(i):
    m = re.search(r'<section[^>]*id="%s"[^>]*>.*?</section>' % i, P4, re.S)
    s = m.group(0)
    s = re.sub(r'\s(hidden|data-detail-view)(?=[\s>])', '', s)
    s = re.sub(r'<button[^>]*>\s*←[^<]*</button>', '', s)   # focused-view back buttons need the single page
    s = re.sub(r'<(button|a)[^>]*(data-trade|data-category|data-detail)[^>]*>(.*?)</\1>', r'<a class="btn ghost" href="/preview/trade">\3</a>', s, flags=re.S)
    return s
for slug, ids, title, lead, eb in [('ambassador', ['professionals'], 'Our ambassador', 'The professionals behind our brand.', 'Our brand'),
                                   ]:
    body = ''.join(section(i) for i in ids)
    page(slug, title, lead, '</div>' + body + '<div class="wrap">', eyebrow=eb)
open('preview/.dropped.txt', 'w').write('\n'.join(f'{k}: {v}' for k, v in DROPPED.items()))
print('built; dropped sections per page:', {k: len(v) for k, v in DROPPED.items()})

# ---------- hand-written dynamic and bespoke pages ----------
# ---------- draft policy pages: written from the owner's working directions, not legal approval ----------
PNOTE = '<p class="pg-review" role="note">Draft for owner and legal review. Not final. Items in [square brackets] are not yet confirmed and must be completed by the business before publication.</p>'
def policy(slug, title, lead, secs):
    body = PNOTE + '<div class="pg-prose">' + ''.join(f'<section class="pg-sec"><h2>{h}</h2><div>{t}</div></section>' for h, t in secs) + '</div>'
    page(slug, title, lead, body, eyebrow='Policies')
policy('policy-delivery', 'Delivery (draft)', 'When and how orders arrive.', [
 ('UK delivery', '<p>Standard delivery within the UK takes 3–5 working days from dispatch.</p>'),
 ('International delivery', '<p>Delivery to supported countries takes 8–10 working days from dispatch. We deliver only to countries shown at checkout. Import duties, customs charges and local taxes may apply on arrival and are the buyer’s responsibility unless the checkout says otherwise. [Owner to confirm the duties and tax wording for each supported country.]</p>'),
 ('Delivery charges', '<p>Standard delivery is free on retail orders to supported destinations. Delivery for bulk, trade and private label orders is quoted separately in the quotation.</p>'),
 ('Pre-orders', '<p>Pre-order items are dispatched about 20 working days after your order. Transit time is additional and is shown separately.</p>'),
 ('Ordering', '<p>You can order online or through WhatsApp. WhatsApp orders are confirmed in writing before payment.</p>')])
policy('policy-returns', 'Cancellation and returns (draft)', 'Your statutory rights and our own returns policy, kept separate.', [
 ('Your statutory right to cancel', '<p>If you buy online you may cancel within 14 days after the goods are delivered, without giving a reason. Tell us clearly (an email is enough) and return the goods without delay, and in any case within 14 days of telling us. This right does not apply to goods made to your specification or clearly personalised.</p>'),
 ('Our additional 30-day returns', '<p>We also accept returns of unused goods in their original condition and packaging within 30 days of delivery. This is in addition to your statutory rights. [Owner to confirm eligibility conditions.]</p>'),
 ('Who pays for the return', '<p>If you change your mind, you pay the cost of returning the goods. If goods are faulty or not what you ordered, we pay the reasonable cost of return. Please keep proof of postage.</p>'),
 ('Refunds', '<p>We aim to refund within 2–4 working days after we receive and check the returned goods, and in any case within the time the law allows. Refunds go to the original payment method.</p>'),
 ('Faulty goods', '<p>Your legal rights for faulty goods are not affected by anything on this page. Contact us with your order number and photographs.</p>'),
 ('Personalised and private label orders', '<p>Goods made or personalised to your specification are covered by the written terms of your quotation, subject always to your legal rights.</p>')])
policy('policy-warranty', 'Warranty (draft)', 'What we stand behind.', [
 ('Current position', '<p>Your legal rights for faulty goods always apply. A manufacturer’s warranty against defects in manufacture is being finalised. [Owner to approve the warranty wording, the definition of its length, exclusions such as misuse, wear, sharpening and accidental damage, and the replacement conditions before anything is published.]</p>'),
 ('Making a claim', '<p>Sign in to <a href="/preview/account">your account</a> and open a warranty request, or contact us with your order number and clear photographs.</p>')])
policy('policy-privacy', 'Privacy (draft)', 'How personal information is used on this website.', [
 ('Who is responsible', '<p>[Legal name, registered address and contact for data protection: to be completed by the business.]</p>'),
 ('What we collect', '<p>Account details (email, name, phone), delivery addresses, orders, enquiries and files you upload with them, saved bags, and your marketing choices. Where you accept, we also record which campaign or referral link brought you here. We do not store card numbers.</p>'),
 ('Why', '<p>To take and deliver orders, answer enquiries, provide your account, handle returns and warranty requests, prevent abuse, and, only with your separate consent, send marketing email. Marketing email uses a confirmation step, and you can withdraw consent at any time.</p>'),
 ('Services we use', '<p>Supabase (database, sign-in and file storage), Cloudflare (hosting, security and Turnstile bot checks), PayPal (payments) and Resend (email delivery). [Owner to confirm the final list, locations and transfer safeguards.]</p>'),
 ('Saved bags', '<p>A saved bag is kept for 30 days. Anyone with its link can open it, so keep the link private. Automated cart reminder emails are not sent.</p>'),
 ('How long we keep it', '<p>[Retention periods: to be decided by the business.]</p>'),
 ('Your rights', '<p>You can ask to see, correct or delete your information and to object to or restrict its use. You can complain to the Information Commissioner’s Office.</p>')])
policy('policy-terms', 'Terms of sale (draft)', 'The basis on which we sell.', [
 ('Who we are', '<p>[Trading name, company or sole-trader details, address and VAT status: to be completed by the business. Nothing here should be published until these are confirmed.]</p>'),
 ('Prices and tax', '<p>Prices are shown in pounds sterling and are confirmed by our server at checkout; the total shown before payment is the amount you pay. [VAT wording to be confirmed.]</p>'),
 ('Your order', '<p>An order is accepted when we confirm it. If an item is out of stock we tell you and refund anything paid.</p>'),
 ('Trade and private label orders', '<p>Trade and private label orders are made under a written quotation. Payment terms are stated in the quotation. [Owner to confirm the standard advance and balance terms.]</p>'),
 ('Your rights', '<p>Nothing in these terms limits your legal rights. See <a href="/preview/policy-returns">cancellation and returns</a> and <a href="/preview/policy-delivery">delivery</a>.</p>')])

# ---------- bespoke business pages: each has its own structure ----------
def fig(src, alt, cap='', cls=''):
    c = f'<figcaption>{cap}</figcaption>' if cap else ''
    return f'<figure class="bz-fig {cls}"><img src="{src}" alt="{alt}" loading="lazy" decoding="async">{c}</figure>'
def form_block(kind, title, note=''):
    return f'<section class="bz-form" aria-labelledby="bzf"><h2 id="bzf">{title}</h2>{("<p>"+note+"</p>") if note else ""}<div id="form" data-kind="{kind}" style="display:block;border:0;padding:0"></div></section>'
DRAFT = '<p class="pg-review" role="note">Draft wording for owner review. Commercial terms are agreed in each quotation.</p>'

# 1. International distributors and importers: a letter-like page with a numbered sequence
page('distributors', 'International distributors and importers', 'For companies that want to carry Splendid Beauty in their own market.',
  DRAFT + '<div class="bz-split"><div class="bz-text"><p class="bz-big">We prefer a few partners who know their market well over many who do not.</p>'
  '<p>If you import, distribute or retail professional hairdressing and barbering instruments, tell us about your business: where you sell, who your customers are and what range you are looking for. We answer with a quotation or with questions, not with a brochure.</p>'
  '<h2 class="bz-h">How a partnership begins</h2><ol class="bz-steps"><li><strong>Introduce your business.</strong><span>Your market, your customers, the channels you sell through.</span></li>'
  '<li><strong>We reply with a proposal.</strong><span>A suggested range and a quotation. Delivery costs, duties and taxes are shown separately so nothing is hidden.</span></li>'
  '<li><strong>Samples.</strong><span>Evaluate instruments in your hands before committing to a volume.</span></li>'
  '<li><strong>Terms and first order.</strong><span>Payment and delivery terms are written into the quotation you accept.</span></li></ol></div>'
  + fig('/images/wholesale.webp', 'Professional instruments arranged for a trade order', 'For trade buyers') + '</div>'
  + form_block('wholesale', 'Introduce your business', 'Choose “Wholesale or trade” and add your country and the kind of customers you serve.'),
  eyebrow='For business', data='enquire')

# 2. Custom branding and packaging: image-led with a definition list and a timeline strip
page('custom-branding', 'Custom branding and packaging', 'Your name on the instrument and on the case it arrives in.',
  DRAFT + fig('/images/packaging.webp', 'Presentation cases and packaging for professional instruments', 'Presentation and packaging', 'bz-wide')
  + '<div class="bz-split rev"><div class="bz-text"><h2 class="bz-h">What can be branded</h2><dl class="bz-dl">'
  '<dt>Engraving</dt><dd>Your logo or name engraved on the instrument.</dd><dt>Finish</dt><dd>Satin, polished or PVD coated.</dd>'
  '<dt>Colour</dt><dd>Custom colours for screws, rings and handles.</dd><dt>Handles and rings</dt><dd>Branded handles and finger rings.</dd>'
  '<dt>Presentation</dt><dd>Your presentation case with an engraved plate.</dd></dl><p class="bz-small">Not every combination suits every design. We tell you plainly what is possible for the instrument you choose.</p></div>'
  '<div class="bz-time"><p><strong>2–3 weeks</strong><span>custom samples</span></p><p><strong>4–6 weeks</strong><span>bulk orders</span></p><small>Typical lead times shown in our approved partnership brief. Your quotation confirms the dates.</small></div></div>'
  '<p class="pg-cta"><a class="btn" href="/preview/enquire?type=oem">Request a sample or quotation</a><a class="btn ghost" href="/preview/private-label">About private label and OEM</a></p>', eyebrow='For business')

# 3. Steel quality: typographic rows; states what is listed and what is not yet evidenced
page('steel-quality', 'Steel and quality control', 'What each steel is, how we label it, and what we can and cannot yet prove.',
  DRAFT + '<div class="bz-split"><div class="bz-text"><h2 class="bz-h">Three steels, named plainly</h2><dl class="bz-dl wide">'
  '<dt>Stainless steel</dt><dd>Available across selected scissors and kits.</dd><dt>Japanese J2</dt><dd>Available on selected scissors and matched sets.</dd>'
  '<dt>Japanese 440C</dt><dd>Available on selected single scissor designs.</dd></dl>'
  '<h2 class="bz-h">Listed, or verified?</h2><p>A steel named on a product page is the steel we list for that design. We separate this from a steel confirmed by a certificate on file. Where there is a certificate, the product page says so; where there is none, it does not imply one.</p>'
  '<h2 class="bz-h">Quality control</h2><p>Our inspection and testing procedures will be described here once they are documented and approved for publication. We would rather publish nothing than a claim we cannot show.</p></div>'
  + fig('/images/macro-blade.webp', 'Close-up of a blade edge and engraving', 'Blade finish and engraving detail') + '</div>'
  '<p class="pg-cta"><a class="btn ghost" href="/preview/shop">See the instruments</a><a class="btn ghost" href="/preview/guide-choose-barber-scissors">How to choose scissors</a></p>', eyebrow='Our brand')

# 4. Professional demonstrations: the film leads
page('demonstrations', 'Professional demonstrations', 'See the instruments in motion before you decide.',
  '<div class="bz-film"><video controls playsinline preload="none" poster="/images/barber-in-use.webp" aria-describedby="vdesc"><source src="/images/88eb3ef9acfabf655cd216d272dd27ac-sm.mp4" type="video/mp4"></video>'
  '<p id="vdesc" class="bz-small">Original product demonstration film, 38 seconds. Shows the instruments, their finishes and presentation cases.</p></div>'
  '<div class="bz-split rev"><div class="bz-text"><h2 class="bz-h">What to look for</h2><ul class="bz-list"><li>The movement and balance of the screw and handle.</li><li>The finish and engraving close up.</li><li>How a set is presented in its case.</li></ul>'
  '<p>Would you like to handle an instrument yourself? Ask about samples, or about partnership supply for your academy or salon.</p></div>'
  + fig('/images/barber-in-use.webp', 'A barber using professional scissors', 'In use') + '</div>'
  '<p class="pg-cta"><a class="btn" href="/preview/enquire?type=sample">Ask about a sample</a><a class="btn ghost" href="/preview/academy">Academy partnerships</a></p>', eyebrow='Our brand')

# 5. Help and warranty: practical, no promises that are not yet approved
page('support', 'Help, warranty and returns', 'How to reach us and what to do if something is wrong.',
  DRAFT + '<div class="bz-split"><div class="bz-text"><h2 class="bz-h">Talk to a person</h2><p>Email <a href="mailto:sales@splendidbeauty.co.uk">sales@splendidbeauty.co.uk</a> or message us on <a href="https://wa.me/447946633362" target="_blank" rel="noopener noreferrer">WhatsApp</a>. Please include your order number and, if an item is faulty, clear photographs.</p>'
  '<h2 class="bz-h">If something is wrong</h2><p>Faulty or incorrect goods: tell us and we put it right. Your legal rights are not affected by anything on this site. The full return, cancellation and warranty terms are on our <a href="/preview/returns">returns page</a>; the warranty wording is being finalised and will be published here once confirmed.</p>'
  '<h2 class="bz-h">Looking after your instruments</h2><p>Oil the pivot, keep them dry and store them in their case. Read <a href="/preview/guide-scissor-care">the care guide</a>.</p></div>'
  + fig('/images/care.webp', 'Caring for scissors with oil and a soft cloth', 'Care') + '</div>'
  + form_block('general', 'Send us a message', 'For a return or warranty request on an order, sign in to <a href="/preview/account">your account</a>.'), eyebrow='Customer support', data='enquire')

SHOP_BODY = '''<div class="shop"><aside><button class="btn ghost mini filter-toggle" id="filterToggle" aria-expanded="false" aria-controls="filters" type="button">Filters</button><div class="shop-filters" id="filters" aria-label="Filters"></div></aside><section aria-labelledby="gridh"><h2 id="gridh" class="sr">Instruments</h2><div class="shop-bar"><span id="count" role="status"></span><span><label>Sort <select id="sort"><option value="">Name</option><option value="size">Size</option><option value="newest">Newest</option></select></label> <span id="country"></span></span></div><p id="shopMsg" class="pg-msg" hidden role="status"></p><div class="product-grid" id="grid" aria-busy="true"><div class="pg-state">Loading the collection…</div></div><div class="pager" id="pager"></div><div id="cmpView" class="pg-state" hidden style="max-width:none;margin-top:30px"></div></section></div><div class="cmp-bar" id="cmp"><div class="wrap"></div></div>'''
page('shop', 'The collection', 'Original instruments, shown as listed. Search, filter and compare.', SHOP_BODY, eyebrow='Shop', data='shop')
page('bag', 'Your bag', 'Review your selection. Prices and delivery are confirmed before you pay.', '<p id="bagMsg" class="pg-msg" hidden role="status"></p><div id="bag" aria-live="polite"><div class="pg-state">Loading your bag…</div></div><p id="country" style="margin-top:30px"></p>', eyebrow='Shop', data='bag')
page('checkout', 'Checkout', 'Test checkout. PayPal sandbox only, no real money is taken.', '<div id="checkout" aria-live="polite"><div class="pg-state">Loading checkout…</div></div>', eyebrow='Shop', data='checkout')
page('category', 'Categories', 'Browse the instruments by type.', SHOP_BODY, eyebrow='Shop', data='shop', mode='category')
page('collection', 'Collections', 'Curated groups of instruments.', SHOP_BODY, eyebrow='Shop', data='shop', mode='collection')
page('product', 'Instrument', 'Product details from the existing listing.', '<div id="product" aria-live="polite"><div class="pg-state">Loading…</div></div><p id="country" style="margin-top:30px"></p>', eyebrow='Shop', data='product', head=False)
page('account', 'Your account', 'Orders, shipment tracking, addresses, returns and preferences.', '<div id="account"><div class="pg-state">Loading…</div></div>', eyebrow='Account', data='account')
def enq(slug, title, lead, eb, kind, intro=''):
    page(slug, title, lead, intro + '<div id="form" data-kind="%s" class="pg-sec" style="display:block;border:0;padding-top:0"></div>' % kind, eyebrow=eb, data='enquire')
enq('contact', 'Contact', 'Questions about instruments, orders or trade. We reply by email.', 'Customer support', 'general', '<p class="pg-lead" style="margin-bottom:26px">Or message us on <a href="https://wa.me/447946633362" target="_blank" rel="noopener noreferrer">WhatsApp +44 7946 633362 ↗</a> or email <a href="mailto:sales@splendidbeauty.co.uk">sales@splendidbeauty.co.uk</a>.</p>')
enq('enquire', 'Make an enquiry', 'Trade, private label, samples and partnerships.', 'For business', 'wholesale')
enq('trade', 'Trade accounts and quotations', 'Wholesale buyers, distributors and retailers: tell us about your business and we will reply with the next step.', 'For business', 'wholesale', '<p class="pg-lead" style="margin-bottom:12px">Already approved? <a href="/portal/trade">Open your trade account</a>. Trade prices are only shown to approved accounts.</p>')
enq('academy', 'Academy and student partnerships', 'For barber academies and colleges: supply for students, and ways to work together.', 'For business', 'academy', '<div class="pg-prose"><section class="pg-sec"><h2>How it can work</h2><p>We can supply academies in bulk, offer a direct discount code for students, and discuss academy-branded instruments. Terms are agreed with each academy; nothing is fixed until we have spoken.</p></section></div>')
enq('students', 'Student kits', 'Instruments for students starting out. Tell us what your course needs.', 'Shop', 'academy', '<div class="pg-prose"><section class="pg-sec"><h2>Starting out</h2><p>Our kits combine a cutting scissor, a thinning scissor and, in some kits, a razor and tweezers. Browse the <a href="/preview/shop?kind=kit">kits</a> and <a href="/preview/shop?kind=set">two-piece sets</a>, or tell us what your course requires.</p></section></div>')
page('guides', 'Guides and care', 'Practical advice on choosing, using and looking after your instruments.', '<div class="pg-grid">' + ''.join(f'<a href="/preview/{g}"><strong>{t}</strong><span>Read the guide →</span></a>' for g, t in [('guide-choose-barber-scissors','How to choose barber scissors'),('guide-hairdressing-scissors-size','Which size of scissors'),('guide-cutting-vs-thinning-scissors','Thinning and texturising scissors'),('guide-barber-scissor-set-uk','Scissor sets and kits explained'),('guide-left-handed-barber-scissors-uk','Left-handed scissors'),('guide-shavette-razor-uk','Shavette razors explained'),('guide-scissor-care','Oiling and caring for scissors')]) + '</div>', eyebrow='Our brand')


# ---------- merged, bespoke pages (replace the old duplicates; old URLs redirect via _redirects) ----------
FILM_JS = """<script>(function(){var v=document.querySelector('video[data-src-desktop]');if(!v)return;var c=navigator.connection||{},lean=!!c.saveData||/(^|-)2g$|3g/.test(c.effectiveType||''),red=matchMedia('(prefers-reduced-motion: reduce)').matches,done=false;function load(){if(done)return;done=true;v.addEventListener('error',function(){v.src=v.dataset.fallback},{once:true});v.src=matchMedia('(max-width:760px)').matches?v.dataset.srcMobile:v.dataset.srcDesktop;v.load();if(!red)v.play().catch(function(){})}v.addEventListener('pointerdown',load,{once:true,passive:true});v.addEventListener('keydown',load,{once:true});if(!red&&!lean&&'IntersectionObserver' in window){var io=new IntersectionObserver(function(e){if(e.some(function(x){return x.isIntersecting})){io.disconnect();load()}},{rootMargin:'250px'});io.observe(v)}})();</script>"""
page('private-label', 'Private label and OEM', 'Made by us. Branded for you.',
  DRAFT + '<div class="pl-split"><figure class="pl-film"><video controls playsinline muted loop preload="none" poster="/images/173824-poster.v2.webp" data-src-mobile="/images/173824-m.v2.mp4" data-src-desktop="/images/173824-d.v2.mp4" data-fallback="/images/preview04-craft.mp4" aria-label="Private label and OEM: instruments made and branded for you"></video><figcaption>Private label and OEM film. It starts when you reach it, and not on a data-saving connection.</figcaption></figure>'
  '<div class="bz-text"><p class="bz-big">Precision begins long before the first cut.</p>'
  '<p>We produce professional instruments to your specification, with custom branding and packaging available on request. Whether you are a barber with your own name, an academy, or a brand in another country, the first step is a conversation about what you need.</p>'
  '<div class="bz-time"><p><strong>2–3 weeks</strong><span>custom samples</span></p><p><strong>4–6 weeks</strong><span>bulk orders</span></p><small>Typical lead times. Your quotation confirms the dates.</small></div>'
  '<p class="pg-cta"><a class="btn" href="/preview/enquire?type=oem">Request a sample or quotation</a><a class="btn ghost" href="/preview/custom-branding">Branding and packaging options</a></p></div></div>'
  '<section class="pl-steps"><h2 class="bz-h">How a project runs</h2><ol class="bz-steps"><li><strong>Tell us what you need.</strong><span>The instrument, the quantity and how it should look.</span></li><li><strong>Samples.</strong><span>See and hold a sample before committing to a volume.</span></li><li><strong>Approve and confirm.</strong><span>The quotation sets out the specification, payment terms and dates.</span></li><li><strong>Production and delivery.</strong><span>We keep you informed until the order is with you.</span></li></ol></section>'
  '<p class="bz-small">See also <a href="/preview/steel-quality">steel and quality control</a>, <a href="/preview/demonstrations">professional demonstrations</a> and <a href="/preview/distributors">international distributors</a>.</p>' + FILM_JS, eyebrow='For business')

page('craftsmanship', 'Craftsmanship and materials', 'How our instruments are described, finished and cared for.',
  '<figure class="cm-hero"><img src="/images/craftsmanship.webp" alt="Hands polishing a scissor with a cloth on a workshop bench" width="1536" height="864" decoding="async"><figcaption>Illustrative image of instrument finishing. For production footage, see the original film on the <a href="/preview/demonstrations">demonstrations page</a>.</figcaption></figure>'
  '<div class="bz-split"><div class="bz-text"><p class="bz-big">Described exactly as listed.</p><p>Steel, size and finish are shown on every product page as we list them. A steel is shown as verified only when we hold the certificate for it, and until then it is labelled as listed.</p><p><a href="/preview/steel-quality">Read about steel and quality control</a></p></div>'
  '<ol class="cm-steel"><li><span>01</span><strong>Stainless steel</strong><em>Available across selected scissors and kits.</em></li><li><span>02</span><strong>Japanese J2 steel</strong><em>Available on selected scissors and matched sets.</em></li><li><span>03</span><strong>Japanese 440C steel</strong><em>Available on selected single scissor designs.</em></li></ol></div>'
  '<div class="cm-pair"><figure class="bz-fig"><img src="/images/macro-blade.webp" alt="Close view of two scissor blades with the Splendid Beauty engraving" loading="lazy" decoding="async" width="1536" height="1024"><figcaption>Blade and engraving detail</figcaption></figure>'
  '<figure class="bz-fig"><img src="/images/macro-screw.webp" alt="Close view of a scissor tension screw and handle" loading="lazy" decoding="async" width="1536" height="1024"><figcaption>Tension screw and handle detail</figcaption></figure></div>'
  '<div class="bz-split rev"><figure class="bz-fig"><img src="/images/packaging.webp" alt="A scissor resting on a black crocodile-pattern presentation case" loading="lazy" decoding="async" width="1448" height="1086"><figcaption>Presentation cases. Packaging options vary by product and order.</figcaption></figure>'
  '<div class="bz-text"><h2 class="bz-h">Protect your instruments</h2><p>A good pair of scissors lasts longer when it is cleaned, oiled and stored properly. Our care guide explains how.</p><p class="pg-cta"><a class="btn" href="/preview/guide-scissor-care">Read the care guide</a><a class="btn ghost" href="/preview/custom-branding">Custom branding and packaging</a></p></div></div>', eyebrow='Our brand')

# ---------- header photographs on long-form and form pages (approved originals) ----------
HEADIMG = {
 'wholesale': ('wholesale', 'Thinning scissors in assorted colours arranged in rows', ''),
 'trade': ('contact', 'A scissor in a black presentation case on a desk', ''),
 'contact': ('contact', 'A scissor in a black presentation case on a desk', ''),
 'enquire': ('collection', 'Scissors, razors and kits laid out together', ''),
 'support': ('contact', 'A scissor in a black presentation case on a desk', ''),
 'about': ('craftsmanship', 'Hands polishing a scissor with a cloth on a workshop bench', 'Illustrative image'),
 'faq': ('care', 'Hands cleaning a scissor with a grey cloth', 'Illustrative image'),
 'shipping': ('packaging', 'A scissor on a black presentation case', ''),
 'policy-delivery': ('packaging', 'A scissor on a black presentation case', ''),
 'returns': ('care', 'Hands cleaning a scissor with a grey cloth', 'Illustrative image'),
 'policy-returns': ('care', 'Hands cleaning a scissor with a grey cloth', 'Illustrative image'),
 'policy-warranty': ('macro-screw', 'Close view of a scissor tension screw and handle', ''),
 'students': ('academy-kit', 'A zipped training kit with scissors, combs and razors', ''),
 'academy': ('academy-kit', 'A zipped training kit with scissors, combs and razors', ''),
 'guides': ('collection', 'Scissors, razors and kits laid out together', ''),
 'guide-choose-barber-scissors': ('macro-blade', 'Close view of two scissor blades', ''),
 'guide-scissor-care': ('care', 'Hands cleaning a scissor with a grey cloth', 'Illustrative image'),
 'guide-shavette-razor-uk': ('razors', 'Shavette razors with olive wood and red handles', ''),
 'guide-barber-scissor-set-uk': ('complete-kit', 'A zipped kit with scissors, combs and razor', ''),
 'guide-cutting-vs-thinning-scissors': ('macro-screw', 'Close view of a scissor tension screw and handle', ''),
 'guide-hairdressing-scissors-size': ('craftsmanship', 'Hands holding a scissor at a workshop bench', 'Illustrative image'),
 'guide-left-handed-barber-scissors-uk': ('macro-blade', 'Close view of two scissor blades', ''),
}
for slug, (img, alt, cap) in HEADIMG.items():
    f = f'preview/{slug}.html'
    h = open(f).read()
    m = re.search(r'<header class="pg-head">(.*?)</header>', h, re.S)
    if not m: print('no head', slug); continue
    c = f'<figcaption>{cap}</figcaption>' if cap else ''
    new = f'<header class="pg-head has-img"><div class="pg-headtxt">{m.group(1)}</div><figure class="pg-headimg"><img src="/images/{img}.webp" alt="{alt}" width="1200" height="675" decoding="async">{c}</figure></header>'
    open(f, 'w').write(h.replace(m.group(0), new, 1))
print('merged pages and header images done')


# ---------- final pass: edits that belong to the approved pages but are not part of the live-text sources -------------
# Source of truth for later improvements. Regenerating must keep them; backend/test/preview-generator.test.mjs checks this.
import json
META = json.load(open('preview/page-meta.json'))          # reviewed SEO descriptions (50-170 characters, British English, no unverified claims)
BIZ = ['wholesale', 'distributors', 'private-label', 'academy', 'students', 'trade', 'ambassador']
BIZ_ROUTES = [('wholesale', 'Wholesale'), ('distributors', 'Distributors and importers'), ('private-label', 'Private label and OEM'), ('academy', 'Academies'),
              ('students', 'Students'), ('ambassador', 'Ambassadors and affiliates'), ('trade', 'Trade account')]
def biz_block(slug):
    actions = '' if slug in ('trade', 'private-label') else ('<div class="biz-actions"><a class="btn" href="/preview/trade">Apply for a trade account</a>'
        '<a class="btn ghost" href="/preview/enquire?type=quote">Request a quotation</a><a class="btn ghost" href="/preview/enquire?type=wholesale">Send a business enquiry</a></div>')
    lis = ''.join(f'<li><a href="/preview/{k}"' + (' aria-current="page"' if k == slug else '') + f'>{t}</a></li>' for k, t in BIZ_ROUTES)
    return f'<div class="biz-start">{actions}<div role="navigation" aria-label="Business routes"><p class="biz-q">Other ways to work with us</p><ul class="biz-route">{lis}</ul></div></div>'
for f in sorted(os.listdir('preview')):
    if not f.endswith('.html'): continue
    slug, path = f[:-5], 'preview/' + f
    h = open(path).read(); o = h
    if slug in META: h = re.sub(r'<meta name="description" content="[^"]*"', lambda m: '<meta name="description" content="' + META[slug].replace('\\', '\\\\') + '"', h, count=1)
    if slug in BIZ and 'biz-start' not in h:
        i = h.find('</header>', h.find('<main'))
        if i > 0: h = h[:i + 9] + biz_block(slug) + h[i + 9:]
    if h != o: open(path, 'w').write(h)
print('final pass done:', len(META), 'descriptions,', len(BIZ), 'business pages')
