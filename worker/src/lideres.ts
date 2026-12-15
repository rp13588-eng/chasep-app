// Líderes (14-dic-2026, fila de PLAN.md punto 2; maqueta aprobada: "primero lo rápido y te sigues luego luego con lo de
// líderes"). Una fila por subterritorio del último corte de budget, del más avanzado al más atrasado, con su portal del año.
// - GET /lideres (sesión): `{ corte, fecha, esperado, filas: [...] }` o `{ ... filas: [] }` sin corte.
//   `esperado`: el % del mes que ya pasó al día del corte (13 de 31 → 41.9); `estado` = "ritmo" si pct ≥ esperado,
//   "cerca" si pct ≥ 80 % de esperado, "atrasado" si no. pct = compras / meta (el pronóstico del corte).
//   `portal`: compras del portal (m+p) del año hasta el último mes de hist_mes contra lo mismo del año anterior (pm+pp),
//   y el mes en curso. Los nombres del budget y del portal no siempre coinciden: NOMBRE_PORTAL los junta.
// - GET y PUT /lideres/nombres (sesión): `{ nombres: { "<SUB del budget>": "<líderes>" } }`. Los nombres de las personas
//   viven en D1 (`config.lideres_nombres`), nunca en el repo.
import { Hono } from "hono";
import { exigirSesion } from "./auth";
import { cifra, type Cifra } from "./encabezados";

const CLAVE_NOMBRES = "lideres_nombres";
const MAX_NOMBRE = 120;
const MAX_SUBS = 60;
const norm = (s: string) => s.replace(/\s+/g, " ").trim().toUpperCase();
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const numONull = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const redondear = (n: number) => Math.round(n * 10) / 10;

/** Nombre del subterritorio en el budget → su nombre en el portal (hist_sub), cuando no son iguales. */
export const NOMBRE_PORTAL: Record<string, string> = {
  AVANTRA: "HL AVANTRA",
  "H IMPACT": "HL IMPACT",
  VENTURES: "HL VENTURE",
  CICLYCO: "CYCLICO",
  "JOHN PHILIP": "JONPHILIP",
};
const VISIBLE: Record<string, string> = { JONPHILIP: "JonPhilip" };
const SIGLAS = new Set(["HL", "HLC", "MEJAB", "CHASEP"]);
/** Cómo se muestra: el nombre del portal en tipo título ("HL Avantra"), salvo los de VISIBLE. */
export function nombreVisible(sub: string): string {
  const p = NOMBRE_PORTAL[sub] ?? sub;
  if (VISIBLE[p]) return VISIBLE[p];
  return p.split(" ").map((w) => (SIGLAS.has(w) || !w ? w : w[0] + w.slice(1).toLowerCase())).join(" ");
}

export type Estado = "ritmo" | "cerca" | "atrasado";
export type FilaLider = {
  sub: string; nombre: string; lideres: string;
  meta: number; compras: number; archivado: number | null; pct: number | null; estado: Estado | null; falta: number;
  portal: { mes: string; mes_cifra: Cifra; anio: Cifra } | null;
};
export type Lideres = { corte: string | null; fecha: string | null; esperado: number | null; filas: FilaLider[] };

/** % del mes transcurrido al día de `fecha` (AAAA-MM-DD). */
export function esperadoAl(fecha: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(fecha);
  if (!m) return null;
  const dias = new Date(Date.UTC(Number(m[1]), Number(m[2]), 0)).getUTCDate();
  return redondear((Number(m[3]) / dias) * 100);
}

export function estadoDe(pct: number | null, esperado: number | null): Estado | null {
  if (pct === null || esperado === null || esperado <= 0) return null;
  if (pct >= esperado) return "ritmo";
  if (pct >= esperado * 0.8) return "cerca";
  return "atrasado";
}

export async function leerNombres(env: Cloudflare.Env): Promise<Record<string, string>> {
  const f = await env.DB.prepare("SELECT valor FROM config WHERE clave = ?").bind(CLAVE_NOMBRES).first<{ valor: string }>();
  try {
    const v = JSON.parse(f?.valor ?? "{}");
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === "string")) as Record<string, string>;
  } catch {
    return {};
  }
}

type FilaPortal = { sub: string; mes: string; actual: number; anterior: number };

async function portalPorSub(env: Cloudflare.Env): Promise<{ mes: string; filas: FilaPortal[] } | null> {
  const ult = await env.DB.prepare("SELECT mes FROM hist_mes ORDER BY mes DESC LIMIT 1").first<{ mes: string }>();
  if (!ult) return null;
  const { results } = await env.DB.prepare(
    `SELECT d.sub AS sub, h.mes AS mes, sum(h.m + h.p) AS actual, sum(h.pm + h.pp) AS anterior
     FROM hist_hycite h JOIN hist_dist d ON d.dist = h.dist
     WHERE substr(h.mes, 1, 4) = ? AND h.mes <= ? AND d.sub IS NOT NULL
     GROUP BY d.sub, h.mes`,
  ).bind(ult.mes.slice(0, 4), ult.mes).all<FilaPortal>();
  return { mes: ult.mes, filas: results.map((r) => ({ ...r, sub: norm(String(r.sub)), actual: num(r.actual), anterior: num(r.anterior) })) };
}

export async function calcularLideres(env: Cloudflare.Env): Promise<Lideres> {
  const ult = await env.DB.prepare("SELECT fecha, max(corte) AS corte FROM hist_budget WHERE fecha = (SELECT max(fecha) FROM hist_budget)")
    .first<{ fecha: string | null; corte: string | null }>();
  if (!ult?.fecha || !ult.corte) return { corte: null, fecha: null, esperado: null, filas: [] };
  const { results } = await env.DB.prepare("SELECT sub, banda, meta, compras, archivado FROM hist_budget WHERE fecha = ? AND corte = ?")
    .bind(ult.fecha, ult.corte).all<{ sub: string; banda: string | null; meta: number | null; compras: number | null; archivado: number | null }>();
  const esperado = esperadoAl(ult.fecha);
  const [nombres, portal] = await Promise.all([leerNombres(env), portalPorSub(env).catch(() => null)]);
  const filas: FilaLider[] = results
    // Las filas TOTAL (CHASEP DIRECTO / GLOBAL, MEJAB GLOBAL) no son subterritorios.
    .filter((r) => norm(r.banda ?? "") !== "TOTAL" && !/ (DIRECTO|GLOBAL)$/.test(norm(r.sub)) && num(r.meta) > 0)
    .map((r) => {
      const sub = norm(r.sub);
      const meta = num(r.meta);
      const compras = num(r.compras);
      const pct = meta > 0 ? redondear((compras / meta) * 100) : null;
      const delPortal = portal?.filas.filter((f) => f.sub === (NOMBRE_PORTAL[sub] ?? sub)) ?? [];
      const mes = delPortal.filter((f) => f.mes === portal!.mes);
      const suma = (xs: FilaPortal[], k: "actual" | "anterior") => xs.reduce((a, f) => a + f[k], 0);
      return {
        sub, nombre: nombreVisible(sub), lideres: nombres[sub] ?? "",
        meta, compras, archivado: numONull(r.archivado), pct, estado: estadoDe(pct, esperado), falta: Math.max(0, meta - compras),
        portal: delPortal.length && portal
          ? { mes: portal.mes, mes_cifra: cifra(suma(mes, "actual"), suma(mes, "anterior")), anio: cifra(suma(delPortal, "actual"), suma(delPortal, "anterior")) }
          : null,
      };
    });
  filas.sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1) || a.nombre.localeCompare(b.nombre));
  return { corte: ult.corte, fecha: ult.fecha, esperado, filas };
}

export const lideres = new Hono<{ Bindings: Cloudflare.Env }>();

lideres.get("/lideres", exigirSesion, async (c) => c.json(await calcularLideres(c.env)));

lideres.get("/lideres/nombres", exigirSesion, async (c) => c.json({ nombres: await leerNombres(c.env) }));

/** `{ nombres: { SUB: "líderes" } }`: reemplaza todos. Un texto vacío quita ese subterritorio. */
lideres.put("/lideres/nombres", exigirSesion, async (c) => {
  const cuerpo = (await c.req.json().catch(() => null)) as { nombres?: unknown } | null;
  const v = cuerpo?.nombres;
  if (!v || typeof v !== "object" || Array.isArray(v)) return c.json({ error: "Faltan los nombres", campo: "nombres" }, 400);
  const limpios: Record<string, string> = {};
  for (const [sub, texto] of Object.entries(v as Record<string, unknown>)) {
    if (typeof texto !== "string") return c.json({ error: "Cada líder es un texto", campo: "nombres" }, 400);
    const t = texto.replace(/\s+/g, " ").trim();
    if (t.length > MAX_NOMBRE) return c.json({ error: `Hasta ${MAX_NOMBRE} caracteres por subterritorio`, campo: "nombres" }, 400);
    if (t && norm(sub)) limpios[norm(sub)] = t;
  }
  if (Object.keys(limpios).length > MAX_SUBS) return c.json({ error: "Demasiados subterritorios", campo: "nombres" }, 400);
  await c.env.DB.prepare("INSERT INTO config (clave, valor, actualizado) VALUES (?1, ?2, ?3) ON CONFLICT (clave) DO UPDATE SET valor = ?2, actualizado = ?3")
    .bind(CLAVE_NOMBRES, JSON.stringify(limpios), new Date().toISOString())
    .run();
  return c.json({ nombres: limpios });
});
