// Customer order confirmation email (Resend). Same Idempotency-Key from every caller, so the customer never gets two.
export function confirmationMail(env, buyer) {
  if (!env.RESEND_API_KEY || !buyer || !buyer.email || env.BUYER_CONFIRMATION === 'off') return null;
  const rkey = String(env.RESEND_API_KEY).trim();
      const esc = x => String(x).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
      const hi = buyer.name ? 'Hi ' + buyer.name + ',' : 'Hello,';
      const text = [hi, '', 'Thank you for your order with Splendid Beauty. We have received your payment and will dispatch your order shortly.', '',
        'ORDER SUMMARY', ...buyer.items, 'Total paid: ' + buyer.total, 'Order reference: ' + buyer.orderId, '',
        'DELIVERING TO', buyer.addr || 'Please reply to this email with your full delivery address.', '',
        'Estimated delivery: 4 to 5 working days after dispatch (free UK delivery).', '',
        'Questions? Reply to this email or message us on WhatsApp: +44 7946 633362.', 'Returns: https://splendidbeauty.co.uk/returns', '', 'Splendid Beauty', 'https://splendidbeauty.co.uk'].join('\n');
      const html = '<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#1b1b1b;line-height:1.5">'
        + '<h2 style="margin:0 0 12px">Thank you for your order</h2><p>' + esc(hi) + '</p>'
        + '<p>We have received your payment and will dispatch your order shortly.</p>'
        + '<h3 style="margin:18px 0 6px;font-size:15px">Order summary</h3><p style="margin:0">' + buyer.items.map(esc).join('<br>') + '</p>'
        + '<p style="margin:8px 0 0"><b>Total paid: ' + esc(buyer.total) + '</b><br>Order reference: ' + esc(buyer.orderId) + '</p>'
        + '<h3 style="margin:18px 0 6px;font-size:15px">Delivering to</h3><p style="margin:0">' + (buyer.addr ? esc(buyer.addr) : 'Please reply to this email with your full delivery address.') + '</p>'
        + '<p style="margin:18px 0 0">Estimated delivery: 4 to 5 working days after dispatch (free UK delivery).</p>'
        + '<p>Questions? Reply to this email or message us on WhatsApp: +44 7946 633362.<br><a href="https://splendidbeauty.co.uk/returns">Returns information</a></p>'
        + '<p style="color:#777;font-size:13px">Splendid Beauty, https://splendidbeauty.co.uk</p></div>';
  return fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { Authorization: 'Bearer ' + rkey, 'Content-Type': 'application/json', 'Idempotency-Key': 'confirm-' + buyer.orderId },
    body: JSON.stringify({ from: env.BUYER_FROM || 'Splendid Beauty <orders@splendidbeauty.co.uk>', to: [buyer.email], reply_to: 'sales@splendidbeauty.co.uk',
      subject: 'Your Splendid Beauty order is confirmed', text, html })
  });
}
