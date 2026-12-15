/**
 * CHASEP Oficina · push. A Alejandro: a sus equipos de siempre, con su silencio (lo que cae de 22:00 a 6:00 espera en
 * oficina_avisos_cola y sale en el primer disparo del cron después). A ella: a los equipos de oficina. En ensayo no sale nada.
 */
import { leerConfig } from "../config";
import { contarPorReenviar, enviarATodos } from "../notificar";
import { enSilencio } from "../silencio";
import { enviarPush, type Suscripcion } from "../webpush";

export type Ajustes = {
  nombre: string;
  admin_nombre: string;
  admin_correo: string;
  recargo: number;
  dias_aviso: number;
  dias_limite: number;
  umbral_pct: number;
  caja_pct: number;
  correo_activo: number;
  icloud_activo: number;
  ensayo: number;
  rentas_desde: string;
};

export async function leerAjustes(db: D1Database): Promise<Ajustes> {
  return (await db.prepare("SELECT * FROM oficina_ajustes WHERE id = 1").first<Ajustes>())!;
}

/** Aviso a Alejandro. `clave` evita repetir el mismo aviso en la cola. */
export async function avisarAlex(env: Cloudflare.Env, clave: string, titulo: string, cuerpo: string, ahoraMs = Date.now()): Promise<{ enviados: number; encolado?: boolean }> {
  if ((await leerAjustes(env.DB)).ensayo) return { enviados: 0 };
  const config = await leerConfig(env.DB);
  if (enSilencio(config.silencio, ahoraMs)) {
    await env.DB
      .prepare("INSERT INTO oficina_avisos_cola (clave, titulo, cuerpo, creado) VALUES (?, ?, ?, ?) ON CONFLICT (clave) DO NOTHING")
      .bind(clave, titulo, cuerpo, new Date(ahoraMs).toISOString())
      .run();
    return { enviados: 0, encolado: true };
  }
  const { enviados } = await enviarATodos(env, { titulo, cuerpo, url: "#/oficina", badge: await contarPorReenviar(env.DB), tag: `oficina-${clave}` });
  return { enviados };
}

/** Saca la cola de avisos a Alejandro si ya terminó su silencio. */
export async function vaciarCola(env: Cloudflare.Env, ahoraMs: number): Promise<void> {
  const config = await leerConfig(env.DB);
  if (enSilencio(config.silencio, ahoraMs)) return;
  const { results } = await env.DB.prepare("SELECT clave, titulo, cuerpo FROM oficina_avisos_cola ORDER BY creado").all<{ clave: string; titulo: string; cuerpo: string }>();
  for (const a of results) {
    await env.DB.prepare("DELETE FROM oficina_avisos_cola WHERE clave = ?").bind(a.clave).run();
    await enviarATodos(env, { titulo: a.titulo, cuerpo: a.cuerpo, url: "#/oficina", badge: await contarPorReenviar(env.DB), tag: `oficina-${a.clave}` });
  }
}

/** Aviso a los equipos de oficina. Un equipo que ya no existe para el servicio de push (404/410) se borra. */
export async function avisarElla(env: Cloudflare.Env, titulo: string, cuerpo: string): Promise<{ enviados: number }> {
  if ((await leerAjustes(env.DB)).ensayo) return { enviados: 0 };
  const { results } = await env.DB.prepare("SELECT endpoint, p256dh, auth FROM oficina_suscripciones").all<Suscripcion>();
  let enviados = 0;
  for (const s of results) {
    try {
      const status = await enviarPush(s, { titulo, cuerpo, url: "#/", badge: 0, tag: "oficina" }, env);
      if (status >= 200 && status < 300) enviados++;
      else if (status === 404 || status === 410) await env.DB.prepare("DELETE FROM oficina_suscripciones WHERE endpoint = ?").bind(s.endpoint).run();
    } catch (e) {
      console.error("push oficina", e);
    }
  }
  return { enviados };
}
