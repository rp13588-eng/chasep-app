/**
 * CHASEP Oficina · padrón de distribuidores: el archivo de Drive de distribuidores (pestañas CHASEP y MEJAB: ID, nombre,
 * nivel y sucursal), leído una vez al día con la conexión de Google de Alejandro (permiso `spreadsheets.readonly`; nunca se
 * escribe en el archivo). Al dar de alta un distribuidor, la administradora escribe su ID y se llenan nombre, nivel y renta
 * (DJ: `renta_dj`; cualquier otro nivel es autorizado: `renta_autorizado`). El id del archivo vive en oficina_config.
 * Sin archivo, sin permiso o con error, todo sigue como antes: ella captura a mano.
 */
import { Hono } from "hono";
import { exigirSesion } from "../auth";
import { cuenta, pedirConAcceso, tieneHojas } from "../gmail";
import { exigirIngest } from "../ingest";
import { exigirOficina, type AmbienteAdmin, type AmbienteOficina } from "./acceso";
import type { Ajustes } from "./avisar";
import { leerAjustes } from "./avisar";
import { cuerpo, texto } from "./valida";

export type FilaPadron = { numero: string; nombre: string; nivel: string; sucursal: string; red: string };
export type Sugerencia = FilaPadron & { renta: number; otra_sucursal: boolean };
export type EstadoPadron = { fecha: string; n: number; error: string | null };

export const PESTANAS = ["CHASEP", "MEJAB"];
const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";

/** Mayúsculas, sin acentos ni espacios de más: "Boulevares " y "BOULEVARES" son la misma sucursal. */
export const normal = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim().toUpperCase();

export const rentaDeNivel = (nivel: string, aj: Pick<Ajustes, "renta_dj" | "renta_autorizado">) => (normal(nivel) === "DJ" ? aj.renta_dj : aj.renta_autorizado);

/** El id del archivo a partir de un link de Google Sheets o del id solo; null si no parece ninguno. */
export function idDeArchivo(v: string): string | null {
  const m = /\/d\/([\w-]{20,})/.exec(v) ?? /^([\w-]{20,})$/.exec(v.trim());
  return m ? m[1] : null;
}

/** Las filas de una pestaña: busca las columnas por su encabezado (ID_Distribuidor, Nombre, NIVEL, SUCURSAL). */
export function filasDeHoja(valores: string[][], red: string): FilaPadron[] {
  const cab = (valores[0] ?? []).map((c) => normal(String(c ?? "")));
  const col = (n: string) => cab.findIndex((c) => c === n);
  const [iId, iNombre, iNivel, iSuc] = [col("ID_DISTRIBUIDOR"), col("NOMBRE"), col("NIVEL"), col("SUCURSAL")];
  if (iId < 0 || iNombre < 0) return [];
  const filas: FilaPadron[] = [];
  for (const f of valores.slice(1)) {
    const numero = String(f[iId] ?? "").trim();
    const nombre = String(f[iNombre] ?? "").replace(/\s+/g, " ").trim();
    if (!/^\d{1,10}$/.test(numero) || !nombre) continue;
    filas.push({ numero, nombre: nombre.slice(0, 80), nivel: normal(String(f[iNivel] ?? "")).slice(0, 20), sucursal: normal(String(f[iSuc] ?? "")).slice(0, 40), red });
  }
  return filas;
}

async function config(db: D1Database, clave: string): Promise<string | null> {
  return (await db.prepare("SELECT valor FROM oficina_config WHERE clave = ?").bind(clave).first<{ valor: string }>())?.valor ?? null;
}
const ponerConfig = (db: D1Database, clave: string, valor: string) =>
  db.prepare("INSERT INTO oficina_config (clave, valor) VALUES (?, ?) ON CONFLICT (clave) DO UPDATE SET valor = excluded.valor").bind(clave, valor);

export async function estadoPadron(db: D1Database): Promise<EstadoPadron | null> {
  const v = await config(db, "padron_estado");
  return v ? (JSON.parse(v) as EstadoPadron) : null;
}

/** Cambia todo el padrón por `filas` (un número repetido se queda con la primera). Una lista vacía no borra nada. */
export async function guardarPadron(db: D1Database, filas: FilaPadron[]): Promise<number> {
  const vistas = new Map<string, FilaPadron>();
  for (const f of filas) if (!vistas.has(f.numero)) vistas.set(f.numero, f);
  const lista = [...vistas.values()];
  if (!lista.length) return 0;
  const ahora = new Date().toISOString();
  const pasos = [db.prepare("DELETE FROM oficina_padron")];
  for (const f of lista)
    pasos.push(db.prepare("INSERT INTO oficina_padron (numero, nombre, nivel, sucursal, red, actualizado) VALUES (?, ?, ?, ?, ?, ?)").bind(f.numero, f.nombre, f.nivel, f.sucursal, f.red, ahora));
  pasos.push(ponerConfig(db, "padron_estado", JSON.stringify({ fecha: ahora, n: lista.length, error: null } satisfies EstadoPadron)));
  await db.batch(pasos);
  return lista.length;
}

type Pedir = (env: Cloudflare.Env, url: string) => Promise<Response>;

export type Hojas = { ok: true; rangos: string[][][] } | { ok: false; error: string };

/**
 * Las pestañas CHASEP y MEJAB del archivo de Drive (A1:H3000, en ese orden). Nunca lanza. También la usa el organigrama
 * del Drive (organigrama-drive.ts), que lee el mismo archivo.
 */
export async function leerHojas(env: Cloudflare.Env, pedir: Pedir = pedirConAcceso): Promise<Hojas> {
  const archivo = await config(env.DB, "padron_archivo");
  if (!archivo) return { ok: false, error: "sin_archivo" };
  try {
    if (pedir === pedirConAcceso && !tieneHojas(await cuenta(env))) return { ok: false, error: "sin_permiso" };
    const p = new URLSearchParams();
    for (const t of PESTANAS) p.append("ranges", `'${t}'!A1:H3000`);
    const r = await pedir(env, `${SHEETS}/${encodeURIComponent(archivo)}/values:batchGet?${p}`);
    if (r.status === 403) return { ok: false, error: "sin_permiso" };
    if (!r.ok) return { ok: false, error: `google_${r.status}` };
    const datos = (await r.json()) as { valueRanges?: { values?: string[][] }[] };
    return { ok: true, rangos: PESTANAS.map((_t, i) => datos.valueRanges?.[i]?.values ?? []) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message.slice(0, 80) : "error" };
  }
}

/** Lee el archivo de Drive y guarda el padrón. Nunca lanza: deja el resultado en `padron_estado`. */
export async function actualizarPadron(env: Cloudflare.Env, pedir: Pedir = pedirConAcceso): Promise<EstadoPadron> {
  const db = env.DB;
  const anterior = await estadoPadron(db);
  const fallo = async (error: string): Promise<EstadoPadron> => {
    const e = { fecha: new Date().toISOString(), n: anterior?.n ?? 0, error };
    await ponerConfig(db, "padron_estado", JSON.stringify(e)).run();
    return e;
  };
  const hojas = await leerHojas(env, pedir);
  if (!hojas.ok) return fallo(hojas.error);
  try {
    const filas = hojas.rangos.flatMap((v, i) => filasDeHoja(v, PESTANAS[i] ?? ""));
    if (!filas.length) return fallo("sin_filas");
    const n = await guardarPadron(db, filas);
    return { fecha: new Date().toISOString(), n, error: null };
  } catch (e) {
    return fallo(e instanceof Error ? e.message.slice(0, 80) : "error");
  }
}

/** Lo que el padrón dice de un número, con la renta que le toca en esta sucursal; null si no está. */
export async function sugerencia(db: D1Database, numero: string, aj: Ajustes): Promise<Sugerencia | null> {
  const f = await db.prepare("SELECT numero, nombre, nivel, sucursal, red FROM oficina_padron WHERE numero = ?").bind(numero).first<FilaPadron>();
  if (!f) return null;
  const clave = normal(aj.padron_clave);
  return { ...f, renta: rentaDeNivel(f.nivel, aj), otra_sucursal: Boolean(clave) && f.sucursal !== clave };
}

// --- Rutas de ella ---
export const padron = new Hono<AmbienteOficina>();

padron.get("/oficina/padron/:numero", exigirOficina, async (c) => {
  const numero = c.req.param("numero").trim();
  if (!/^\d{1,10}$/.test(numero)) return c.json({ error: "datos" }, 400);
  const s = await sugerencia(c.env.DB, numero, await leerAjustes(c.env.DB, c.get("sucursal")));
  return s ? c.json(s) : c.json({ error: "no está en el archivo" }, 404);
});

/**
 * El padrón visto desde la sucursal: los del archivo con su sucursal que aún no están dados de alta (`faltan`) y los dados de
 * alta que el archivo ya no trae o pone en otra sucursal (`revisar`). Sin clave de sucursal o sin padrón, listas vacías.
 */
padron.get("/oficina/padron", exigirOficina, async (c) => {
  const db = c.env.DB;
  const aj = await leerAjustes(db, c.get("sucursal"));
  const clave = normal(aj.padron_clave);
  const [p, d] = await db.batch([
    db.prepare("SELECT numero, nombre, nivel, sucursal, red FROM oficina_padron ORDER BY nombre"),
    db.prepare("SELECT id, numero, nombre FROM oficina_distribuidores WHERE sucursal = ? AND baja IS NULL").bind(aj.id),
  ]);
  const filas = p.results as FilaPadron[];
  const activos = d.results as { id: number; numero: string; nombre: string }[];
  const deAlta = new Set(activos.map((x) => x.numero));
  const porNumero = new Map(filas.map((f) => [f.numero, f]));
  return c.json({
    estado: await estadoPadron(db),
    faltan: clave ? filas.filter((f) => f.sucursal === clave && !deAlta.has(f.numero)).map((f) => ({ ...f, renta: rentaDeNivel(f.nivel, aj) })) : [],
    revisar: filas.length
      ? activos
          .map((x) => ({ ...x, padron: porNumero.get(x.numero) ?? null }))
          .filter((x) => !x.padron || (clave && x.padron.sucursal !== clave))
          .map((x) => ({ id: x.id, numero: x.numero, nombre: x.nombre, motivo: x.padron ? `En el archivo está en ${x.padron.sucursal || "otra sucursal"}` : "Ya no está en el archivo" }))
      : [],
  });
});

// --- Rutas de Alejandro ---
export const padronAdmin = new Hono<AmbienteAdmin>();

padronAdmin.get("/oficina/admin/padron", exigirSesion, async (c) => {
  const db = c.env.DB;
  const n = await db.prepare("SELECT COUNT(*) AS n FROM oficina_padron").first<{ n: number }>();
  return c.json({ archivo: Boolean(await config(db, "padron_archivo")), permiso: tieneHojas(await cuenta(c.env)), estado: await estadoPadron(db), n: n?.n ?? 0 });
});

padronAdmin.put("/oficina/admin/padron", exigirSesion, async (c) => {
  const v = texto((await cuerpo(c.req.raw)).archivo, 300);
  const id = v ? idDeArchivo(v) : null;
  if (!id) return c.json({ error: "datos" }, 400);
  await ponerConfig(c.env.DB, "padron_archivo", id).run();
  return c.json({ ok: true });
});

padronAdmin.post("/oficina/admin/padron/actualizar", exigirSesion, async (c) => c.json(await actualizarPadron(c.env)));

// --- Carga desde la Mac (token de ingesta): el padrón ya leído, para no esperar el permiso de Google ---
export const padronIngest = new Hono<{ Bindings: Cloudflare.Env }>();

padronIngest.post("/ingest/oficina/padron", exigirIngest, async (c) => {
  const b = await cuerpo(c.req.raw);
  if (!Array.isArray(b.filas) || b.filas.length > 5000) return c.json({ error: "datos" }, 400);
  const filas: FilaPadron[] = [];
  for (const x of b.filas as Record<string, unknown>[]) {
    const numero = typeof x?.numero === "string" ? x.numero.trim() : "";
    const nombre = texto(x?.nombre, 80);
    if (!/^\d{1,10}$/.test(numero) || !nombre) return c.json({ error: "datos" }, 400);
    filas.push({ numero, nombre, nivel: normal(String(x.nivel ?? "")).slice(0, 20), sucursal: normal(String(x.sucursal ?? "")).slice(0, 40), red: normal(String(x.red ?? "")).slice(0, 20) });
  }
  return c.json({ guardados: await guardarPadron(c.env.DB, filas) });
});
