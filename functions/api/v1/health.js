// GET /api/v1/health - says whether the backend is configured safely. Never returns values or error detail.
import { checkEnv } from '../../../backend/src/env.js';

export function onRequestGet({ env }) {
  const r = checkEnv(env);
  return Response.json(
    { status: r.ok ? 'ok' : 'misconfigured', environment: r.appEnv ?? 'unknown', checks: r.checks },
    { status: r.ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } }
  );
}
