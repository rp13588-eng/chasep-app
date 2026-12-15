// Pendientes del día (13-dic-2026; docs/superpowers/specs/2026-12-13-pendientes-del-dia-design.md).
// Lista a mano de Alejandro, los de WhatsApp (tarjeta `pendientes`) y los de correo, que no son filas: se calculan al
// pedir la lista (pendientes-correo.ts). Las fechas se comparan con el día de CDMX, nunca con el de UTC.
import { Hono } from "hono";
import { diaCdmx } from "./agenda";
import { exigirSesion } from "./auth";
import { idValido } from "./gmail";
import { esIdIcloud } from "./icloud";
import { deCorreo, deCorreoSoloD1 } from "./pendientes-correo";
import { MAX_TEXTO, fechaValida, guardarDeWhatsapp, lineasDePendientes } from "./pendientes-datos";
import { PREFIJO, deRecordatoriosSeguro, palomearRec } from "./recordatorios-icloud";

export { MAX_TEXTO, fechaValida, guardarDeWhatsapp, lineasDePendientes };

type Ambiente = { Bindings: Cloudflare.Env };

export type Pendiente = {
  id: string;
  texto: string;
  fecha_limite: string | null;
  origen: "mano" | "whatsapp" | "correo" | "recordatorio";
  cuenta: "gmail" | "icloud" | null;
  ruta: string | null;
  hecho: string | null;
  vence: "vencido" | "hoy" | "pronto" | null;
  /** Solo los de Recordatorios de iCloud: la lista y la hora ("12:00", null si es de todo el día). */
  lista?: string | null;
  hora?: string | null;
};

export const MAX_ABIERTOS = 300;
/**
 * Lo que GET /pendientes espera a Gmail e iCloud (iCloud se rinde a los 25 s y Gmail no tiene límite; la app corta a los
 * 10 s). Pasado eso responde con lo de D1 y `correo: "sin_conexion"`; la consulta sigue en segundo plano y anota lo resuelto.
 */
const ESPERA_CORREO_MS = 6_000;
let esperaCorreoMs = ESPERA_CORREO_MS;
/** Solo pruebas: otra espera (null regresa a la normal). */
export function fijarEsperaCorreo(ms: number | null) {
  esperaCorreoMs = ms ?? ESPERA_CORREO_MS;
}

type DeCorreo = Awaited<ReturnType<typeof deCorreo>>;

/** deCorreo con tope de tiempo. `seguir` recibe la consulta para que termine (y anote lo resuelto) después de responder. */
async function correoConTope(env: Cloudflare.Env, ahoraMs: number, seguir: (p: Promise<unknown>) => void): Promise<DeCorreo> {
  const completo = deCorreo(env, ahoraMs);
  let reloj: ReturnType<typeof setTimeout> | undefined;
  const tarde = new Promise<null>((r) => { reloj = setTimeout(() => r(null), esperaCorreoMs); });
  const r = await Promise.race([completo, tarde]).finally(() => clearTimeout(reloj));
  if (r) return r;
  seguir(completo.catch((e) => console.error("pendientes correo tarde", e)));
  return { lista: await deCorreoSoloD1(env, ahoraMs), estado: "sin_conexion" };
}
const DIAS_HECHOS = 7;
const MS_DIA = 86_400_000;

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

const textoValido = (t: unknown): t is string => typeof t === "string" && t.trim().length > 0 && t.trim().length <= MAX_TEXTO;

export const pendientes = new Hono<Ambiente>();

/** GET: los de correo van después de los vencidos y los de hoy, antes de los demás. */
pendientes.get("/pendientes", exigirSesion, async (c) => {
  const ahora = Date.now();
  const seguir = (p: Promise<unknown>) => {
    try {
      c.executionCtx.waitUntil(p);
    } catch {
      // Sin contexto de ejecución (pruebas): la promesa sigue sola.
    }
  };
  const [lista, correo, hechos, rec] = await Promise.all([
    abiertos(c.env, ahora), correoConTope(c.env, ahora, seguir), hechosRecientes(c.env, ahora), deRecordatoriosSeguro(c.env, ahora),
  ]);
  const urgente = (p: Pendiente) => p.vence === "vencido" || p.vence === "hoy";
  // Los recordatorios vencidos y de hoy van con los urgentes (por fecha); los de mañana a 3 días, en `por_venir`.
  const urgentes = [...lista.filter(urgente), ...rec.abiertos.filter(urgente)]
    .sort((a, b) => (a.fecha_limite! < b.fecha_limite! ? -1 : a.fecha_limite! > b.fecha_limite! ? 1 : 0));
  return c.json({
    abiertos: [...urgentes, ...correo.lista, ...lista.filter((p) => !urgente(p))],
    por_venir: rec.abiertos.filter((p) => p.vence === "pronto"),
    hechos: [...hechos, ...rec.hechos].sort((a, b) => (a.hecho! > b.hecho! ? -1 : a.hecho! < b.hecho! ? 1 : 0)),
    correo: correo.estado,
    recordatorios: rec.leido,
  });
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
  const param = c.req.param("id");
  if (param.startsWith(PREFIJO)) {
    // Recordatorio de iCloud: solo palomear o desmarcar (el texto y la fecha se cambian en Recordatorios).
    const cuerpo = (await c.req.json().catch(() => null)) as { hecho?: unknown } | null;
    if (typeof cuerpo?.hecho !== "boolean") return c.json({ error: "hecho: true o false" }, 400);
    const p = await palomearRec(c.env, param.slice(PREFIJO.length), cuerpo.hecho, Date.now());
    return p ? c.json({ pendiente: p }) : c.json({ error: "No existe" }, 404);
  }
  const id = Number(param);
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
  const param = c.req.param("id");
  if (param.startsWith("correo:")) {
    // "Ya no" en uno de correo: queda una fila descartada para que no vuelva a salir (el correo no se toca).
    const mensaje = param.slice("correo:".length);
    if (!esIdIcloud(mensaje) && !idValido(mensaje)) return c.json({ error: "No existe" }, 404);
    const ahora = new Date().toISOString();
    await c.env.DB
      .prepare("INSERT INTO pendientes (texto, origen, origen_id, cuenta, creado, descartado) VALUES ('Ya no', 'correo', ?, ?, ?, ?) ON CONFLICT DO NOTHING")
      .bind(mensaje, esIdIcloud(mensaje) ? "icloud" : "gmail", ahora, ahora)
      .run();
    return c.body(null, 204);
  }
  const id = Number(param);
  if (!Number.isInteger(id)) return c.json({ error: "No existe" }, 404);
  // A mano se borra de verdad; los de WhatsApp quedan descartados para que reenviar el mismo meta no los reviva.
  const r = await c.env.DB.prepare("SELECT origen FROM pendientes WHERE id = ? AND descartado IS NULL").bind(id).first<{ origen: string }>();
  if (!r) return c.json({ error: "No existe" }, 404);
  if (r.origen === "mano") await c.env.DB.prepare("DELETE FROM pendientes WHERE id = ?").bind(id).run();
  else await c.env.DB.prepare("UPDATE pendientes SET descartado = ? WHERE id = ?").bind(new Date().toISOString(), id).run();
  return c.body(null, 204);
});
