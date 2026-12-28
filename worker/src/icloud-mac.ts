/**
 * iCloud desde la app Mail de la Mac mini (26-dic-2026). Desde que Alejandro restableció su Apple ID (22-dic-2026)
 * iCloud ya no acepta la contraseña de app, y él no quiere dar otra. Así que el watcher le pregunta a la app Mail de la
 * Mac mini (que ya tiene su cuenta abierta) por los correos de iCloud de los últimos `DIAS` días y los sube aquí
 * (`POST /ingest/icloud/correos`): de quién, asunto, fecha, leído, respondido y el texto. La app los lee de D1.
 *
 * Solo lectura: nada vuelve a iCloud. "Marcar leído" en la app solo cambia `leido_app` (lo que diga Mail no se toca).
 * Mientras exista `config.icloud_mac` (lo deja la primera subida), las rutas de iCloud leen de aquí y no por IMAP.
 */
import { Hono } from "hono";
import { paginaCorreo, tieneImagenesRemotas } from "./gmail-mime";
import type { Mensaje } from "./gmail";
import { exigirIngest } from "./ingest";

type Ambiente = { Bindings: Cloudflare.Env };

export const CLAVE = "icloud_mac";
export const DIAS = 14;
export const MAX_CORREOS = 800;
const MAX_TEXTO = 20_000;
/** El HTML de un correo (28-dic-2026); uno más grande se queda solo con el texto. */
export const MAX_HTML = 300_000;
const POR_PAGINA = 20;
const ID = /^ic-0-\d{1,10}$/;
const MS_DIA = 86_400_000;

export type EstadoMac = { ultimo: string; correo: string | null; n: number };
type Fila = {
  id: string; message_id: string | null; buzon: string; de_nombre: string; de_correo: string; para: string; cc: string;
  asunto: string; fecha: string; leido: number; respondido: number; leido_app: number; texto: string | null; adjuntos: string;
  tiene_html?: number;
};
/** Todo menos el HTML (que solo se lee al abrir el correo). */
const COLUMNAS = `id, message_id, buzon, de_nombre, de_correo, para, cc, asunto, fecha, leido, respondido, leido_app, texto, adjuntos,
  html IS NOT NULL AS tiene_html`;

/** Lo que dejó la última subida de la Mac, o null si nunca ha subido (entonces iCloud va por IMAP). */
export async function estadoMac(env: Cloudflare.Env): Promise<EstadoMac | null> {
  const f = await env.DB.prepare("SELECT valor FROM config WHERE clave = ?").bind(CLAVE).first<{ valor: string }>();
  if (!f?.valor) return null;
  try {
    const v = JSON.parse(f.valor) as EstadoMac;
    return typeof v?.ultimo === "string" ? v : null;
  } catch {
    return null;
  }
}

const sinLeer = (f: Pick<Fila, "leido" | "respondido" | "leido_app">) => !f.leido && !f.respondido && !f.leido_app;

function aMensaje(f: Fila): Mensaje {
  return {
    id: f.id,
    hilo: f.id,
    de: { nombre: f.de_nombre || f.de_correo || "(sin remitente)", correo: f.de_correo },
    asunto: f.asunto || "(sin asunto)",
    fecha: f.fecha,
    extracto: "",
    no_leido: sinLeer(f),
    estrella: false,
    aviso: false,
  };
}

/** Cursor de página: fecha (ms) e id del último que ya se vio, como en icloud.ts. */
const CURSOR = /^(\d{1,15})_(ic-[0-9a-fx-]{3,420})$/;

export async function listar(
  env: Cloudflare.Env,
  op: { dias: number; noLeidos: boolean; pagina: string | null; ahoraMs?: number },
): Promise<{ mensajes: Mensaje[]; siguiente: string | null }> {
  const desde = new Date((op.ahoraMs ?? Date.now()) - op.dias * MS_DIA).toISOString();
  const c = op.pagina ? CURSOR.exec(op.pagina) : null;
  const antes = c ? new Date(Number(c[1])).toISOString() : null;
  const filas = (
    await env.DB.prepare(
      `SELECT ${COLUMNAS} FROM icloud_correos WHERE fecha >= ?1
         AND (?2 IS NULL OR fecha < ?2 OR (fecha = ?2 AND id < ?3))
         AND (?4 = 0 OR (leido = 0 AND respondido = 0 AND leido_app = 0))
       ORDER BY fecha DESC, id DESC LIMIT ?5`,
    ).bind(desde, antes, c ? c[2] : "", op.noLeidos ? 1 : 0, POR_PAGINA + 1).all<Fila>()
  ).results;
  const pagina = filas.slice(0, POR_PAGINA);
  const ultimo = pagina[pagina.length - 1];
  return {
    mensajes: pagina.map(aMensaje),
    siguiente: filas.length > POR_PAGINA && ultimo ? `${Date.parse(ultimo.fecha)}_${ultimo.id}` : null,
  };
}

async function filasDe(env: Cloudflare.Env, ids: string[]): Promise<Fila[]> {
  if (!ids.length) return [];
  return (
    await env.DB.prepare(`SELECT ${COLUMNAS} FROM icloud_correos WHERE id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ids)).all<Fila>()
  ).results;
}

export async function sinLeerDe(env: Cloudflare.Env, ids: string[]): Promise<Set<string>> {
  return new Set((await filasDe(env, ids)).filter(sinLeer).map((f) => f.id));
}

export async function respondidosDe(env: Cloudflare.Env, ids: string[]): Promise<Set<string>> {
  return new Set((await filasDe(env, ids)).filter((f) => f.respondido).map((f) => f.id));
}

/** Un correo, o null si ya no está (pasaron los 14 días o Mail ya no lo tiene). */
const htmlDe = async (env: Cloudflare.Env, id: string) =>
  (await env.DB.prepare("SELECT html FROM icloud_correos WHERE id = ?").bind(id).first<{ html: string | null }>())?.html ?? null;

export async function leer(env: Cloudflare.Env, id: string) {
  const [f] = await filasDe(env, [id]);
  if (!f) return null;
  const html = f.tiene_html ? await htmlDe(env, id) : null;
  let adjuntos: { nombre: string; tamano: number }[] = [];
  try {
    adjuntos = (JSON.parse(f.adjuntos) as unknown[])
      .filter((a): a is { nombre: string; tamano?: number } => typeof (a as { nombre?: unknown })?.nombre === "string")
      .map((a) => ({ nombre: a.nombre, tamano: Number(a.tamano) || 0 }));
  } catch { /* adjuntos raros: sin lista */ }
  return {
    ...aMensaje(f),
    extracto: (f.texto ?? "").replace(/\s+/g, " ").trim().slice(0, 200),
    para: f.para,
    cc: f.cc,
    en_recibidos: f.buzon.toUpperCase() === "INBOX",
    adjuntos,
    html: html !== null,
    imagenes_remotas: html !== null && tieneImagenesRemotas(html),
    baja: false,
    respuesta: { asunto: "", para: [], cc_todos: [] },
    message_id: f.message_id,
    /** De la Mac mini: con su diseño si Mail lo tiene en HTML (28-dic-2026); si no, el texto. */
    desde_mac: true,
  };
}

export async function pagina(env: Cloudflare.Env, id: string): Promise<string | null> {
  const [f] = await filasDe(env, [id]);
  if (!f) return null;
  const html = f.tiene_html ? await htmlDe(env, id) : null;
  return paginaCorreo(html ? { tipo: "html", contenido: html } : f.texto ? { tipo: "texto", contenido: f.texto } : null);
}

/** "Marcar leído" en la app: solo aquí (iCloud no se toca). false si ese correo ya no está. */
export async function marcarLeido(env: Cloudflare.Env, id: string, leido: boolean): Promise<boolean> {
  const r = await env.DB.prepare("UPDATE icloud_correos SET leido_app = ? WHERE id = ?").bind(leido ? 1 : 0, id).run();
  return (r.meta.changes ?? 0) > 0;
}

/** Importantes: los de las últimas 24 h que `falta` diga, con el inicio de su texto. */
export async function recientes(
  env: Cloudflare.Env,
  falta: (ids: string[]) => Promise<Set<string>>,
  op: { ahoraMs: number; max?: number; maxTexto?: number },
): Promise<{ m: Mensaje; texto: string }[]> {
  const filas = (
    await env.DB.prepare("SELECT * FROM icloud_correos WHERE fecha >= ? ORDER BY fecha DESC LIMIT 200")
      .bind(new Date(op.ahoraMs - MS_DIA).toISOString()).all<Fila>()
  ).results;
  const pendientes = await falta(filas.map((f) => f.id));
  return filas
    .filter((f) => pendientes.has(f.id))
    .slice(0, op.max ?? 20)
    .map((f) => ({ m: aMensaje(f), texto: (f.texto ?? "").replace(/[ \t\r\f\v]+/g, " ").replace(/\s*\n\s*/g, "\n").trim().slice(0, op.maxTexto ?? 1500) }));
}

// --- La subida del watcher.

const texto = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
const fechaIso = (v: unknown) => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);

export type CorreoSubido = {
  id: string; message_id: string | null; buzon: string; de_nombre: string; de_correo: string; para: string; cc: string;
  asunto: string; fecha: string; leido: number; respondido: number; texto: string | null; adjuntos: string;
  /** El HTML (null si no tiene o no cabe) y `formato` 1 si el watcher ya manda el campo `html` (aunque sea null). */
  html: string | null; formato: number | null;
};

/** Valida un correo del watcher; null si no sirve. `texto` null = conservar el que ya está. */
export function correoValido(x: unknown): CorreoSubido | null {
  const o = x as Record<string, unknown> | null;
  if (!o || typeof o !== "object" || typeof o.id !== "string" || !ID.test(o.id)) return null;
  const fecha = fechaIso(o.fecha);
  if (!fecha) return null;
  const adjuntos = Array.isArray(o.adjuntos)
    ? o.adjuntos.slice(0, 30).filter((a) => typeof (a as { nombre?: unknown })?.nombre === "string")
      .map((a) => ({ nombre: texto((a as { nombre: string }).nombre, 200), tamano: Number((a as { tamano?: unknown }).tamano) || 0 }))
    : [];
  return {
    id: o.id,
    message_id: texto(o.message_id, 500) || null,
    buzon: texto(o.buzon, 200) || "INBOX",
    de_nombre: texto(o.de_nombre, 200),
    de_correo: texto(o.de_correo, 320).toLowerCase(),
    para: texto(o.para, 2000),
    cc: texto(o.cc, 2000),
    asunto: texto(o.asunto, 500),
    fecha,
    leido: o.leido ? 1 : 0,
    respondido: o.respondido ? 1 : 0,
    texto: typeof o.texto === "string" ? o.texto.slice(0, MAX_TEXTO) : null,
    adjuntos: JSON.stringify(adjuntos),
    html: typeof o.texto === "string" && typeof o.html === "string" && o.html.length <= MAX_HTML ? o.html : null,
    formato: typeof o.texto === "string" && "html" in o ? 1 : null,
  };
}

export const icloudMac = new Hono<Ambiente>();

/**
 * `{ correo?, ids: [todos los que Mail tiene en la ventana], correos: [{ id, fecha, … }] }`. `ids` borra de D1 lo que
 * Mail ya no tiene en los últimos `DIAS` días (se borró o se movió a una carpeta que no se lee); lo de antes se borra solo.
 */
icloudMac.post("/ingest/icloud/correos", exigirIngest, async (c) => {
  const b = (await c.req.json().catch(() => null)) as { correo?: unknown; ids?: unknown; correos?: unknown } | null;
  if (!b || !Array.isArray(b.correos) || !Array.isArray(b.ids)) return c.json({ error: "Faltan correos o ids" }, 400);
  if (b.ids.length > MAX_CORREOS || b.correos.length > MAX_CORREOS) return c.json({ error: `Hasta ${MAX_CORREOS}` }, 400);
  const ids = b.ids.filter((x): x is string => typeof x === "string" && ID.test(x));
  const correos = b.correos.map(correoValido).filter((x): x is CorreoSubido => x !== null);
  const ahora = new Date();
  const desde = new Date(ahora.getTime() - DIAS * MS_DIA).toISOString();
  const previo = await estadoMac(c.env);
  const estado: EstadoMac = { ultimo: ahora.toISOString(), correo: texto(b.correo, 320) || previo?.correo || null, n: ids.length };
  const hechos = await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO icloud_correos (id, message_id, buzon, de_nombre, de_correo, para, cc, asunto, fecha, leido, respondido, texto, adjuntos, subido,
         html, formato)
       SELECT json_extract(value,'$.id'), json_extract(value,'$.message_id'), json_extract(value,'$.buzon'), json_extract(value,'$.de_nombre'),
              json_extract(value,'$.de_correo'), json_extract(value,'$.para'), json_extract(value,'$.cc'), json_extract(value,'$.asunto'),
              json_extract(value,'$.fecha'), json_extract(value,'$.leido'), json_extract(value,'$.respondido'), json_extract(value,'$.texto'),
              json_extract(value,'$.adjuntos'), ?2, json_extract(value,'$.html'), json_extract(value,'$.formato')
       FROM json_each(?1) WHERE json_extract(value,'$.fecha') >= ?3
       ON CONFLICT (id) DO UPDATE SET message_id = excluded.message_id, buzon = excluded.buzon, de_nombre = excluded.de_nombre,
         de_correo = excluded.de_correo, para = CASE WHEN excluded.texto IS NULL THEN icloud_correos.para ELSE excluded.para END,
         cc = CASE WHEN excluded.texto IS NULL THEN icloud_correos.cc ELSE excluded.cc END, asunto = excluded.asunto,
         fecha = excluded.fecha, leido = excluded.leido, respondido = excluded.respondido,
         texto = COALESCE(excluded.texto, icloud_correos.texto),
         adjuntos = CASE WHEN excluded.texto IS NULL THEN icloud_correos.adjuntos ELSE excluded.adjuntos END, subido = excluded.subido,
         html = CASE WHEN excluded.texto IS NULL THEN icloud_correos.html ELSE excluded.html END,
         formato = CASE WHEN excluded.texto IS NULL THEN icloud_correos.formato ELSE excluded.formato END
       -- Solo se reescribe lo que cambió: cada subida trae los ~300 correos de la ventana y el plan gratis de D1
       -- da 100 mil filas escritas al día (el 28-dic-2026 se acabaron y la app dejó de abrir).
       WHERE icloud_correos.message_id IS NOT excluded.message_id OR icloud_correos.buzon IS NOT excluded.buzon
         OR icloud_correos.de_nombre IS NOT excluded.de_nombre OR icloud_correos.de_correo IS NOT excluded.de_correo
         OR icloud_correos.asunto IS NOT excluded.asunto OR icloud_correos.fecha IS NOT excluded.fecha
         OR icloud_correos.leido IS NOT excluded.leido OR icloud_correos.respondido IS NOT excluded.respondido
         OR (excluded.texto IS NOT NULL AND (icloud_correos.texto IS NOT excluded.texto OR icloud_correos.para IS NOT excluded.para
           OR icloud_correos.cc IS NOT excluded.cc OR icloud_correos.adjuntos IS NOT excluded.adjuntos
           OR icloud_correos.html IS NOT excluded.html OR icloud_correos.formato IS NOT excluded.formato))`,
    ).bind(JSON.stringify(correos), ahora.toISOString(), desde),
    c.env.DB.prepare("DELETE FROM icloud_correos WHERE fecha < ?1 OR id NOT IN (SELECT value FROM json_each(?2))").bind(desde, JSON.stringify(ids)),
    c.env.DB.prepare(
      "INSERT INTO config (clave, valor, actualizado) VALUES (?1, ?2, ?3) ON CONFLICT (clave) DO UPDATE SET valor = excluded.valor, actualizado = excluded.actualizado",
    ).bind(CLAVE, JSON.stringify(estado), ahora.toISOString()),
  ]);
  // Lo que ya está y Mail no mandó con texto (ya lo tenía): para que el watcher no vuelva a pedirle el texto a Mail.
  // Los subidos antes del 28-dic-2026 (sin `formato`) se vuelven a pedir, para traer su HTML.
  const conTexto = (
    await c.env.DB.prepare("SELECT id FROM icloud_correos WHERE texto IS NOT NULL AND formato = 1").all<{ id: string }>()
  ).results.map((f) => f.id);
  // Filas que se escribieron de verdad (sin contar el estado en config): para vigilar el límite diario de D1.
  const escritos = (hechos[0]?.meta?.rows_written ?? 0) + (hechos[1]?.meta?.rows_written ?? 0);
  return c.json({ ok: true, guardados: correos.length, escritos, con_texto: conTexto });
});

export const esIdMac = (id: string) => ID.test(id);
