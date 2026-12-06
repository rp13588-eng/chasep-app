export const enLocal = globalThis.location?.hostname === "localhost";

export const API_PRODUCCION = "https://chasep-reportes.chasep13588.workers.dev";
export const API_LOCAL = "http://localhost:8787";
export const API = enLocal ? API_LOCAL : API_PRODUCCION;
export const ZONA = "America/Mexico_City";
export const CLAVE_SESION = "chasep.sesion";
// El rpId de la passkey es el host de la página (chasep-app.pages.dev en producción, localhost en la vista previa).
export const RP_ID = globalThis.location?.hostname ?? "";
export const BLOQUEO_MS = 5 * 60 * 1000;
