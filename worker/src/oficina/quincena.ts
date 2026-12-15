/**
 * CHASEP Oficina · la quincena: se arma sola (nómina con la mitad del sueldo y prorrateo, fijos puestos, IMSS, impuestos y
 * honorarios prellenados con la vez anterior), ella captura lo que cambia y la manda a Alejandro. Estados: borrador →
 * enviada → (ajustes →) aprobada. Editar una enviada la regresa a borrador; una aprobada ya no se toca.
 */
import { Hono } from "hono";
import { diaCdmx } from "../agenda";
import { exigirOficina, type AmbienteOficina } from "./acceso";
import { avisarAlex, claveSuc, leerAjustes, type Ajustes } from "./avisar";
import { descuentoFalta, fechasDeId, nominaPersona, quincenaDe, saldoCaja, sueldoVigente, variacion, type Fechas } from "./calculo";
import type { Bloque } from "./catalogo";
import { cuerpo, fechaValida, idNum, monto, montoConSigno, texto, textoOpcional } from "./valida";

export type Estado = "borrador" | "enviada" | "ajustes" | "aprobada";
export type Totales = { sueldos: number; fijos: number; variables: number; caja: number; imss: number; impuestos: number; honorarios: number; total: number };
export type LineaNomina = { persona_id: number; nombre: string; mensual: number; base: number; dias: number; diasQuincena: number; ajustes: { id: number; tipo: string; dias: number | null; monto: number; nota: string | null }[]; total: number; alta: string; baja: string | null };
export type LineaGasto = {
  concepto_id: number;
  bloque: Bloque;
  nombre: string;
  monto: number | null;
  nota: string | null;
  auto: boolean;
  previo: boolean;
  variacion: ReturnType<typeof variacion>;
};
export type VistaQuincena = {
  id: string;
  fechas: Fechas;
  estado: Estado;
  ensayo: boolean;
  enviada_en: string | null;
  aprobada_en: string | null;
  nomina: LineaNomina[];
  gastos: LineaGasto[];
  caja: ReturnType<typeof saldoCaja> & { inicial: number; movs: { id: number; tipo: "deposito" | "gasto"; concepto: string; monto: number; fecha: string }[] };
  faltan: string[];
  totales: Totales;
  /** Cargada del histórico de los Sheets: totales tal como se pagaron, sin nómina por persona ni movimientos de caja. */
  historico?: boolean;
};

const ID = /^(\d{4})-(0[1-9]|1[0-2])-([12])$/;
export const idValido = (id: string) => ID.test(id);
export const idDeHoy = (ahoraMs = Date.now()) => {
  const q = quincenaDe(diaCdmx(ahoraMs));
  return `${q.anio}-${String(q.mes).padStart(2, "0")}-${q.n}`;
};

/** Los meses anteriores a `mes` ("AAAA-MM"), del más cercano al más lejano. */
export function mesesAntes(mes: string, n: number): string[] {
  const out: string[] = [];
  let a = +mes.slice(0, 4);
  let m = +mes.slice(5, 7);
  for (let i = 0; i < n; i++) {
    m -= 1;
    if (m === 0) {
      m = 12;
      a -= 1;
    }
    out.push(`${a}-${String(m).padStart(2, "0")}`);
  }
  return out;
}

/** Crea la fila de la quincena (con sus fechas y si es de ensayo) si todavía no existe. */
export async function asegurarQuincena(db: D1Database, id: string, aj: Ajustes): Promise<void> {
  const f = fechasDeId(id, aj.dias_limite, aj.dias_aviso);
  await db
    .prepare("INSERT INTO oficina_quincenas (sucursal, id, inicio, fin, pago, limite, aviso, ensayo) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (sucursal, id) DO NOTHING")
    .bind(aj.id, id, f.inicio, f.fin, f.pago, f.limite, f.aviso, aj.ensayo)
    .run();
}

export async function armarQuincena(db: D1Database, id: string, aj: Ajustes): Promise<VistaQuincena> {
  await asegurarQuincena(db, id, aj);
  const s = aj.id;
  const guardada = await db
    .prepare("SELECT estado, ensayo, enviada_en, aprobada_en, foto_json, cargada, totales_json FROM oficina_quincenas WHERE sucursal = ? AND id = ?")
    .bind(s, id)
    .first<{ estado: Estado; ensayo: number; enviada_en: string | null; aprobada_en: string | null; foto_json: string | null; cargada: number; totales_json: string | null }>();
  // Enviada o aprobada: tal como se mandó, aunque después cambie el catálogo (bajas, sueldos o fijos con fecha pasada).
  if (guardada?.foto_json && (guardada.estado === "enviada" || guardada.estado === "aprobada")) {
    const foto = JSON.parse(guardada.foto_json) as VistaQuincena;
    return { ...foto, estado: guardada.estado, enviada_en: guardada.enviada_en, aprobada_en: guardada.aprobada_en, faltan: [] };
  }
  // Del histórico: lo que se pagó (sus totales y sus gastos), no lo que el catálogo de hoy calcularía.
  if (guardada?.cargada && guardada.totales_json) return vistaHistorica(db, id, aj, guardada);
  const q = fechasDeId(id, aj.dias_limite, aj.dias_aviso);
  const mes = id.slice(0, 7);
  const n = id.slice(8);
  const previosMeses = mesesAntes(mes, 3);
  const [fq, per, sue, aju, con, gas, ant, prev, caja, inicial] = await db.batch([
    db.prepare("SELECT estado, ensayo, enviada_en, aprobada_en FROM oficina_quincenas WHERE sucursal = ? AND id = ?").bind(s, id),
    db.prepare("SELECT id, nombre, alta, baja FROM oficina_personas WHERE sucursal = ? AND alta <= ? AND (baja IS NULL OR baja >= ?) ORDER BY nombre").bind(s, q.fin, q.inicio),
    db.prepare("SELECT persona_id, desde, mensual FROM oficina_sueldos WHERE persona_id IN (SELECT id FROM oficina_personas WHERE sucursal = ?)").bind(s),
    db.prepare("SELECT id, persona_id, tipo, dias, monto, nota FROM oficina_nomina WHERE sucursal = ? AND quincena_id = ? ORDER BY id").bind(s, id),
    db.prepare("SELECT id, nombre, bloque, monto_fijo, quincena FROM oficina_conceptos WHERE sucursal = ? AND alta <= ? AND (baja IS NULL OR baja >= ?) ORDER BY id").bind(s, q.fin, q.inicio),
    db.prepare("SELECT concepto_id, monto, nota FROM oficina_gastos WHERE sucursal = ? AND quincena_id = ?").bind(s, id),
    // Lo de la última quincena anterior que tuvo monto, por concepto: el prellenado de IMSS, impuestos y honorarios.
    // (Un concepto es de una sola sucursal: filtrar g por sucursal basta.)
    db.prepare(
      "SELECT g.concepto_id, g.monto FROM oficina_gastos g WHERE g.sucursal = ? AND g.quincena_id = (SELECT MAX(quincena_id) FROM oficina_gastos WHERE concepto_id = g.concepto_id AND quincena_id < ?)",
    ).bind(s, id),
    db.prepare(`SELECT concepto_id, quincena_id, monto FROM oficina_gastos WHERE sucursal = ? AND substr(quincena_id, 1, 7) IN (?, ?, ?)`).bind(s, ...previosMeses),
    db.prepare("SELECT id, tipo, concepto, monto, fecha FROM oficina_caja WHERE sucursal = ? AND quincena_id = ? ORDER BY fecha, id").bind(s, id),
    db.prepare("SELECT COALESCE(SUM(CASE tipo WHEN 'deposito' THEN monto ELSE -monto END), 0) AS saldo FROM oficina_caja WHERE sucursal = ? AND quincena_id < ?").bind(s, id),
  ]);
  const fila = fq.results[0] as { estado: Estado; ensayo: number; enviada_en: string | null; aprobada_en: string | null };
  const sueldos = sue.results as { persona_id: number; desde: string; mensual: number }[];
  const ajustes = aju.results as { id: number; persona_id: number; tipo: string; dias: number | null; monto: number; nota: string | null }[];

  const nomina: LineaNomina[] = (per.results as { id: number; nombre: string; alta: string; baja: string | null }[]).map((p) => {
    const mensual = sueldoVigente(sueldos.filter((s) => s.persona_id === p.id), q);
    const base = nominaPersona(mensual, p.alta, p.baja, q);
    const suyos = ajustes.filter((a) => a.persona_id === p.id).map(({ persona_id: _, ...a }) => a);
    return { persona_id: p.id, nombre: p.nombre, mensual, base: base.monto, dias: base.dias, diasQuincena: base.diasQuincena, ajustes: suyos, total: base.monto + suyos.reduce((s, a) => s + a.monto, 0), alta: p.alta, baja: p.baja };
  }).sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));

  const capturado = new Map((gas.results as { concepto_id: number; monto: number; nota: string | null }[]).map((g) => [g.concepto_id, g]));
  const anterior = new Map((ant.results as { concepto_id: number; monto: number }[]).map((g) => [g.concepto_id, g.monto]));
  const previos = prev.results as { concepto_id: number; quincena_id: string; monto: number }[];
  const faltan: string[] = [];
  const gastos: LineaGasto[] = [];
  for (const k of con.results as { id: number; nombre: string; bloque: Bloque; monto_fijo: number | null; quincena: number | null }[]) {
    if (k.bloque === "fijo" && String(k.quincena) !== n) continue;
    const c = capturado.get(k.id);
    const suyos = previos.filter((p) => p.concepto_id === k.id);
    const porMes = previosMeses.map((m) => suyos.filter((p) => p.quincena_id.startsWith(m)).reduce((s, p) => s + p.monto, 0));
    let montoLinea = c?.monto ?? null;
    let auto = false;
    let previo = false;
    if (montoLinea === null && k.bloque === "fijo") {
      montoLinea = k.monto_fijo;
      auto = true;
    } else if (montoLinea === null && (k.bloque === "imss" || k.bloque === "impuestos" || k.bloque === "honorarios") && anterior.has(k.id)) {
      montoLinea = anterior.get(k.id)!;
      previo = true;
      faltan.push(`confirmar:${k.nombre}`);
    }
    const v = k.bloque === "variable" && montoLinea !== null ? variacion(montoLinea, porMes, aj.umbral_pct) : { promedio: null, pct: null, pideNota: false };
    if (k.bloque === "variable" && montoLinea === null && suyos.some((p) => p.quincena_id.endsWith(`-${n}`) && p.monto > 0)) faltan.push(k.nombre);
    if (v.pideNota && !c?.nota) faltan.push(`nota:${k.nombre}`);
    gastos.push({ concepto_id: k.id, bloque: k.bloque, nombre: k.nombre, monto: montoLinea, nota: c?.nota ?? null, auto, previo, variacion: v });
  }

  const movs = caja.results as VistaQuincena["caja"]["movs"];
  const saldoInicial = (inicial.results[0] as { saldo: number }).saldo;
  const resumenCaja = saldoCaja([...(saldoInicial > 0 ? [{ tipo: "deposito" as const, monto: saldoInicial }] : []), ...movs], aj.caja_pct);

  const suma = (b: Bloque) => gastos.filter((g) => g.bloque === b).reduce((s, g) => s + (g.monto ?? 0), 0);
  const t = {
    sueldos: nomina.reduce((s, x) => s + x.total, 0),
    fijos: suma("fijo"),
    variables: suma("variable"),
    caja: movs.filter((m) => m.tipo === "deposito").reduce((s, m) => s + m.monto, 0),
    imss: suma("imss"),
    impuestos: suma("impuestos"),
    honorarios: suma("honorarios"),
  };
  return {
    id,
    fechas: q,
    estado: fila.estado,
    ensayo: Boolean(fila.ensayo),
    enviada_en: fila.enviada_en,
    aprobada_en: fila.aprobada_en,
    nomina,
    gastos,
    caja: { ...resumenCaja, inicial: saldoInicial, movs },
    faltan,
    totales: { ...t, total: Object.values(t).reduce((a, b) => a + b, 0) },
  };
}

async function vistaHistorica(
  db: D1Database, id: string, aj: Ajustes,
  g: { estado: Estado; ensayo: number; enviada_en: string | null; aprobada_en: string | null; totales_json: string | null },
): Promise<VistaQuincena> {
  const { results } = await db
    .prepare("SELECT k.id, k.nombre, k.bloque, x.monto, x.nota FROM oficina_gastos x JOIN oficina_conceptos k ON k.id = x.concepto_id WHERE x.sucursal = ? AND x.quincena_id = ? ORDER BY x.id")
    .bind(aj.id, id)
    .all<{ id: number; nombre: string; bloque: Bloque; monto: number; nota: string | null }>();
  const cargado = JSON.parse(g.totales_json!) as Partial<Totales>;
  const t = { sueldos: 0, fijos: 0, variables: 0, caja: 0, imss: 0, impuestos: 0, honorarios: 0 };
  for (const k of Object.keys(t) as (keyof typeof t)[]) t[k] = Number(cargado[k]) || 0;
  return {
    id,
    fechas: fechasDeId(id, aj.dias_limite, aj.dias_aviso),
    estado: g.estado,
    ensayo: Boolean(g.ensayo),
    enviada_en: g.enviada_en,
    aprobada_en: g.aprobada_en,
    nomina: [],
    gastos: results.map((x) => ({ concepto_id: x.id, bloque: x.bloque, nombre: x.nombre, monto: x.monto, nota: x.nota, auto: false, previo: false, variacion: { promedio: null, pct: null, pideNota: false } })),
    caja: { ...saldoCaja([], aj.caja_pct), inicial: 0, movs: [] },
    faltan: [],
    totales: { ...t, total: Object.values(t).reduce((a, b) => a + b, 0) },
    historico: true,
  };
}

/** Antes de escribir: la crea si falta; una aprobada no se toca (false) y una enviada vuelve a borrador. */
async function editable(db: D1Database, id: string, aj: Ajustes): Promise<boolean> {
  await asegurarQuincena(db, id, aj);
  const f = await db.prepare("SELECT estado FROM oficina_quincenas WHERE sucursal = ? AND id = ?").bind(aj.id, id).first<{ estado: Estado }>();
  if (f?.estado === "aprobada") return false;
  if (f?.estado === "enviada") await db.prepare("UPDATE oficina_quincenas SET estado = 'borrador' WHERE sucursal = ? AND id = ? AND estado = 'enviada'").bind(aj.id, id).run();
  return true;
}

export const quincena = new Hono<AmbienteOficina>();
const TIPOS = ["bono", "falta", "descuento", "apoyo", "prestamo"] as const;

quincena.get("/oficina/inicio", exigirOficina, async (c) => {
  const aj = await leerAjustes(c.env.DB, c.get("sucursal"));
  const id = idDeHoy();
  const vista = await armarQuincena(c.env.DB, id, aj);
  const { results } = await c.env.DB.prepare("SELECT id, quincena_id, linea, nota, creado FROM oficina_ajustes_pedidos WHERE sucursal = ? AND resuelto IS NULL ORDER BY creado").bind(aj.id).all();
  return c.json({ sucursal: aj.id, nombre: aj.nombre, admin_nombre: aj.admin_nombre, hoy: diaCdmx(Date.now()), ensayo: Boolean(aj.ensayo), quincena: vista, pedidos: results });
});

quincena.get("/oficina/quincenas/:id", exigirOficina, async (c) => {
  const id = c.req.param("id");
  if (!idValido(id)) return c.json({ error: "quincena" }, 400);
  return c.json(await armarQuincena(c.env.DB, id, await leerAjustes(c.env.DB, c.get("sucursal"))));
});

quincena.post("/oficina/quincenas/:id/nomina", exigirOficina, async (c) => {
  const id = c.req.param("id");
  const b = await cuerpo(c.req.raw);
  if (!idValido(id)) return c.json({ error: "quincena" }, 400);
  const tipo = b.tipo as (typeof TIPOS)[number];
  const persona = Number.isSafeInteger(b.persona_id) ? (b.persona_id as number) : null;
  const dias = b.dias === undefined || b.dias === null ? null : Number.isSafeInteger(b.dias) && (b.dias as number) > 0 && (b.dias as number) <= 16 ? (b.dias as number) : undefined;
  const nota = textoOpcional(b.nota);
  if (!TIPOS.includes(tipo) || persona === null || dias === undefined || nota === undefined) return c.json({ error: "datos" }, 400);
  const aj = await leerAjustes(c.env.DB, c.get("sucursal"));
  const q = fechasDeId(id, aj.dias_limite, aj.dias_aviso);
  const p = await c.env.DB.prepare("SELECT id FROM oficina_personas WHERE id = ? AND sucursal = ? AND alta <= ? AND (baja IS NULL OR baja >= ?)").bind(persona, aj.id, q.fin, q.inicio).first();
  if (!p) return c.json({ error: "persona" }, 400);
  let cantidad: number | null;
  if (b.monto === undefined || b.monto === null) {
    if (tipo !== "falta") return c.json({ error: "datos" }, 400);
    const { results } = await c.env.DB.prepare("SELECT desde, mensual FROM oficina_sueldos WHERE persona_id = ?").bind(persona).all<{ desde: string; mensual: number }>();
    cantidad = descuentoFalta(sueldoVigente(results, q), dias ?? 1);
  } else {
    const m = montoConSigno(b.monto);
    if (m === null) return c.json({ error: "datos" }, 400);
    // Bono y apoyo suman; falta, descuento y préstamo restan, venga el signo que venga.
    cantidad = tipo === "bono" || tipo === "apoyo" ? Math.abs(m) : -Math.abs(m);
  }
  if (!(await editable(c.env.DB, id, aj))) return c.json({ error: "aprobada" }, 409);
  const f = await c.env.DB
    .prepare("INSERT INTO oficina_nomina (sucursal, quincena_id, persona_id, tipo, dias, monto, nota) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id")
    .bind(aj.id, id, persona, tipo, tipo === "falta" ? (dias ?? 1) : dias, cantidad, nota)
    .first<{ id: number }>();
  return c.json({ id: f!.id, monto: cantidad }, 201);
});

quincena.delete("/oficina/nomina/:id", exigirOficina, async (c) => {
  const id = idNum(c.req.param("id"));
  if (id === null) return c.json({ error: "datos" }, 400);
  const f = await c.env.DB.prepare("SELECT quincena_id FROM oficina_nomina WHERE id = ? AND sucursal = ?").bind(id, c.get("sucursal")).first<{ quincena_id: string }>();
  if (!f) return c.json({ error: "no existe" }, 404);
  if (!(await editable(c.env.DB, f.quincena_id, await leerAjustes(c.env.DB, c.get("sucursal"))))) return c.json({ error: "aprobada" }, 409);
  await c.env.DB.prepare("DELETE FROM oficina_nomina WHERE id = ?").bind(id).run();
  return c.body(null, 204);
});

quincena.put("/oficina/quincenas/:id/gastos/:concepto", exigirOficina, async (c) => {
  const id = c.req.param("id");
  const concepto = idNum(c.req.param("concepto"));
  const b = await cuerpo(c.req.raw);
  const m = b.monto === null ? null : monto(b.monto);
  const nota = textoOpcional(b.nota);
  if (!idValido(id) || concepto === null || nota === undefined || (b.monto !== null && m === null)) return c.json({ error: "datos" }, 400);
  const s = c.get("sucursal");
  const existe = await c.env.DB.prepare("SELECT id FROM oficina_conceptos WHERE id = ? AND sucursal = ?").bind(concepto, s).first();
  if (!existe) return c.json({ error: "concepto" }, 400);
  if (!(await editable(c.env.DB, id, await leerAjustes(c.env.DB, s)))) return c.json({ error: "aprobada" }, 409);
  if (m === null) await c.env.DB.prepare("DELETE FROM oficina_gastos WHERE quincena_id = ? AND concepto_id = ?").bind(id, concepto).run();
  else
    await c.env.DB
      .prepare(
        "INSERT INTO oficina_gastos (sucursal, quincena_id, concepto_id, monto, nota) VALUES (?, ?, ?, ?, ?) ON CONFLICT (quincena_id, concepto_id) DO UPDATE SET monto = excluded.monto, nota = excluded.nota",
      )
      .bind(s, id, concepto, m, nota)
      .run();
  return c.json({ ok: true });
});

quincena.post("/oficina/quincenas/:id/caja", exigirOficina, async (c) => {
  const id = c.req.param("id");
  const b = await cuerpo(c.req.raw);
  const tipo = b.tipo === "deposito" || b.tipo === "gasto" ? b.tipo : null;
  const concepto = texto(b.concepto);
  const m = monto(b.monto);
  const fecha = b.fecha ?? diaCdmx(Date.now());
  if (!idValido(id) || !tipo || !concepto || !m || !fechaValida(fecha)) return c.json({ error: "datos" }, 400);
  const s = c.get("sucursal");
  if (!(await editable(c.env.DB, id, await leerAjustes(c.env.DB, s)))) return c.json({ error: "aprobada" }, 409);
  const f = await c.env.DB
    .prepare("INSERT INTO oficina_caja (sucursal, quincena_id, tipo, concepto, monto, fecha) VALUES (?, ?, ?, ?, ?, ?) RETURNING id")
    .bind(s, id, tipo, concepto, m, fecha)
    .first<{ id: number }>();
  return c.json({ id: f!.id }, 201);
});

quincena.delete("/oficina/caja/:id", exigirOficina, async (c) => {
  const id = idNum(c.req.param("id"));
  if (id === null) return c.json({ error: "datos" }, 400);
  const f = await c.env.DB.prepare("SELECT quincena_id FROM oficina_caja WHERE id = ? AND sucursal = ?").bind(id, c.get("sucursal")).first<{ quincena_id: string }>();
  if (!f) return c.json({ error: "no existe" }, 404);
  if (!(await editable(c.env.DB, f.quincena_id, await leerAjustes(c.env.DB, c.get("sucursal"))))) return c.json({ error: "aprobada" }, 409);
  await c.env.DB.prepare("DELETE FROM oficina_caja WHERE id = ?").bind(id).run();
  return c.body(null, 204);
});

const NOMBRE_N = { "1": "1ª", "2": "2ª" } as const;
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
export const nombreQuincena = (id: string) => `${NOMBRE_N[id.slice(8) as "1" | "2"]} quincena de ${MESES[+id.slice(5, 7) - 1]}`;
export const pesos = (centavos: number) => `$${Math.round(centavos / 100).toLocaleString("en-US")}`;

quincena.post("/oficina/quincenas/:id/enviar", exigirOficina, async (c) => {
  const id = c.req.param("id");
  if (!idValido(id)) return c.json({ error: "quincena" }, 400);
  const aj = await leerAjustes(c.env.DB, c.get("sucursal"));
  const v = await armarQuincena(c.env.DB, id, aj);
  if (v.estado === "aprobada") return c.json({ error: "aprobada" }, 409);
  if (v.faltan.length) return c.json({ error: "faltan", faltan: v.faltan }, 409);
  if (v.estado === "enviada") return c.json({ ok: true, estado: "enviada" });
  const ahora = new Date().toISOString();
  // Solo una petición pasa de borrador/ajustes a enviada: la otra no cambia filas y no avisa.
  const r = await c.env.DB
    .prepare("UPDATE oficina_quincenas SET estado = 'enviada', enviada_en = ?, totales_json = ?, foto_json = ? WHERE sucursal = ? AND id = ? AND estado IN ('borrador', 'ajustes')")
    .bind(ahora, JSON.stringify(v.totales), JSON.stringify(v), aj.id, id)
    .run();
  if (r.meta.changes) {
    await c.env.DB.prepare("UPDATE oficina_ajustes_pedidos SET resuelto = ? WHERE sucursal = ? AND quincena_id = ? AND resuelto IS NULL").bind(ahora, aj.id, id).run();
    await avisarAlex(
      c.env,
      claveSuc(aj.id, `enviada:${id}:${ahora}`),
      `Oficina · ${aj.nombre}: ${nombreQuincena(id)} por revisar`,
      `${pesos(v.totales.total)} · ${aj.admin_nombre || "La administradora"} la mandó`,
      Date.now(),
      aj.id,
    );
  }
  return c.json({ ok: true, estado: "enviada" });
});
