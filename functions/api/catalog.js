import { json } from "./_lib.js";
// Público: produtos novos e promoções criados pelo administrador (?img=ID devolve a foto).
export async function onRequestGet({ request, env }) {
  const db = env.DB;
  if (!db) return json({ products: [], promos: [] });
  const url = new URL(request.url), im = url.searchParams.get("img");
  try {
    if (im) {
      const r = await db.prepare("SELECT img FROM products WHERE id=?1").bind(+im).first();
      const m = r && r.img && r.img.match(/^data:(image\/[a-z]+);base64,(.+)$/);
      if (!m) return new Response("", { status: 404 });
      const bin = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
      return new Response(bin, { headers: { "Content-Type": m[1], "Cache-Control": "public, max-age=300" } });
    }
    const p = await db.prepare("SELECT id,data,CASE WHEN img IS NULL THEN 0 ELSE 1 END AS hasimg FROM products").all();
    const q = await db.prepare("SELECT pid,pct,label FROM promos").all();
    return json({ products: p.results.map((r) => ({ ...JSON.parse(r.data), id: 1000 + r.id, rid: r.id, img: !!r.hasimg })), promos: q.results });
  } catch {
    return json({ products: [], promos: [] });
  }
}
