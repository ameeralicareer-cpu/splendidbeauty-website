// TEST ONLY local server: real middleware, real API router, real PostgreSQL; fake sign-in and PayPal.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onRequest as middleware } from '../../../functions/_middleware.js';
import { handle } from '../../src/api/router.js';
import { localGateway, fakePayPal, testEnv } from '../support/local.mjs';

const site = fileURLToPath(new URL('../../../', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png', '.ico': 'image/x-icon' };

export async function start(database) {
  const db = localGateway(database), paypal = fakePayPal();
  const background = [];
  const server = http.createServer(async (req, res) => {
    const origin = 'http://' + req.headers.host;
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const request = new Request(origin + req.url, { method: req.method, headers: req.headers, body: chunks.length ? Buffer.concat(chunks) : undefined });
    const next = async () => {
      const path = new URL(request.url).pathname;
      if (path.startsWith('/api/v1/')) return handle(request, testEnv, { db, fetcher: paypal.fetch, waitUntil: (p) => background.push(p) });
      let file = normalize(join(site, path.endsWith('/') ? path + 'index.html' : path));
      if (!file.startsWith(site)) return new Response('no', { status: 404 });
      try { return new Response(await readFile(file), { headers: { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' } }); }
      catch { return new Response('not found', { status: 404 }); }
    };
    const out = await middleware({ request, next });
    await Promise.all(background.splice(0));
    const headers = Object.fromEntries(out.headers);
    const cookies = out.headers.getSetCookie();
    // The browser is on plain http locally, where a Secure __Host- cookie still works on localhost.
    if (cookies.length) headers['set-cookie'] = cookies;
    res.writeHead(out.status, headers);
    res.end(Buffer.from(await out.arrayBuffer()));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: 'http://localhost:' + server.address().port, db, paypal, close: () => server.close() };
}
