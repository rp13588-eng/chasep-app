/**
 * CHASEP Oficina · catálogo: personas (con historial de sueldo), conceptos de gasto y distribuidores. Nada se borra:
 * las bajas llevan fecha y las quincenas viejas siguen como fueron.
 */
import { Hono } from "hono";
import { diaCdmx } from "../agenda";
import { exigirOficina, type AmbienteOficina } from "./acceso";
import { leerAjustes } from "./avisar";
import { sugerencia } from "./padron";
import { cuerpo, fechaValida, idNum, monto, texto } from "./valida";

export type Persona = { id: number; nombre: string; alta: string; baja: string | null; mensual: number };
export type Concepto = { id: number; nombre: string; bloque: Bloque; monto_fijo: number | null; quincena: 1 | 2 | null; alta: string; baja: string | null };
export type Distribuidor = { id: number; numero: string; nombre: string; nivel: string; renta: number; alta: string; baja: string | null };
export type Bloque = "fijo" | "variable" | "imss" | "impuestos" | "honorarios";
export const BLOQUES: readonly Bloque[] = ["fijo", "variable", "imss", "impuestos", "honorarios"];

/** Todo el catálogo, con el sueldo vigente hoy (o el primero, si aún no empieza). */
export async function leerCatalogo(db: D1Database, hoy: string, suc = 1) {
  const [p, s, k, d] = await db.batch([
    db.prepare("SELECT id, nombre, alta, baja FROM oficina_personas WHERE sucursal = ? ORDER BY baja IS NOT NULL, nombre").bind(suc),
    db.prepare("SELECT persona_id, desde, mensual FROM oficina_sueldos WHERE persona_id IN (SELECT id FROM oficina_personas WHERE sucursal = ?) ORDER BY desde").bind(suc),
    db.prepare("SELECT id, nombre, bloque, monto_fijo, quincena, alta, baja FROM oficina_conceptos WHERE sucursal = ? ORDER BY id").bind(suc),
    db.prepare("SELECT id, numero, nombre, nivel, renta, alta, baja FROM oficina_distribuidores WHERE sucursal = ? ORDER BY id").bind(suc),
  ]);
  const sueldos = s.results as { persona_id: number; desde: string; mensual: number }[];
  const personas = (p.results as Omit<Persona, "mensual">[]).map((x) => {
    const suyos = sueldos.filter((y) => y.persona_id === x.id);
    const vigente = [...suyos].reverse().find((y) => y.desde <= hoy) ?? suyos[0];
    return { ...x, mensual: vigente?.mensual ?? 0, sueldos: suyos.map(({ desde, mensual }) => ({ desde, mensual })) };
  }).sort((a, b) => Number(a.baja !== null) - Number(b.baja !== null) || a.nombre.localeCompare(b.nombre, "es"));
  return { personas, conceptos: k.results as Concepto[], distribuidores: d.results as Distribuidor[] };
}

export const catalogo = new Hono<AmbienteOficina>();
const hoy = () => diaCdmx(Date.now());

catalogo.get("/oficina/catalogo", exigirOficina, async (c) => c.json(await leerCatalogo(c.env.DB, hoy(), c.get("sucursal"))));

catalogo.post("/oficina/personas", exigirOficina, async (c) => {
  const b = await cuerpo(c.req.raw);
  const nombre = texto(b.nombre);
  const mensual = monto(b.mensual);
  const alta = b.alta === undefined ? hoy() : b.alta;
  if (!nombre || mensual === null || !fechaValida(alta)) return c.json({ error: "datos" }, 400);
  const f = await c.env.DB.prepare("INSERT INTO oficina_personas (sucursal, nombre, alta) VALUES (?, ?, ?) RETURNING id").bind(c.get("sucursal"), nombre, alta).first<{ id: number }>();
  await c.env.DB.prepare("INSERT INTO oficina_sueldos (persona_id, desde, mensual) VALUES (?, ?, ?)").bind(f!.id, alta, mensual).run();
  return c.json({ persona: { id: f!.id, nombre, alta, baja: null, mensual } }, 201);
});

catalogo.patch("/oficina/personas/:id", exigirOficina, async (c) => {
  const id = idNum(c.req.param("id"));
  const b = await cuerpo(c.req.raw);
  if (id === null) return c.json({ error: "datos" }, 400);
  const existe = await c.env.DB.prepare("SELECT id FROM oficina_personas WHERE id = ? AND sucursal = ?").bind(id, c.get("sucursal")).first();
  if (!existe) return c.json({ error: "no existe" }, 404);
  const pasos: D1PreparedStatement[] = [];
  if (b.nombre !== undefined) {
    const n = texto(b.nombre);
    if (!n) return c.json({ error: "datos" }, 400);
    pasos.push(c.env.DB.prepare("UPDATE oficina_personas SET nombre = ? WHERE id = ?").bind(n, id));
  }
  if (b.mensual !== undefined) {
    const m = monto(b.mensual);
    const desde = b.desde ?? hoy();
    if (m === null || !fechaValida(desde)) return c.json({ error: "datos" }, 400);
    pasos.push(c.env.DB.prepare("INSERT INTO oficina_sueldos (persona_id, desde, mensual) VALUES (?, ?, ?) ON CONFLICT (persona_id, desde) DO UPDATE SET mensual = excluded.mensual").bind(id, desde, m));
  }
  if (b.baja !== undefined) {
    if (b.baja !== null && !fechaValida(b.baja)) return c.json({ error: "datos" }, 400);
    pasos.push(c.env.DB.prepare("UPDATE oficina_personas SET baja = ? WHERE id = ?").bind(b.baja, id));
  }
  if (!pasos.length) return c.json({ error: "datos" }, 400);
  await c.env.DB.batch(pasos);
  return c.json({ ok: true });
});

function datosConcepto(b: Record<string, unknown>, previo?: Concepto): Omit<Concepto, "id" | "alta" | "baja"> | null {
  const nombre = b.nombre === undefined && previo ? previo.nombre : texto(b.nombre);
  const bloque = (b.bloque ?? previo?.bloque) as Bloque;
  const monto_fijo = b.monto_fijo === undefined ? (previo?.monto_fijo ?? null) : b.monto_fijo === null ? null : monto(b.monto_fijo);
  const quincena = (b.quincena === undefined ? (previo?.quincena ?? null) : b.quincena) as 1 | 2 | null;
  if (!nombre || !BLOQUES.includes(bloque)) return null;
  if (b.monto_fijo !== undefined && b.monto_fijo !== null && monto_fijo === null) return null;
  if (quincena !== null && quincena !== 1 && quincena !== 2) return null;
  if (bloque === "fijo" && (monto_fijo === null || quincena === null)) return null;
  return { nombre, bloque, monto_fijo, quincena };
}

catalogo.post("/oficina/conceptos", exigirOficina, async (c) => {
  const d = datosConcepto(await cuerpo(c.req.raw));
  if (!d) return c.json({ error: "datos" }, 400);
  const f = await c.env.DB
    .prepare("INSERT INTO oficina_conceptos (sucursal, nombre, bloque, monto_fijo, quincena, alta) VALUES (?, ?, ?, ?, ?, ?) RETURNING id")
    .bind(c.get("sucursal"), d.nombre, d.bloque, d.monto_fijo, d.quincena, hoy())
    .first<{ id: number }>();
  return c.json({ concepto: { id: f!.id, ...d, alta: hoy(), baja: null } }, 201);
});

catalogo.patch("/oficina/conceptos/:id", exigirOficina, async (c) => {
  const id = idNum(c.req.param("id"));
  if (id === null) return c.json({ error: "datos" }, 400);
  const previo = await c.env.DB.prepare("SELECT * FROM oficina_conceptos WHERE id = ? AND sucursal = ?").bind(id, c.get("sucursal")).first<Concepto>();
  if (!previo) return c.json({ error: "no existe" }, 404);
  const b = await cuerpo(c.req.raw);
  const d = datosConcepto(b, previo);
  if (!d || (b.baja !== undefined && b.baja !== null && !fechaValida(b.baja))) return c.json({ error: "datos" }, 400);
  await c.env.DB
    .prepare("UPDATE oficina_conceptos SET nombre = ?, bloque = ?, monto_fijo = ?, quincena = ?, baja = ? WHERE id = ?")
    .bind(d.nombre, d.bloque, d.monto_fijo, d.quincena, b.baja === undefined ? previo.baja : b.baja, id)
    .run();
  return c.json({ ok: true });
});

catalogo.post("/oficina/distribuidores", exigirOficina, async (c) => {
  const b = await cuerpo(c.req.raw);
  const s = c.get("sucursal");
  const numero = texto(b.numero, 20);
  if (!numero) return c.json({ error: "datos" }, 400);
  // Lo que no venga (nombre, nivel, renta) sale del padrón: renta de DJ o de autorizado según el nivel.
  const sug = await sugerencia(c.env.DB, numero, await leerAjustes(c.env.DB, s));
  const nombre = b.nombre === undefined ? (sug?.nombre ?? null) : texto(b.nombre);
  const nivel = b.nivel === undefined ? (sug?.nivel ?? "") : texto(b.nivel, 20);
  const renta = b.renta === undefined ? (sug?.renta ?? null) : monto(b.renta);
  const alta = b.alta === undefined ? hoy() : b.alta;
  if (!nombre || nivel === null || renta === null || !fechaValida(alta)) return c.json({ error: "datos" }, 400);
  const repetido = await c.env.DB.prepare("SELECT id FROM oficina_distribuidores WHERE numero = ? AND sucursal = ? AND baja IS NULL").bind(numero, s).first();
  if (repetido) return c.json({ error: "numero repetido" }, 409);
  // Activo en otra sucursal: darlo de alta aquí le cobraría dos rentas.
  const otra = await c.env.DB
    .prepare("SELECT a.nombre FROM oficina_distribuidores d JOIN oficina_ajustes a ON a.id = d.sucursal WHERE d.numero = ? AND d.sucursal <> ? AND d.baja IS NULL")
    .bind(numero, s)
    .first<{ nombre: string }>();
  if (otra) return c.json({ error: "en otra sucursal", sucursal: otra.nombre }, 409);
  const f = await c.env.DB
    .prepare("INSERT INTO oficina_distribuidores (sucursal, numero, nombre, nivel, renta, alta) VALUES (?, ?, ?, ?, ?, ?) RETURNING id")
    .bind(s, numero, nombre, nivel, renta, alta)
    .first<{ id: number }>();
  return c.json({ distribuidor: { id: f!.id, numero, nombre, nivel, renta, alta, baja: null }, padron: sug }, 201);
});

catalogo.patch("/oficina/distribuidores/:id", exigirOficina, async (c) => {
  const id = idNum(c.req.param("id"));
  if (id === null) return c.json({ error: "datos" }, 400);
  const previo = await c.env.DB.prepare("SELECT * FROM oficina_distribuidores WHERE id = ? AND sucursal = ?").bind(id, c.get("sucursal")).first<Distribuidor>();
  if (!previo) return c.json({ error: "no existe" }, 404);
  const b = await cuerpo(c.req.raw);
  const nombre = b.nombre === undefined ? previo.nombre : texto(b.nombre);
  const nivel = b.nivel === undefined ? previo.nivel : texto(b.nivel, 20);
  const renta = b.renta === undefined ? previo.renta : monto(b.renta);
  const baja = b.baja === undefined ? previo.baja : b.baja;
  if (!nombre || nivel === null || renta === null || (baja !== null && !fechaValida(baja))) return c.json({ error: "datos" }, 400);
  await c.env.DB.prepare("UPDATE oficina_distribuidores SET nombre = ?, nivel = ?, renta = ?, baja = ? WHERE id = ?").bind(nombre, nivel, renta, baja, id).run();
  return c.json({ ok: true });
});
