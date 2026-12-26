// Bloque Ventas del Inicio: suma el último corte de budget, el portal (hist_mes / hist_hycite) y el reporte de HyCite
// (crecimiento.json). Cada bloque se arma por separado: si uno falla o no tiene datos sale null y los demás siguen.
import { Hono } from "hono";
import { exigirSesion } from "./auth";
import { calcularHycite, CHASEP, MEJAB } from "./encabezados";
import { esperadoAl } from "./lideres";

export type Cifra = { actual: number; anterior: number; pct: number | null };
export type Par = { chasep: Cifra; mejab: Cifra; global: Cifra };
type Avance = { compras: number; meta: number; avance: number | null };
export type Ventas = {
  /** `mejab` (26-dic-2026, Inicio con widgets): la fila MEJAB GLOBAL, si el corte la trae. `esperado`: % del mes ya pasado al día del corte. */
  budget: { corte: string; fecha: string; directo: Avance; global: Avance; mejab: Avance | null; esperado: number | null } | null;
  portal: { al: string; mes: string; mes_cifras: Par; anio: Par } | null;
  hycite: {
    fecha: string; mes: number; anio_num: number; mes_cifras: Par; anio: Par;
    /** Todo México (14-dic-2026) y los tres primeros lugares más CHASEP y MEJAB, por el año. */
    total: { mes: Cifra; anio: Cifra } | null;
    destacados: { id: string; nombre: string; lugar: number | null; mes: Cifra; anio: Cifra; propio: boolean }[];
  } | null;
};

const redondear = (n: number) => Math.round(n * 10) / 10;
const cifra = (actual: number, anterior: number): Cifra => ({ actual, anterior, pct: anterior > 0 ? redondear((actual / anterior - 1) * 100) : null });
const avance = (compras: number, meta: number): Avance => ({ compras, meta, avance: meta > 0 ? redondear((compras / meta) * 100) : null });
const norm = (s: string) => s.replace(/\s+/g, " ").trim().toUpperCase();
const suma = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

async function budget(env: Cloudflare.Env): Promise<Ventas["budget"]> {
  const ult = await env.DB.prepare("SELECT fecha FROM hist_budget ORDER BY fecha DESC LIMIT 1").first<{ fecha: string }>();
  if (!ult) return null;
  const corte = await env.DB.prepare("SELECT max(corte) AS corte FROM hist_budget WHERE fecha = ?").bind(ult.fecha).first<{ corte: string }>();
  if (!corte?.corte) return null;
  const { results } = await env.DB.prepare("SELECT sub, compras, meta FROM hist_budget WHERE fecha = ? AND corte = ?")
    .bind(ult.fecha, corte.corte).all<{ sub: string; compras: number | null; meta: number | null }>();
  const fila = (nombre: string) => results.find((r) => norm(r.sub) === nombre);
  const d = fila("CHASEP DIRECTO");
  const g = fila("CHASEP GLOBAL");
  if (!d || !g) return null;
  const mj = fila("MEJAB GLOBAL");
  return {
    corte: corte.corte, fecha: ult.fecha, directo: avance(num(d.compras), num(d.meta)), global: avance(num(g.compras), num(g.meta)),
    mejab: mj ? avance(num(mj.compras), num(mj.meta)) : null, esperado: esperadoAl(ult.fecha),
  };
}

async function portal(env: Cloudflare.Env): Promise<Ventas["portal"]> {
  const ult = await env.DB.prepare("SELECT mes, al FROM hist_mes ORDER BY mes DESC LIMIT 1").first<{ mes: string; al: string }>();
  if (!ult) return null;
  const { results } = await env.DB.prepare(
    `SELECT h.mes, (h.m + h.p) AS actual, (h.pm + h.pp) AS anterior, (s.red = 'CHASEP') AS chasep, (s.red = 'MEJAB') AS mejab
     FROM hist_hycite h LEFT JOIN hist_dist d ON d.dist = h.dist LEFT JOIN hist_sub s ON s.sub = d.sub
     WHERE substr(h.mes, 1, 4) = ? AND h.mes <= ?`,
  ).bind(ult.mes.slice(0, 4), ult.mes).all<{ mes: string; actual: number; anterior: number; chasep: number | null; mejab: number | null }>();
  if (!results.length) return null;
  const par = (filas: typeof results): Par => {
    const ch = filas.filter((f) => f.chasep);
    const me = filas.filter((f) => f.mejab);
    return {
      chasep: cifra(suma(ch.map((f) => f.actual)), suma(ch.map((f) => f.anterior))),
      mejab: cifra(suma(me.map((f) => f.actual)), suma(me.map((f) => f.anterior))),
      global: cifra(suma(filas.map((f) => f.actual)), suma(filas.map((f) => f.anterior))),
    };
  };
  const delMes = results.filter((f) => f.mes === ult.mes);
  if (!delMes.length) return null;
  return { al: ult.al, mes: ult.mes, mes_cifras: par(delMes), anio: par(results) };
}

async function hycite(env: Cloudflare.Env): Promise<Ventas["hycite"]> {
  const obj = await env.ARCHIVOS.get("historico/crecimiento.json");
  if (!obj) return null;
  const j = JSON.parse(await obj.text()) as any;
  const anio = j?.years?.[String(j?.current)];
  const cur = anio?.cur;
  if (!anio || !Number.isInteger(cur) || cur < 0 || cur > 11 || !Array.isArray(anio.T)) return null;
  const t = (id: string) => anio.T.find((x: any) => String(x?.id) === id);
  const ch = t("13588");
  if (!ch) return null;
  const otro = t("29365");
  const mesDe = (x: any, k: "a" | "b") => num(x?.[k]?.[cur]);
  const hasta = (x: any, k: "a" | "b") => suma(Array.from({ length: cur + 1 }, (_, i) => num(x?.[k]?.[i])));
  const cif = (f: (x: any, k: "a" | "b") => number): Par => ({
    chasep: cifra(f(ch, "b"), f(ch, "a")),
    mejab: otro ? cifra(f(otro, "b"), f(otro, "a")) : cifra(0, 0),
    global: cifra(f(ch, "b") + (otro ? f(otro, "b") : 0), f(ch, "a") + (otro ? f(otro, "a") : 0)),
  });
  const mx = calcularHycite(j);
  const propio = (id: string) => id === CHASEP || id === MEJAB;
  const destacados = (mx?.territorios ?? [])
    .filter((x) => (x.lugar !== null && x.lugar <= 3) || propio(x.id))
    .map((x) => ({ ...x, propio: propio(x.id) }));
  return {
    fecha: String(anio.cutDate ?? ""), mes: cur, anio_num: Number(j.current), mes_cifras: cif(mesDe), anio: cif(hasta),
    total: mx?.total ?? null, destacados,
  };
}

const seguro = async <T>(f: () => Promise<T | null>): Promise<T | null> => f().catch(() => null);

export async function ventasInicio(env: Cloudflare.Env): Promise<Ventas> {
  const [b, p, h] = await Promise.all([seguro(() => budget(env)), seguro(() => portal(env)), seguro(() => hycite(env))]);
  return { budget: b, portal: p, hycite: h };
}

export const inicioVentas = new Hono<{ Bindings: Cloudflare.Env }>();
inicioVentas.get("/inicio/ventas", exigirSesion, async (c) => c.json(await ventasInicio(c.env)));
