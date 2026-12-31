// Seguir correos (30-dic-2026): lógica pura de la sección de Mis avisos y del botón "Seguir" del lector de correo.

/** sessionStorage: el botón "Seguir" deja aquí el texto y la sección de Mis avisos lo pone en su cuadro. */
export const BORRADOR = "chasep.seguir-borrador";
export const MAX_TEXTO = 200;

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
/** Fecha corta en CDMX: "29 dic". */
function diaCorto(iso) {
  const d = new Date(Date.parse(iso) - 6 * 3_600_000);
  return `${d.getUTCDate()} ${MESES[d.getUTCMonth()]}`;
}

/** El texto para seguir un correo: "<remitente>: <asunto>", hasta 200 caracteres. */
export function borradorSeguir(de, asunto) {
  const quien = (de?.nombre || de?.correo || "").trim();
  const que = (asunto ?? "").trim() || "(sin asunto)";
  return (quien ? `${quien}: ${que}` : que).slice(0, MAX_TEXTO);
}

/** "Siguiendo · vence 29 ene", "Terminó: <motivo>", "Venció" o "Apagado". */
export function textoEstado(s) {
  if (s.estado === "siguiendo") return `Siguiendo · vence ${diaCorto(s.vence)}`;
  if (s.estado === "termino") return `Terminó: ${s.motivo_fin}`;
  if (s.estado === "vencio") return "Venció";
  return "Apagado";
}

/** Un renglón del historial: "29 dic · iCloud · 🚚 Va en camino". */
export function textoHistorial(h) {
  return `${diaCorto(h.recibido)} · ${h.cuenta === "icloud" ? "iCloud" : "Gmail"} · ${h.titulo || "Novedad"}`;
}
