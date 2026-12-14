// Pregúntale a Claude (13-dic-2026): lógica sin DOM, probada en tests/app/pregunta-logica.test.mjs.

export const MIN_PREGUNTA = 3;
export const MAX_PREGUNTA = 300;
/** Lo que tarda Claude como máximo (el Worker corta a los 25 s) más un margen. */
export const LIMITE_PREGUNTA_MS = 35000;
export const EJEMPLOS = ["¿Cómo va el budget?", "Dame el reporte de Damaro", "Damaro contra Forza en noviembre"];

/** La pregunta lista para mandar (espacios juntados), o null si es muy corta o muy larga. */
export function preguntaLista(texto) {
  const t = String(texto ?? "").replace(/\s+/g, " ").trim();
  return t.length >= MIN_PREGUNTA && t.length <= MAX_PREGUNTA ? t : null;
}

/** El texto del error para Alejandro. `sinConexion`: la red falló o se agotó la espera. */
export function textoErrorPregunta(err, sinConexion) {
  if (sinConexion) return "No hubo conexión o Claude tardó demasiado. Intenta de nuevo.";
  if (err?.estado === 503) return "Claude todavía no está configurado en la app.";
  return err?.cuerpo?.error || "Claude no contestó. Intenta en un momento.";
}
