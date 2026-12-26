// Dashboard del Budget (26-dic-2026): `GET /budget/tablero` (sesión) da lo que la sección Budget filtra en la app.
// - `cortes`: todos los cortes de `hist_budget` (los mismos que alimentan la sección), del más viejo al más nuevo, con
//   meta, compras y % por subterritorio y por total. Si el budget cambia, el siguiente corte trae lo nuevo solo.
// - `distribuidores`: del Sheet del budget (el mismo que lee el corte; id en config `budget_archivo`, nunca en el repo),
//   leído con la conexión de Google de Alejandro (permiso de hojas, solo lectura) y guardado 10 min en config
//   `budget_dist`. Sin archivo, sin permiso o con error, se queda lo último bueno y `error` dice qué pasó.
// Las reglas para leer cada pestaña son las de corte.py (fila DIST, FLUJO/ARCHIVADO dos veces, primer COMPRAS = meta).
import { Hono } from "hono";
import { exigirSesion } from "./auth";
import { cuenta, pedirConAcceso, tieneHojas } from "./gmail";
import { esperadoAl, nombreVisible } from "./lideres";

const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";
const VIGENCIA_MS = 10 * 60_000;
export const CLAVE_ARCHIVO = "budget_archivo";
export const CLAVE_DIST = "budget_dist";

/** Pestaña del Sheet de cada subterritorio (como PESTANA y MEJAB de corte.py). */
export const PESTANA: Record<string, string> = {
  DAMARO: "DAMARO", FORZA: "FORZA", ARLISSA: "ARLISSA", HENKEM: "HENKEM", HEALTHY: "HEALTHY", HLC: "HLC",
  VENTURES: "VENTURES", "H IMPACT": "IMPACT", AVANTRA: "AVANTRA", MEJAB: "MEJAB", "JOHN PHILIP": "JONPHILIP", CICLYCO: "CYCLICO",
};
/** Subtotales escritos como distribuidor que no se cuentan (EXCLUIR de corte.py). */
export const EXCLUIR: Record<string, string[]> = { VENTURES: ["HLV PEDREGAL", "HLV SANTA FE"] };
const MEJAB = new Set(["MEJAB", "JOHN PHILIP", "CICLYCO"]);
const TOTALES = new Set(["CHASEP DIRECTO", "CHASEP GLOBAL", "MEJAB GLOBAL"]);

export type Grupo = "chasep" | "mejab" | "total";
export type FilaSub = { sub: string; nombre: string; grupo: Grupo; meta: number; compras: number; archivado: number | null; pct: number | null };
export type CorteTablero = { corte: string; fecha: string; esperado: number | null; filas: FilaSub[] };
export type Distribuidor = {
  sub: string; id: string | null; nombre: string; nivel: string; compania: string; meta: number; compras: number; archivado: number; pct: number | null;
};
export type Distribuidores = { leido: string | null; intento: string | null; error: string | null; filas: Distribuidor[] };
export type Tablero = { cortes: CorteTablero[]; hoy_esperado: number | null; distribuidores: Distribuidores };

const redondear = (n: number) => Math.round(n * 10) / 10;
export const pctDe = (compras: number, meta: number) => (meta > 0 ? redondear((compras / meta) * 100) : null);

export const grupoDe = (sub: string): Grupo => (TOTALES.has(sub) ? "total" : MEJAB.has(sub) ? "mejab" : "chasep");

/** Mayúsculas, sin acentos ni espacios de más (norm de corte.py). */
const norm = (s: unknown) => String(s ?? "").normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim().toUpperCase();

/** Un número de la hoja: número tal cual; texto "$1,226.00" → 1226; lo demás, 0 (num de corte.py). */
export function num(v: unknown): number {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  if (typeof v !== "string") return 0;
  const n = Number(v.trim().replace(/[$,]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

/** El nivel de la columna A (1 → N1, DJ → DJ); un texto de más de 6 letras no es nivel (es un subtotal de compañía). */
export function nivel(v: unknown): string {
  if (typeof v === "number") return ["1", "2", "3"].includes(String(Math.trunc(v))) ? `N${Math.trunc(v)}` : String(Math.trunc(v));
  const s = String(v ?? "").trim().toUpperCase();
  if (!s) return "";
  if (["1", "2", "3"].includes(s)) return `N${s}`;
  return s.length <= 6 ? s : "";
}

/** Los distribuidores de una pestaña del Sheet (leer_pestana de corte.py). Sin la fila DIST o sus columnas, []. */
export function distribuidoresDeHoja(valores: unknown[][], sub: string): Distribuidor[] {
  const hr = valores.slice(0, 20).findIndex((r) => (r ?? []).some((c) => norm(c) === "DIST"));
  if (hr < 0) return [];
  const h = (valores[hr] ?? []).map(norm);
  const todos = (x: string) => h.flatMap((c, i) => (c === x ? [i] : []));
  const dcol = h.indexOf("DIST");
  const [fl, ar, cp] = [todos("FLUJO"), todos("ARCHIVADO"), todos("COMPRAS")];
  if (fl.length < 2 || ar.length < 2 || !cp.length) return [];
  const [cf, ca, mc] = [fl[1], ar[1], cp[0]];
  const excluir = new Set((EXCLUIR[sub] ?? []).map(norm));
  const filas: Distribuidor[] = [];
  let pendientes: Distribuidor[] = [];
  let vacias = 0;
  for (const r of valores.slice(hr + 1)) {
    const fila = r ?? [];
    const d = fila[dcol];
    const etiqueta = typeof fila[0] === "string" ? fila[0].trim() : "";
    if (d === undefined || d === null || (typeof d === "string" && !d.trim())) {
      // Subtotal de compañía (FORZA): etiqueta en la columna A y sin distribuidor.
      if (etiqueta.length > 6) {
        for (const p of pendientes) p.compania = etiqueta.toUpperCase();
        pendientes = [];
      }
      if (++vacias > 30) break;
      continue;
    }
    vacias = 0;
    const texto = String(d).trim();
    if (excluir.has(norm(texto))) continue;
    const m = /^(\d{4,6})\s+(.+)$/.exec(texto);
    const meta = num(fila[mc]);
    const archivado = num(fila[ca]);
    const compras = num(fila[cf]) + archivado;
    const dist: Distribuidor = {
      sub, id: m ? m[1] : null, nombre: (m ? m[2] : texto).replace(/\s+/g, " ").trim(), nivel: nivel(fila[0]), compania: "",
      meta, compras: Math.round(compras * 100) / 100, archivado, pct: pctDe(compras, meta),
    };
    filas.push(dist);
    pendientes.push(dist);
  }
  return filas;
}

type FilaBudget = { corte: string; fecha: string; sub: string; meta: number | null; compras: number | null; archivado: number | null };

/** Las filas de `hist_budget` en cortes (del más viejo al más nuevo), con su % y el % del mes ya pasado. */
export function cortesDe(filas: FilaBudget[]): CorteTablero[] {
  const porCorte = new Map<string, CorteTablero>();
  for (const f of filas) {
    const clave = `${f.fecha}|${f.corte}`;
    let c = porCorte.get(clave);
    if (!c) porCorte.set(clave, (c = { corte: f.corte, fecha: f.fecha, esperado: esperadoAl(f.fecha), filas: [] }));
    const meta = f.meta ?? 0;
    const compras = f.compras ?? 0;
    c.filas.push({ sub: f.sub, nombre: nombreVisible(f.sub), grupo: grupoDe(f.sub), meta, compras, archivado: f.archivado, pct: pctDe(compras, meta) });
  }
  return [...porCorte.values()].sort((a, b) => a.fecha.localeCompare(b.fecha) || a.corte.localeCompare(b.corte));
}

async function leerConfig<T>(db: D1Database, clave: string): Promise<T | null> {
  const f = await db.prepare("SELECT valor FROM config WHERE clave = ?").bind(clave).first<{ valor: string }>();
  if (!f) return null;
  try { return JSON.parse(f.valor) as T; } catch { return null; }
}

type Pedir = (env: Cloudflare.Env, url: string) => Promise<Response>;

/** Lee el Sheet: qué pestañas hay y, de una vez, los valores de las de cada subterritorio. Lanza Error con el motivo. */
export async function leerSheet(env: Cloudflare.Env, archivo: string, pedir: Pedir = pedirConAcceso): Promise<Distribuidor[]> {
  if (pedir === pedirConAcceso && !tieneHojas(await cuenta(env))) throw new Error("sin_permiso");
  const meta = await pedir(env, `${SHEETS}/${encodeURIComponent(archivo)}?fields=sheets.properties.title`);
  if (meta.status === 403 || meta.status === 404) throw new Error("sin_permiso");
  if (!meta.ok) throw new Error(`google_${meta.status}`);
  const titulos = new Set(((await meta.json()) as { sheets?: { properties?: { title?: string } }[] }).sheets?.map((s) => s.properties?.title ?? "") ?? []);
  const subs = Object.keys(PESTANA).filter((s) => titulos.has(PESTANA[s]));
  if (!subs.length) throw new Error("sin_pestanas");
  const p = new URLSearchParams({ valueRenderOption: "UNFORMATTED_VALUE" });
  for (const s of subs) p.append("ranges", `'${PESTANA[s]}'!A1:P2000`);
  const r = await pedir(env, `${SHEETS}/${encodeURIComponent(archivo)}/values:batchGet?${p}`);
  if (!r.ok) throw new Error(`google_${r.status}`);
  const datos = (await r.json()) as { valueRanges?: { values?: unknown[][] }[] };
  const filas = subs.flatMap((s, i) => distribuidoresDeHoja(datos.valueRanges?.[i]?.values ?? [], s));
  if (!filas.length) throw new Error("sin_filas");
  return filas;
}

/** Los distribuidores guardados; si tienen más de 10 min, los lee otra vez del Sheet. Nunca lanza. */
export async function distribuidores(env: Cloudflare.Env, ahora = new Date(), pedir: Pedir = pedirConAcceso): Promise<Distribuidores> {
  const db = env.DB;
  const guardado = (await leerConfig<Distribuidores>(db, CLAVE_DIST)) ?? { leido: null, intento: null, error: null, filas: [] };
  if (guardado.intento && ahora.getTime() - Date.parse(guardado.intento) < VIGENCIA_MS) return guardado;
  const archivo = await db.prepare("SELECT valor FROM config WHERE clave = ?").bind(CLAVE_ARCHIVO).first<{ valor: string }>();
  let nuevo: Distribuidores;
  if (!archivo?.valor) nuevo = { ...guardado, intento: ahora.toISOString(), error: "sin_archivo" };
  else {
    try {
      nuevo = { leido: ahora.toISOString(), intento: ahora.toISOString(), error: null, filas: await leerSheet(env, archivo.valor, pedir) };
    } catch (e) {
      nuevo = { ...guardado, intento: ahora.toISOString(), error: e instanceof Error ? e.message.slice(0, 80) : "error" };
    }
  }
  await db.prepare("INSERT INTO config (clave, valor, actualizado) VALUES (?1, ?2, ?3) ON CONFLICT (clave) DO UPDATE SET valor = excluded.valor, actualizado = excluded.actualizado")
    .bind(CLAVE_DIST, JSON.stringify(nuevo), ahora.toISOString()).run();
  return nuevo;
}

/** Fecha de hoy en la CDMX (AAAA-MM-DD). */
const hoyCdmx = (ahora: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(ahora);

export async function tablero(env: Cloudflare.Env, ahora = new Date(), pedir: Pedir = pedirConAcceso): Promise<Tablero> {
  const { results } = await env.DB.prepare("SELECT corte, fecha, sub, meta, compras, archivado FROM hist_budget ORDER BY fecha, corte").all<FilaBudget>();
  return { cortes: cortesDe(results ?? []), hoy_esperado: esperadoAl(hoyCdmx(ahora)), distribuidores: await distribuidores(env, ahora, pedir) };
}

export const budgetTablero = new Hono<{ Bindings: Cloudflare.Env }>();

budgetTablero.get("/budget/tablero", exigirSesion, async (c) => c.json(await tablero(c.env)));
