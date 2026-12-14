// Pendientes de correo (13-dic-2026): no son filas, se calculan al pedir la lista. Entran los correos de los últimos 14
// días en los que Importantes dijo `pide` (Gmail sin Notificaciones, y todo iCloud) y las estrellas de Gmail. Salen al
// contestarlos (Gmail: un mensaje suyo, SENT, después; iCloud: \Answered), al archivarlos (Gmail), con "Ya no" (fila
// `descartado` en `pendientes`) o a los 14 días. Si Gmail o iCloud no responden, su parte sale sin filtrar.
import { ErrorGmail, MAX_HILOS, SinGmail, estadoHilos, listar } from "./gmail";
import { ErrorIcloud, SinIcloud, esIdIcloud, respondidos } from "./icloud";
import { MAX_TEXTO } from "./pendientes-datos";
import type { Pendiente } from "./pendientes";

export const DIAS_CORREO = 14;

type Candidato = { mensaje: string; hilo: string; texto: string; fecha: string; cuenta: "gmail" | "icloud" };
type FilaPide = { mensaje: string; hilo: string; de_nombre: string; asunto: string; recibido: string; que_pide: string | null };

const masNuevo = (a: Candidato, b: Candidato) => Date.parse(b.fecha) - Date.parse(a.fecha);
const texto = (que: string, de: string) => `${que} · ${de}`.slice(0, MAX_TEXTO);

/** Gmail: los de D1 (uno por conversación, el más nuevo) más las estrellas; sin lo contestado ni lo archivado. */
async function deGmail(env: Cloudflare.Env, filas: FilaPide[], descartados: Set<string>): Promise<{ lista: Candidato[]; ok: boolean }> {
  const porHilo = new Map<string, Candidato>();
  for (const f of filas) {
    if (!porHilo.has(f.hilo)) {
      porHilo.set(f.hilo, { mensaje: f.mensaje, hilo: f.hilo, texto: texto(f.que_pide || f.asunto, f.de_nombre), fecha: f.recibido, cuenta: "gmail" });
    }
  }
  let candidatos = [...porHilo.values()];
  try {
    const { mensajes } = await listar(env, `is:starred newer_than:${DIAS_CORREO}d`, null);
    const ids = new Set(candidatos.map((c) => c.mensaje));
    for (const m of mensajes) {
      // Si ya pide algo, se queda con lo que pide (dice más que el asunto).
      if (descartados.has(m.id) || ids.has(m.id) || porHilo.has(m.hilo)) continue;
      candidatos.push({ mensaje: m.id, hilo: m.hilo, texto: texto(`⭐ ${m.asunto}`, m.de.nombre), fecha: m.fecha, cuenta: "gmail" });
    }
    // Hasta 30 conversaciones (las más nuevas): sin su estado no se sabe si ya contestó, así que las demás no salen.
    candidatos = candidatos.sort(masNuevo).slice(0, MAX_HILOS);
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

/** Los pendientes de correo, del más nuevo al más viejo. `sin_conexion`: Gmail o iCloud no respondieron (su parte va sin filtrar). */
export async function deCorreo(env: Cloudflare.Env, ahoraMs: number): Promise<{ lista: Pendiente[]; estado: "ok" | "sin_conexion" }> {
  const desde = new Date(ahoraMs - DIAS_CORREO * 86_400_000).toISOString();
  const descartados = new Set(
    (await env.DB.prepare("SELECT origen_id FROM pendientes WHERE origen = 'correo'").all<{ origen_id: string }>()).results.map((f) => f.origen_id),
  );
  const filas = (
    await env.DB
      .prepare("SELECT mensaje, hilo, de_nombre, asunto, recibido, que_pide FROM correo_importancia WHERE pide = 1 AND recibido >= ? ORDER BY recibido DESC")
      .bind(desde)
      .all<FilaPide>()
  ).results.filter((f) => !descartados.has(f.mensaje));
  const [g, i] = await Promise.all([
    deGmail(env, filas.filter((f) => !esIdIcloud(f.mensaje)), descartados),
    deIcloud(env, filas.filter((f) => esIdIcloud(f.mensaje))),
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
