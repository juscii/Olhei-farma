// FARMA+ contas: cadastro e login com Gmail + senha (Cloudflare Pages Functions + D1).
// Segurança: senha com PBKDF2-SHA256 + salt único, sessão em cookie HttpOnly/Secure/SameSite=Strict,
// token de sessão guardado só como hash, limite de tentativas, checagem de Origin (anti-CSRF),
// consultas SQL parametrizadas e mensagem de erro genérica no login.
const ITER = 100000; // máximo aceito pelo WebCrypto da Cloudflare
const COOKIE = "__Host-farma_s";
const SESSION_S = 60 * 60 * 24 * 30;
const enc = new TextEncoder();
const b64 = (u8) => btoa(String.fromCharCode(...u8));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const hex = (buf) => [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, "0")).join("");
const now = () => Math.floor(Date.now() / 1000);

const json = (obj, status = 200, headers = {}) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });

async function hashPw(pw, salt) {
  const k = await crypto.subtle.importKey("raw", enc.encode(pw), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ITER }, k, 256));
}
function same(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a[i] ^ b[i];
  return r === 0;
}
const sha256 = async (s) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));

// Gmail: ignora pontos e "+tag" para não deixar a mesma conta ser criada duas vezes.
function gmail(raw) {
  const e = String(raw || "").trim().toLowerCase();
  if (e.length > 80) return null;
  const m = /^([a-z0-9._+-]{1,64})@(gmail|googlemail)\.com$/.exec(e);
  if (!m) return null;
  const local = m[1].split("+")[0].replace(/\./g, "");
  if (!local) return null;
  return { email: m[1] + "@gmail.com", key: local + "@gmail.com", local };
}
const COMMON = ["1234567890", "0123456789", "senha12345", "password12", "qwertyuiop", "1q2w3e4r5t", "abc1234567", "farma12345"];
function checkPw(pw, local) {
  if (typeof pw !== "string" || pw.length < 10) return "A senha precisa ter pelo menos 10 caracteres.";
  if (pw.length > 128) return "A senha pode ter no máximo 128 caracteres.";
  const low = pw.toLowerCase();
  if (COMMON.includes(low) || /^(.)\1+$/.test(pw)) return "Essa senha é muito fácil de adivinhar. Escolha outra.";
  if (local && low.includes(local)) return "A senha não pode conter o seu e-mail.";
  if (!/[a-zA-Z]/.test(pw) || !/\d/.test(pw)) return "Use letras e números na senha.";
  return "";
}

async function tooMany(db, key, max, windowS) {
  const r = await db.prepare("SELECT COUNT(*) AS n FROM attempts WHERE k=?1 AND t>?2").bind(key, now() - windowS).first();
  return (r?.n || 0) >= max;
}
const note = (db, key) => db.prepare("INSERT INTO attempts (k,t) VALUES (?1,?2)").bind(key, now()).run();

function cookies(req) {
  const o = {};
  for (const p of (req.headers.get("Cookie") || "").split(";")) {
    const i = p.indexOf("=");
    if (i > 0) o[p.slice(0, i).trim()] = p.slice(i + 1).trim();
  }
  return o;
}
const setCookie = (v, age) => `${COOKIE}=${v}; Path=/; Max-Age=${age}; HttpOnly; Secure; SameSite=Strict`;

async function newSession(db, userId) {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const token = hex(raw);
  await db.prepare("INSERT INTO sessions (token_hash,user_id,expires_at,created_at) VALUES (?1,?2,?3,?4)")
    .bind(await sha256(token), userId, now() + SESSION_S, now()).run();
  return setCookie(token, SESSION_S);
}
async function currentUser(db, req) {
  const t = cookies(req)[COOKIE];
  if (!t || !/^[0-9a-f]{64}$/.test(t)) return null;
  return db.prepare(
    "SELECT u.id,u.nome,u.email FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?1 AND s.expires_at>?2"
  ).bind(await sha256(t), now()).first();
}

async function body(req) {
  if (!(req.headers.get("Content-Type") || "").toLowerCase().startsWith("application/json")) return null;
  try {
    const t = await req.text();
    if (t.length > 2000) return null;
    const j = JSON.parse(t);
    return j && typeof j === "object" ? j : null;
  } catch { return null; }
}

export async function onRequest({ request, env, params }) {
  const db = env.DB;
  if (!db) return json({ error: "Servidor não configurado." }, 503);
  const url = new URL(request.url);
  const route = (Array.isArray(params.path) ? params.path[0] : params.path) || "";
  const ip = request.headers.get("CF-Connecting-IP") || "0";

  if (route === "me" && request.method === "GET") {
    const u = await currentUser(db, request);
    return json(u ? { user: { nome: u.nome, email: u.email } } : { user: null });
  }

  if (request.method !== "POST") return json({ error: "método" }, 405);
  // Anti-CSRF: só aceita pedidos feitos pelo próprio site.
  const origin = request.headers.get("Origin");
  if (!origin || new URL(origin).host !== url.host) return json({ error: "Pedido recusado." }, 403);

  if (route === "logout") {
    const t = cookies(request)[COOKIE];
    if (t && /^[0-9a-f]{64}$/.test(t)) await db.prepare("DELETE FROM sessions WHERE token_hash=?1").bind(await sha256(t)).run();
    return json({ ok: true }, 200, { "Set-Cookie": setCookie("", 0) });
  }

  const b = await body(request);
  if (!b) return json({ error: "Pedido inválido." }, 400);
  if (Math.random() < 0.05) await db.prepare("DELETE FROM attempts WHERE t<?1").bind(now() - 86400).run().catch(() => {});

  if (route === "register") {
    if (await tooMany(db, "reg:" + ip, 5, 3600)) return json({ error: "Muitas tentativas. Tente de novo mais tarde." }, 429);
    await note(db, "reg:" + ip);
    const nome = String(b.nome || "").trim().replace(/\s+/g, " ");
    const g = gmail(b.email);
    if (nome.split(" ").filter((w) => w.length > 1).length < 2 || nome.length > 80) return json({ error: "Digite seu nome completo." }, 400);
    if (!g) return json({ error: "Use um e-mail do Gmail (terminado em @gmail.com)." }, 400);
    const pe = checkPw(b.senha, g.local);
    if (pe) return json({ error: pe }, 400);
    if (b.aceite !== true) return json({ error: "Aceite o uso dos seus dados para criar a conta." }, 400);
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const h = await hashPw(b.senha, salt);
    let id;
    try {
      const r = await db.prepare("INSERT INTO users (email,email_key,nome,pw_hash,pw_salt,created_at) VALUES (?1,?2,?3,?4,?5,?6)")
        .bind(g.email, g.key, nome, b64(h), b64(salt), now()).run();
      id = r.meta.last_row_id;
    } catch {
      return json({ error: "Esse Gmail já tem conta. Toque em Entrar." }, 409);
    }
    const c = await newSession(db, id);
    return json({ user: { nome, email: g.email } }, 201, { "Set-Cookie": c });
  }

  if (route === "login") {
    const g = gmail(b.email);
    const key = g ? "login:" + g.key : null;
    if ((await tooMany(db, "loginip:" + ip, 20, 900)) || (key && (await tooMany(db, key, 5, 900))))
      return json({ error: "Muitas tentativas. Aguarde 15 minutos e tente de novo." }, 429);
    const pw = typeof b.senha === "string" && b.senha.length <= 128 ? b.senha : "";
    const row = g ? await db.prepare("SELECT id,nome,email,pw_hash,pw_salt FROM users WHERE email_key=?1").bind(g.key).first() : null;
    // Gasta o mesmo tempo mesmo quando o e-mail não existe (não revela quem tem conta).
    const salt = row ? unb64(row.pw_salt) : new Uint8Array(16);
    const h = await hashPw(pw, salt);
    if (!row || !pw || !same(h, unb64(row.pw_hash))) {
      await note(db, "loginip:" + ip);
      if (key) await note(db, key);
      return json({ error: "E-mail ou senha incorretos." }, 401);
    }
    if (key) await db.prepare("DELETE FROM attempts WHERE k=?1").bind(key).run();
    const c = await newSession(db, row.id);
    return json({ user: { nome: row.nome, email: row.email } }, 200, { "Set-Cookie": c });
  }

  return json({ error: "não encontrado" }, 404);
}
