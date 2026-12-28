// Pendientes de correo (13-dic-2026): no son filas, se calculan al pedir la lista. Entran los correos de los últimos 14
// días en los que Importantes dijo `pide` (Gmail sin Notificaciones, y todo iCloud) y las estrellas de Gmail. Salen al
// contestarlos (Gmail: un mensaje suyo, SENT, después; iCloud: \Answered), al archivarlos (Gmail), con "Ya no" (fila
// `descartado` en `pendientes`) o a los 14 días. Si Gmail o iCloud no responden, su parte sale sin filtrar.
// Regla del 28-dic-2026 (REGLA_PENDIENTE en importantes.ts): solo lo que una persona le pide o le delega y los pagos con
// fecha límite. Un pendiente con fecha la trae en `fecha_limite`, y los avisos del mismo pago salen una vez (unoPorPago).
// Lo que una consulta ve contestado o archivado queda en `correo_importancia.resuelto` (solo D1, sin más llamadas): así
// Pregúntale y el resumen de las 6:00, que solo leen D1 (deCorreoSoloD1), tampoco lo listan.
import { ErrorGmail, MAX_HILOS, SinGmail, estadoHilos, listar, type EstadoHilo, type Mensaje } from "./gmail";
import { ErrorIcloud, SinIcloud, esIdIcloud, respondidos } from "./icloud";
import { MAX_TEXTO } from "./pendientes-datos";
import { diaCdmx } from "./agenda";
import { venceDe, type Pendiente } from "./pendientes";

export const DIAS_CORREO = 14;

type Candidato = { mensaje: string; hilo: string; texto: string; fecha: string; cuenta: "gmail" | "icloud"; de_correo: string; vence: string | null };
type FilaPide = { mensaje: string; hilo: string; de_nombre: string; de_correo: string; asunto: string; recibido: string; que_pide: string | null; vence: string | null };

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
    porHilo.set(f.hilo, {
      mensaje: f.mensaje, hilo: f.hilo, texto: texto(f.que_pide || f.asunto, f.de_nombre), fecha: f.recibido, cuenta: "gmail", de_correo: f.de_correo, vence: f.vence,
    });
  }
  for (const m of estrellas) {
    // Si la conversación ya pide algo, se queda con lo que pide (dice más que el asunto).
    if (porHilo.has(m.hilo) || descartados.has(m.id) || !vale(m.hilo, m.fecha)) continue;
    porHilo.set(m.hilo, { mensaje: m.id, hilo: m.hilo, texto: texto(`★ ${m.asunto}`, m.de.nombre), fecha: m.fecha, cuenta: "gmail", de_correo: m.de.correo, vence: null });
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
    await resolverGmail(env, candidatos.filter((c) => !lista.includes(c)).map((c) => ({ hilo: c.hilo, e: estado.get(c.hilo) })));
    return { lista, ok: true };
  } catch (e) {
    if (e instanceof SinGmail || e instanceof ErrorGmail) return { lista: candidatos, ok: false };
    throw e;
  }
}

const ahoraIso = () => new Date().toISOString();

/** Si anotarlo falla, la lista sale igual: la próxima consulta lo vuelve a intentar. */
async function anotar(env: Cloudflare.Env, lote: D1PreparedStatement[]) {
  if (!lote.length) return;
  await env.DB.batch(lote).catch((e) => console.error("pendientes resuelto", e));
}

/**
 * Gmail: las filas de cada conversación revisada que ya no piden nada. Archivada (fuera de Recibidos o borrada): todas.
 * Contestada: las recibidas antes de su último mensaje (SENT).
 */
async function resolverGmail(env: Cloudflare.Env, hilos: { hilo: string; e: EstadoHilo | undefined }[]) {
  const ahora = ahoraIso();
  const lote: D1PreparedStatement[] = [];
  for (const { hilo, e } of hilos) {
    if (!e) continue;
    if (!e.en_recibidos) {
      lote.push(env.DB.prepare("UPDATE correo_importancia SET resuelto = ? WHERE hilo = ? AND resuelto IS NULL").bind(ahora, hilo));
    } else if (e.enviados.length) {
      const ultimo = new Date(Math.max(...e.enviados)).toISOString();
      lote.push(env.DB.prepare("UPDATE correo_importancia SET resuelto = ? WHERE hilo = ? AND recibido < ? AND resuelto IS NULL").bind(ahora, hilo, ultimo));
    }
  }
  await anotar(env, lote);
}

/** iCloud: los de D1 sin los que Mail marcó como respondidos (que quedan resueltos). */
const deIcloudD1 = (filas: FilaPide[]) =>
  filas.map((f): Candidato => ({
    mensaje: f.mensaje, hilo: f.mensaje, texto: texto(f.que_pide || f.asunto, f.de_nombre), fecha: f.recibido, cuenta: "icloud", de_correo: f.de_correo, vence: f.vence,
  }));

async function deIcloud(env: Cloudflare.Env, filas: FilaPide[]): Promise<{ lista: Candidato[]; ok: boolean }> {
  const candidatos = deIcloudD1(filas);
  if (!candidatos.length) return { lista: [], ok: true };
  try {
    const hechos = await respondidos(env, candidatos.map((c) => c.mensaje));
    if (hechos.size) {
      await anotar(env, [
        env.DB.prepare("UPDATE correo_importancia SET resuelto = ? WHERE mensaje IN (SELECT value FROM json_each(?)) AND resuelto IS NULL")
          .bind(ahoraIso(), JSON.stringify([...hechos])),
      ]);
    }
    return { lista: candidatos.filter((c) => !hechos.has(c.mensaje)), ok: true };
  } catch (e) {
    if (e instanceof SinIcloud || e instanceof ErrorIcloud) return { lista: candidatos, ok: false };
    throw e;
  }
}

/** Lo de D1: los "Ya no" (también de hace más de 14 días cubren correos que ya quedaron fuera) y las filas que piden algo sin resolver. */
async function leerD1(env: Cloudflare.Env, ahoraMs: number): Promise<{ filas: FilaPide[]; descartados: Set<string> }> {
  const desde = new Date(ahoraMs - DIAS_CORREO * 86_400_000).toISOString();
  const [d, f] = await env.DB.batch([
    env.DB.prepare("SELECT origen_id FROM pendientes WHERE origen = 'correo' AND creado >= ?").bind(desde),
    env.DB.prepare(
      "SELECT mensaje, hilo, de_nombre, de_correo, asunto, recibido, que_pide, vence FROM correo_importancia WHERE pide = 1 AND filtrado = 0 AND resuelto IS NULL AND recibido >= ? ORDER BY recibido DESC",
    ).bind(desde),
  ]);
  return {
    descartados: new Set((d.results as { origen_id: string }[]).map((x) => x.origen_id)),
    filas: f.results as FilaPide[],
  };
}

/**
 * Uno por pago: los avisos del mismo remitente con la misma fecha límite (el banco manda uno por cargo, Telmex lo
 * repite) salen una sola vez, el más nuevo.
 */
export function unoPorPago(candidatos: Candidato[]): Candidato[] {
  const vistos = new Set<string>();
  return [...candidatos].sort(masNuevo).filter((c) => {
    if (!c.vence) return true;
    const clave = `${c.de_correo.toLowerCase()}|${c.vence}`;
    if (vistos.has(clave)) return false;
    vistos.add(clave);
    return true;
  });
}

const aPendientes = (candidatos: Candidato[], ahoraMs: number): Pendiente[] => {
  const hoy = diaCdmx(ahoraMs);
  return unoPorPago(candidatos).map((c): Pendiente => ({
    id: `correo:${c.mensaje}`,
    texto: c.texto,
    fecha_limite: c.vence,
    origen: "correo",
    cuenta: c.cuenta,
    ruta: `#/correo/${encodeURIComponent(c.mensaje)}`,
    hecho: null,
    vence: venceDe(c.vence, hoy),
  }));
};

const gmailDe = (filas: FilaPide[]) => filas.filter((f) => !esIdIcloud(f.mensaje));
const icloudDe = (filas: FilaPide[], descartados: Set<string>) => filas.filter((f) => esIdIcloud(f.mensaje) && !descartados.has(f.mensaje));

/**
 * Los pendientes de correo, del más nuevo al más viejo. `sin_conexion`: Gmail o iCloud no respondieron (su parte va sin
 * filtrar). `presupuesto`: llamadas a Gmail que puede gastar (sin contar el token).
 */
export async function deCorreo(
  env: Cloudflare.Env,
  ahoraMs: number,
  presupuesto = PRESUPUESTO_GMAIL,
): Promise<{ lista: Pendiente[]; estado: "ok" | "sin_conexion" }> {
  const { filas, descartados } = await leerD1(env, ahoraMs);
  const [g, i] = await Promise.all([
    deGmail(env, gmailDe(filas), descartados, presupuesto),
    deIcloud(env, icloudDe(filas, descartados)),
  ]);
  return { lista: aPendientes([...g.lista, ...i.lista], ahoraMs), estado: g.ok && i.ok ? "ok" : "sin_conexion" };
}

/**
 * Solo D1, sin llamar a Gmail ni a iCloud (el resumen de las 6:00 en el cron, y GET /pendientes si Google o iCloud
 * tardan): los que piden algo sin resolver ni "Ya no", sin estrellas. Lo contestado desde la última consulta completa
 * todavía sale.
 */
export async function deCorreoSoloD1(env: Cloudflare.Env, ahoraMs: number): Promise<Pendiente[]> {
  const { filas, descartados } = await leerD1(env, ahoraMs);
  return aPendientes([...elegirGmail(gmailDe(filas), [], descartados), ...deIcloudD1(icloudDe(filas, descartados))], ahoraMs);
}
