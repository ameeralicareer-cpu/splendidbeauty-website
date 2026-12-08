// Runs in front of every request (see _routes.json). Two jobs:
//  1. Never serve internal project files, on any host.
//  2. On every host except the real shop, make real side effects impossible:
//     no payments, no order emails, no enquiry forms, no analytics.
// On the real shop host, everything else passes through untouched.
import { isShopHost, isInternalPath, PREVIEW_CSP, PREVIEW_BLOCKED_API } from './_lib/guard.js';

export async function onRequest({ request, next }) {
  const url = new URL(request.url);
  if (isInternalPath(url.pathname)) return new Response('Not found', { status: 404 });
  if (isShopHost(url.hostname)) return next();

  if (PREVIEW_BLOCKED_API.test(url.pathname)) {
    return Response.json(
      { error: 'preview', message: 'Payments and order messages are switched off on preview sites.' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } }
    );
  }
  const response = await next();
  const headers = new Headers(response.headers);
  headers.set('Content-Security-Policy', PREVIEW_CSP);
  headers.set('X-Robots-Tag', 'noindex, nofollow');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
