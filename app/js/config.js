export const enLocal = globalThis.location?.hostname === "localhost";

export const API_PRODUCCION = "https://chasep-reportes.chasep13588.workers.dev";
export const API_LOCAL = "http://localhost:8787";
export const API = enLocal ? API_LOCAL : API_PRODUCCION;
export const ZONA = "America/Mexico_City";
export const CLAVE_SESION = "chasep.sesion";
export const CLAVE_OCULTA = "chasep.oculta-desde";
export const CLAVE_VISIBLE = "chasep.visible-en";
export const CLAVE_SOLO_LECTURA = "chasep.solo-lectura";
export const CLAVE_YA_ENTRO = "chasep.ya-entro";
// El rpId de la passkey es el host de la página (chasep-app.pages.dev en producción, localhost en la vista previa).
export const RP_ID = globalThis.location?.hostname ?? "";
export const BLOQUEO_MS = 15 * 60 * 1000;
