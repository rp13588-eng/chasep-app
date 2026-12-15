// Mis avisos (15-dic-2026): el valor más reciente de cada concepto, en %, leído de D1.
// budget = compras ÷ meta (como Líderes); ritmo = ese % ÷ el % del mes ya pasado al día del corte (100 = va al ritmo; como el estado de Líderes); compras = crecimiento contra el mismo mes del año anterior (como el Inicio);
// financiamiento = el del territorio por red, o Σ financiadas ÷ Σ totales por subterritorio.
import { clave, nombreMes } from "./historico";
import { esperadoAl } from "./lideres";

export type Concepto = "budget" | "ritmo" | "compras" | "financiamiento";
export type Por = "red" | "subterritorio" | "compania";
export type Condicion = "abajo" | "arriba";
export type Lectura = { dato: string | null; etiqueta: string | null; valor: number | null };
export type Equipo = { por: Por; equipo: string };

export const CONCEPTOS: Concepto[] = ["budget", "ritmo", "compras", "financiamiento"];
/** Las cuatro cifras que se pueden vigilar, como se las explicamos a Claude (Pregúntale y Entender el aviso). */
export const DEFINICION_CIFRAS = `budget = % de compras contra la meta del corte; ritmo = % de lo que debería llevar a la fecha del corte, 100 = va al ritmo, úsalo si dice "ritmo" o "lo que debería llevar"; compras = % de crecimiento contra el mismo mes del año anterior; financiamiento = % de órdenes financiadas`;
const REDES_COMPRAS = ["CHASEP GLOBAL", "CHASEP", "MEJAB"];
const un = (x: number) => Math.round(x * 10) / 10;
const sinDato = (existe: boolean) => ({ dato: null, etiqueta: null, valor: null, existe });

/**
 * Caché de una sola petición o corrida del cron: cada aviso pedía la lista de equipos y el último corte (≈4 consultas
 * por aviso), y con 30 avisos se pasaba del límite de consultas de D1 por invocación. Se crea una nueva cada vez.
 * Cada tabla se lee entera una sola vez y de ahí salen todos los equipos: las consultas no crecen con los avisos.
 */
export type Cache = Map<string, Promise<unknown>>;
export const nuevaCache = (): Cache => new Map();
function enCache<T>(cache: Cache | undefined, clave: string, f: () => Promise<T>): Promise<T> {
  if (!cache) return f();
  if (!cache.has(clave)) cache.set(clave, f());
  return cache.get(clave) as Promise<T>;
}

export function cumple(valor: number | null, condicion: Condicion, cifra: number): boolean {
  if (valor === null || !Number.isFinite(valor)) return false;
  return condicion === "abajo" ? valor < cifra : valor > cifra;
}

async function ultimoCorte(db: D1Database, cache?: Cache) {
  return enCache(cache, "corte", () => ultimoCorteSinCache(db));
}
async function ultimoCorteSinCache(db: D1Database) {
  return db.prepare("SELECT fecha, corte FROM hist_budget ORDER BY fecha DESC, corte DESC LIMIT 1").first<{ fecha: string; corte: string }>();
}

export async function equiposDe(env: Cloudflare.Env, concepto: Concepto, cache?: Cache): Promise<Equipo[]> {
  return enCache(cache, `equipos:${concepto}`, () => equiposSinCache(env, concepto, cache));
}

/** Los renglones de un corte, por subterritorio. */
const filasBudget = (db: D1Database, u: { fecha: string; corte: string }, cache?: Cache) =>
  enCache(cache, "budget", async () =>
    (await db.prepare("SELECT sub, compras, meta FROM hist_budget WHERE fecha = ? AND corte = ? ORDER BY sub").bind(u.fecha, u.corte).all<{ sub: string; compras: number | null; meta: number | null }>()).results);

/** Compras de un mes (a) y del mismo mes del año anterior (b), por red, subterritorio y compañía. */
const filasCompras = (db: D1Database, mes: string, cache?: Cache) =>
  enCache(cache, "compras", async () =>
    (await db.prepare(
      `SELECT s.red, d.sub, c.nombre AS compania, SUM(h.m + h.p) AS a, SUM(h.pm + h.pp) AS b FROM hist_hycite h
       LEFT JOIN hist_dist d ON d.dist = h.dist LEFT JOIN hist_sub s ON s.sub = d.sub LEFT JOIN hist_compania c ON c.id = d.compania
       WHERE h.mes = ? GROUP BY s.red, d.sub, c.nombre`,
    ).bind(mes).all<{ red: string | null; sub: string | null; compania: string | null; a: number; b: number }>()).results);

/** El último mes de cada red (SQLite toma `financiamiento` del renglón del MAX). */
const finPorRed = (db: D1Database, cache?: Cache) =>
  enCache(cache, "fin-red", async () =>
    (await db.prepare("SELECT red, MAX(periodo) AS periodo, financiamiento FROM fin_territorio GROUP BY red").all<{ red: string; periodo: string; financiamiento: number | null }>()).results);

/** Órdenes financiadas (a) y totales (b) por subterritorio y mes, del más nuevo al más viejo. */
const finPorSub = (db: D1Database, cache?: Cache) =>
  enCache(cache, "fin-sub", async () =>
    (await db.prepare(
      `SELECT d.sub, f.periodo, COALESCE(SUM(f.ord_fin), 0) AS a, COALESCE(SUM(f.ord_tot), 0) AS b
       FROM fin_dist f JOIN hist_dist d ON d.dist = f.dist GROUP BY d.sub, f.periodo ORDER BY f.periodo DESC`,
    ).all<{ sub: string | null; periodo: string; a: number; b: number }>()).results);

async function equiposSinCache(env: Cloudflare.Env, concepto: Concepto, cache?: Cache): Promise<Equipo[]> {
  const db = env.DB;
  const subs = () =>
    enCache(cache, "subs", async () => (await db.prepare("SELECT sub FROM hist_sub ORDER BY sub").all<{ sub: string }>()).results.map((r) => ({ por: "subterritorio" as const, equipo: r.sub })));
  if (concepto === "budget" || concepto === "ritmo") {
    const u = await ultimoCorte(db, cache);
    if (!u) return [];
    return (await filasBudget(db, u, cache)).map((r) => ({ por: "subterritorio", equipo: r.sub }));
  }
  if (concepto === "compras") {
    const { results } = await db.prepare("SELECT nombre FROM hist_compania ORDER BY nombre").all<{ nombre: string }>();
    return [...REDES_COMPRAS.map((equipo) => ({ por: "red" as const, equipo })), ...(await subs()), ...results.map((r) => ({ por: "compania" as const, equipo: r.nombre }))];
  }
  const { results } = await db.prepare("SELECT DISTINCT red FROM fin_territorio ORDER BY red").all<{ red: string }>();
  return [...results.map((r) => ({ por: "red" as const, equipo: r.red.toUpperCase() })), ...(await subs())];
}

/** El equipo con su nombre canónico (por `clave()`), o null si no existe para ese concepto. */
export async function canonico(env: Cloudflare.Env, concepto: Concepto, por: Por, equipo: string, cache?: Cache): Promise<string | null> {
  const k = clave(equipo);
  return (await equiposDe(env, concepto, cache)).find((e) => e.por === por && clave(e.equipo) === k)?.equipo ?? null;
}

export async function leerValor(env: Cloudflare.Env, concepto: Concepto, por: Por, equipo: string, cache?: Cache): Promise<Lectura & { existe: boolean }> {
  return enCache(cache, `valor:${concepto}:${por}:${clave(equipo)}`, () => leerSinCache(env, concepto, por, equipo, cache));
}

async function leerSinCache(env: Cloudflare.Env, concepto: Concepto, por: Por, equipo: string, cache?: Cache): Promise<Lectura & { existe: boolean }> {
  const db = env.DB;
  const nombre = await canonico(env, concepto, por, equipo, cache);
  if (!nombre) return sinDato(false);
  if (concepto === "budget" || concepto === "ritmo") {
    const u = (await ultimoCorte(db, cache))!;
    const f = (await filasBudget(db, u, cache)).find((x) => x.sub === nombre);
    let valor = f && f.meta && f.compras !== null ? (f.compras / f.meta) * 100 : null;
    if (concepto === "ritmo") {
      const esperado = esperadoAl(u.fecha);
      valor = valor !== null && esperado ? (valor / esperado) * 100 : null;
    }
    valor = valor === null ? null : un(valor);
    return { dato: `${u.fecha} ${u.corte}`, etiqueta: `corte ${u.corte}${u.fecha.slice(8, 10)}`, valor, existe: true };
  }
  if (concepto === "compras") {
    const mes = await enCache(cache, "mes-compras", async () => (await db.prepare("SELECT MAX(mes) AS mes FROM hist_hycite").first<{ mes: string | null }>())?.mes);
    if (!mes) return sinDato(true);
    const suyas = (await filasCompras(db, mes, cache)).filter((f) =>
      por === "red" ? nombre === "CHASEP GLOBAL" || f.red === nombre : por === "subterritorio" ? f.sub === nombre : f.compania === nombre);
    const a = suyas.reduce((t, f) => t + f.a, 0);
    const b = suyas.reduce((t, f) => t + f.b, 0);
    const valor = b > 0 ? un((a / b - 1) * 100) : null;
    return { dato: mes, etiqueta: nombreMes(mes), valor, existe: true };
  }
  if (por === "red") {
    const f = (await finPorRed(db, cache)).find((x) => x.red === nombre.toLowerCase());
    if (!f) return sinDato(true);
    return { dato: f.periodo, etiqueta: nombreMes(f.periodo.replace("-", "")), valor: f.financiamiento === null ? null : un(f.financiamiento), existe: true };
  }
  const r = (await finPorSub(db, cache)).find((x) => x.sub === nombre);
  if (!r) return sinDato(true);
  return { dato: r.periodo, etiqueta: nombreMes(r.periodo.replace("-", "")), valor: r.b > 0 ? un((r.a / r.b) * 100) : null, existe: true };
}
