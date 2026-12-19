// Encabezados de reporte (14-dic-2026, maquetas aprobadas): lo que se ve arriba al abrir Budget, Icebreakers o HyCite
// (`GET /reporte/encabezado/:tipo`). Solo lee. Cada uno sale `datos: null` si no hay datos o la fuente falla.
// - budget: el último corte de hist_budget; por subterritorio, compromiso (meta) contra archivado.
// - icebreakers: el data.json del dashboard (página pública); por subterritorio, el mes y el año contra el mismo periodo
//   del año anterior, con la regla del dashboard (el mes en curso se compara con `prev_same`).
// - hycite: historico/crecimiento.json (el correo "Mexico Purchase Growth"): total de México y los territorios en orden.
import { Hono } from "hono";
import { exigirSesion } from "./auth";
import { LINKS } from "./dashboards";

export type Cifra = { actual: number; anterior: number; pct: number | null };
const redondear = (n: number) => Math.round(n * 10) / 10;
export const cifra = (actual: number, anterior: number): Cifra => ({ actual, anterior, pct: anterior > 0 ? redondear((actual / anterior - 1) * 100) : null });
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const numONull = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const suma = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
export const norm = (s: string) => s.replace(/\s+/g, " ").trim().toUpperCase();

// ---------- Budget ----------
type SubBudget = { sub: string; meta: number; archivado: number | null; compras: number | null; pct: number | null };
export type EncBudget = { corte: string; fecha: string; total: SubBudget | null; subs: SubBudget[] };

const filaBudget = (r: { sub: string; meta: number | null; archivado: number | null; compras: number | null }): SubBudget => {
  const meta = num(r.meta);
  const archivado = numONull(r.archivado);
  return { sub: norm(r.sub), meta, archivado, compras: numONull(r.compras), pct: archivado !== null && meta > 0 ? redondear((archivado / meta) * 100) : null };
};

export async function encabezadoBudget(env: Cloudflare.Env): Promise<EncBudget | null> {
  const ult = await env.DB.prepare("SELECT fecha, max(corte) AS corte FROM hist_budget WHERE fecha = (SELECT max(fecha) FROM hist_budget)")
    .first<{ fecha: string | null; corte: string | null }>();
  if (!ult?.fecha || !ult.corte) return null;
  const { results } = await env.DB.prepare("SELECT sub, banda, meta, archivado, compras FROM hist_budget WHERE fecha = ? AND corte = ?")
    .bind(ult.fecha, ult.corte).all<{ sub: string; banda: string | null; meta: number | null; archivado: number | null; compras: number | null }>();
  const directo = results.find((r) => norm(r.sub) === "CHASEP DIRECTO");
  // Las filas TOTAL (CHASEP DIRECTO / GLOBAL, MEJAB GLOBAL) no son subterritorios.
  const subs = results.filter((r) => norm(r.banda ?? "") !== "TOTAL" && !/ (DIRECTO|GLOBAL)$/.test(norm(r.sub)) && num(r.meta) > 0).map(filaBudget);
  subs.sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1) || a.sub.localeCompare(b.sub));
  if (!subs.length && !directo) return null;
  return { corte: ult.corte, fecha: ult.fecha, total: directo ? filaBudget(directo) : null, subs };
}

// ---------- Icebreakers ----------
export type SubIce = { sub: string; mes: Cifra; anio: Cifra };
export type EncIcebreakers = { corte: string; mes: string; cerrado: boolean; total: { mes: Cifra; anio: Cifra }; subs: SubIce[] };
export const URL_ICEBREAKERS = `${LINKS.icebreakers.link}data.json`;
export const SIN_CLASIFICAR = "SIN CLASIFICAR";

/** Mes `m` del año `y` y enero a `m` contra el año anterior, por subterritorio y en total (el mes abierto contra `prev_same`). Compartido con la consulta de Pregúntale. */
export function agruparIcebreakers(d: any, y: number, m: number): { total: { mes: Cifra; anio: Cifra }; subs: SubIce[] } {
  const meses: string[] = d.meses;
  const actual = String(d.mes_actual);
  const yAct = Number(actual.slice(0, 4));
  const mAct = Number(actual.slice(5, 7));
  const cerrado = d.mes_cerrado === true;
  const prevSame = d.prev_same && typeof d.prev_same === "object" ? d.prev_same : {};
  const ym = (yy: number, mm: number) => `${yy}-${String(mm).padStart(2, "0")}`;
  const val = (x: any, yy: number, mm: number) => { const k = meses.indexOf(ym(yy, mm)); return k < 0 ? 0 : num(x?.m?.[k]); };
  // El mes abierto del corte se compara con prev_same (el mismo tramo del año anterior); los demás, con el mismo mes del año anterior.
  const prev = (x: any, yy: number, mm: number) => (yy === yAct && mm === mAct && !cerrado ? num(prevSame[String(x?.id)]) : val(x, yy - 1, mm));
  const grupos = new Map<string, { mes: [number, number]; anio: [number, number] }>();
  const total = { mes: [0, 0], anio: [0, 0] };
  for (const x of d.dist) {
    const sub = norm(String(x?.sub ?? "")) || SIN_CLASIFICAR;
    const g = grupos.get(sub) ?? { mes: [0, 0], anio: [0, 0] };
    const mesA = val(x, y, m);
    const mesP = prev(x, y, m);
    let anioA = 0;
    let anioP = 0;
    for (let mm = 1; mm <= m; mm++) { anioA += val(x, y, mm); anioP += prev(x, y, mm); }
    g.mes[0] += mesA; g.mes[1] += mesP; g.anio[0] += anioA; g.anio[1] += anioP;
    total.mes[0] += mesA; total.mes[1] += mesP; total.anio[0] += anioA; total.anio[1] += anioP;
    grupos.set(sub, g);
  }
  const subs = [...grupos].map(([sub, g]) => ({ sub, mes: cifra(g.mes[0], g.mes[1]), anio: cifra(g.anio[0], g.anio[1]) }))
    .filter((s) => s.mes.actual || s.mes.anterior || s.anio.actual || s.anio.anterior);
  subs.sort((a, b) => (a.sub === SIN_CLASIFICAR ? 1 : 0) - (b.sub === SIN_CLASIFICAR ? 1 : 0) || b.anio.actual - a.anio.actual || a.sub.localeCompare(b.sub));
  return { total: { mes: cifra(total.mes[0], total.mes[1]), anio: cifra(total.anio[0], total.anio[1]) }, subs };
}

/** Cálculo puro sobre el data.json del dashboard (exportado para las pruebas). */
export function calcularIcebreakers(d: any): EncIcebreakers | null {
  const meses: unknown = d?.meses;
  const actual = String(d?.mes_actual ?? "");
  if (!Array.isArray(meses) || !Array.isArray(d?.dist) || !/^\d{4}-\d{2}$/.test(actual)) return null;
  if (meses.indexOf(actual) < 0) return null;
  const { total, subs } = agruparIcebreakers(d, Number(actual.slice(0, 4)), Number(actual.slice(5, 7)));
  return { corte: String(d.corte ?? ""), mes: actual, cerrado: d.mes_cerrado === true, total, subs };
}

export async function encabezadoIcebreakers(): Promise<EncIcebreakers | null> {
  const r = await fetch(URL_ICEBREAKERS, { cf: { cacheTtl: 600 }, signal: AbortSignal.timeout(4000) } as RequestInit);
  if (!r.ok) return null;
  return calcularIcebreakers(await r.json());
}

// ---------- HyCite ----------
type Territorio = { id: string; nombre: string; lugar: number | null; mes: Cifra; anio: Cifra };
export type EncHycite = { fecha: string; mes: number; anio_num: number; total: { mes: Cifra; anio: Cifra }; territorios: Territorio[] };
export const CHASEP = "13588";
export const MEJAB = "29365";

/** Compras de un territorio entre los meses `desde` y `hasta` (índices 0 a 11): `b` es el año, `a` el año anterior. Compartido con la consulta de Pregúntale. */
export function cifrasHycite(x: any, desde: number, hasta: number): Cifra {
  const s = (k: "a" | "b") => suma(Array.from({ length: hasta - desde + 1 }, (_, i) => num(x?.[k]?.[desde + i])));
  return cifra(s("b"), s("a"));
}
export const nombreHycite = (x: any) => String(x?.n ?? "").replace(/\s+/g, " ").trim();
export const sinDirectorHycite = (t: { id: string }) => t.id.toUpperCase() === "OTROS";

/** Cálculo puro sobre crecimiento.json. "Otros" (id OTROS, sin director asignado) cuenta en el total pero no lleva lugar, igual que en el dashboard. */
export function calcularHycite(j: any): EncHycite | null {
  const anio = j?.years?.[String(j?.current)];
  const cur = anio?.cur;
  if (!anio || !Number.isInteger(cur) || cur < 0 || cur > 11 || !Array.isArray(anio.T) || !anio.T.length) return null;
  const lista = anio.T.map((x: any) => ({
    id: String(x?.id ?? ""),
    nombre: nombreHycite(x),
    mes: cifrasHycite(x, cur, cur),
    anio: cifrasHycite(x, 0, cur),
  }));
  const total = {
    mes: cifra(suma(lista.map((t: Territorio) => t.mes.actual)), suma(lista.map((t: Territorio) => t.mes.anterior))),
    anio: cifra(suma(lista.map((t: Territorio) => t.anio.actual)), suma(lista.map((t: Territorio) => t.anio.anterior))),
  };
  const ordenados = lista.filter((t: Territorio) => !sinDirectorHycite(t)).sort((a: Territorio, b: Territorio) => b.anio.actual - a.anio.actual);
  const territorios: Territorio[] = [
    ...ordenados.map((t: Territorio, i: number) => ({ ...t, lugar: i + 1 })),
    ...lista.filter(sinDirectorHycite).map((t: Territorio) => ({ ...t, lugar: null })),
  ];
  return { fecha: String(anio.cutDate ?? ""), mes: cur, anio_num: Number(j.current), total, territorios };
}

export async function encabezadoHycite(env: Cloudflare.Env): Promise<EncHycite | null> {
  const obj = await env.ARCHIVOS.get("historico/crecimiento.json");
  if (!obj) return null;
  return calcularHycite(JSON.parse(await obj.text()));
}

// ---------- Ruta ----------
const FUENTES: Record<string, (env: Cloudflare.Env) => Promise<unknown>> = {
  budget: encabezadoBudget,
  icebreakers: () => encabezadoIcebreakers(),
  hycite: encabezadoHycite,
};

export const encabezados = new Hono<{ Bindings: Cloudflare.Env }>();
encabezados.get("/reporte/encabezado/:tipo", exigirSesion, async (c) => {
  const tipo = c.req.param("tipo");
  const fuente = FUENTES[tipo];
  if (!fuente) return c.json({ error: "sin encabezado" }, 404);
  const datos = await fuente(c.env).catch(() => null);
  return c.json({ tipo, datos: datos ?? null });
});
