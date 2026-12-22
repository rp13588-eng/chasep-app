// Pantallas Plaud y Mis bonos (14-dic-2026). Alejandro: "quiero que en plaud vengan las últimas 10 minutas donde
// pueda verificar cosas" y "en el de bonos que me ponga el último reporte interactivo hasta donde lo tenga
// actualizado para siempre tener números".
// - GET /plaud/minutas: las 10 más recientes, juntando las tarjetas `plaud` (con sus acciones) y las minutas que
//   antes llegaban como aviso (`avisos-plaud-minuta-…`). Una minuta corregida (`…-v2`) tapa a la de antes.
// - GET /bonos/ultimo: la última tarjeta `bonos`, con su HTML (el interactivo) y su PDF, y las anteriores.
import { Hono } from "hono";
import { CABECERA, llaveVigente, SIN_LLAVE } from "./bonos-pin";
import { exigirSesion } from "./auth";
import type { AccionPlaud } from "./tipos";

export const MAX_MINUTAS = 10;
const PREFIJO_AVISO = "avisos-plaud-minuta-";

type Archivo = { nombre: string; mime: string; url: string };
export type Minuta = {
  id: string;
  titulo: string;
  fecha: string;
  kpi: string | null;
  vieja: boolean; // llegó como aviso, antes de las Acciones Plaud: sin acciones revisadas
  acciones: { total: number; listas: number; faltan: number; previstas: number } | null;
  minuta: Archivo | null; // el primer PDF
};

/** La grabación de una minuta: "avisos-plaud-minuta-2026-12-08-0902-v2" y "plaud-2026-12-08-0902" → "2026-12-08-0902". */
export const claveMinuta = (id: string) => id.replace(/^avisos-plaud-minuta-|^plaud-/, "").replace(/-v\d+$/, "");

/**
 * Una minuta por grabación: la tarjeta `plaud` (con acciones) tapa al aviso viejo de la misma grabación, y una
 * versión corregida (`-v2`, `-v3`…) tapa a la de antes. Conserva el orden recibido.
 */
export function sinRepetidas<T extends { id: string }>(filas: T[]): T[] {
  const peso = (id: string) => (id.startsWith("plaud-") ? 1000 : 0) + Number(/-v(\d+)$/.exec(id)?.[1] ?? 1);
  const mejor = new Map<string, T>();
  for (const f of filas) {
    const actual = mejor.get(claveMinuta(f.id));
    if (!actual || peso(f.id) > peso(actual.id)) mejor.set(claveMinuta(f.id), f);
  }
  return filas.filter((f) => mejor.get(claveMinuta(f.id)) === f);
}

export function cuentaAcciones(json: string | null): Minuta["acciones"] {
  if (!json) return null;
  try {
    const lista = JSON.parse(json) as AccionPlaud[];
    if (!Array.isArray(lista)) return null;
    return {
      total: lista.length,
      listas: lista.filter((a) => a.estado === "listo").length,
      faltan: lista.filter((a) => a.estado === "falta").length,
      previstas: lista.filter((a) => a.origen === "prevista").length,
    };
  } catch {
    return null;
  }
}

async function archivosDe(db: D1Database, ids: string[], origen: string): Promise<Map<string, Archivo[]>> {
  const mapa = new Map<string, Archivo[]>();
  if (!ids.length) return mapa;
  const { results } = await db
    .prepare(`SELECT card_id, nombre, mime, token_url FROM card_archivos WHERE card_id IN (${ids.map(() => "?").join(",")}) ORDER BY card_id, orden`)
    .bind(...ids)
    .all<{ card_id: string; nombre: string; mime: string; token_url: string }>();
  for (const a of results) {
    if (!mapa.has(a.card_id)) mapa.set(a.card_id, []);
    mapa.get(a.card_id)!.push({ nombre: a.nombre, mime: a.mime, url: `${origen}/f/${a.token_url}` });
  }
  return mapa;
}

const esPdf = (a: Archivo) => a.mime === "application/pdf" || /\.pdf$/i.test(a.nombre);
const esHtml = (a: Archivo) => a.mime.startsWith("text/html") || /\.html?$/i.test(a.nombre);

export async function leerMinutas(db: D1Database, origen: string): Promise<Minuta[]> {
  // Se piden de más por si hay versiones repetidas; luego se recorta a 10.
  const { results } = await db
    .prepare(
      `SELECT id, tipo, titulo, fecha, kpi, acciones FROM cards
        WHERE tipo = 'plaud' OR (tipo = 'avisos' AND substr(id, 1, ?) = ?)
        ORDER BY fecha DESC, id DESC LIMIT ?`,
    )
    .bind(PREFIJO_AVISO.length, PREFIJO_AVISO, MAX_MINUTAS * 3)
    .all<{ id: string; tipo: string; titulo: string; fecha: string; kpi: string | null; acciones: string | null }>();
  const filas = sinRepetidas(results).slice(0, MAX_MINUTAS);
  const archivos = await archivosDe(db, filas.map((f) => f.id), origen);
  return filas.map((f) => ({
    id: f.id,
    titulo: f.titulo,
    fecha: f.fecha,
    kpi: f.kpi,
    vieja: f.tipo !== "plaud",
    acciones: f.tipo === "plaud" ? cuentaAcciones(f.acciones) ?? { total: 0, listas: 0, faltan: 0, previstas: 0 } : null,
    minuta: (archivos.get(f.id) ?? []).find(esPdf) ?? null,
  }));
}

export type Bonos = {
  ultimo: { id: string; titulo: string; fecha: string; kpi: string | null; pie: string; html: Archivo | null; pdf: Archivo | null } | null;
  anteriores: { id: string; titulo: string; fecha: string }[];
};

export async function leerBonos(db: D1Database, origen: string): Promise<Bonos> {
  const { results } = await db
    .prepare("SELECT id, titulo, fecha, kpi, pie FROM cards WHERE tipo = 'bonos' ORDER BY fecha DESC, id DESC LIMIT 13")
    .all<{ id: string; titulo: string; fecha: string; kpi: string | null; pie: string | null }>();
  const [u, ...resto] = results;
  if (!u) return { ultimo: null, anteriores: [] };
  const archivos = (await archivosDe(db, [u.id], origen)).get(u.id) ?? [];
  return {
    ultimo: { id: u.id, titulo: u.titulo, fecha: u.fecha, kpi: u.kpi, pie: u.pie ?? "", html: archivos.find(esHtml) ?? null, pdf: archivos.find(esPdf) ?? null },
    anteriores: resto.map((r) => ({ id: r.id, titulo: r.titulo, fecha: r.fecha })),
  };
}

export const minutas = new Hono<{ Bindings: Cloudflare.Env }>();
minutas.get("/plaud/minutas", exigirSesion, async (c) => c.json({ minutas: await leerMinutas(c.env.DB, new URL(c.req.url).origin) }));
minutas.get("/bonos/ultimo", exigirSesion, async (c) => {
  if (!(await llaveVigente(c.env.DB, c.req.header(CABECERA)))) return c.json(SIN_LLAVE, 423);
  return c.json(await leerBonos(c.env.DB, new URL(c.req.url).origin));
});
