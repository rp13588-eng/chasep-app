// Parámetros financieros (14-dic-2026): guarda en D1 lo que dicen los correos de HyCite Servicios Financieros y se lo
// da a la app. Contrato y fórmulas: docs/financiero/contrato.md. La lectura del Excel está en financiero-lectura.ts.
// - El cron (minuto 30 de cada hora) lee de Gmail, de uno en uno, los correos de los últimos 45 días que falten.
// - El histórico se cargó desde la Mac con POST /ingest/financiero/cargar (el pivote 2020–2025 pesa más de lo que un
//   disparo del plan gratis aguanta de CPU); las cifras de imágenes también entran por ahí (fuente imagen o grafica).
import { Hono } from "hono";
import { exigirSesion } from "./auth";
import { exigirIngest } from "./ingest";
import { bajarAdjunto, buscarIds, configurado, cuenta, ErrorGmail, mensajeConAdjuntos, SinGmail } from "./gmail";
import {
  leerAsunto, leerFortalecimiento, leerInforme, type FilaDist, type FilaRiesgo, type FilaTerritorio, type Informe, type Red,
} from "./financiero-lectura";
import { leerXlsx } from "./xlsx";
import { ahoraISO } from "./util";

const BUSQUEDA = 'subject:("Informe de Financiamiento" OR "fortalecimiento de su red") has:attachment';
/** Más de esta parte de distribuidores que no están en la hoja de distribuciones: el Excel trae otro territorio. */
const AJENOS_DUDOSO = 0.2;
const KPI = ["financiamiento", "reserva", "mor030", "mor31", "cesiones", "markup"] as const;
const CAMPOS_DIST = ["red", "periodo", "dist", "cxc", "ord_fin", "ord_tot", ...KPI] as const;
const CAMPOS_RIESGO = ["fecha", "dist", "en_riesgo", "calculado", "cxc", "reserva_pct", "cb6"] as const;

/** Día (AAAA-MM-DD) en Ciudad de México. */
const diaCDMX = (iso: string) => new Date(Date.parse(iso) - 6 * 3_600_000).toISOString().slice(0, 10);
const json = (x: unknown) => JSON.stringify(x);
const por = <T>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
const sel = (n: number) => Array.from({ length: n }, (_, i) => `json_extract(value,'$[${i}]')`).join(", ");

// ---------- Guardar ----------

/** Territorio leído del Excel: no pisa lo que se leyó a mano de una imagen o de la gráfica. */
function stTerritorio(db: D1Database, t: FilaTerritorio, llego: string | null, manual: boolean) {
  const cols = ["red", "periodo", ...KPI, "aprobacion", "cxc", "ord_fin", "ord_tot", "fuente", "dist_dudoso", "llego"];
  const vals = [t.red, t.periodo, ...KPI.map((k) => t[k]), t.aprobacion, t.cxc, t.ord_fin, t.ord_tot, t.fuente, t.dist_dudoso ? 1 : 0, llego];
  // A mano: cada campo que traiga gana; lo que no traiga se queda. Del Excel: todo, salvo que la fila sea de imagen o gráfica.
  // La serie de la gráfica sobre un mes que ya tiene fila (de un Excel): solo cambia el financiamiento, que es la cifra
  // oficial; la fila conserva su fuente y lo demás. dist_dudoso nunca baja: una vez dudoso, sigue dudoso.
  const set = manual && t.fuente === "grafica"
    ? "financiamiento = excluded.financiamiento"
    : cols.slice(2).map((c) =>
      c === "dist_dudoso" ? "dist_dudoso = MAX(excluded.dist_dudoso, fin_territorio.dist_dudoso)"
        : manual && c !== "fuente" ? `${c} = COALESCE(excluded.${c}, fin_territorio.${c})` : `${c} = excluded.${c}`,
    ).join(", ");
  return db.prepare(
    `INSERT INTO fin_territorio (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})
     ON CONFLICT (red, periodo) DO UPDATE SET ${set}${manual ? "" : " WHERE fin_territorio.fuente NOT IN ('imagen', 'grafica')"}`,
  ).bind(...vals);
}

function stDists(db: D1Database, filas: FilaDist[], soloSiFalta: boolean) {
  return por(filas, 800).map((p) =>
    db.prepare(
      `INSERT ${soloSiFalta ? "OR IGNORE" : "OR REPLACE"} INTO fin_dist (${CAMPOS_DIST.join(", ")})
       SELECT ${sel(CAMPOS_DIST.length)} FROM json_each(?)`,
    ).bind(json(p.map((d) => CAMPOS_DIST.map((k) => d[k])))),
  );
}

function stRiesgo(db: D1Database, filas: FilaRiesgo[]) {
  const campos = ["fecha", "dist", "rank", "en_riesgo", "calculado", "cxc", "reserva_pct", "cb6"] as const;
  return por(filas, 800).map((p) =>
    db.prepare(`INSERT OR REPLACE INTO fin_riesgo (${campos.join(", ")}) SELECT ${sel(campos.length)} FROM json_each(?)`)
      .bind(json(p.map((r) => campos.map((k) => (typeof r[k] === "boolean" ? (r[k] ? 1 : 0) : r[k]))))),
  );
}

/** ¿El Excel trae distribuidores de otro territorio? Solo se puede saber si la hoja de distribuciones está cargada. */
/** También si ese mes ya quedó marcado dudoso (por ejemplo, al cargar las cifras de su imagen). */
async function dudoso(env: Cloudflare.Env, t: FilaTerritorio, dists: FilaDist[]): Promise<boolean> {
  const ids = [...new Set(dists.map((d) => d.dist))];
  const r = await env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM hist_dist) AS total,
            (SELECT COUNT(*) FROM json_each(?) j WHERE j.value NOT IN (SELECT dist FROM hist_dist)) AS ajenos,
            (SELECT dist_dudoso FROM fin_territorio WHERE red = ? AND periodo = ?) AS marcado`,
  ).bind(json(ids), t.red, t.periodo).first<{ total: number; ajenos: number; marcado: number | null }>();
  if (!r) return false;
  return r.marcado === 1 || (ids.length >= 5 && r.total > 0 && r.ajenos / ids.length > AJENOS_DUDOSO);
}

export async function guardarInforme(env: Cloudflare.Env, inf: Informe, llego: string | null): Promise<void> {
  const st: D1PreparedStatement[] = [];
  let esDudoso = false;
  if (inf.territorio) {
    esDudoso = inf.territorio.dist_dudoso || (await dudoso(env, inf.territorio, inf.dists));
    st.push(stTerritorio(env.DB, { ...inf.territorio, dist_dudoso: esDudoso }, llego, false));
  }
  // Un Excel con distribuidores de otro territorio no deja su detalle (se mostraría como si fuera del nuestro).
  if (!esDudoso) st.push(...stDists(env.DB, inf.dists, inf.formato === "pivote"));
  if (st.length) await env.DB.batch(st);
}

// ---------- Leer de Gmail ----------

export type Leido = { id: string; asunto: string; estado: string; detalle: string | null; periodo: string | null };

/**
 * Lee de Gmail hasta `max` correos de Parámetros financieros que todavía no estén en fin_correos (sin `todo`, solo los
 * de los últimos 45 días). Un correo que falla queda como error y no se reintenta solo. SinGmail sube.
 */
export async function procesar(env: Cloudflare.Env, op: { max: number; todo: boolean }): Promise<{ leidos: Leido[]; faltan: number }> {
  const ids = await buscarIds(env, op.todo ? BUSQUEDA : `${BUSQUEDA} newer_than:45d`, 300);
  if (!ids.length) return { leidos: [], faltan: 0 };
  const vistos = new Set(
    (await env.DB.prepare("SELECT id FROM fin_correos WHERE id IN (SELECT value FROM json_each(?))").bind(json(ids)).all<{ id: string }>())
      .results.map((r) => r.id),
  );
  const pendientes = ids.filter((i) => !vistos.has(i)).reverse(); // del más viejo al más nuevo: el más nuevo gana
  const leidos: Leido[] = [];
  for (const id of pendientes.slice(0, op.max)) leidos.push(await leerUno(env, id));
  return { leidos, faltan: Math.max(0, pendientes.length - leidos.length) };
}

async function leerUno(env: Cloudflare.Env, id: string): Promise<Leido> {
  let asunto = "";
  let tipo = "desconocido";
  let red: Red | null = null;
  let periodo: string | null = null;
  let llego = ahoraISO().slice(0, 10);
  let estado = "ok";
  let detalle: string | null = null;
  try {
    const m = await mensajeConAdjuntos(env, id);
    asunto = m.asunto;
    llego = diaCDMX(m.fecha);
    const a = leerAsunto(m.asunto);
    if (!a || !a.red) {
      estado = "ajeno";
    } else {
      tipo = a.tipo;
      red = a.red;
      const xlsx = m.adjuntos.find((x) => /\.xlsx$/i.test(x.nombre));
      if (a.tipo === "informe" && a.anual) {
        estado = "anual"; // el cierre del año pesa y no se guarda: ni se baja
      } else if (!xlsx) {
        estado = "sin_excel";
        if (a.tipo === "informe") periodo = a.periodo;
      } else {
        const datos = await bajarAdjunto(env, id, xlsx.adjunto);
        // Antes de leer: si leer el Excel tumba al Worker (CPU), el correo queda como error y no atora a los demás.
        await anotar(env, { id, tipo, red, periodo: a.tipo === "informe" ? a.periodo : null, llego, estado: "error", detalle: "no terminó de leerse" });
        const filas = await leerXlsx(datos);
        if (a.tipo === "informe") {
          const inf = leerInforme(filas, a.red, a.periodo, a.anual);
          if (!inf) { estado = "error"; detalle = "formato de Excel desconocido"; periodo = a.periodo; }
          else if (inf.formato === "anual") estado = "anual";
          else {
            periodo = inf.territorio?.periodo ?? a.periodo;
            await guardarInforme(env, inf, llego);
          }
        } else {
          const filasR = leerFortalecimiento(filas, llego);
          if (!filasR.length) { estado = "error"; detalle = "formato de Excel desconocido"; }
          else { periodo = llego.slice(0, 7); await env.DB.batch(stRiesgo(env.DB, filasR)); }
        }
      }
    }
  } catch (e) {
    // Sin Gmail, o una falla pasajera de Google (429, 5xx, permiso que no renovó): se reintenta en el siguiente disparo.
    if (e instanceof SinGmail || e instanceof ErrorGmail) throw e;
    estado = "error";
    detalle = String((e as Error)?.message ?? e).slice(0, 200);
  }
  await anotar(env, { id, tipo, red, periodo, llego, estado, detalle });
  return { id, asunto, estado, detalle, periodo };
}

function anotar(env: Cloudflare.Env, c: { id: string; tipo: string; red: Red | null; periodo: string | null; llego: string; estado: string; detalle: string | null }) {
  return env.DB.prepare(
    `INSERT OR REPLACE INTO fin_correos (id, tipo, red, periodo, llego, estado, detalle, leido_en) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(c.id, c.tipo, c.red, c.periodo, c.llego, c.estado, c.detalle, ahoraISO()).run();
}

/** Cron: al minuto 30 de cada hora, un correo nuevo como máximo. Sin Gmail conectado no hace nada. */
export async function revisarFinanciero(env: Cloudflare.Env, programadoMs: number): Promise<void> {
  if (new Date(programadoMs).getUTCMinutes() !== 30) return;
  if (!configurado(env) || !(await cuenta(env))) return;
  try {
    await procesar(env, { max: 1, todo: false });
  } catch (e) {
    if (!(e instanceof SinGmail) && !(e instanceof ErrorGmail)) throw e;
  }
}

// ---------- Rutas ----------

export const financiero = new Hono<{ Bindings: Cloudflare.Env }>();

financiero.get("/financiero", exigirSesion, async (c) => {
  const db = c.env.DB;
  const [ter, dist, ries, est, cor] = await db.batch([
    db.prepare("SELECT * FROM fin_territorio ORDER BY red, periodo"),
    // El pivote trae desde 2020; la app solo compara contra meses con territorio (la gráfica empieza en 2023).
    db.prepare(`SELECT ${CAMPOS_DIST.join(", ")} FROM fin_dist WHERE periodo >= (SELECT COALESCE(MIN(periodo), '') FROM fin_territorio) ORDER BY red, periodo, dist`),
    db.prepare(`SELECT ${CAMPOS_RIESGO.join(", ")} FROM fin_riesgo ORDER BY fecha, dist`),
    db.prepare(
      `SELECT d.dist, d.nombre, d.sub, d.compania, c.nombre AS compania_nombre, s.red
       FROM hist_dist d LEFT JOIN hist_compania c ON c.id = d.compania LEFT JOIN hist_sub s ON s.sub = d.sub`,
    ),
    db.prepare("SELECT tipo, red, periodo, llego, estado, detalle, leido_en FROM fin_correos WHERE estado != 'ajeno' ORDER BY llego"),
  ]);
  const territorio = (ter.results as Record<string, unknown>[]).map((t) => ({ ...t, dist_dudoso: Boolean(t.dist_dudoso) }));
  const estructura: Record<string, unknown> = {};
  for (const e of est.results as Record<string, string | null>[]) {
    estructura[e.dist!] = { nombre: e.nombre, sub: e.sub, compania: e.compania, compania_nombre: e.compania_nombre, red: e.red };
  }
  const correos = cor.results as { leido_en: string }[];
  return c.json({
    actualizado: correos.reduce((m: string | null, x) => (!m || x.leido_en > m ? x.leido_en : m), null),
    territorio,
    distribuidores: { campos: CAMPOS_DIST, filas: (dist.results as Record<string, unknown>[]).map((d) => CAMPOS_DIST.map((k) => d[k])) },
    riesgo: {
      campos: CAMPOS_RIESGO,
      filas: (ries.results as Record<string, unknown>[]).map((r) => CAMPOS_RIESGO.map((k) => (k === "en_riesgo" || k === "calculado" ? Boolean(r[k]) : r[k]))),
    },
    estructura,
    correos: correos.map(({ leido_en: _l, ...x }) => x),
  });
});

financiero.post("/ingest/financiero/procesar", exigirIngest, async (c) => {
  const b = (await c.req.json().catch(() => ({}))) as { max?: unknown; todo?: unknown };
  const max = Number.isInteger(b.max) ? Math.min(2, Math.max(1, b.max as number)) : 1;
  try {
    return c.json(await procesar(c.env, { max, todo: b.todo === true }));
  } catch (e) {
    if (e instanceof SinGmail) return c.json({ error: "Gmail no está conectado" }, 409);
    if (e instanceof ErrorGmail) return c.json({ error: "Gmail no respondió; se reintenta solo" }, 503);
    throw e;
  }
});

// ---------- Carga del histórico y de lo leído a mano ----------

const RED = new Set(["chasep", "mejab"]);
const PERIODO = /^\d{4}-(0[1-9]|1[0-2])$/;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const DIST = /^\d{3,7}$/;
const numONull = (v: unknown) => v === null || v === undefined || (typeof v === "number" && Number.isFinite(v));

function validarKpis(x: Record<string, unknown>, extra: string[]): boolean {
  return [...KPI, ...extra].every((k) => numONull(x[k]));
}

financiero.post("/ingest/financiero/cargar", exigirIngest, async (c) => {
  const b = (await c.req.json().catch(() => null)) as {
    territorio?: Record<string, unknown>[]; informes?: { informe: Informe; llego?: string | null }[]; riesgo?: Record<string, unknown>[];
  } | null;
  if (!b || typeof b !== "object") return c.json({ error: "cuerpo inválido" }, 400);
  const ter = b.territorio ?? [], infs = b.informes ?? [], ries = b.riesgo ?? [];
  const objetos = (xs: unknown[]) => xs.every((x) => x !== null && typeof x === "object");
  if (!Array.isArray(ter) || !Array.isArray(infs) || !Array.isArray(ries) || ter.length > 200 || infs.length > 20 || ries.length > 3000
    || !objetos(ter) || !objetos(infs) || !objetos(ries)) {
    return c.json({ error: "listas inválidas o demasiado grandes" }, 400);
  }
  const malT = ter.find((t) => !RED.has(t.red as string) || !PERIODO.test(String(t.periodo)) || !["imagen", "grafica"].includes(t.fuente as string)
    || !validarKpis(t, ["aprobacion", "cxc", "ord_fin", "ord_tot"]) || !(t.llego === undefined || t.llego === null || FECHA.test(String(t.llego))));
  if (malT) return c.json({ error: "fila de territorio inválida", fila: malT }, 400);
  for (const { informe: inf, llego } of infs) {
    const ok = inf && ["A", "B", "C", "pivote"].includes(inf.formato) && Array.isArray(inf.dists) && inf.dists.length <= 6000
      && (llego === undefined || llego === null || FECHA.test(llego))
      && inf.dists.every((d) => RED.has(d.red) && PERIODO.test(d.periodo) && DIST.test(d.dist) && validarKpis(d as unknown as Record<string, unknown>, ["cxc", "ord_fin", "ord_tot"]))
      && (!inf.territorio || (RED.has(inf.territorio.red) && PERIODO.test(inf.territorio.periodo) && ["excel", "calculado"].includes(inf.territorio.fuente)
        && validarKpis(inf.territorio as unknown as Record<string, unknown>, ["aprobacion", "cxc", "ord_fin", "ord_tot"])));
    if (!ok) return c.json({ error: "informe inválido" }, 400);
  }
  const malR = ries.find((r) => !FECHA.test(String(r.fecha)) || !DIST.test(String(r.dist)) || typeof r.en_riesgo !== "boolean"
    || typeof r.calculado !== "boolean" || !["cxc", "reserva_pct", "cb6"].every((k) => numONull(r[k])));
  if (malR) return c.json({ error: "fila de riesgo inválida", fila: malR }, 400);

  for (const { informe, llego } of infs) await guardarInforme(c.env, informe, llego ?? null);
  const st = [
    ...ter.map((t) => stTerritorio(c.env.DB, {
      red: t.red as Red, periodo: t.periodo as string, financiamiento: (t.financiamiento ?? null) as number | null,
      reserva: (t.reserva ?? null) as number | null, mor030: (t.mor030 ?? null) as number | null, mor31: (t.mor31 ?? null) as number | null,
      cesiones: (t.cesiones ?? null) as number | null, markup: (t.markup ?? null) as number | null, aprobacion: (t.aprobacion ?? null) as number | null,
      cxc: (t.cxc ?? null) as number | null, ord_fin: (t.ord_fin ?? null) as number | null, ord_tot: (t.ord_tot ?? null) as number | null,
      fuente: t.fuente as "imagen" | "grafica", dist_dudoso: t.dist_dudoso === true,
    }, (t.llego ?? null) as string | null, true)),
    ...stRiesgo(c.env.DB, ries.map((r) => ({
      fecha: r.fecha as string, dist: r.dist as string, rank: typeof r.rank === "string" ? r.rank : null, en_riesgo: r.en_riesgo as boolean,
      calculado: r.calculado as boolean, cxc: (r.cxc ?? null) as number | null, reserva_pct: (r.reserva_pct ?? null) as number | null, cb6: (r.cb6 ?? null) as number | null,
    }))),
  ];
  if (st.length) await c.env.DB.batch(st);
  return c.json({ ok: true, informes: infs.length, territorio: ter.length, riesgo: ries.length });
});
