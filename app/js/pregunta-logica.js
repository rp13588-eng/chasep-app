// Pregúntale a Claude (13-dic-2026): lógica sin DOM, probada en tests/app/pregunta-logica.test.mjs.

export const MIN_PREGUNTA = 3;
export const MAX_PREGUNTA = 300;
/** Lo que tarda Claude como máximo (el Worker corta a los 90 s con sus herramientas) más un margen. */
export const LIMITE_PREGUNTA_MS = 100000;
/** Vueltas de la plática que se mandan como `antes` (19-dic-2026). */
export const MAX_ANTES = 3;
export const EJEMPLOS = ["¿Cómo va el budget?", "Dame el reporte de Damaro", "Damaro contra Forza en noviembre"];

/** La pregunta lista para mandar (espacios juntados), o null si es muy corta o muy larga. */
export function preguntaLista(texto) {
  const t = String(texto ?? "").replace(/\s+/g, " ").trim();
  return t.length >= MIN_PREGUNTA && t.length <= MAX_PREGUNTA ? t : null;
}

/** El texto del error para Alejandro. `sinConexion`: la red falló o se agotó la espera. */
export function textoErrorPregunta(err, sinConexion) {
  if (sinConexion) return "No hubo conexión o Claude tardó demasiado. Intenta de nuevo.";
  if (err?.estado === 429) return err?.cuerpo?.error || "Llegaste al tope de preguntas de hoy. Mañana sigue.";
  if (err?.estado === 503) return "Claude todavía no está configurado en la app.";
  return err?.cuerpo?.error || "Claude no contestó. Intenta en un momento.";
}

/** La plática con una vuelta más: pregunta y respuesta, solo las últimas MAX_ANTES. No cambia la original. */
export function sumarVuelta(platica, pregunta, respuesta) {
  return [...(platica ?? []), { pregunta, respuesta }].slice(-MAX_ANTES);
}

/** El cuerpo de POST /pregunta: `antes` solo si ya hay plática. */
export function cuerpoPregunta(texto, platica) {
  return platica?.length ? { texto, antes: platica } : { texto };
}

const dinero = (n) => `~US$${Number(n).toFixed(2)}`;

/** Ajustes › Pregúntale: "Hoy: 3 preguntas · ~US$0.62 · Mes: 41 · ~US$8.10". Sin datos, "". */
export function textoUso(uso) {
  const { hoy, mes } = uso ?? {};
  if (!hoy || !mes) return "";
  return `Hoy: ${hoy.preguntas} ${hoy.preguntas === 1 ? "pregunta" : "preguntas"} · ${dinero(hoy.costo)} · Mes: ${mes.preguntas} · ${dinero(mes.costo)}`;
}

/** Las tablas de la respuesta (hasta 3), con lo mínimo que el dibujo necesita. */
export function tablasDe(d) {
  return (Array.isArray(d?.tablas) ? d.tablas : [])
    .filter((t) => t && Array.isArray(t.columnas) && Array.isArray(t.filas))
    .slice(0, 3)
    .map((t) => ({ ...t, titulo: t.titulo ?? "", faltan: Array.isArray(t.faltan) ? t.faltan : [] }));
}

/** "Fuente: Budget · corte 14 dic" bajo cada tabla; sin fuente ni corte, "". */
export function lineaFuente(t) {
  const f = typeof t?.fuente === "string" ? t.fuente.trim() : "";
  const c = typeof t?.corte === "string" ? t.corte.trim() : "";
  if (f && c) return `Fuente: ${f} · corte ${c}`;
  if (f) return `Fuente: ${f}`;
  return c ? `Corte ${c}` : "";
}
