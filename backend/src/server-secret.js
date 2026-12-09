// A value from the environment wins; otherwise the one the database generated for itself.
/** @param {any} db @param {Record<string,string|undefined>} env @param {'ORDER_TOKEN_SECRET'|'OUTBOX_CRON_SECRET'} name */
export async function serverSecret(db, env, name) {
  const set = String(env[name] ?? '');
  if (set) return set;
  return String((await db.asServer('server_secret', { p_name: name.toLowerCase() })) ?? '');
}
