import { json, user } from "./_lib.js";
// Cupons do cliente logado: os enviados para todos (*) e os enviados para o e-mail dele.
export async function onRequestGet({ request, env }) {
  const u = await user(env.DB, request);
  if (!u) return json({ coupons: [] });
  const { results } = await env.DB.prepare("SELECT code,data FROM coupons WHERE target='*' OR target=?1 ORDER BY created_at DESC").bind(u.email.toLowerCase()).all();
  return json({ coupons: results.map((c) => ({ code: c.code, ...JSON.parse(c.data) })) });
}
