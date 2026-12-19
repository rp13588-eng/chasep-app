// Vigilancia de "Entrar al portal" (19-dic-2026). Cada orden de la app queda con lo que la Mac mini contestó:
// qué hizo con Chrome (`portal`) y con el corte (`corte`). Con eso la app dice al momento si salió bien y, si
// algo falla, llega un push: la Mac no contestó en 3 min, la orden le llegó vencida, no pudo abrir Chrome o pedir
// el corte, la tarea no contestó, o el corte de CHASEP interno no llegó 2 h después de pedirlo.
// Todo vive en `config.portal_resultado` (una sola orden: la última). Aquí está la lógica pura y lo que toca D1.
import { contarPorReenviar, enviarATodos } from "./notificar";
import { leerConfig } from "./config";
import { enSilencio } from "./silencio";
import { CIERRAN_PORTAL } from "./portal";

export const CLAVE_RESULTADO = "portal_resultado";

export const CODIGOS_PORTAL = ["al_frente", "nueva", "error", "vencida"] as const;
export const CODIGOS_CORTE = ["pedido", "reciente", "arrancada", "ya_corre", "error"] as const;
export type CodigoPortal = (typeof CODIGOS_PORTAL)[number];
export type CodigoCorte = (typeof CODIGOS_CORTE)[number];

export type ResultadoPortal = {
  pedido: string;
  corte_pedido: boolean;
  portal: CodigoPortal | null;
  portal_detalle: string | null;
  portal_en: string | null;
  corte: CodigoCorte | null;
  corte_detalle: string | null;
  corte_en: string | null;
  /** Las fallas que ya se avisaron por push: cada una, una vez por orden. */
  avisos: Falla[];
};

export type Falla = "sin_respuesta" | "portal" | "corte" | "corte_sin_respuesta" | "no_llego";
export type Linea = { texto: string; nivel: "espera" | "ok" | "falla" };

export const SIN_RESPUESTA_MS = 3 * 60_000;       // la Mac lee la orden cada 5 s: 3 min sin contestar es falla
export const CORTE_SIN_RESPUESTA_MS = 10 * 60_000; // Claude tiene 4 min para contestar; 10 sin nada es falla
export const CORTE_LLEGA_MS = 2 * 3_600_000;       // el corte sale en minutos una vez que él inicia sesión
export const VIGILAR_MS = 6 * 3_600_000;           // una orden más vieja ya no se vigila
const MAX_DETALLE = 200;

export function resultadoNuevo(pedido: string, corte: boolean): ResultadoPortal {
  return {
    pedido, corte_pedido: corte, portal: null, portal_detalle: null, portal_en: null,
    corte: null, corte_detalle: null, corte_en: null, avisos: [],
  };
}

/** Lee el JSON guardado; uno roto o de otra forma cuenta como ninguno. */
export function leerResultado(valor: string | null | undefined): ResultadoPortal | null {
  if (!valor) return null;
  try {
    const r = JSON.parse(valor) as Partial<ResultadoPortal>;
    if (!r || typeof r.pedido !== "string") return null;
    return { ...resultadoNuevo(r.pedido, r.corte_pedido === true), ...r, avisos: Array.isArray(r.avisos) ? r.avisos : [] };
  } catch {
    return null;
  }
}

const detalle = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v.trim().replace(/\s+/g, " ").slice(0, MAX_DETALLE) : null;

/**
 * Lo que contestó la Mac, sobre lo guardado. Solo cuenta si es de la misma orden. Devuelve el resultado nuevo,
 * o un texto con el error (código desconocido, cuerpo raro).
 */
export function aplicarRespuesta(r: ResultadoPortal, cuerpo: unknown, ahora: string): ResultadoPortal | string {
  if (!cuerpo || typeof cuerpo !== "object") return "cuerpo inválido";
  const c = cuerpo as Record<string, unknown>;
  if (typeof c.pedido !== "string") return "falta pedido";
  const nuevo = { ...r };
  if (c.portal !== undefined) {
    if (!CODIGOS_PORTAL.includes(c.portal as CodigoPortal)) return "portal desconocido";
    nuevo.portal = c.portal as CodigoPortal;
    nuevo.portal_detalle = detalle(c.portal_detalle);
    nuevo.portal_en = ahora;
  }
  if (c.corte !== undefined) {
    if (!CODIGOS_CORTE.includes(c.corte as CodigoCorte)) return "corte desconocido";
    // Lo que la tarea contestó no lo tapa un "pedido" que llegue tarde.
    if (!(c.corte === "pedido" && nuevo.corte && nuevo.corte !== "pedido")) {
      nuevo.corte = c.corte as CodigoCorte;
      nuevo.corte_detalle = detalle(c.corte_detalle);
      nuevo.corte_en = ahora;
    }
  }
  if (c.portal === undefined && c.corte === undefined) return "sin portal ni corte";
  return nuevo;
}

/** ¿Se espera que llegue un corte de CHASEP interno por esta orden? */
export const esperaCorte = (r: ResultadoPortal) =>
  r.corte_pedido && (r.corte === "arrancada" || r.corte === "ya_corre" || r.corte === "reciente");

/** Las fallas de la orden ahora. `llego`: si ya llegó un CHASEP interno después de la orden (null: no se sabe). */
export function fallas(r: ResultadoPortal, ahoraMs: number, llego: boolean | null): Falla[] {
  const edad = ahoraMs - Date.parse(r.pedido);
  const f: Falla[] = [];
  if (r.portal === null) {
    if (edad >= SIN_RESPUESTA_MS) f.push("sin_respuesta");
    return f;
  }
  if (r.portal === "error" || r.portal === "vencida") f.push("portal");
  if (!r.corte_pedido || r.portal === "vencida") return f;
  if (r.corte === "error") f.push("corte");
  if ((r.corte === null || r.corte === "pedido") && edad >= CORTE_SIN_RESPUESTA_MS) f.push("corte_sin_respuesta");
  if (esperaCorte(r) && llego === false && edad >= CORTE_LLEGA_MS) f.push("no_llego");
  return f;
}

const conDetalle = (texto: string, d: string | null) => (d ? `${texto}: ${d}` : texto);

/** Lo que la app muestra de la orden, renglón por renglón (el push usa el texto de las fallas). */
export function lineas(r: ResultadoPortal, ahoraMs: number, llego: boolean | null): Linea[] {
  const f = fallas(r, ahoraMs, llego);
  const out: Linea[] = [];
  if (r.portal === null) {
    out.push(f.includes("sin_respuesta")
      ? { texto: "La Mac mini no contestó: ¿está apagada o sin internet?", nivel: "falla" }
      : { texto: "Esperando a la Mac mini…", nivel: "espera" });
    return out;
  }
  if (r.portal === "al_frente") out.push({ texto: "Chrome quedó al frente en el portal", nivel: "ok" });
  else if (r.portal === "nueva") out.push({ texto: conDetalle("Se abrió una pestaña nueva del portal", r.portal_detalle), nivel: "ok" });
  else if (r.portal === "vencida") {
    out.push({ texto: "La orden le llegó tarde a la Mac mini (más de 2 min): no abrió nada. Tócalo otra vez.", nivel: "falla" });
    return out;
  } else out.push({ texto: conDetalle("La Mac mini no pudo abrir Chrome", r.portal_detalle), nivel: "falla" });
  if (!r.corte_pedido) return out;
  if (f.includes("corte_sin_respuesta")) out.push({ texto: "La tarea del corte no contestó", nivel: "falla" });
  else if (r.corte === null || r.corte === "pedido") out.push({ texto: "Pidiendo el corte a la tarea…", nivel: "espera" });
  else if (r.corte === "error") out.push({ texto: conDetalle("No se pudo pedir el corte", r.corte_detalle), nivel: "falla" });
  else if (r.corte === "arrancada") out.push({ texto: "Corte arrancado: sale en cuanto inicies sesión", nivel: "ok" });
  else if (r.corte === "ya_corre") out.push({ texto: "La tarea del corte ya estaba corriendo", nivel: "ok" });
  else out.push({ texto: "El corte ya se había pedido hace menos de 10 min", nivel: "ok" });
  if (esperaCorte(r)) {
    if (llego) out.push({ texto: "El corte de CHASEP interno ya llegó", nivel: "ok" });
    else if (f.includes("no_llego")) out.push({ texto: "El corte de CHASEP interno no ha llegado 2 h después de pedirlo", nivel: "falla" });
  }
  return out;
}

/** El texto del push de una falla: el mismo renglón que ve la app. */
export function textoFalla(falla: Falla, r: ResultadoPortal, ahoraMs: number): string {
  const l = lineas(r, ahoraMs, falla === "no_llego" ? false : null).filter((x) => x.nivel === "falla");
  const cual: Record<Falla, (t: string) => boolean> = {
    sin_respuesta: (t) => t.startsWith("La Mac mini no contestó"),
    portal: (t) => t.startsWith("La orden le llegó tarde") || t.startsWith("La Mac mini no pudo"),
    corte: (t) => t.startsWith("No se pudo pedir"),
    corte_sin_respuesta: (t) => t.startsWith("La tarea del corte"),
    no_llego: (t) => t.startsWith("El corte de CHASEP interno no"),
  };
  return l.find((x) => cual[falla](x.texto))?.texto ?? "Algo falló al entrar al portal";
}

// ── D1 ──

export async function cargarResultado(db: D1Database): Promise<ResultadoPortal | null> {
  const fila = await db.prepare("SELECT valor FROM config WHERE clave = ?").bind(CLAVE_RESULTADO).first<{ valor: string }>();
  return leerResultado(fila?.valor);
}

export function guardarResultado(db: D1Database, r: ResultadoPortal, ahora: string): D1PreparedStatement {
  return db
    .prepare(
      "INSERT INTO config (clave, valor, actualizado) VALUES (?1, ?2, ?3) ON CONFLICT (clave) DO UPDATE SET valor = excluded.valor, actualizado = excluded.actualizado",
    )
    .bind(CLAVE_RESULTADO, JSON.stringify(r), ahora);
}

/** ¿Llegó un reporte que cierra el portal (CHASEP interno) después de la orden? */
export async function llegoCorte(db: D1Database, r: ResultadoPortal): Promise<boolean> {
  const marcas = CIERRAN_PORTAL.map(() => "?").join(",");
  const fila = await db
    .prepare(`SELECT 1 AS si FROM llegadas WHERE tipo IN (${marcas}) AND en > ? LIMIT 1`)
    .bind(...CIERRAN_PORTAL, r.pedido)
    .first<{ si: number }>();
  return Boolean(fila);
}

/**
 * Avisa por push las fallas nuevas de la orden. Primero las anota (si el guardado no aplica porque llegó otra
 * orden, no avisa) y luego manda: una falla que cae en silencio o que falla al enviarse no se repite.
 * Devuelve las que avisó.
 */
export async function avisarFallas(env: Cloudflare.Env, r: ResultadoPortal, ahoraMs: number, llego: boolean | null): Promise<Falla[]> {
  const nuevas = fallas(r, ahoraMs, llego).filter((f) => !r.avisos.includes(f));
  if (nuevas.length === 0) return [];
  const anotado = { ...r, avisos: [...r.avisos, ...nuevas] };
  const res = await env.DB
    .prepare("UPDATE config SET valor = ?2, actualizado = ?3 WHERE clave = ?1 AND json_extract(valor, '$.pedido') = ?4 AND valor = ?5")
    .bind(CLAVE_RESULTADO, JSON.stringify(anotado), new Date(ahoraMs).toISOString(), r.pedido, JSON.stringify(r))
    .run();
  if (!res.meta.changes) return [];
  const config = await leerConfig(env.DB);
  if (enSilencio(config.silencio, ahoraMs)) return [];
  const badge = await contarPorReenviar(env.DB);
  await enviarATodos(env, {
    titulo: "⚠️ Entrar al portal",
    cuerpo: nuevas.map((f) => textoFalla(f, r, ahoraMs)).join("\n"),
    url: "#/ajustes",
    badge,
    tag: "portal-orden",
  });
  return nuevas;
}

/**
 * Cron (el de los avisos libres, que tiene consultas de sobra): revisa la última orden. Casi siempre es una sola
 * consulta: sin orden, vieja o ya sin nada que vigilar, termina ahí.
 */
export async function vigilarPortal(env: Cloudflare.Env, ahoraMs: number): Promise<Falla[]> {
  const r = await cargarResultado(env.DB);
  if (!r || ahoraMs - Date.parse(r.pedido) > VIGILAR_MS) return [];
  const necesitaLlegada = esperaCorte(r) && !r.avisos.includes("no_llego") && ahoraMs - Date.parse(r.pedido) >= CORTE_LLEGA_MS;
  const llego = necesitaLlegada ? await llegoCorte(env.DB, r) : null;
  return avisarFallas(env, r, ahoraMs, llego);
}
