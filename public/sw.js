// FARMA+ — service worker simples e seguro.
// - Páginas: sempre busca a versão mais nova na internet (assim as atualizações chegam na hora);
//   só usa a cópia guardada quando o celular está sem conexão.
// - Fotos e logos: guardadas para abrir mais rápido.
// - /api/ (login, pedidos, conta): NUNCA é guardado.
const V = "farma-app-v2";
self.addEventListener("install", (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(V).then((c) => c.addAll(["/", "/logos/app-192.png"])).catch(() => {}));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== V).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});
self.addEventListener("fetch", (e) => {
  const r = e.request;
  if (r.method !== "GET") return;
  const u = new URL(r.url);
  if (u.origin !== location.origin || u.pathname.startsWith("/api/")) return;
  if (r.mode === "navigate") {
    e.respondWith(
      fetch(r)
        .then((res) => {
          if (res.ok) { const c = res.clone(); caches.open(V).then((x) => x.put("/", c)); }
          return res;
        })
        .catch(() =>
          caches.match("/").then(
            (x) => x || new Response("Sem conexão. Abra o app de novo quando estiver online.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } })
          )
        )
    );
    return;
  }
  if (/^\/(logos|produtos)\//.test(u.pathname)) {
    // Mostra a cópia guardada na hora e já atualiza em segundo plano (logos novas chegam na visita seguinte).
    e.respondWith(
      caches.open(V).then(async (c) => {
        const hit = await c.match(r);
        const net = fetch(r).then((res) => { if (res.ok) c.put(r, res.clone()); return res; }).catch(() => hit || Response.error());
        return hit || net;
      })
    );
  }
});
