const enLocal = globalThis.location?.hostname === "localhost";

export const API_PRODUCCION = "https://chasep-reportes.chasep13588.workers.dev";
export const API_LOCAL = "http://localhost:8787";
export const API = enLocal ? API_LOCAL : API_PRODUCCION;
export const ZONA = "America/Mexico_City";
export const CLAVE_SESION = "chasep.sesion";
