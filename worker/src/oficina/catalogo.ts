/**
 * CHASEP Oficina · catálogo: personas (con historial de sueldo), conceptos de gasto y distribuidores. Nada se borra:
 * las bajas llevan fecha y las quincenas viejas siguen como fueron.
 */
import { Hono } from "hono";
import { diaCdmx } from "../agenda";
import { exigirOficina, type AmbienteOficina } from "./acceso";
import { cuerpo, fechaValida, idNum, monto, texto } from "./valida";

export type Persona = { id: number; nombre: string; alta: string; baja: string | null; mensual: number };
export type Concepto = { id: number; nombre: string; bloque: Bloque; monto_fijo: number | null; quincena: 1 | 2 | null; alta: string; baja: string | null };
export type Distribuidor = { id: number; numero: string; nombre: string; renta: number; alta: string; baja: string | null };
export type Bloque = "fijo" | "variable" | "imss" | "impuestos" | "honorarios";
export const BLOQUES: readonly Bloque[] = ["fijo", "variable", "imss", "impuestos", "honorarios"];

/** Todo el catálogo, con el sueldo vigente hoy (o el primero, si aún no empieza). */
export async function leerCatalogo(db: D1Database, hoy: string) {
  const [p, s, k, d] = await db.batch([
    db.prepare("SELECT id, nombre, alta, baja FROM oficina_personas ORDER BY baja IS NOT NULL, nombre"),
    db.prepare("SELECT persona_id, desde, mensual FROM oficina_sueldos ORDER BY desde"),
    db.prepare("SELECT id, nombre, bloque, monto_fijo, quincena, alta, baja FROM oficina_conceptos ORDER BY id"),
    db.prepare("SELECT id, numero, nombre, renta, alta, baja FROM oficina_distribuidores ORDER BY id"),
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

catalogo.get("/oficina/catalogo", exigirOficina, async (c) => c.json(await leerCatalogo(c.env.DB, hoy())));

catalogo.post("/oficina/personas", exigirOficina, async (c) => {
  const b = await cuerpo(c.req.raw);
  const nombre = texto(b.nombre);
  const mensual = monto(b.mensual);
  const alta = b.alta === undefined ? hoy() : b.alta;
  if (!nombre || mensual === null || !fechaValida(alta)) return c.json({ error: "datos" }, 400);
  const f = await c.env.DB.prepare("INSERT INTO oficina_personas (nombre, alta) VALUES (?, ?) RETURNING id").bind(nombre, alta).first<{ id: number }>();
  await c.env.DB.prepare("INSERT INTO oficina_sueldos (persona_id, desde, mensual) VALUES (?, ?, ?)").bind(f!.id, alta, mensual).run();
  return c.json({ persona: { id: f!.id, nombre, alta, baja: null, mensual } }, 201);
});

catalogo.patch("/oficina/personas/:id", exigirOficina, async (c) => {
  const id = idNum(c.req.param("id"));
  const b = await cuerpo(c.req.raw);
  if (id === null) return c.json({ error: "datos" }, 400);
  const existe = await c.env.DB.prepare("SELECT id FROM oficina_personas WHERE id = ?").bind(id).first();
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
    .prepare("INSERT INTO oficina_conceptos (nombre, bloque, monto_fijo, quincena, alta) VALUES (?, ?, ?, ?, ?) RETURNING id")
    .bind(d.nombre, d.bloque, d.monto_fijo, d.quincena, hoy())
    .first<{ id: number }>();
  return c.json({ concepto: { id: f!.id, ...d, alta: hoy(), baja: null } }, 201);
});

catalogo.patch("/oficina/conceptos/:id", exigirOficina, async (c) => {
  const id = idNum(c.req.param("id"));
  if (id === null) return c.json({ error: "datos" }, 400);
  const previo = await c.env.DB.prepare("SELECT * FROM oficina_conceptos WHERE id = ?").bind(id).first<Concepto>();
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
  const numero = texto(b.numero, 20);
  const nombre = texto(b.nombre);
  const renta = monto(b.renta);
  const alta = b.alta === undefined ? hoy() : b.alta;
  if (!numero || !nombre || renta === null || !fechaValida(alta)) return c.json({ error: "datos" }, 400);
  const repetido = await c.env.DB.prepare("SELECT id FROM oficina_distribuidores WHERE numero = ? AND baja IS NULL").bind(numero).first();
  if (repetido) return c.json({ error: "numero repetido" }, 409);
  const f = await c.env.DB
    .prepare("INSERT INTO oficina_distribuidores (numero, nombre, renta, alta) VALUES (?, ?, ?, ?) RETURNING id")
    .bind(numero, nombre, renta, alta)
    .first<{ id: number }>();
  return c.json({ distribuidor: { id: f!.id, numero, nombre, renta, alta, baja: null } }, 201);
});

catalogo.patch("/oficina/distribuidores/:id", exigirOficina, async (c) => {
  const id = idNum(c.req.param("id"));
  if (id === null) return c.json({ error: "datos" }, 400);
  const previo = await c.env.DB.prepare("SELECT * FROM oficina_distribuidores WHERE id = ?").bind(id).first<Distribuidor>();
  if (!previo) return c.json({ error: "no existe" }, 404);
  const b = await cuerpo(c.req.raw);
  const nombre = b.nombre === undefined ? previo.nombre : texto(b.nombre);
  const renta = b.renta === undefined ? previo.renta : monto(b.renta);
  const baja = b.baja === undefined ? previo.baja : b.baja;
  if (!nombre || renta === null || (baja !== null && !fechaValida(baja))) return c.json({ error: "datos" }, 400);
  await c.env.DB.prepare("UPDATE oficina_distribuidores SET nombre = ?, renta = ?, baja = ? WHERE id = ?").bind(nombre, renta, baja, id).run();
  return c.json({ ok: true });
});
