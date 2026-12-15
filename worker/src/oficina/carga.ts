/**
 * CHASEP Oficina · carga del histórico de los Sheets (`POST /ingest/oficina/cargar`, con el token de ingesta).
 * La manda `tools/oficina/cargar-sheets.mjs` desde la Mac, una vez, antes del 1-ene-2027. El JSON real vive fuera del repo.
 *
 * - Personas (por nombre) y conceptos (por nombre y bloque) que ya existan se dejan como están; sueldos con INSERT OR IGNORE.
 * - Cada quincena entra `aprobada`, `cargada = 1`, con su `totales_json` y sus gastos por concepto (para el promedio de 3 meses).
 *   Una quincena ya cargada se vuelve a escribir (recargar es seguro).
 * - 409 si ya hay una quincena real capturada en la app (no ensayo, no cargada): el histórico va antes de empezar.
 * - 409 con `choca` si un id cae sobre una quincena de ensayo: hay que apagar el ensayo primero.
 */
import { Hono } from "hono";
import { exigirIngest } from "../ingest";
import { fechasDeId } from "./calculo";
import { leerAjustes } from "./avisar";
import { idValido, type Totales } from "./quincena";
import { cuerpo, fechaValida, monto, texto, textoOpcional } from "./valida";

const BLOQUES = new Set(["fijo", "variable", "imss", "impuestos", "honorarios"]);
const PARTES: (keyof Totales)[] = ["sueldos", "fijos", "variables", "caja", "imss", "impuestos", "honorarios"];

type Persona = { nombre: string; alta: string; baja: string | null; sueldos: { desde: string; mensual: number }[] };
type Concepto = { nombre: string; bloque: string; monto_fijo: number | null; quincena: 1 | 2 | null; alta: string; baja: string | null };
type Quincena = { id: string; totales: Totales; gastos: { concepto: string; monto: number; nota: string | null }[] };
type Historico = { personas: Persona[]; conceptos: Concepto[]; quincenas: Quincena[] };

const lista = (v: unknown, max: number): unknown[] | null => (Array.isArray(v) && v.length <= max ? v : null);
const fechaOpcional = (v: unknown): string | null | undefined => (v === undefined || v === null ? null : fechaValida(v) ? v : undefined);

/** Valida todo antes de tocar D1; null si algo no cuadra. */
export function leerHistorico(b: Record<string, unknown>): Historico | null {
  const ps = lista(b.personas ?? [], 500);
  const cs = lista(b.conceptos ?? [], 500);
  const qs = lista(b.quincenas ?? [], 500);
  if (!ps || !cs || !qs) return null;
  const personas: Persona[] = [];
  for (const x of ps as Record<string, unknown>[]) {
    const nombre = texto(x?.nombre, 60);
    const baja = fechaOpcional(x?.baja);
    const ss = lista(x?.sueldos ?? [], 50);
    if (!nombre || !fechaValida(x?.alta) || baja === undefined || !ss) return null;
    const sueldos = [];
    for (const s of ss as Record<string, unknown>[]) {
      const mensual = monto(s?.mensual);
      if (!fechaValida(s?.desde) || mensual === null) return null;
      sueldos.push({ desde: s.desde as string, mensual });
    }
    personas.push({ nombre, alta: x.alta as string, baja, sueldos });
  }
  const conceptos: Concepto[] = [];
  for (const x of cs as Record<string, unknown>[]) {
    const nombre = texto(x?.nombre, 60);
    const baja = fechaOpcional(x?.baja);
    const fijo = x?.monto_fijo === undefined || x?.monto_fijo === null ? null : monto(x.monto_fijo);
    const quincena = x?.quincena === undefined || x?.quincena === null ? null : x.quincena === 1 || x.quincena === 2 ? x.quincena : undefined;
    if (!nombre || typeof x?.bloque !== "string" || !BLOQUES.has(x.bloque) || !fechaValida(x?.alta) || baja === undefined || quincena === undefined) return null;
    if (x.monto_fijo !== undefined && x.monto_fijo !== null && fijo === null) return null;
    conceptos.push({ nombre, bloque: x.bloque, monto_fijo: fijo, quincena, alta: x.alta as string, baja });
  }
  const nombresConcepto = new Set(conceptos.map((c) => c.nombre));
  const quincenas: Quincena[] = [];
  const ids = new Set<string>();
  for (const x of qs as Record<string, unknown>[]) {
    const id = x?.id;
    if (typeof id !== "string" || !idValido(id) || ids.has(id)) return null;
    ids.add(id);
    const t = (x.totales ?? {}) as Record<string, unknown>;
    const totales = { total: 0 } as Totales;
    for (const p of PARTES) {
      const v = monto(t[p] ?? 0);
      if (v === null) return null;
      totales[p] = v;
      totales.total += v;
    }
    const gs = lista(x.gastos ?? [], 100);
    if (!gs) return null;
    const gastos = [];
    const vistos = new Set<string>();
    for (const g of gs as Record<string, unknown>[]) {
      const concepto = texto(g?.concepto, 60);
      const m = monto(g?.monto);
      const nota = textoOpcional(g?.nota, 200);
      if (!concepto || !nombresConcepto.has(concepto) || vistos.has(concepto) || m === null || nota === undefined) return null;
      vistos.add(concepto);
      gastos.push({ concepto, monto: m, nota: nota ?? null });
    }
    quincenas.push({ id, totales, gastos });
  }
  return { personas, conceptos, quincenas };
}

export const carga = new Hono<{ Bindings: Cloudflare.Env }>();

carga.post("/ingest/oficina/cargar", exigirIngest, async (c) => {
  const b = await cuerpo(c.req.raw);
  const h = leerHistorico(b);
  if (!h) return c.json({ error: "datos" }, 400);
  const db = c.env.DB;
  // La sucursal a la que va (1 si no se dice); tiene que existir.
  const s = b.sucursal === undefined ? 1 : Number.isSafeInteger(b.sucursal) ? (b.sucursal as number) : 0;
  if (!(await db.prepare("SELECT id FROM oficina_ajustes WHERE id = ?").bind(s).first())) return c.json({ error: "sucursal" }, 404);
  const real = await db
    .prepare(
      `SELECT id FROM oficina_quincenas q WHERE sucursal = ?1 AND ensayo = 0 AND cargada = 0 AND (estado <> 'borrador'
         OR EXISTS (SELECT 1 FROM oficina_nomina WHERE sucursal = ?1 AND quincena_id = q.id) OR EXISTS (SELECT 1 FROM oficina_gastos WHERE sucursal = ?1 AND quincena_id = q.id)
         OR EXISTS (SELECT 1 FROM oficina_caja WHERE sucursal = ?1 AND quincena_id = q.id)) LIMIT 1`,
    ).bind(s).first<{ id: string }>();
  if (real) return c.json({ error: "ya hay quincenas capturadas en la app", quincena: real.id }, 409);
  if (h.quincenas.length) {
    const { results } = await db
      .prepare(`SELECT id FROM oficina_quincenas WHERE sucursal = ? AND ensayo = 1 AND id IN (${h.quincenas.map(() => "?").join(",")}) ORDER BY id`)
      .bind(s, ...h.quincenas.map((q) => q.id))
      .all<{ id: string }>();
    if (results.length) return c.json({ error: "choca con quincenas de ensayo: apaga el ensayo primero", choca: results.map((r) => r.id) }, 409);
  }

  const cuenta = { personas: 0, sueldos: 0, conceptos: 0, quincenas: 0, gastos: 0 };
  for (const p of h.personas) {
    let fila = await db.prepare("SELECT id FROM oficina_personas WHERE sucursal = ? AND nombre = ? ORDER BY id LIMIT 1").bind(s, p.nombre).first<{ id: number }>();
    if (!fila) {
      const r = await db.prepare("INSERT INTO oficina_personas (sucursal, nombre, alta, baja) VALUES (?, ?, ?, ?)").bind(s, p.nombre, p.alta, p.baja).run();
      fila = { id: r.meta.last_row_id as number };
      cuenta.personas++;
    }
    if (p.sueldos.length) {
      const rs = await db.batch(p.sueldos.map((s) => db.prepare("INSERT OR IGNORE INTO oficina_sueldos (persona_id, desde, mensual) VALUES (?, ?, ?)").bind(fila!.id, s.desde, s.mensual)));
      cuenta.sueldos += rs.reduce((n, r) => n + r.meta.changes, 0);
    }
  }
  const idConcepto = new Map<string, number>();
  for (const k of h.conceptos) {
    let fila = await db.prepare("SELECT id FROM oficina_conceptos WHERE sucursal = ? AND nombre = ? AND bloque = ? ORDER BY id LIMIT 1").bind(s, k.nombre, k.bloque).first<{ id: number }>();
    if (!fila) {
      const r = await db
        .prepare("INSERT INTO oficina_conceptos (sucursal, nombre, bloque, monto_fijo, quincena, alta, baja) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .bind(s, k.nombre, k.bloque, k.monto_fijo, k.quincena, k.alta, k.baja)
        .run();
      fila = { id: r.meta.last_row_id as number };
      cuenta.conceptos++;
    }
    idConcepto.set(k.nombre, fila.id);
  }
  const aj = await leerAjustes(db, s);
  for (const q of h.quincenas) {
    const f = fechasDeId(q.id, aj.dias_limite, aj.dias_aviso);
    await db.batch([
      db.prepare("DELETE FROM oficina_gastos WHERE sucursal = ? AND quincena_id = ?").bind(s, q.id),
      db
        .prepare(
          "INSERT OR REPLACE INTO oficina_quincenas (sucursal, id, inicio, fin, pago, limite, aviso, estado, enviada_en, aprobada_en, ensayo, cargada, totales_json) VALUES (?, ?, ?, ?, ?, ?, ?, 'aprobada', ?, ?, 0, 1, ?)",
        )
        .bind(s, q.id, f.inicio, f.fin, f.pago, f.limite, f.aviso, f.pago, f.pago, JSON.stringify(q.totales)),
      ...q.gastos.map((g) =>
        db.prepare("INSERT INTO oficina_gastos (sucursal, quincena_id, concepto_id, monto, nota) VALUES (?, ?, ?, ?, ?)").bind(s, q.id, idConcepto.get(g.concepto)!, g.monto, g.nota),
      ),
    ]);
    cuenta.quincenas++;
    cuenta.gastos += q.gastos.length;
  }
  return c.json(cuenta);
});
