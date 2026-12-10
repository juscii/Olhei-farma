export const COOKIE = "__Host-farma_s";
export const GUEST_EMAIL = "pedidos-sem-conta@farma.local";
const enc = new TextEncoder();
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
export const sha256 = async (s) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
export const now = () => Math.floor(Date.now() / 1000);
export const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
export async function user(db, req) {
  let t = "";
  for (const p of (req.headers.get("Cookie") || "").split(";")) { const i = p.indexOf("="); if (i > 0 && p.slice(0, i).trim() === COOKIE) t = p.slice(i + 1).trim(); }
  if (!/^[0-9a-f]{64}$/.test(t)) return null;
  return db.prepare("SELECT u.id,u.email FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?1 AND s.expires_at>?2").bind(await sha256(t), now()).first();
}
// Administrador: somente a conta com este e-mail (ou a variável ADMIN_EMAIL no Cloudflare).
export const isAdmin = (env, u) => !!u && u.email.toLowerCase() === String(env.ADMIN_EMAIL || "jucelionovais083@gmail.com").toLowerCase();
// Lojista: e-mail cadastrado na tabela sellers -> devolve o id da farmácia dele (ou null).
export async function sellerOf(db, email) {
  try {
    const r = await db.prepare("SELECT farm FROM sellers WHERE email_key=?1").bind(String(email || "").toLowerCase()).first();
    return r ? r.farm : null;
  } catch {
    return null;
  }
}
export const ST = ["preparando", "caminho", "entregue", "cancelado"];
// Logística: e-mail cadastrado na tabela logistica (controla só a entrega).
export async function isLogist(db, email) {
  try {
    return !!(await db.prepare("SELECT 1 AS x FROM logistica WHERE email_key=?1").bind(String(email || "").toLowerCase()).first());
  } catch {
    return false;
  }
}
