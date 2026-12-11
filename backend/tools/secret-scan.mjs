// Scans tracked files for things that look like real secrets. Exits 1 on a hit. No network.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
const RULES = [
  ['private key', /-----BEGIN (RSA |EC |OPENSSH |)PRIVATE KEY-----/],
  ['Supabase service key (JWT)', /eyJ[A-Za-z0-9_-]{20,}\.eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/],
  ['Supabase secret key', /sb_secret_[A-Za-z0-9_-]{16,}/],
  ['Resend key', /\bre_[A-Za-z0-9]{20,}\b/],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{30,}\b/],
  ['Stripe/live key', /\b(sk|rk)_live_[A-Za-z0-9]{16,}\b/],
  ['Postgres URL with password', /postgres(ql)?:\/\/[^:\s/@]+:(?!ci-only-disposable|postgres|\[|\$|<)[^@\s]{6,}@/],
  ['Cloudflare Turnstile secret', /\b0x4[A-Za-z0-9_-]{30,}\b/],
];
const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
let hits = 0;
for (const f of files) {
  if (/\.(png|jpe?g|webp|gif|pdf|woff2?|ico|zip)$/i.test(f)) continue;
  let text; try { text = readFileSync(f, 'utf8'); } catch { continue; }
  for (const [name, re] of RULES) if (re.test(text)) { console.error(`${f}: possible ${name}`); hits++; }
}
if (hits) { console.error(`${hits} possible secret(s) found`); process.exit(1); }
console.log(`secret scan clean (${files.length} files)`);
