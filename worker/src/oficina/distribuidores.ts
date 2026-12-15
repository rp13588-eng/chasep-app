/**
 * CHASEP Oficina · distribuidores: renta mensual (vence el último día del mes), recargo fijo el día 1 por cada renta atrasada,
 * multas con motivo y pagos (se aplican al cargo vivo más viejo; lo que sobra paga lo siguiente). Quitar un recargo o una
 * multa queda pendiente hasta que Alejandro lo aprueba.
 */
import { Hono } from "hono";
import { diaCdmx } from "../agenda";
import { exigirSesion } from "../auth";
import { exigirOficina, sucursalAdmin, type AmbienteAdmin, type AmbienteOficina } from "./acceso";
import { leerAjustes } from "./avisar";
import { aplicarPagos, recargosDelMes, type Cargo, type Pago } from "./calculo";
import { cuerpo, fechaValida, idNum, monto, texto, textoOpcional } from "./valida";

const MES = /^\d{4}-(0[1-9]|1[0-2])$/;
const finDeMes = (mes: string) => new Date(Date.UTC(+mes.slice(0, 4), +mes.slice(5, 7), 0)).toISOString().slice(0, 10);
const FORMAS = ["transferencia", "efectivo", "deposito"];

type FilaCargo = Omit<Cargo, "mes_origen"> & { mes_origen: string; motivo_quitar: string | null };
const aCargo = (f: FilaCargo): Cargo & { motivo_quitar: string | null } => ({ ...f, mes_origen: f.mes_origen || null });

const DE_SUC = "distribuidor_id IN (SELECT id FROM oficina_distribuidores WHERE sucursal = ?)";

async function leerCargosYPagos(db: D1Database, s: number): Promise<{ cargos: (Cargo & { motivo_quitar: string | null })[]; pagos: (Pago & { forma: string; referencia: string | null })[] }> {
  const [c, p] = await db.batch([
    db.prepare(`SELECT id, distribuidor_id, mes, tipo, monto, motivo, mes_origen, estado, motivo_quitar FROM oficina_cargos WHERE ${DE_SUC}`).bind(s),
    db.prepare(`SELECT id, distribuidor_id, fecha, monto, forma, referencia FROM oficina_pagos WHERE ${DE_SUC} ORDER BY fecha, id`).bind(s),
  ]);
  return { cargos: (c.results as FilaCargo[]).map(aCargo), pagos: p.results as (Pago & { forma: string; referencia: string | null })[] };
}

/** Genera la renta del mes de cada distribuidor activo en ese mes (una sola vez). */
export async function asegurarRentas(db: D1Database, mes: string, s = 1): Promise<void> {
  const { ensayo, rentas_desde } = await leerAjustes(db, s);
  if (!ensayo && rentas_desde && mes < rentas_desde) return; // antes del primer mes real (lo de ensayo ya se borró)
  await db
    .prepare(
      `INSERT OR IGNORE INTO oficina_cargos (distribuidor_id, mes, tipo, monto, mes_origen, ensayo, creado)
       SELECT id, ?, 'renta', renta, '', ?, ? FROM oficina_distribuidores WHERE sucursal = ? AND alta <= ? AND (baja IS NULL OR baja >= ?)`,
    )
    .bind(mes, ensayo, new Date().toISOString(), s, finDeMes(mes), `${mes}-01`)
    .run();
}

/** Pone los recargos que tocan el día 1 de `mes`. Devuelve solo los nuevos (con número y nombre, para el aviso). */
export async function ponerRecargos(db: D1Database, mes: string, s = 1): Promise<{ distribuidor_id: number; numero: string; nombre: string; monto: number; mes_origen: string }[]> {
  const aj = await leerAjustes(db, s);
  const { cargos: todos, pagos } = await leerCargosYPagos(db, s);
  const cargos = aj.ensayo || !aj.rentas_desde ? todos : todos.filter((c) => c.mes >= aj.rentas_desde);
  const nuevos = recargosDelMes(mes, cargos, pagos, aj.recargo);
  const hechos: { distribuidor_id: number; numero: string; nombre: string; monto: number; mes_origen: string }[] = [];
  for (const r of nuevos) {
    const f = await db
      .prepare("INSERT OR IGNORE INTO oficina_cargos (distribuidor_id, mes, tipo, monto, motivo, mes_origen, ensayo, creado) VALUES (?, ?, 'recargo', ?, ?, ?, ?, ?) RETURNING id")
      .bind(r.distribuidor_id, r.mes, r.monto, r.motivo, r.mes_origen, aj.ensayo, new Date().toISOString())
      .first<{ id: number }>();
    if (!f) continue;
    const dist = await db.prepare("SELECT numero, nombre FROM oficina_distribuidores WHERE id = ?").bind(r.distribuidor_id).first<{ numero: string; nombre: string }>();
    hechos.push({ distribuidor_id: r.distribuidor_id, numero: dist?.numero ?? "", nombre: dist?.nombre ?? "", monto: r.monto, mes_origen: r.mes_origen! });
  }
  return hechos;
}

export type EstadoDist = "pagado" | "parcial" | "pendiente" | "vencido";

/** El mes visto por la oficina: por distribuidor, sus cargos hasta ese mes, lo pagado, el saldo y su estado. */
export async function resumenMes(db: D1Database, mes: string, s = 1) {
  await asegurarRentas(db, mes, s);
  const { cargos, pagos } = await leerCargosYPagos(db, s);
  const hasta = cargos.filter((c) => c.mes <= mes);
  const aplicados = aplicarPagos(hasta, pagos);
  const { results: dists } = await db
    .prepare("SELECT id, numero, nombre, nivel, renta, alta, baja FROM oficina_distribuidores WHERE sucursal = ? ORDER BY id")
    .bind(s)
    .all<{ id: number; numero: string; nombre: string; nivel: string; renta: number; alta: string; baja: string | null }>();
  const inicio = `${mes}-01`;
  const fin = finDeMes(mes);
  const filas = dists
    .map((d) => {
      const suyos = aplicados.filter((c) => c.distribuidor_id === d.id);
      const saldo = suyos.reduce((s, c) => s + c.saldo, 0);
      const activo = d.alta <= fin && (!d.baja || d.baja >= inicio);
      if (!activo && saldo === 0) return null;
      const pagadoTotal = pagos.filter((p) => p.distribuidor_id === d.id).reduce((s, p) => s + p.monto, 0);
      const cargado = suyos.reduce((s, c) => s + (c.estado === "quitado" ? 0 : c.monto), 0);
      const delMes = suyos.filter((c) => c.mes === mes);
      const estado: EstadoDist = suyos.some((c) => c.mes < mes && c.saldo > 0)
        ? "vencido"
        : delMes.every((c) => c.saldo === 0)
          ? "pagado"
          : delMes.some((c) => c.pagado > 0)
            ? "parcial"
            : "pendiente";
      return {
        id: d.id,
        numero: d.numero,
        nombre: d.nombre,
        nivel: d.nivel,
        renta: d.renta,
        estado,
        saldo,
        a_favor: Math.max(0, pagadoTotal - cargado),
        cargos: suyos.filter((c) => c.saldo > 0 || c.mes === mes),
        pagos: pagos.filter((p) => p.distribuidor_id === d.id && p.fecha >= inicio && p.fecha <= fin),
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
  return {
    mes,
    vence: fin,
    cobrado: pagos.filter((p) => p.fecha >= inicio && p.fecha <= fin).reduce((s, p) => s + p.monto, 0),
    por_cobrar: filas.reduce((s, f) => s + f.saldo, 0),
    distribuidores: filas,
  };
}

export const distribuidores = new Hono<AmbienteOficina>();

distribuidores.get("/oficina/distribuidores/mes/:mes", exigirOficina, async (c) => {
  const mes = c.req.param("mes");
  if (!MES.test(mes)) return c.json({ error: "mes" }, 400);
  return c.json(await resumenMes(c.env.DB, mes, c.get("sucursal")));
});

const distribuidorExiste = (db: D1Database, id: unknown, s: number) =>
  Number.isSafeInteger(id) ? db.prepare("SELECT id FROM oficina_distribuidores WHERE id = ? AND sucursal = ?").bind(id, s).first() : Promise.resolve(null);

distribuidores.post("/oficina/pagos", exigirOficina, async (c) => {
  const b = await cuerpo(c.req.raw);
  const m = monto(b.monto);
  const fecha = b.fecha ?? diaCdmx(Date.now());
  const referencia = textoOpcional(b.referencia, 60);
  const nota = textoOpcional(b.nota);
  if (!m || !fechaValida(fecha) || !FORMAS.includes(b.forma as string) || referencia === undefined || nota === undefined) return c.json({ error: "datos" }, 400);
  if (!(await distribuidorExiste(c.env.DB, b.distribuidor_id, c.get("sucursal")))) return c.json({ error: "distribuidor" }, 400);
  const { ensayo } = await leerAjustes(c.env.DB, c.get("sucursal"));
  const f = await c.env.DB
    .prepare("INSERT INTO oficina_pagos (distribuidor_id, fecha, monto, forma, referencia, nota, ensayo, creado) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id")
    .bind(b.distribuidor_id, fecha, m, b.forma, referencia, nota, ensayo, new Date().toISOString())
    .first<{ id: number }>();
  return c.json({ id: f!.id }, 201);
});

// Multa o ingreso adicional (`tipo: "adicional"`): un cargo con motivo que no cambia la renta.
distribuidores.post("/oficina/multas", exigirOficina, async (c) => {
  const b = await cuerpo(c.req.raw);
  const m = monto(b.monto);
  const motivo = texto(b.motivo, 120);
  const mes = b.mes ?? diaCdmx(Date.now()).slice(0, 7);
  const tipo = b.tipo === undefined ? "multa" : b.tipo === "multa" || b.tipo === "adicional" ? b.tipo : null;
  if (!m || !motivo || !tipo || typeof mes !== "string" || !MES.test(mes)) return c.json({ error: "datos" }, 400);
  if (!(await distribuidorExiste(c.env.DB, b.distribuidor_id, c.get("sucursal")))) return c.json({ error: "distribuidor" }, 400);
  const { ensayo } = await leerAjustes(c.env.DB, c.get("sucursal"));
  const f = await c.env.DB
    .prepare("INSERT INTO oficina_cargos (distribuidor_id, mes, tipo, monto, motivo, mes_origen, ensayo, creado) VALUES (?, ?, ?, ?, ?, '', ?, ?) RETURNING id")
    .bind(b.distribuidor_id, mes, tipo, m, motivo, ensayo, new Date().toISOString())
    .first<{ id: number }>();
  return c.json({ id: f!.id }, 201);
});

distribuidores.post("/oficina/cargos/:id/quitar", exigirOficina, async (c) => {
  const id = idNum(c.req.param("id"));
  const motivo = texto((await cuerpo(c.req.raw)).motivo, 200);
  if (id === null || !motivo) return c.json({ error: "datos" }, 400);
  const r = await c.env.DB
    .prepare(`UPDATE oficina_cargos SET estado = 'quitar_pendiente', motivo_quitar = ? WHERE id = ? AND tipo IN ('recargo', 'multa', 'adicional') AND estado = 'activo' AND ${DE_SUC}`)
    .bind(motivo, id, c.get("sucursal"))
    .run();
  return r.meta.changes ? c.json({ ok: true }) : c.json({ error: "no se puede" }, 400);
});

export const distribuidoresAdmin = new Hono<AmbienteAdmin>();

distribuidoresAdmin.get("/oficina/admin/quitar-pendientes", exigirSesion, async (c) => {
  const s = await sucursalAdmin(c.env.DB, c.req.query("s"));
  if (s === null) return c.json({ error: "sucursal" }, 404);
  const { results } = await c.env.DB
    .prepare(
      "SELECT c.id, c.tipo, c.mes, c.monto, c.motivo, c.motivo_quitar, d.numero, d.nombre FROM oficina_cargos c JOIN oficina_distribuidores d ON d.id = c.distribuidor_id WHERE c.estado = 'quitar_pendiente' AND d.sucursal = ? ORDER BY c.id",
    )
    .bind(s)
    .all();
  return c.json({ cargos: results });
});

distribuidoresAdmin.post("/oficina/admin/cargos/:id/quitar", exigirSesion, async (c) => {
  const id = idNum(c.req.param("id"));
  const b = await cuerpo(c.req.raw);
  if (id === null || typeof b.aprobar !== "boolean") return c.json({ error: "datos" }, 400);
  const r = await c.env.DB
    .prepare("UPDATE oficina_cargos SET estado = ?, motivo_quitar = CASE WHEN ? THEN motivo_quitar ELSE NULL END WHERE id = ? AND estado = 'quitar_pendiente'")
    .bind(b.aprobar ? "quitado" : "activo", b.aprobar ? 1 : 0, id)
    .run();
  return r.meta.changes ? c.json({ ok: true }) : c.json({ error: "no existe" }, 404);
});
