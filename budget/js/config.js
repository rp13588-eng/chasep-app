export const enLocal = ["localhost", "127.0.0.1"].includes(globalThis.location?.hostname);
export const API = enLocal ? "http://localhost:8787" : "https://chasep-reportes.chasep13588.workers.dev";
// La clave de la liga (?b=…) se queda en el equipo. La liga la guarda como ícono: sin "start_url" en el manifiesto, el
// ícono abre la misma dirección (con su clave), porque en iPhone el ícono no comparte lo guardado con Safari.
export const CLAVE = "budget.clave";

/** Día simulado en un budget de ensayo (se queda en este equipo hasta borrar el ensayo). */
export const DIA_ENSAYO = "budget.dia-ensayo";
