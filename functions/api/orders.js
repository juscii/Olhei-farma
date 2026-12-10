// Pedidos de cada conta. GET lista os pedidos do cliente logado; POST salva um novo pedido.
// Compras exigem cadastro e uma sessão ativa. O status é mudado pelo administrador em /api/admin.
import { json, now, user } from "./_lib.js";

export async function onRequest({ request, env }) {
  const db = env.DB;
  if (!db) return json({ error: "Banco não configurado." }, 500);
  const m = request.method;
  const u = await user(db, request);
  if (!u) return json({ error: "Cadastre-se ou entre na sua conta para comprar." }, 401);
  if (m === "GET") {
    const { results } = await db.prepare("SELECT id,data,total,status,created_at,updated_at FROM orders WHERE user_id=?1 ORDER BY created_at DESC LIMIT 100").bind(u.id).all();
    return json({ orders: results.map((o) => ({ ...JSON.parse(o.data), id: o.id, tot: o.total, status: o.status, at: o.created_at, up: o.updated_at })) });
  }
  if (m === "POST") {
    const origin = request.headers.get("Origin");
    if (!origin || new URL(origin).host !== new URL(request.url).host) return json({ error: "Pedido recusado." }, 403);
    const t = await request.text();
    if (t.length > 20000) return json({ error: "Pedido muito grande." }, 400);
    let b; try { b = JSON.parse(t); } catch { return json({ error: "Dados inválidos." }, 400); }
    const id = String(b.id || "").slice(0, 20);
    if (!/^FM[A-Z0-9]+$/.test(id) || !Array.isArray(b.itens) || !b.itens.length) return json({ error: "Dados inválidos." }, 400);
    const d = { itens: b.itens.slice(0, 50).map((i) => ({ n: String(i.n).slice(0, 120), f: String(i.f).slice(0, 80), fid: String(i.fid || "").slice(0, 10), q: +i.q || 1, v: +i.v || 0, p: +i.p || 0 })), end: String(b.end || "").slice(0, 300), nome: String(b.nome || "").slice(0, 80), zap: String(b.zap || "").slice(0, 20), cupom: String(b.cupom || "").slice(0, 20) };
    const tot = d.itens.reduce((a, i) => a + i.q * i.v, 0);
    const saved = await db.prepare("INSERT OR IGNORE INTO orders (id,user_id,data,total,status,created_at,updated_at) VALUES (?1,?2,?3,?4,'preparando',?5,?5)").bind(id, u.id, JSON.stringify(d), Math.min(+b.tot || tot, tot), now()).run();
    if (saved.meta?.changes === 0) return json({ ok: true }, 200);
    return json({ ok: true }, 201);
  }
  return json({ error: "Método não permitido." }, 405);
}
