export const enLocal = globalThis.location?.hostname === "localhost";
export const API = enLocal ? "http://localhost:8787" : "https://chasep-reportes.chasep13588.workers.dev";
// El equipo (id y secreto) se queda en el equipo; la sesión (12 h) solo mientras la app está abierta.
export const CLAVE_EQUIPO = "oficina.equipo";
export const CLAVE_SESION = "oficina.sesion";
// La sucursal que está viendo (si su equipo lleva más de una).
export const CLAVE_SUCURSAL = "oficina.sucursal";
