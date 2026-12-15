/**
 * CHASEP Oficina · la revisión de Alejandro (`/oficina/admin/*`, con su sesión de siempre): la quincena por revisar con su
 * comparación contra la anterior, aprobar, pedir un ajuste y los ajustes de la oficina. Apagar el ensayo borra todo lo que
 * se capturó en ensayo (quincenas con su captura, cargos y pagos); el catálogo se queda.
 */
import { Hono } from "hono";
import { diaCdmx } from "../agenda";
import { exigirSesion } from "../auth";
import { sucursalAdmin, type AmbienteAdmin } from "./acceso";
import { avisarElla, leerAjustes, sucursales, type Ajustes } from "./avisar";
import { correoValido } from "./correo-aviso";
import { resumenMes } from "./distribuidores";
import { armarQuincena, idValido, type Totales, type VistaQuincena } from "./quincena";
import { cuerpo, texto } from "./valida";

const CLAVES: (keyof Totales)[] = ["sueldos", "fijos", "variables", "caja", "imss", "impuestos", "honorarios", "total"];

async function cambios(db: D1Database, v: VistaQuincena, s: number) {
  const ant = await db
    .prepare("SELECT id, totales_json FROM oficina_quincenas WHERE sucursal = ? AND id < ? AND totales_json IS NOT NULL ORDER BY id DESC LIMIT 1")
    .bind(s, v.id)
    .first<{ id: string; totales_json: string }>();
  const previo: Partial<Totales> = ant ? JSON.parse(ant.totales_json) : {};
  const [altas, bajas] = await db.batch([
    db.prepare("SELECT id, nombre, alta FROM oficina_personas WHERE sucursal = ? AND alta BETWEEN ? AND ? ORDER BY alta").bind(s, v.fechas.inicio, v.fechas.fin),
    db.prepare("SELECT id, nombre, baja FROM oficina_personas WHERE sucursal = ? AND baja BETWEEN ? AND ? ORDER BY baja").bind(s, v.fechas.inicio, v.fechas.fin),
  ]);
  return {
    anterior: ant?.id ?? null,
    totales: CLAVES.map((clave) => {
      const anterior = previo[clave] ?? 0;
      return { clave, actual: v.totales[clave], anterior, dif: v.totales[clave] - anterior };
    }),
    altas: altas.results,
    bajas: bajas.results,
    variaciones: v.gastos.filter((g) => g.variacion.pideNota).map((g) => ({ nombre: g.nombre, monto: g.monto, promedio: g.variacion.promedio, pct: g.variacion.pct, nota: g.nota })),
  };
}

async function quitarPendientes(db: D1Database, s: number): Promise<number> {
  const f = await db
    .prepare("SELECT COUNT(*) AS n FROM oficina_cargos c JOIN oficina_distribuidores d ON d.id = c.distribuidor_id WHERE c.estado = 'quitar_pendiente' AND d.sucursal = ?")
    .bind(s)
    .first<{ n: number }>();
  return f?.n ?? 0;
}

const oficinaDe = (aj: Ajustes) => ({ id: aj.id, nombre: aj.nombre, admin_nombre: aj.admin_nombre, ensayo: Boolean(aj.ensayo) });

async function vistaAdmin(db: D1Database, id: string, s: number) {
  const aj = await leerAjustes(db, s);
  const v = await armarQuincena(db, id, aj);
  const cobros = await resumenMes(db, v.fechas.inicio.slice(0, 7), s);
  const { results: pedidos } = await db.prepare("SELECT id, linea, nota, creado, resuelto FROM oficina_ajustes_pedidos WHERE sucursal = ? AND quincena_id = ? ORDER BY creado").bind(s, id).all();
  return {
    oficina: oficinaDe(aj),
    quincena: v,
    cambios: await cambios(db, v, s),
    cobros: { mes: cobros.mes, cobrado: cobros.cobrado, por_cobrar: cobros.por_cobrar, vencidos: cobros.distribuidores.filter((d) => d.estado === "vencido").length },
    pedidos,
    quitar_pendientes: await quitarPendientes(db, s),
  };
}

/** La quincena que se revisa por omisión: la enviada más reciente; si no hay, la última que exista. */
async function quincenaPorRevisar(db: D1Database, s: number): Promise<{ id: string; estado: string } | null> {
  return (
    (await db.prepare("SELECT id, estado FROM oficina_quincenas WHERE sucursal = ? AND estado = 'enviada' ORDER BY id DESC LIMIT 1").bind(s).first<{ id: string; estado: string }>()) ??
    (await db.prepare("SELECT id, estado FROM oficina_quincenas WHERE sucursal = ? ORDER BY id DESC LIMIT 1").bind(s).first<{ id: string; estado: string }>())
  );
}

export const revision = new Hono<AmbienteAdmin>();

/** Una fila por sucursal, para el Inicio, Finanzas y Ajustes de Alejandro: si hay quincena por revisar o cargos por quitar. */
revision.get("/oficina/admin/sucursales", exigirSesion, async (c) => {
  const db = c.env.DB;
  const lista = [];
  for (const aj of await sucursales(db)) {
    const q = await quincenaPorRevisar(db, aj.id);
    lista.push({ ...oficinaDe(aj), quincena: q, por_revisar: q?.estado === "enviada", quitar_pendientes: await quitarPendientes(db, aj.id) });
  }
  return c.json({ sucursales: lista });
});

/** Agrega una sucursal: empieza en ensayo, con los días y montos de siempre. */
revision.post("/oficina/admin/sucursales", exigirSesion, async (c) => {
  const nombre = texto((await cuerpo(c.req.raw)).nombre, 40);
  if (!nombre) return c.json({ error: "datos" }, 400);
  const f = await c.env.DB.prepare("INSERT INTO oficina_ajustes (nombre, ensayo) VALUES (?, 1) RETURNING id").bind(nombre).first<{ id: number }>();
  return c.json({ id: f!.id, nombre }, 201);
});

revision.get("/oficina/admin/resumen", exigirSesion, async (c) => {
  const s = await sucursalAdmin(c.env.DB, c.req.query("s"));
  if (s === null) return c.json({ error: "sucursal" }, 404);
  const f = await quincenaPorRevisar(c.env.DB, s);
  if (!f) return c.json({ oficina: oficinaDe(await leerAjustes(c.env.DB, s)), quincena: null });
  return c.json(await vistaAdmin(c.env.DB, f.id, s));
});

revision.get("/oficina/admin/quincenas/:id", exigirSesion, async (c) => {
  const id = c.req.param("id");
  const s = await sucursalAdmin(c.env.DB, c.req.query("s"));
  if (s === null) return c.json({ error: "sucursal" }, 404);
  if (!idValido(id)) return c.json({ error: "quincena" }, 400);
  return c.json(await vistaAdmin(c.env.DB, id, s));
});

revision.post("/oficina/admin/quincenas/:id/aprobar", exigirSesion, async (c) => {
  const id = c.req.param("id");
  const s = await sucursalAdmin(c.env.DB, c.req.query("s"));
  if (s === null) return c.json({ error: "sucursal" }, 404);
  if (!idValido(id)) return c.json({ error: "quincena" }, 400);
  const r = await c.env.DB
    .prepare("UPDATE oficina_quincenas SET estado = 'aprobada', aprobada_en = ? WHERE sucursal = ? AND id = ? AND estado = 'enviada'")
    .bind(new Date().toISOString(), s, id)
    .run();
  return r.meta.changes ? c.json({ ok: true }) : c.json({ error: "no está enviada" }, 409);
});

revision.post("/oficina/admin/quincenas/:id/ajuste", exigirSesion, async (c) => {
  const id = c.req.param("id");
  const s = await sucursalAdmin(c.env.DB, c.req.query("s"));
  if (s === null) return c.json({ error: "sucursal" }, 404);
  const b = await cuerpo(c.req.raw);
  const nota = texto(b.nota, 500);
  const linea = b.linea === undefined || b.linea === null ? "General" : texto(b.linea, 60);
  if (!idValido(id) || !nota || !linea) return c.json({ error: "datos" }, 400);
  const r = await c.env.DB.prepare("UPDATE oficina_quincenas SET estado = 'ajustes' WHERE sucursal = ? AND id = ? AND estado = 'enviada'").bind(s, id).run();
  if (!r.meta.changes) return c.json({ error: "no está enviada" }, 409);
  await c.env.DB
    .prepare("INSERT INTO oficina_ajustes_pedidos (sucursal, quincena_id, linea, nota, creado) VALUES (?, ?, ?, ?, ?)")
    .bind(s, id, linea, nota, new Date().toISOString())
    .run();
  await avisarElla(c.env, `Alejandro pidió un ajuste · ${linea}`, nota.slice(0, 140), s);
  return c.json({ ok: true });
});

const vistaAjustes = (a: Ajustes) => ({ ...a, correo_activo: Boolean(a.correo_activo), icloud_activo: Boolean(a.icloud_activo), ensayo: Boolean(a.ensayo) });

revision.get("/oficina/admin/ajustes", exigirSesion, async (c) => {
  const s = await sucursalAdmin(c.env.DB, c.req.query("s"));
  if (s === null) return c.json({ error: "sucursal" }, 404);
  return c.json(vistaAjustes(await leerAjustes(c.env.DB, s)));
});

const entero = (v: unknown, min: number, max: number) => Number.isSafeInteger(v) && (v as number) >= min && (v as number) <= max;

revision.put("/oficina/admin/ajustes", exigirSesion, async (c) => {
  const s = await sucursalAdmin(c.env.DB, c.req.query("s"));
  if (s === null) return c.json({ error: "sucursal" }, 404);
  const b = await cuerpo(c.req.raw);
  const actual = await leerAjustes(c.env.DB, s);
  const n = { ...vistaAjustes(actual), ...b } as Record<string, unknown>;
  const nombre = typeof n.nombre === "string" ? n.nombre.trim() : "";
  const adminNombre = typeof n.admin_nombre === "string" ? n.admin_nombre.trim() : null;
  const correo = typeof n.admin_correo === "string" ? n.admin_correo.trim() : null;
  const ok =
    nombre.length >= 1 && nombre.length <= 40 &&
    adminNombre !== null && adminNombre.length <= 60 &&
    correo !== null && (correo === "" || correoValido(correo)) &&
    entero(n.dias_limite, 1, 4) && entero(n.dias_aviso, 2, 10) && (n.dias_aviso as number) > (n.dias_limite as number) &&
    entero(n.recargo, 0, 10_000_000) && entero(n.umbral_pct, 5, 200) && entero(n.caja_pct, 5, 90) &&
    entero(n.renta_autorizado, 100, 100_000_000) && entero(n.renta_dj, 100, 100_000_000) &&
    typeof n.padron_clave === "string" && n.padron_clave.trim().length <= 40 &&
    [n.correo_activo, n.icloud_activo, n.ensayo].every((x) => typeof x === "boolean");
  if (!ok) return c.json({ error: "datos" }, 400);
  const db = c.env.DB;
  const pasos = [
    db
      .prepare(
        "UPDATE oficina_ajustes SET nombre = ?, admin_nombre = ?, admin_correo = ?, dias_limite = ?, dias_aviso = ?, recargo = ?, umbral_pct = ?, caja_pct = ?, correo_activo = ?, icloud_activo = ?, ensayo = ?, renta_autorizado = ?, renta_dj = ?, padron_clave = ? WHERE id = ?",
      )
      .bind(
        nombre, adminNombre, correo, n.dias_limite, n.dias_aviso, n.recargo, n.umbral_pct, n.caja_pct,
        n.correo_activo ? 1 : 0, n.icloud_activo ? 1 : 0, n.ensayo ? 1 : 0, n.renta_autorizado, n.renta_dj, (n.padron_clave as string).trim(), s,
      ),
  ];
  if (actual.ensayo && !n.ensayo) {
    // Fin del ensayo: lo capturado para probar se va, en el mismo batch que el cambio.
    // Solo de esta sucursal: las otras siguen con su ensayo.
    const deEnsayo = "SELECT id FROM oficina_quincenas WHERE ensayo = 1 AND sucursal = ?";
    const susDist = "distribuidor_id IN (SELECT id FROM oficina_distribuidores WHERE sucursal = ?)";
    pasos.push(
      ...["oficina_nomina", "oficina_gastos", "oficina_caja", "oficina_ajustes_pedidos"].map((t) => db.prepare(`DELETE FROM ${t} WHERE sucursal = ? AND quincena_id IN (${deEnsayo})`).bind(s, s)),
      db.prepare("DELETE FROM oficina_quincenas WHERE ensayo = 1 AND sucursal = ?").bind(s),
      db.prepare(`DELETE FROM oficina_cargos WHERE ensayo = 1 AND ${susDist}`).bind(s),
      db.prepare(`DELETE FROM oficina_pagos WHERE ensayo = 1 AND ${susDist}`).bind(s),
      db.prepare("UPDATE oficina_ajustes SET rentas_desde = ? WHERE id = ?").bind(diaCdmx(Date.now()).slice(0, 7), s),
    );
  }
  await db.batch(pasos);
  return c.json(vistaAjustes(await leerAjustes(db, s)));
});
