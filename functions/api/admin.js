import { json, now, user, isAdmin, sellerOf, ST } from "./_lib.js";
// Área do administrador e área do lojista.
// - Administrador (e-mail do dono): vê tudo e dá/remov
// - Lojista (e-mail cadastrado em "sellers"): só a farmácia dele.
export async function onRequest({ request, env }) {
  const db = env.DB;
  const u = await user(db, request);
  if (!u) return json({ error: "Entre na sua conta." }, 401);
  const admin = isAdmin(env, u);
  const farm = admin ? null : await sellerOf(db, u.email);
  if (!admin && !farm) return json({ error: "Acesso restrito." }, 403);
  const url = new URL(request.url), m = request.method, what = url.searchParams.get("t");
  if (m === "GET" && what === "whoami") return json({ role: admin ? "admin" : "lojista", farm });
  const mine = (o) => !farm || (o.itens || []).some((i) => String(i.fid || "") === farm);
  if (m === "GET") {
    const o = await db.prepare("SELECT o.id,o.data,o.total,o.status,o.created_at,u.email FROM orders o JOIN users u ON u.id=o.user_id ORDER BY o.created_at DESC LIMIT 200").all();
    const c = await db.prepare("SELECT code,data,target FROM coupons ORDER BY created_at DESC").all();
    const out = {
      orders: o.results.map((r) => ({ ...JSON.parse(r.data), id: r.id, tot: r.total, status: r.status, at: r.created_at, email: r.email })).filter(mine),
      coupons: c.results.map((r) => ({ code: r.code, target: r.target, ...JSON.parse(r.data) })).filter((x) => !farm || x.f === farm),
    };
    if (admin) out.sellers = (await db.prepare("SELECT email_key AS email,farm FROM sellers ORDER BY email_key").all()).results;
    return json(out);
  }
  const b = await request.json().catch(() => ({}));
  if (m === "POST" && what === "status") {
    if (!ST.includes(b.status)) return json({ error: "Status inválido." }, 400);
    const id = String(b.id);
    if (farm) {
      const r = await db.prepare("SELECT data FROM orders WHERE id=?1").bind(id).first();
      if (!r || !mine(JSON.parse(r.data))) return json({ error: "Pedido de outra farmácia." }, 403);
    }
    await db.prepare("UPDATE orders SET status=?1,updated_at=?2 WHERE id=?3").bind(b.status, now(), id).run();
    return json({ ok: true });
  }
  if (m === "POST" && what === "coupon") {
    const code = String(b.code || "").trim().toUpperCase();
    if (!/^[A-Z0-9]{3,20}$/.test(code)) return json({ error: "Código: 3 a 20 letras/números." }, 400);
    const pct = Math.max(0, Math.min(90, +b.pct || 0)), off = Math.max(0, +b.off || 0);
    if (!pct && !off) return json({ error: "Informe % ou valor de desconto." }, 400);
    const f = farm || (b.f ? String(b.f).slice(0, 10) : undefined);
    const d = { n: String(b.n || "FARMA+").slice(0, 60), t: String(b.t || "").slice(0, 140), pct: pct || undefined, off: pct ? undefined : off, min: +b.min || undefined, max: +b.max || undefined, f: f || undefined };
    const target = String(b.target || "*").trim().toLowerCase() || "*";
    await db.prepare("INSERT OR REPLACE INTO coupons (code,data,target,created_at) VALUES (?1,?2,?3,?4)").bind(code, JSON.stringify(d), target, now()).run();
    return json({ ok: true });
  }
  if (m === "DELETE" && what === "coupon") {
    const code = String(b.code).toUpperCase();
    if (farm) {
      const r = await db.prepare("SELECT data FROM coupons WHERE code=?1").bind(code).first();
      if (!r || JSON.parse(r.data).f !== farm) return json({ error: "Cupom de outra farmácia." }, 403);
    }
    await db.prepare("DELETE FROM coupons WHERE code=?1").bind(code).run();
    return json({ ok: true });
  }
  if (admin && m === "POST" && what === "seller") {
    const email = String(b.email || "").trim().toLowerCase(), f = String(b.farm || "").slice(0, 10);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !f) return json({ error: "Informe o e-mail e a farmácia." }, 400);
    await db.prepare("INSERT OR REPLACE INTO sellers (email_key,farm,created_at) VALUES (?1,?2,?3)").bind(email, f, now()).run();
    return json({ ok: true });
  }
  if (admin && m === "DELETE" && what === "seller") {
    await db.prepare("DELETE FROM sellers WHERE email_key=?1").bind(String(b.email || "").trim().toLowerCase()).run();
    return json({ ok: true });
  }
  return json({ error: "Ação inválida." }, 400);
}
