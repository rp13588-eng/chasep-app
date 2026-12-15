// Fase 2: rutas de los equipos que reciben avisos (Web Push). El envío vive en notificar.ts.
import { Hono } from "hono";
import { exigirSesion } from "./auth";
import { contarPorReenviar, enviarATodos } from "./notificar";
import { ahoraISO, deBase64Url, sha256Hex } from "./util";

type Ambiente = { Bindings: Cloudflare.Env; Variables: { sesionHash: string } };

export const avisos = new Hono<Ambiente>();

avisos.get("/vapid", (c) => c.json({ publica: c.env.VAPID_PUBLICA }));

avisos.use("/subscribe", exigirSesion);
avisos.use("/subscribe/*", exigirSesion);

// Servicios de push de los navegadores: Apple (Safari, iPhone y Mac), Google (Chrome), Mozilla y Microsoft.
// Así el Worker no manda peticiones firmadas a cualquier sitio que alguien registre.
const SERVICIOS_PUSH = ["push.apple.com", "fcm.googleapis.com", "push.services.mozilla.com", "notify.windows.com"];
export const servicioDePush = (host: string) => SERVICIOS_PUSH.some((d) => host === d || host.endsWith(`.${d}`));

export function llaveValida(s: unknown, bytes: number, primero?: number): s is string {
  if (typeof s !== "string" || !/^[A-Za-z0-9_-]+={0,2}$/.test(s)) return false;
  try {
    const b = deBase64Url(s.replace(/=+$/, ""));
    return b.length === bytes && (primero === undefined || b[0] === primero);
  } catch {
    return false;
  }
}

async function sesionYEquipo(db: D1Database, sesionHash: string) {
  return db
    .prepare("SELECT s.passkey_id, p.equipo FROM sesiones s JOIN passkeys p ON p.id = s.passkey_id WHERE s.token_hash = ?")
    .bind(sesionHash)
    .first<{ passkey_id: string; equipo: string }>();
}

avisos.post("/subscribe", async (c) => {
  let cuerpo: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown }; equipo?: unknown };
  try {
    cuerpo = await c.req.json();
  } catch {
    return c.json({ error: "el cuerpo no es JSON" }, 400);
  }
  const { endpoint, keys, equipo } = cuerpo ?? {};
  // El nombre lo manda la app (iPhone, Mac…): la passkey puede venir sincronizada de otro equipo.
  const nombre = typeof equipo === "string" ? equipo.trim() : "";
  if (equipo !== undefined && (nombre === "" || nombre.length > 60)) return c.json({ error: "equipo" }, 400);
  let url: URL | null = null;
  try {
    url = typeof endpoint === "string" && endpoint.length <= 1024 ? new URL(endpoint) : null;
  } catch {
    url = null;
  }
  if (!url || url.protocol !== "https:" || !servicioDePush(url.hostname)) return c.json({ error: "endpoint" }, 400);
  if (!llaveValida(keys?.p256dh, 65, 4)) return c.json({ error: "p256dh" }, 400);
  if (!llaveValida(keys?.auth, 16)) return c.json({ error: "auth" }, 400);

  const yo = await sesionYEquipo(c.env.DB, c.get("sesionHash"));
  if (!yo) return c.json({ error: "sesion" }, 401);
  const ep = endpoint as string;
  await c.env.DB
    .prepare(
      `INSERT INTO suscripciones (endpoint, endpoint_hash, p256dh, auth, passkey_id, equipo, creado)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth,
         passkey_id = excluded.passkey_id, equipo = excluded.equipo, ultimo_error = NULL`,
    )
    .bind(ep, await sha256Hex(ep), keys!.p256dh, keys!.auth, yo.passkey_id, nombre || yo.equipo, ahoraISO())
    .run();
  return c.json({ ok: true }, 201);
});

// La app reconoce su propio equipo comparando el SHA-256 de su endpoint con `endpoint_hash`.
avisos.get("/subscribe", async (c) => {
  const { results } = await c.env.DB
    .prepare("SELECT endpoint_hash, equipo, creado, ultimo_ok FROM suscripciones ORDER BY creado")
    .all<{ endpoint_hash: string; equipo: string; creado: string; ultimo_ok: string | null }>();
  return c.json({ equipos: results });
});

avisos.post("/subscribe/prueba", async (c) => {
  const badge = await contarPorReenviar(c.env.DB);
  const r = await enviarATodos(c.env, {
    titulo: "🔔 Aviso de prueba",
    cuerpo: "Así te llegarán las tarjetas nuevas de CHASEP Reportes.",
    url: "#/",
    badge,
    tag: "prueba",
  });
  return c.json(r);
});

avisos.delete("/subscribe/:hash", async (c) => {
  const r = await c.env.DB.prepare("DELETE FROM suscripciones WHERE endpoint_hash = ?").bind(c.req.param("hash")).run();
  return r.meta.changes > 0 ? c.body(null, 204) : c.json({ error: "no existe" }, 404);
});
