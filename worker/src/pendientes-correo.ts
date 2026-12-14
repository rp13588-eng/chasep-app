// Pendientes de correo (13-dic-2026): no son filas, se calculan al pedir la lista. Entran los correos de los últimos 14
// días en los que Importantes dijo `pide` (Gmail sin Notificaciones, y todo iCloud) y las estrellas de Gmail. Salen al
// contestarlos (Gmail: un mensaje suyo, SENT, después; iCloud: \Answered), al archivarlos (Gmail), con "Ya no" (fila
// `descartado` en `pendientes`) o a los 14 días. Si Gmail o iCloud no responden, su parte sale sin filtrar.
import { ErrorGmail, MAX_HILOS, SinGmail, estadoHilos, listar, type Mensaje } from "./gmail";
import { ErrorIcloud, SinIcloud, esIdIcloud, respondidos } from "./icloud";
import { MAX_TEXTO } from "./pendientes-datos";
import type { Pendiente } from "./pendientes";

export const DIAS_CORREO = 14;

type Candidato = { mensaje: string; hilo: string; texto: string; fecha: string; cuenta: "gmail" | "icloud" };
type FilaPide = { mensaje: string; hilo: string; de_nombre: string; asunto: string; recibido: string; que_pide: string | null };

const masNuevo = (a: Candidato, b: Candidato) => Date.parse(b.fecha) - Date.parse(a.fecha);
const texto = (que: string, de: string) => `${que} · ${de}`.slice(0, MAX_TEXTO);

/**
 * Llamadas a Gmail por consulta: el plan gratis deja 50 subrequests por invocación. Se reservan 3 (el token, iCloud y
 * margen): 45 en total, de los que salen la lista de estrellas y un metadato por cada una; lo demás, conversaciones.
 */
export const PRESUPUESTO_GMAIL = 45 - 3;
/** Lo que cuestan las estrellas: la lista y un metadato por cada una (`listar` trae hasta 20). */
const COSTO_ESTRELLAS = 1 + 20;

/**
 * Los candidatos de Gmail: uno por conversación, el más nuevo. Un "Ya no" cubre su conversación hasta ese correo: lo
 * que pide algo antes (o a la vez) no reaparece; uno nuevo, después, sí.
 */
function elegirGmail(filas: FilaPide[], estrellas: Mensaje[], descartados: Set<string>): Candidato[] {
  const cubierto = new Map<string, number>();
  const cubrir = (hilo: string, fecha: string) => cubierto.set(hilo, Math.max(cubierto.get(hilo) ?? 0, Date.parse(fecha)));
  for (const f of filas) if (descartados.has(f.mensaje)) cubrir(f.hilo, f.recibido);
  for (const m of estrellas) if (descartados.has(m.id)) cubrir(m.hilo, m.fecha);
  const vale = (hilo: string, fecha: string) => Date.parse(fecha) > (cubierto.get(hilo) ?? -Infinity);
  const porHilo = new Map<string, Candidato>();
  for (const f of filas) {
    if (porHilo.has(f.hilo) || descartados.has(f.mensaje) || !vale(f.hilo, f.recibido)) continue;
    porHilo.set(f.hilo, { mensaje: f.mensaje, hilo: f.hilo, texto: texto(f.que_pide || f.asunto, f.de_nombre), fecha: f.recibido, cuenta: "gmail" });
  }
  for (const m of estrellas) {
    // Si la conversación ya pide algo, se queda con lo que pide (dice más que el asunto).
    if (porHilo.has(m.hilo) || descartados.has(m.id) || !vale(m.hilo, m.fecha)) continue;
    porHilo.set(m.hilo, { mensaje: m.id, hilo: m.hilo, texto: texto(`⭐ ${m.asunto}`, m.de.nombre), fecha: m.fecha, cuenta: "gmail" });
  }
  return [...porHilo.values()].sort(masNuevo);
}

/**
 * Gmail: los de D1 más las estrellas; sin lo contestado ni lo archivado. `filas` trae también las descartadas. Con un
 * `presupuesto` que no alcanza para las estrellas (el resumen de las 6:00, en el cron) no las consulta.
 */
async function deGmail(env: Cloudflare.Env, filas: FilaPide[], descartados: Set<string>, presupuesto: number): Promise<{ lista: Candidato[]; ok: boolean }> {
  let candidatos = elegirGmail(filas, [], descartados);
  try {
    const conEstrellas = presupuesto > COSTO_ESTRELLAS;
    const estrellas = conEstrellas ? (await listar(env, `is:starred newer_than:${DIAS_CORREO}d`, null)).mensajes : [];
    // Las conversaciones más nuevas que caben en el presupuesto: sin su estado no se sabe si ya contestó, así que las demás no salen.
    const caben = Math.max(0, Math.min(MAX_HILOS, presupuesto - (conEstrellas ? 1 + estrellas.length : 0)));
    candidatos = elegirGmail(filas, estrellas, descartados).slice(0, caben);
    const estado = await estadoHilos(env, candidatos.map((c) => c.hilo));
    const lista = candidatos.filter((c) => {
      const e = estado.get(c.hilo);
      return e !== undefined && e.en_recibidos && !e.enviados.some((ms) => ms > Date.parse(c.fecha));
    });
    return { lista, ok: true };
  } catch (e) {
    if (e instanceof SinGmail || e instanceof ErrorGmail) return { lista: candidatos, ok: false };
    throw e;
  }
}

/** iCloud: los de D1 sin los que Mail marcó como respondidos. */
async function deIcloud(env: Cloudflare.Env, filas: FilaPide[]): Promise<{ lista: Candidato[]; ok: boolean }> {
  const candidatos = filas.map((f): Candidato => ({
    mensaje: f.mensaje, hilo: f.mensaje, texto: texto(f.que_pide || f.asunto, f.de_nombre), fecha: f.recibido, cuenta: "icloud",
  }));
  if (!candidatos.length) return { lista: [], ok: true };
  try {
    const hechos = await respondidos(env, candidatos.map((c) => c.mensaje));
    return { lista: candidatos.filter((c) => !hechos.has(c.mensaje)), ok: true };
  } catch (e) {
    if (e instanceof SinIcloud || e instanceof ErrorIcloud) return { lista: candidatos, ok: false };
    throw e;
  }
}

/**
 * Los pendientes de correo, del más nuevo al más viejo. `sin_conexion`: Gmail o iCloud no respondieron (su parte va sin
 * filtrar). `presupuesto`: llamadas a Gmail que puede gastar (sin contar el token).
 */
export async function deCorreo(
  env: Cloudflare.Env,
  ahoraMs: number,
  presupuesto = PRESUPUESTO_GMAIL,
): Promise<{ lista: Pendiente[]; estado: "ok" | "sin_conexion" }> {
  const desde = new Date(ahoraMs - DIAS_CORREO * 86_400_000).toISOString();
  // Un "Ya no" de hace más de 14 días cubre correos que ya quedaron fuera de la ventana.
  const descartados = new Set(
    (await env.DB.prepare("SELECT origen_id FROM pendientes WHERE origen = 'correo' AND creado >= ?").bind(desde).all<{ origen_id: string }>()).results
      .map((f) => f.origen_id),
  );
  const filas = (
    await env.DB
      .prepare("SELECT mensaje, hilo, de_nombre, asunto, recibido, que_pide FROM correo_importancia WHERE pide = 1 AND recibido >= ? ORDER BY recibido DESC")
      .bind(desde)
      .all<FilaPide>()
  ).results;
  const [g, i] = await Promise.all([
    deGmail(env, filas.filter((f) => !esIdIcloud(f.mensaje)), descartados, presupuesto),
    deIcloud(env, filas.filter((f) => esIdIcloud(f.mensaje) && !descartados.has(f.mensaje))),
  ]);
  const lista = [...g.lista, ...i.lista].sort(masNuevo).map((c): Pendiente => ({
    id: `correo:${c.mensaje}`,
    texto: c.texto,
    fecha_limite: null,
    origen: "correo",
    cuenta: c.cuenta,
    ruta: `#/correo/${encodeURIComponent(c.mensaje)}`,
    hecho: null,
    vence: null,
  }));
  return { lista, estado: g.ok && i.ok ? "ok" : "sin_conexion" };
}
