// Reportes privados (14-dic-2026): solo para Alejandro, nunca para los equipos. Hoy, "Mis bonos y fondo NL" (`bonos`).
// - Ingesta: sin destinos aunque el meta traiga alguno (sin Reenviar).
// - Pregúntale a Claude: no los lee ni los entrega.
// - La app (`TIPOS_PRIVADOS` en app/js/logica.js) no ofrece compartir ni guardar sus archivos.
export const TIPOS_PRIVADOS: readonly string[] = ["bonos"];
export const esPrivado = (tipo: string | null | undefined) => !!tipo && TIPOS_PRIVADOS.includes(tipo);
/** Para SQL: `c.tipo NOT IN (SELECT value FROM json_each(?))` con este valor. */
export const PRIVADOS_JSON = JSON.stringify(TIPOS_PRIVADOS);
