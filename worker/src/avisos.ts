// Fase 2: equipos que reciben avisos (Web Push) y el envío a todos ellos.
import { Hono } from "hono";
import { exigirSesion } from "./auth";
import { ahoraISO, deBase64Url, sha256Hex } from "./util";
import { enviarPush } from "./webpush";
import type { DatosAviso, Suscripcion } from "./webpush";

type Ambiente = { Bindings: Cloudflare.Env; Variables: { sesionHash: string } };

export const avisos = new Hono<Ambiente>();

avisos.get("/vapid", (c) => c.json({ publica: c.env.VAPID_PUBLICA }));

avisos.use("/subscribe", exigirSesion);
avisos.use("/subscribe/*", exigirSesion);

/** Tarjetas por reenviar en la bandeja: el número del ícono. */
export async function contarPorReenviar(db: D1Database): Promise<number> {
  const f = await db.prepare("SELECT count(*) AS n FROM cards WHERE estado = 'por_reenviar' AND en_bandeja = 1").first<{ n: number }>();
  return f?.n ?? 0;
}

/**
 * Manda el aviso a todos los equipos, en paralelo. Un 404 o 410 quiere decir que el equipo ya no
 * existe para el servicio de push: se borra. Una falla de un equipo no detiene a los demás.
 */
export async function enviarATodos(env: Cloudflare.Env, datos: DatosAviso): Promise<{ enviados: number; fallidos: number }> {
  const { results } = await env.DB.prepare("SELECT endpoint, p256dh, auth FROM suscripciones").all<Suscripcion>();
  const resultados = await Promise.all(
    results.map(async (s) => {
      let status: number;
      try {
        status = await enviarPush(s, datos, env);
      } catch (e) {
        await env.DB.prepare("UPDATE suscripciones SET ultimo_error = ? WHERE endpoint = ?")
          .bind(`${ahoraISO()} ${String(e).slice(0, 200)}`, s.endpoint)
          .run();
        return false;
      }
      if (status >= 200 && status < 300) {
        await env.DB.prepare("UPDATE suscripciones SET ultimo_ok = ? WHERE endpoint = ?").bind(ahoraISO(), s.endpoint).run();
        return true;
      }
      if (status === 404 || status === 410) {
        await env.DB.prepare("DELETE FROM suscripciones WHERE endpoint = ?").bind(s.endpoint).run();
      } else {
        await env.DB.prepare("UPDATE suscripciones SET ultimo_error = ? WHERE endpoint = ?")
          .bind(`${ahoraISO()} HTTP ${status}`, s.endpoint)
          .run();
      }
      return false;
    }),
  );
  const enviados = resultados.filter(Boolean).length;
  return { enviados, fallidos: resultados.length - enviados };
}

function llaveValida(s: unknown, bytes: number, primero?: number): s is string {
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
  let cuerpo: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  try {
    cuerpo = await c.req.json();
  } catch {
    return c.json({ error: "el cuerpo no es JSON" }, 400);
  }
  const { endpoint, keys } = cuerpo ?? {};
  let url: URL | null = null;
  try {
    url = typeof endpoint === "string" && endpoint.length <= 1024 ? new URL(endpoint) : null;
  } catch {
    url = null;
  }
  if (!url || url.protocol !== "https:") return c.json({ error: "endpoint" }, 400);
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
    .bind(ep, await sha256Hex(ep), keys!.p256dh, keys!.auth, yo.passkey_id, yo.equipo, ahoraISO())
    .run();
  return c.json({ ok: true }, 201);
});

avisos.get("/subscribe", async (c) => {
  const yo = await sesionYEquipo(c.env.DB, c.get("sesionHash"));
  const { results } = await c.env.DB
    .prepare("SELECT endpoint_hash, equipo, creado, ultimo_ok, passkey_id FROM suscripciones ORDER BY creado")
    .all<{ endpoint_hash: string; equipo: string; creado: string; ultimo_ok: string | null; passkey_id: string | null }>();
  return c.json({
    equipos: results.map(({ passkey_id, ...e }) => ({ ...e, este: !!yo && passkey_id === yo.passkey_id })),
  });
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
