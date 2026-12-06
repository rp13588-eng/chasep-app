// La sesión vive en sessionStorage: la app se bloquea con Face ID / Touch ID en cada apertura
// y otra pestaña del mismo origen (chasep-app.pages.dev) no la ve.
import { CLAVE_SESION } from "./config.js";

export function obtener() {
  try {
    const s = JSON.parse(globalThis.sessionStorage.getItem(CLAVE_SESION));
    if (s && typeof s.token === "string" && s.token) return s;
  } catch { /* JSON dañado o sin almacenamiento */ }
  return null;
}

export function guardar(s) {
  globalThis.sessionStorage.setItem(CLAVE_SESION, JSON.stringify({ token: s.token, expira: s.expira }));
}

export function cerrar() {
  try { globalThis.sessionStorage.removeItem(CLAVE_SESION); } catch { /* sin almacenamiento */ }
}
