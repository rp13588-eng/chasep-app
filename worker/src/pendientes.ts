// Pendientes del día (13-dic-2026; docs/superpowers/specs/2026-12-13-pendientes-del-dia-design.md).
// Lista a mano de Alejandro. Después se suman los de WhatsApp (tarjeta `pendientes`) y los de correo, que no son filas:
// se calculan al pedir la lista. Las fechas se comparan con el día de CDMX, nunca con el de UTC.
import { Hono } from "hono";
import { diaCdmx } from "./agenda";
import { exigirSesion } from "./auth";

type Ambiente = { Bindings: Cloudflare.Env };

export type Pendiente = {
  id: string;
  texto: string;
  fecha_limite: string | null;
  origen: "mano" | "whatsapp" | "correo";
  cuenta: "gmail" | "icloud" | null;
  ruta: string | null;
  hecho: string | null;
  vence: "vencido" | "hoy" | "pronto" | null;
};

export const MAX_TEXTO = 200;
export const MAX_ABIERTOS = 300;
const DIAS_HECHOS = 7;
const MS_DIA = 86_400_000;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

/** "AAAA-MM-DD" que existe de verdad (no "2026-02-31"). */
export const fechaValida = (f: unknown): f is string =>
  typeof f === "string" && FECHA.test(f) && !isNaN(Date.parse(`${f}T00:00:00Z`)) && new Date(`${f}T00:00:00Z`).toISOString().slice(0, 10) === f;

/** Vencido (antes de hoy), hoy, o pronto (de mañana a 3 días). `hoy` es el día de CDMX. */
export function venceDe(fecha: string | null, hoy: string): Pendiente["vence"] {
  if (!fecha) return null;
  if (fecha < hoy) return "vencido";
  if (fecha === hoy) return "hoy";
  const dias = (Date.parse(`${fecha}T00:00:00Z`) - Date.parse(`${hoy}T00:00:00Z`)) / MS_DIA;
  return dias <= 3 ? "pronto" : null;
}

type Fila = { id: number; texto: string; fecha_limite: string | null; origen: Pendiente["origen"]; cuenta: string | null; hecho: string | null };

const aPendiente = (f: Fila, hoy: string): Pendiente => ({
  id: String(f.id),
  texto: f.texto,
  fecha_limite: f.fecha_limite,
  origen: f.origen,
  cuenta: f.cuenta === "gmail" || f.cuenta === "icloud" ? f.cuenta : null,
  ruta: null,
  hecho: f.hecho,
  vence: venceDe(f.fecha_limite, hoy),
});

const COLUMNAS = "id, texto, fecha_limite, origen, cuenta, hecho";

/** Los abiertos: vencidos, hoy, con fecha (la más cercana primero) y sin fecha (los más nuevos primero). */
export async function abiertos(env: Cloudflare.Env, ahoraMs: number): Promise<Pendiente[]> {
  const hoy = diaCdmx(ahoraMs);
  const { results } = await env.DB
    .prepare(
      `SELECT ${COLUMNAS} FROM pendientes WHERE hecho IS NULL AND descartado IS NULL
       ORDER BY fecha_limite IS NULL, fecha_limite ASC, id DESC`,
    )
    .all<Fila>();
  return results.map((f) => aPendiente(f, hoy));
}

async function hechosRecientes(env: Cloudflare.Env, ahoraMs: number): Promise<Pendiente[]> {
  const desde = new Date(ahoraMs - DIAS_HECHOS * MS_DIA).toISOString();
  const { results } = await env.DB
    .prepare(`SELECT ${COLUMNAS} FROM pendientes WHERE hecho >= ? AND descartado IS NULL ORDER BY hecho DESC`)
    .bind(desde)
    .all<Fila>();
  const hoy = diaCdmx(ahoraMs);
  return results.map((f) => aPendiente(f, hoy));
}

const VENCE = /^(.*?) · vence (\d{4}-\d{2}-\d{2})$/;

/** Las líneas del pie que empiezan con "- " o "• ". ` · vence AAAA-MM-DD` al final pasa a fecha_limite (una fecha inválida se queda en el texto). */
export function lineasDePendientes(pie: string): { texto: string; fecha_limite: string | null }[] {
  const vistos = new Set<string>();
  const salida: { texto: string; fecha_limite: string | null }[] = [];
  for (const crudo of pie.split(/\r?\n/)) {
    const linea = crudo.trim();
    if (!linea.startsWith("- ") && !linea.startsWith("• ")) continue;
    let texto = linea.slice(2).trim();
    let fecha: string | null = null;
    const m = VENCE.exec(texto);
    if (m && m[1].trim() && fechaValida(m[2])) {
      texto = m[1].trim();
      fecha = m[2];
    }
    texto = texto.slice(0, MAX_TEXTO).trim();
    if (!texto || vistos.has(texto)) continue;
    vistos.add(texto);
    salida.push({ texto, fecha_limite: fecha });
  }
  return salida;
}

/**
 * Las líneas de un meta de WhatsApp pasan a filas. Las abiertas de ese meta que ya no están en el pie se borran;
 * las hechas o descartadas no reviven (UNIQUE + DO NOTHING). Devuelve cuántas líneas tomó.
 */
export async function guardarDeWhatsapp(env: Cloudflare.Env, metaId: string, pie: string, ahoraMs: number): Promise<number> {
  const lineas = lineasDePendientes(pie);
  const nuevos = new Set(lineas.map((l) => l.texto));
  const { results } = await env.DB
    .prepare("SELECT id, texto FROM pendientes WHERE origen = 'whatsapp' AND origen_id = ? AND hecho IS NULL AND descartado IS NULL")
    .bind(metaId)
    .all<{ id: number; texto: string }>();
  const creado = new Date(ahoraMs).toISOString();
  const lote = [
    ...results.filter((r) => !nuevos.has(r.texto)).map((r) => env.DB.prepare("DELETE FROM pendientes WHERE id = ?").bind(r.id)),
    ...lineas.map((l) =>
      env.DB
        .prepare("INSERT INTO pendientes (texto, fecha_limite, origen, origen_id, creado) VALUES (?, ?, 'whatsapp', ?, ?) ON CONFLICT DO NOTHING")
        .bind(l.texto, l.fecha_limite, metaId, creado),
    ),
  ];
  if (lote.length) await env.DB.batch(lote);
  return lineas.length;
}

const textoValido = (t: unknown): t is string => typeof t === "string" && t.trim().length > 0 && t.trim().length <= MAX_TEXTO;

export const pendientes = new Hono<Ambiente>();

pendientes.get("/pendientes", exigirSesion, async (c) => {
  const ahora = Date.now();
  return c.json({ abiertos: await abiertos(c.env, ahora), hechos: await hechosRecientes(c.env, ahora), correo: "ok" });
});

pendientes.post("/pendientes", exigirSesion, async (c) => {
  const cuerpo = (await c.req.json().catch(() => null)) as { texto?: unknown; fecha_limite?: unknown } | null;
  if (!cuerpo || !textoValido(cuerpo.texto)) return c.json({ error: `texto: de 1 a ${MAX_TEXTO} caracteres` }, 400);
  const fecha = cuerpo.fecha_limite ?? null;
  if (fecha !== null && !fechaValida(fecha)) return c.json({ error: "fecha_limite: AAAA-MM-DD" }, 400);
  const { n } = (await c.env.DB.prepare("SELECT COUNT(*) AS n FROM pendientes WHERE hecho IS NULL AND descartado IS NULL").first<{ n: number }>())!;
  if (n >= MAX_ABIERTOS) return c.json({ error: `Ya hay ${MAX_ABIERTOS} pendientes abiertos` }, 409);
  const ahora = Date.now();
  const r = await c.env.DB
    .prepare("INSERT INTO pendientes (texto, fecha_limite, origen, creado) VALUES (?, ?, 'mano', ?) RETURNING " + COLUMNAS)
    .bind(cuerpo.texto.trim(), fecha, new Date(ahora).toISOString())
    .first<Fila>();
  return c.json({ pendiente: aPendiente(r!, diaCdmx(ahora)) }, 201);
});

pendientes.patch("/pendientes/:id", exigirSesion, async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "No existe" }, 404);
  const cuerpo = (await c.req.json().catch(() => null)) as { hecho?: unknown; texto?: unknown; fecha_limite?: unknown } | null;
  if (!cuerpo) return c.json({ error: "Cuerpo inválido" }, 400);
  const sets: string[] = [];
  const vals: unknown[] = [];
  if ("hecho" in cuerpo) {
    if (typeof cuerpo.hecho !== "boolean") return c.json({ error: "hecho: true o false" }, 400);
    sets.push("hecho = ?");
    vals.push(cuerpo.hecho ? new Date().toISOString() : null);
  }
  if ("texto" in cuerpo) {
    if (!textoValido(cuerpo.texto)) return c.json({ error: `texto: de 1 a ${MAX_TEXTO} caracteres` }, 400);
    sets.push("texto = ?");
    vals.push(cuerpo.texto.trim());
  }
  if ("fecha_limite" in cuerpo) {
    if (cuerpo.fecha_limite !== null && !fechaValida(cuerpo.fecha_limite)) return c.json({ error: "fecha_limite: AAAA-MM-DD" }, 400);
    sets.push("fecha_limite = ?");
    vals.push(cuerpo.fecha_limite);
  }
  if (!sets.length) return c.json({ error: "Nada que cambiar" }, 400);
  try {
    const r = await c.env.DB
      .prepare(`UPDATE pendientes SET ${sets.join(", ")} WHERE id = ? AND descartado IS NULL RETURNING ${COLUMNAS}`)
      .bind(...vals, id)
      .first<Fila>();
    if (!r) return c.json({ error: "No existe" }, 404);
    return c.json({ pendiente: aPendiente(r, diaCdmx(Date.now())) });
  } catch (err) {
    if (String(err).includes("UNIQUE")) return c.json({ error: "Ya existe un pendiente igual" }, 409);
    throw err;
  }
});

pendientes.delete("/pendientes/:id", exigirSesion, async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "No existe" }, 404);
  // A mano se borra de verdad; los de WhatsApp quedan descartados para que reenviar el mismo meta no los reviva.
  const r = await c.env.DB.prepare("SELECT origen FROM pendientes WHERE id = ? AND descartado IS NULL").bind(id).first<{ origen: string }>();
  if (!r) return c.json({ error: "No existe" }, 404);
  if (r.origen === "mano") await c.env.DB.prepare("DELETE FROM pendientes WHERE id = ?").bind(id).run();
  else await c.env.DB.prepare("UPDATE pendientes SET descartado = ? WHERE id = ?").bind(new Date().toISOString(), id).run();
  return c.body(null, 204);
});
