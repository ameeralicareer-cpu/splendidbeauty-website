// A value from the environment wins; otherwise the one the database generated for itself.
// The generated value never changes once it exists, so it is remembered for a few minutes per project instead of being fetched on every request.
/** @type {Map<string, {value: string, until: number}>} */
const remembered = new Map();
const KEEP_MS = 5 * 60_000;
export const forgetServerSecrets = () => remembered.clear();

/** @param {any} db @param {Record<string,string|undefined>} env @param {'ORDER_TOKEN_SECRET'|'OUTBOX_CRON_SECRET'} name */
export async function serverSecret(db, env, name) {
  const set = String(env[name] ?? '');
  if (set) return set;
  const key = String(env.SUPABASE_URL ?? '').toLowerCase() + '|' + name;
  const hit = remembered.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  const value = String((await db.asServer('server_secret', { p_name: name.toLowerCase() })) ?? '');
  if (value) remembered.set(key, { value, until: Date.now() + KEEP_MS });
  return value;
}
