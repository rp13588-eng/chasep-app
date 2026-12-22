// Corte desde el correo de Muse (21-dic-2026). Muse baja del portal los Excel de compras y ventas y se los manda a
// Alejandro en un correo "CHASEP interno – <AAAA-MM-DD> – semanal|cierre". La tarea CHASEP interno arma el corte con
// esos archivos (scripts/muse_correo.py en hycite-reportes) en vez de entrar al portal.
// Aquí el cron (minutos 10 y 40) busca ese correo y revisa que traiga los Excel que el corte necesita:
// - completo: un push que lo dice y, si `config.muse_correo.activo`, pide el corte a la Mac (la misma orden que el
//   botón "Entrar al portal" con corte; la vigilancia de portal-vigia.ts avisa si no llega);
// - incompleto: un push con lo que falta, y no pide nada.
// Cada correo se revisa una vez (`vistos`, los últimos 20). En el silencio espera. Sin Gmail conectado no hace nada.
import { leerConfig } from "./config";
import { buscarIds, configurado, cuenta, ErrorGmail, mensajeConAdjuntos, SinGmail } from "./gmail";
import { contarPorReenviar, enviarATodos } from "./notificar";
import { ordenPortal } from "./portal-abrir";
import { enSilencio } from "./silencio";

export const CLAVE = "muse_correo";
const BUSQUEDA = 'from:me subject:"CHASEP interno" has:attachment newer_than:3d';
export const OBLIGATORIOS = ["compras_merch", "compras_merchprem", "ventas_territorio"].flatMap((b) => [`${b}_MTD.xls`, `${b}_YTD.xls`]);
export const OPCIONALES = ["compras_total_MTD.xls", "compras_total_YTD.xls"];
const MAX_VISTOS = 20;

export type EstadoMuse = { activo: boolean; vistos: string[]; ultimo: Revision | null };
export type Revision = { id: string; fecha: string | null; tipo: "semanal" | "cierre" | null; faltan: string[]; sin_total: boolean; en: string };

/** El asunto dice el día y si es semanal o cierre; null si no es un correo de Muse para el corte. */
export function leerAsunto(asunto: string): { fecha: string; tipo: "semanal" | "cierre" } | null {
  const m = /CHASEP interno\s*[–—-]\s*(\d{4}-\d{2}-\d{2})\s*[–—-]\s*(semanal|cierre)/i.exec(asunto ?? "");
  return m ? { fecha: m[1], tipo: m[2].toLowerCase() as "semanal" | "cierre" } : null;
}

/** Qué Excel obligatorios faltan y si viene el del total (con misceláneos). Los nombres se comparan sin mayúsculas. */
export function revisarAdjuntos(nombres: string[]): { faltan: string[]; sin_total: boolean } {
  const hay = new Set(nombres.map((n) => n.trim().toLowerCase()));
  return {
    faltan: OBLIGATORIOS.filter((n) => !hay.has(n.toLowerCase())),
    sin_total: OPCIONALES.some((n) => !hay.has(n.toLowerCase())),
  };
}

export function textoAviso(r: Revision, pidio: boolean): { titulo: string; cuerpo: string } {
  const de = r.fecha ? ` del ${r.fecha}` : "";
  if (r.faltan.length) {
    return {
      titulo: "⚠️ Correo de Muse incompleto",
      cuerpo: `El correo${de} no trae ${r.faltan.join(", ")}. El corte no sale de ahí: pídeselo a Muse otra vez o entra al portal.`,
    };
  }
  const total = r.sin_total ? " Sin el archivo del total: los misceláneos van en 0." : "";
  return {
    titulo: "📧 Llegó el correo de Muse",
    cuerpo: `Trae los Excel del corte${de}.${pidio ? " Ya le pedí el corte a la Mac." : ""}${total}`,
  };
}

export async function cargar(db: D1Database): Promise<EstadoMuse> {
  const f = await db.prepare("SELECT valor FROM config WHERE clave = ?").bind(CLAVE).first<{ valor: string }>();
  const v = f ? (JSON.parse(f.valor) as Partial<EstadoMuse>) : {};
  return { activo: v.activo === true, vistos: Array.isArray(v.vistos) ? v.vistos.filter((x) => typeof x === "string") : [], ultimo: v.ultimo ?? null };
}

function guardar(db: D1Database, e: EstadoMuse, ahora: string) {
  return db.prepare(
    "INSERT INTO config (clave, valor, actualizado) VALUES (?1, ?2, ?3) ON CONFLICT (clave) DO UPDATE SET valor = excluded.valor, actualizado = excluded.actualizado",
  ).bind(CLAVE, JSON.stringify(e), ahora);
}

/** Cron: en los minutos 10 y 40, revisa el correo de Muse más nuevo que no se haya visto. */
export async function revisarMuseCorreo(env: Cloudflare.Env, programadoMs: number): Promise<Revision | null> {
  if (![10, 40].includes(new Date(programadoMs).getUTCMinutes())) return null;
  if (!configurado(env) || !(await cuenta(env))) return null;
  if (enSilencio((await leerConfig(env.DB)).silencio, programadoMs)) return null;
  let ids: string[];
  try {
    ids = await buscarIds(env, BUSQUEDA, 10);
  } catch (e) {
    if (e instanceof SinGmail || e instanceof ErrorGmail) return null;
    throw e;
  }
  const estado = await cargar(env.DB);
  const nuevo = ids.find((i) => !estado.vistos.includes(i)); // Gmail da primero el más nuevo
  if (!nuevo) return null;
  const m = await mensajeConAdjuntos(env, nuevo);
  const a = leerAsunto(m.asunto);
  const ahora = new Date(programadoMs).toISOString();
  // Los que llegaron antes que el más nuevo ya no cuentan: no se avisa de un correo viejo.
  estado.vistos = [...new Set([...ids, ...estado.vistos])].slice(0, MAX_VISTOS);
  if (!a) {
    await guardar(env.DB, estado, ahora).run();
    return null;
  }
  // Muse puede mandar el corte en varios correos con el mismo asunto (el 21-dic-2026: los seis Excel y, horas
  // después, un complemento con los del total): cuentan los adjuntos de todos los de ese día y tipo.
  const nombres = m.adjuntos.map((x) => x.nombre);
  for (const otro of ids.filter((i) => i !== nuevo)) {
    const o = await mensajeConAdjuntos(env, otro);
    const ao = leerAsunto(o.asunto);
    if (ao && ao.fecha === a.fecha && ao.tipo === a.tipo) nombres.push(...o.adjuntos.map((x) => x.nombre));
  }
  const r: Revision = { id: nuevo, fecha: a.fecha, tipo: a.tipo, ...revisarAdjuntos(nombres), en: ahora };
  const antes = estado.ultimo;
  const mismoCorte = antes && antes.fecha === r.fecha && antes.tipo === r.tipo;
  if (mismoCorte && antes.faltan.join() === r.faltan.join() && antes.sin_total === r.sin_total) {
    await guardar(env.DB, estado, ahora).run(); // un complemento que no cambia nada: sin push ni otra orden
    return null;
  }
  estado.ultimo = r;
  const pedir = estado.activo && !r.faltan.length && !(mismoCorte && !antes.faltan.length);
  await env.DB.batch([guardar(env.DB, estado, ahora), ...(pedir ? ordenPortal(env.DB, ahora, true) : [])]);
  const t = textoAviso(r, pedir);
  await enviarATodos(env, { ...t, url: "#/inicio", badge: await contarPorReenviar(env.DB), tag: "muse-correo" });
  return r;
}
