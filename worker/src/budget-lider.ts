/**
 * Budget de líderes (Fase 1, 2-ene-2027). Cada budget (DAMARO, HENKEM, Forza y Matte, Forza y Fabel & Co) tiene una liga
 * propia con clave: el líder captura lunes y jueves, por distribuidor, lo que lleva el mes. Cada guardado es un corte del
 * día (uno por día: volver a guardar lo reemplaza) con la foto de todos sus distribuidores activos. Los cálculos (venta
 * nueva, lo que se archivó, avance) los hace la página. La clave solo abre /budget-lider/* de su propio budget; el Worker
 * guarda su SHA-256. Cantidades: pesos en la API, centavos en D1. Diseño: docs/superpowers/specs/2027-01-02-budget-lideres-design.md.
 */
import { Hono } from "hono";
import type { Context, MiddlewareHandler } from "hono";
import { exigirSesion } from "./auth";
import { exigirIngest } from "./ingest";
import { diaCdmx } from "./agenda";
import { sha256Hex, tokenAleatorio } from "./util";

type AmbienteLider = { Bindings: Cloudflare.Env; Variables: { budget: string; ensayo: boolean; hoy: string } };

export const BUDGET_PAGINA = "https://chasep-budget.pages.dev/";
const MAX_PESOS = 10_000_000;
const MES = /^\d{4}-(0[1-9]|1[0-2])$/;
const CAMPOS = ["vol_flujo", "vol_arch", "comp_flujo", "comp_arch", "prem"] as const;
const COMPROMISOS = ["ini_vol", "ini_comp", "cie_vol", "cie_comp"] as const;

/** Cuándo acaba el mes en CDMX (UTC−6), como ISO: el día 1 del mes siguiente a las 06:00Z. */
const finDeMes = (mes: string) => {
  const [a, m] = mes.split("-").map(Number);
  return new Date(Date.UTC(a, m, 1, 6)).toISOString();
};
const aCentavos = (pesos: number) => Math.round(pesos * 100);
const aPesos = (c: number | null) => (c === null ? null : c / 100);
const pesosValidos = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= MAX_PESOS;
const idValido = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x) && x > 0;

/** "AAAA-MM-DD" que existe en el calendario. */
const esFecha = (x: string) => /^\d{4}-\d{2}-\d{2}$/.test(x) && new Date(`${x}T12:00:00Z`).toISOString().slice(0, 10) === x;

const leer = async (req: Request): Promise<Record<string, unknown> | null> => {
  const b = await req.json().catch(() => null);
  return b && typeof b === "object" && !Array.isArray(b) ? (b as Record<string, unknown>) : null;
};

export const exigirLider: MiddlewareHandler<AmbienteLider> = async (c, next) => {
  const m = /^Bearer (.+)$/.exec(c.req.header("Authorization") ?? "");
  if (m) {
    const fila = await c.env.DB.prepare("SELECT id, ensayo FROM budget_lideres WHERE clave_hash = ? AND activo = 1")
      .bind(await sha256Hex(`budget|${m[1]}`))
      .first<{ id: string; ensayo: number }>();
    if (fila) {
      c.set("budget", fila.id);
      c.set("ensayo", fila.ensayo === 1);
      // Un budget de ensayo puede simular el día (para probar lunes y jueves en una sola tarde); uno real, nunca.
      const simulado = c.req.header("X-Dia-Ensayo") ?? "";
      c.set("hoy", fila.ensayo === 1 && esFecha(simulado) ? simulado : diaCdmx(Date.now()));
      return next();
    }
  }
  return c.json({ error: "clave" }, 401);
};

/** ¿El distribuidor es de este budget y está activo? */
const esDelBudget = async (db: D1Database, budget: string, dist: number) =>
  !!(await db.prepare("SELECT 1 FROM budget_dist WHERE id = ? AND budget_id = ? AND activo = 1").bind(dist, budget).first());

export const budgetLider = new Hono<AmbienteLider>();

/** Genera la liga de un budget (una nueva deja sin efecto la anterior). */
const nuevaLiga = async (c: Context<AmbienteLider>) => {
  const id = c.req.param("id") ?? "";
  const clave = tokenAleatorio();
  const r = await c.env.DB.prepare("UPDATE budget_lideres SET clave_hash = ?, clave_creada = ? WHERE id = ?")
    .bind(await sha256Hex(`budget|${clave}`), new Date().toISOString(), id)
    .run();
  if (!r.meta.changes) return c.json({ error: "no_existe" }, 404);
  return c.json({ id, clave, liga: `${BUDGET_PAGINA}?b=${clave}` }, 201);
};
// Alejandro la pide con su sesión (su app, Fase 2) o con el token de ingesta (scripts/budget-liga.sh, en la Mac).
budgetLider.post("/budget-lider/admin/liga/:id", exigirSesion as unknown as MiddlewareHandler<AmbienteLider>, nuevaLiga);
budgetLider.post("/ingest/budget-liga/:id", exigirIngest as unknown as MiddlewareHandler<AmbienteLider>, nuevaLiga);

budgetLider.use("/budget-lider/*", async (c, next) => (c.req.path.startsWith("/budget-lider/admin/") ? next() : exigirLider(c, next)));

budgetLider.get("/budget-lider/estado", async (c) => {
  const budget = c.get("budget");
  const hoy = c.get("hoy");
  const mes = c.req.query("mes") ?? hoy.slice(0, 7);
  if (!MES.test(mes)) return c.json({ error: "mes" }, 400);
  const db = c.env.DB;
  const [b, dist, comp, cortes, valores] = await db.batch([
    db.prepare("SELECT id, nombre, logo FROM budget_lideres WHERE id = ?").bind(budget),
    // Los del mes: activos creados antes de que acabara, y los dados de baja que sí tuvieron cifras ese mes.
    db.prepare(
      "SELECT id, numero, nombre, compania, emp, rp, activo FROM budget_dist WHERE budget_id = ? AND ((activo = 1 AND creado < ?) OR id IN " +
        "(SELECT v.dist_id FROM budget_valores v JOIN budget_cortes k ON k.id = v.corte_id WHERE k.budget_id = ? AND k.mes = ?)) ORDER BY orden, id",
    ).bind(budget, finDeMes(mes), budget, mes),
    db.prepare("SELECT dist_id, ini_vol, ini_comp, cie_vol, cie_comp FROM budget_compromisos WHERE budget_id = ? AND mes = ?").bind(budget, mes),
    db.prepare("SELECT id, dia, guardado FROM budget_cortes WHERE budget_id = ? AND mes = ? ORDER BY dia").bind(budget, mes),
    db.prepare("SELECT v.* FROM budget_valores v JOIN budget_cortes k ON k.id = v.corte_id WHERE k.budget_id = ? AND k.mes = ?").bind(budget, mes),
  ]);
  const compromisos: Record<string, Record<string, number | null>> = {};
  for (const f of comp.results as Record<string, number | null>[]) {
    compromisos[String(f.dist_id)] = Object.fromEntries(COMPROMISOS.map((k) => [k, aPesos(f[k])]));
  }
  const porCorte = new Map<number, Record<string, Record<string, number>>>();
  for (const f of valores.results as Record<string, number>[]) {
    const m = porCorte.get(f.corte_id) ?? {};
    m[String(f.dist_id)] = Object.fromEntries(CAMPOS.map((k) => [k, f[k] / 100]));
    porCorte.set(f.corte_id, m);
  }
  return c.json({
    budget: b.results[0],
    ensayo: c.get("ensayo"),
    mes,
    hoy,
    distribuidores: dist.results,
    compromisos,
    cortes: (cortes.results as { id: number; dia: string; guardado: string }[]).map((k) => ({ dia: k.dia, guardado: k.guardado, valores: porCorte.get(k.id) ?? {} })),
  });
});

budgetLider.post("/budget-lider/distribuidores", async (c) => {
  const b = await leer(c.req.raw);
  const nombre = typeof b?.nombre === "string" ? b.nombre.trim() : "";
  const numero = typeof b?.numero === "string" ? b.numero.trim() : "";
  const compania = typeof b?.compania === "string" ? b.compania.trim().toUpperCase() : "";
  if (!nombre || nombre.length > 80 || !/^\d{0,12}$/.test(numero) || compania.length > 60) return c.json({ error: "datos" }, 400);
  if (numero && (await c.env.DB.prepare("SELECT 1 FROM budget_dist WHERE budget_id = ? AND numero = ? AND activo = 1").bind(c.get("budget"), numero).first())) {
    return c.json({ error: "repetido" }, 409);
  }
  // Al final: la página lo junta con su grupo (el orden de los grupos es el de su primer distribuidor).
  const f = await c.env.DB.prepare(
    "INSERT INTO budget_dist (budget_id, numero, nombre, compania, orden, creado) VALUES (?, ?, ?, ?, (SELECT COALESCE(MAX(orden), 0) + 1 FROM budget_dist WHERE budget_id = ?), ?) RETURNING id",
  )
    .bind(c.get("budget"), numero, nombre, compania, c.get("budget"), new Date().toISOString())
    .first<{ id: number }>();
  return c.json({ id: f!.id }, 201);
});

// El líder acomoda sus distribuidores en grupos (nombre y orden). Los activos que no vengan se quedan como están, al final.
budgetLider.put("/budget-lider/grupos", async (c) => {
  const b = await leer(c.req.raw);
  const grupos = Array.isArray(b?.grupos) ? (b!.grupos as Record<string, unknown>[]) : null;
  if (!grupos || !grupos.length || grupos.length > 50) return c.json({ error: "datos" }, 400);
  const budget = c.get("budget");
  const db = c.env.DB;
  const { results } = await db.prepare("SELECT id FROM budget_dist WHERE budget_id = ? AND activo = 1").bind(budget).all<{ id: number }>();
  const activos = new Set(results.map((f) => f.id));
  const vistos = new Set<number>();
  const pasos: D1PreparedStatement[] = [];
  for (const g of grupos) {
    const nombre = typeof g?.nombre === "string" ? g.nombre.trim().toUpperCase() : "";
    if (!nombre || nombre.length > 60 || !Array.isArray(g.dist)) return c.json({ error: "datos" }, 400);
    for (const d of g.dist as unknown[]) {
      if (!idValido(d) || !activos.has(d) || vistos.has(d)) return c.json({ error: "datos" }, 400);
      vistos.add(d);
      pasos.push(db.prepare("UPDATE budget_dist SET compania = ?, orden = ? WHERE id = ? AND budget_id = ?").bind(nombre, vistos.size, d, budget));
    }
  }
  let n = vistos.size;
  for (const d of activos) if (!vistos.has(d)) pasos.push(db.prepare("UPDATE budget_dist SET orden = ? WHERE id = ?").bind(++n, d));
  if (pasos.length) await db.batch(pasos);
  return c.json({ ok: true });
});

budgetLider.delete("/budget-lider/distribuidores/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!idValido(id)) return c.json({ error: "no_existe" }, 404);
  const r = await c.env.DB.prepare("UPDATE budget_dist SET activo = 0 WHERE id = ? AND budget_id = ? AND activo = 1").bind(id, c.get("budget")).run();
  return r.meta.changes ? c.json({ ok: true }) : c.json({ error: "no_existe" }, 404);
});

budgetLider.put("/budget-lider/personas", async (c) => {
  const b = await leer(c.req.raw);
  const ok = (x: unknown) => typeof x === "number" && Number.isInteger(x) && x >= 0 && x <= 999;
  if (!b || !idValido(b.dist) || !ok(b.emp) || !ok(b.rp)) return c.json({ error: "datos" }, 400);
  const r = await c.env.DB.prepare("UPDATE budget_dist SET emp = ?, rp = ? WHERE id = ? AND budget_id = ? AND activo = 1").bind(b.emp, b.rp, b.dist, c.get("budget")).run();
  return r.meta.changes ? c.json({ ok: true }) : c.json({ error: "no_existe" }, 404);
});

budgetLider.put("/budget-lider/compromisos", async (c) => {
  const b = await leer(c.req.raw);
  if (!b || !idValido(b.dist)) return c.json({ error: "datos" }, 400);
  const v: (number | null)[] = [];
  for (const k of COMPROMISOS) {
    const x = b[k] ?? null;
    if (x !== null && !pesosValidos(x)) return c.json({ error: "datos" }, 400);
    v.push(x === null ? null : aCentavos(x));
  }
  const budget = c.get("budget");
  if (!(await esDelBudget(c.env.DB, budget, b.dist))) return c.json({ error: "no_existe" }, 404);
  await c.env.DB.prepare(
    "INSERT INTO budget_compromisos (budget_id, mes, dist_id, ini_vol, ini_comp, cie_vol, cie_comp) VALUES (?, ?, ?, ?, ?, ?, ?) " +
      "ON CONFLICT (budget_id, mes, dist_id) DO UPDATE SET ini_vol = excluded.ini_vol, ini_comp = excluded.ini_comp, cie_vol = excluded.cie_vol, cie_comp = excluded.cie_comp",
  )
    .bind(budget, c.get("hoy").slice(0, 7), b.dist, ...v)
    .run();
  return c.json({ ok: true });
});

budgetLider.post("/budget-lider/corte", async (c) => {
  const b = await leer(c.req.raw);
  const lista = Array.isArray(b?.valores) ? (b!.valores as Record<string, unknown>[]) : [];
  if (!lista.length || lista.length > 300) return c.json({ error: "valores" }, 400);
  const budget = c.get("budget");
  const db = c.env.DB;
  const dia = c.get("hoy");
  const mes = dia.slice(0, 7);
  // La página manda el día con el que calculó: si ya es otro (la dejaron abierta de un día para otro), no se guarda.
  if (b!.dia !== undefined && b!.dia !== dia) return c.json({ error: "dia" }, 409);
  const [{ results: dist }, { results: cortes }] = await db.batch([
    db.prepare("SELECT id, activo FROM budget_dist WHERE budget_id = ?").bind(budget),
    db.prepare("SELECT id, dia, guardado FROM budget_cortes WHERE budget_id = ? AND mes = ? AND dia <= ? ORDER BY dia DESC LIMIT 2").bind(budget, mes, dia),
  ]) as [D1Result<{ id: number; activo: number }>, D1Result<{ id: number; dia: string; guardado: string }>];
  const deHoy = cortes.find((k) => k.dia === dia) ?? null;
  const anterior = cortes.find((k) => k.dia < dia) ?? null;
  // Con `base` (el `guardado` que la página conoce), si alguien más guardó hoy después, no se pisa.
  if ("base" in b! && (deHoy?.guardado ?? null) !== b!.base) return c.json({ error: "cambio" }, 409);
  const activo = new Map(dist.map((d) => [d.id, d.activo === 1]));
  const nuevos = new Map<number, number[]>();
  let ignorados = 0;
  for (const f of lista) {
    if (!f || typeof f !== "object" || !idValido(f.dist) || !activo.has(f.dist) || nuevos.has(f.dist)) return c.json({ error: "valores" }, 400);
    const fila: number[] = [];
    for (const k of CAMPOS) {
      if (!pesosValidos(f[k])) return c.json({ error: "valores" }, 400);
      fila.push(aCentavos(f[k] as number));
    }
    if (!activo.get(f.dist)) { ignorados++; continue; } // lo dieron de baja mientras se capturaba
    nuevos.set(f.dist, fila);
  }
  // Lo que no viene: primero como quedó guardado hoy, luego como en el corte anterior del mes.
  for (const k of [deHoy, anterior]) {
    if (!k) continue;
    const { results } = await db.prepare("SELECT * FROM budget_valores WHERE corte_id = ?").bind(k.id).all<Record<string, number>>();
    for (const f of results) if (activo.get(f.dist_id) && !nuevos.has(f.dist_id)) nuevos.set(f.dist_id, CAMPOS.map((x) => f[x]));
  }
  if (!nuevos.size) return c.json({ error: "valores" }, 400);
  const guardado = new Date().toISOString();
  const idCorte = "(SELECT id FROM budget_cortes WHERE budget_id = ? AND dia = ?)";
  // Todo en un solo batch (una transacción): nunca queda un corte sin sus valores.
  await db.batch([
    db.prepare("INSERT INTO budget_cortes (budget_id, mes, dia, guardado) VALUES (?, ?, ?, ?) ON CONFLICT (budget_id, dia) DO UPDATE SET guardado = excluded.guardado").bind(budget, mes, dia, guardado),
    db.prepare(`DELETE FROM budget_valores WHERE corte_id = ${idCorte}`).bind(budget, dia),
    ...[...nuevos].map(([d, v]) =>
      db.prepare(`INSERT INTO budget_valores (corte_id, dist_id, vol_flujo, vol_arch, comp_flujo, comp_arch, prem) SELECT id, ?, ?, ?, ?, ?, ? FROM budget_cortes WHERE budget_id = ? AND dia = ?`).bind(d, ...v, budget, dia),
    ),
  ]);
  return c.json({ dia, guardado, distribuidores: nuevos.size, ignorados }, 201);
});

// Borra lo capturado de un budget de ensayo (cortes y compromisos; los distribuidores se quedan). En uno real, 404.
budgetLider.delete("/budget-lider/ensayo", async (c) => {
  if (!c.get("ensayo")) return c.json({ error: "no_existe" }, 404);
  const budget = c.get("budget");
  const db = c.env.DB;
  await db.batch([
    db.prepare("DELETE FROM budget_valores WHERE corte_id IN (SELECT id FROM budget_cortes WHERE budget_id = ?)").bind(budget),
    db.prepare("DELETE FROM budget_cortes WHERE budget_id = ?").bind(budget),
    db.prepare("DELETE FROM budget_compromisos WHERE budget_id = ?").bind(budget),
  ]);
  return c.json({ ok: true });
});
