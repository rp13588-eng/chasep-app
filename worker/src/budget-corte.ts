// Hoja del Budget (26-dic-2026, diseño "Eléctrico"): lo que va debajo de las imágenes de una tarjeta de budget.
// `GET /budget/corte?fecha=AAAA-MM-DD` (sesión): el corte de ese día (o del anterior) en hist_budget. Solo lee.
// - chasep: CHASEP DIRECTO, compras contra meta, y el ritmo (ese % contra el % del mes ya pasado al día del corte).
// - cumplieron (compras ≥ meta), en_cero (compras en 0) y cayeron (menos compras que en el corte anterior), por subterritorio.
// - cambios: compras contra el corte anterior, de mayor a menor (sin los que no cambiaron ni los nuevos).
// Sin corte para esa fecha (ni el día anterior): null.
import { Hono } from "hono";
import { exigirSesion } from "./auth";
import { esperadoAl, nombreVisible } from "./lideres";

type Fila = { sub: string; banda: string | null; compras: number | null; meta: number | null };
export type CorteBudget = {
  corte: string; fecha: string; esperado: number | null;
  chasep: { compras: number; meta: number; pct: number | null; ritmo: number | null } | null;
  cumplieron: string[]; cayeron: string[]; en_cero: string[];
  anterior: { corte: string; fecha: string } | null;
  cambios: { sub: string; delta: number }[];
};

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toUpperCase();
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const redondear = (n: number) => Math.round(n * 10) / 10;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
// Las filas TOTAL (CHASEP DIRECTO / GLOBAL, MEJAB GLOBAL) no son subterritorios (igual que en encabezados.ts).
const esSub = (r: Fila) => norm(r.banda ?? "") !== "TOTAL" && !/ (DIRECTO|GLOBAL)$/.test(norm(r.sub)) && num(r.meta) > 0;

function diaAntes(fecha: string): string {
  const d = new Date(`${fecha}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export async function corteBudget(env: Cloudflare.Env, fecha: string): Promise<CorteBudget | null> {
  const ult = await env.DB.prepare("SELECT fecha, corte FROM hist_budget WHERE fecha <= ?1 AND fecha >= ?2 ORDER BY fecha DESC, corte DESC LIMIT 1")
    .bind(fecha, diaAntes(fecha)).first<{ fecha: string; corte: string }>();
  if (!ult) return null;
  const [actual, ant] = await env.DB.batch<any>([
    env.DB.prepare("SELECT sub, banda, compras, meta FROM hist_budget WHERE fecha = ? AND corte = ?").bind(ult.fecha, ult.corte),
    env.DB.prepare("SELECT fecha, corte FROM hist_budget WHERE fecha < ? ORDER BY fecha DESC, corte DESC LIMIT 1").bind(ult.fecha),
  ]);
  const filas = actual.results as Fila[];
  const anterior = (ant.results[0] as { fecha: string; corte: string } | undefined) ?? null;
  const previas = anterior
    ? ((await env.DB.prepare("SELECT sub, banda, compras, meta FROM hist_budget WHERE fecha = ? AND corte = ?").bind(anterior.fecha, anterior.corte).all<Fila>()).results)
    : [];

  const esperado = esperadoAl(ult.fecha);
  const d = filas.find((r) => norm(r.sub) === "CHASEP DIRECTO");
  const pct = d && num(d.meta) > 0 ? redondear((num(d.compras) / num(d.meta)) * 100) : null;
  const chasep = d ? { compras: num(d.compras), meta: num(d.meta), pct, ritmo: pct !== null && esperado ? Math.round((pct / esperado) * 100) : null } : null;

  const subs = filas.filter(esSub);
  const antes = new Map(previas.filter(esSub).map((r) => [norm(r.sub), num(r.compras)]));
  const nombre = (r: Fila) => nombreVisible(norm(r.sub));
  const cambios = subs.filter((r) => antes.has(norm(r.sub)))
    .map((r) => ({ sub: nombre(r), delta: Math.round(num(r.compras) - antes.get(norm(r.sub))!) }))
    .filter((c) => c.delta !== 0)
    .sort((a, b) => b.delta - a.delta || a.sub.localeCompare(b.sub));
  const porNombre = (xs: Fila[]) => xs.map(nombre).sort((a, b) => a.localeCompare(b));
  return {
    corte: ult.corte, fecha: ult.fecha, esperado, chasep,
    cumplieron: porNombre(subs.filter((r) => num(r.compras) >= num(r.meta))),
    cayeron: porNombre(subs.filter((r) => antes.has(norm(r.sub)) && num(r.compras) < antes.get(norm(r.sub))!)),
    en_cero: porNombre(subs.filter((r) => num(r.compras) === 0)),
    anterior: anterior ? { corte: anterior.corte, fecha: anterior.fecha } : null,
    cambios,
  };
}

export const budgetCorte = new Hono<{ Bindings: Cloudflare.Env }>();
budgetCorte.get("/budget/corte", exigirSesion, async (c) => {
  const fecha = c.req.query("fecha") ?? "";
  if (!FECHA.test(fecha)) return c.json({ error: "fecha" }, 400);
  return c.json(await corteBudget(c.env, fecha));
});
