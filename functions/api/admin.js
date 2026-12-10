import { json, now, user, isAdmin, sellerOf, isLogist, ST } from "./_lib.js";
// Área do administrador e área do lojista.
// - Administrador (e-mail do dono): vê tudo e dá/remov
// - Lojista (e-mail cadastrado em "sellers"): só a farmácia dele.
export async function onRequest({ request, env }) {
  const db = env.DB;
  const u = await user(db, request);
  if (!u) return json({ error: "Entre na sua conta." }, 401);
  const admin = isAdmin(env, u);
  const farm = admin ? null : await sellerOf(db, u.email);
  const log = admin ? false : await isLogist(db, u.email);
  if (!admin && !farm && !log) return json({ error: "Acesso restrito." }, 403);
  const url = new URL(request.url), m = request.method, what = url.searchParams.get("t");
  if (m === "GET" && what === "whoami") return json({ role: admin ? "admin" : farm ? "lojista" : "logistica", farm });
  const mine = (o) => !farm || (o.itens || []).some((i) => String(i.fid || "") === farm);
  if (m === "GET") {
    const o = await db.prepare("SELECT o.id,o.data,o.total,o.status,o.created_at,u.email FROM orders o JOIN users u ON u.id=o.user_id ORDER BY o.created_at DESC LIMIT 200").all();
    const c = await db.prepare("SELECT code,data,target FROM coupons ORDER BY created_at DESC").all();
    const out = {
      orders: o.results.map((r) => ({ ...JSON.parse(r.data), id: r.id, tot: r.total, status: r.status, at: r.created_at, email: r.email })).filter(mine),
      coupons: log ? [] : c.results.map((r) => ({ code: r.code, target: r.target, ...JSON.parse(r.data) })).filter((x) => !farm || x.f === farm),
    };
    if (admin) {
      await db.prepare("CREATE TABLE IF NOT EXISTS products (id INTEGER PRIMARY KEY AUTOINCREMENT, data TEXT NOT NULL, img TEXT, created_at INTEGER NOT NULL)").run();
      await db.prepare("CREATE TABLE IF NOT EXISTS promos (pid INTEGER PRIMARY KEY, pct REAL NOT NULL, label TEXT, created_at INTEGER NOT NULL)").run();
      out.sellers = (await db.prepare("SELECT email_key AS email,farm FROM sellers ORDER BY email_key").all()).results;
      out.logistica = (await db.prepare("SELECT email_key AS email FROM logistica ORDER BY email_key").all()).results;
      out.products = (await db.prepare("SELECT id,data,CASE WHEN img IS NULL THEN 0 ELSE 1 END AS hasimg FROM products ORDER BY id DESC").all()).results.map((r) => ({ ...JSON.parse(r.data), id: r.id, img: !!r.hasimg }));
      out.promos = (await db.prepare("SELECT pid,pct,label FROM promos ORDER BY created_at DESC").all()).results;
    }
    return json(out);
  }
  const b = await request.json().catch(() => ({}));
  if (admin && m === "POST" && what === "promo") {
    await db.prepare("CREATE TABLE IF NOT EXISTS promos (pid INTEGER PRIMARY KEY, pct REAL NOT NULL, label TEXT, created_at INTEGER NOT NULL)").run();
  }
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
  if (m === "POST" && what === "note") {
    const id = String(b.id), note = String(b.note || "").trim().slice(0, 200);
    const r = await db.prepare("SELECT data FROM orders WHERE id=?1").bind(id).first();
    if (!r) return json({ error: "Pedido não encontrado." }, 404);
    if (farm && !mine(JSON.parse(r.data))) return json({ error: "Pedido de outra farmácia." }, 403);
    await db.prepare("UPDATE orders SET data=json_set(data,'$.note',?1),updated_at=?2 WHERE id=?3").bind(note, now(), id).run();
    return json({ ok: true });
  }
  if (log) return json({ error: "Acesso restrito." }, 403);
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
  if (admin && m === "POST" && what === "logist") {
    const email = String(b.email || "").trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: "Informe um e-mail válido." }, 400);
    await db.prepare("INSERT OR REPLACE INTO logistica (email_key,created_at) VALUES (?1,?2)").bind(email, now()).run();
    return json({ ok: true });
  }
  if (admin && m === "DELETE" && what === "logist") {
    await db.prepare("DELETE FROM logistica WHERE email_key=?1").bind(String(b.email || "").trim().toLowerCase()).run();
    return json({ ok: true });
  }
  if (admin && m === "POST" && what === "product") {
    try {
    await db.prepare("CREATE TABLE IF NOT EXISTS products (id INTEGER PRIMARY KEY AUTOINCREMENT, data TEXT NOT NULL, img TEXT, created_at INTEGER NOT NULL)").run();
    const n = String(b.n || "").trim().slice(0, 120), br = String(b.b || "").trim().slice(0, 60);
    if (n.length < 3) return json({ error: "Digite o nome do produto (mínimo 3 letras)." }, 400);
    const t = ["livre", "otc"].includes(b.t) ? b.t : "livre";
    const o = (Array.isArray(b.o) ? b.o : []).slice(0, 10).map((x) => [String(x[0]).slice(0, 10), Math.round(+x[1] * 100) / 100, x[2] ? 1 : 0, 1]).filter((x) => x[0] && x[1] > 0);
    if (!o.length) return json({ error: "Digite um preço válido e escolha ao menos uma farmácia." }, 400);
    const img = typeof b.img === "string" && /^data:image\/(jpeg|png|webp);base64,/.test(b.img) && b.img.length < 400000 ? b.img : null;
    if (b.img && !img) return json({ error: "Não consegui usar essa foto. Tente outra imagem (JPG, PNG ou WebP)." }, 400);
    const d = JSON.stringify({ n, b: br || "FARMA+", c: String(b.c || "A").slice(0, 1), t, o });
    if (b.id) {
      await db.prepare("UPDATE products SET data=?1, img=COALESCE(?2,img) WHERE id=?3").bind(d, img, +b.id).run();
      return json({ ok: true });
    }
    await db.prepare("INSERT INTO products (data,img,created_at) VALUES (?1,?2,?3)").bind(d, img, now()).run();
    return json({ ok: true });
    } catch (e) {
      return json({ error: "Não foi possível salvar o produto: " + String((e && e.message) || e).slice(0, 120) }, 500);
    }
  }
  if (admin && m === "DELETE" && what === "product") {
    await db.prepare("DELETE FROM products WHERE id=?1").bind(+b.id).run();
    await db.prepare("DELETE FROM promos WHERE pid=?1").bind(1000 + +b.id).run();
    return json({ ok: true });
  }
  if (admin && m === "POST" && what === "promo") {
    const pid = +b.pid, pct = Math.max(1, Math.min(90, +b.pct || 0));
    if (!pid || !pct) return json({ error: "Escolha o produto e o % de desconto." }, 400);
    await db.prepare("INSERT OR REPLACE INTO promos (pid,pct,label,created_at) VALUES (?1,?2,?3,?4)").bind(pid, pct, String(b.label || "").slice(0, 40), now()).run();
    return json({ ok: true });
  }
  if (admin && m === "DELETE" && what === "promo") {
    await db.prepare("DELETE FROM promos WHERE pid=?1").bind(+b.pid).run();
    return json({ ok: true });
  }
  return json({ error: "Ação inválida." }, 400);
}
