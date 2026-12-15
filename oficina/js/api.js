import { API, CLAVE_EQUIPO, CLAVE_SESION, CLAVE_SUCURSAL } from "./config.js";

export class SinConexion extends Error {
  constructor() { super("Sin conexión, intenta de nuevo"); this.name = "SinConexion"; }
}
export class ErrorApi extends Error {
  constructor(estado, cuerpo) {
    super(cuerpo?.error ?? `Error ${estado}`);
    this.name = "ErrorApi";
    this.estado = estado;
    this.cuerpo = cuerpo;
  }
}

const leer = (almacen, clave) => {
  try { return JSON.parse(almacen.getItem(clave) ?? "null"); } catch { return null; }
};
export const equipo = () => leer(localStorage, CLAVE_EQUIPO);
export const guardarEquipo = (e) => localStorage.setItem(CLAVE_EQUIPO, JSON.stringify({ equipo: e.equipo, secreto: e.secreto }));
export const olvidarEquipo = () => localStorage.removeItem(CLAVE_EQUIPO);
export const token = () => sessionStorage.getItem(CLAVE_SESION);
export const guardarToken = (t) => sessionStorage.setItem(CLAVE_SESION, t);
export const cerrarSesion = () => sessionStorage.removeItem(CLAVE_SESION);
export const sucursal = () => leer(localStorage, CLAVE_SUCURSAL);
export const guardarSucursal = (id) => localStorage.setItem(CLAVE_SUCURSAL, JSON.stringify(id));

const limite = (ms) => (typeof globalThis.AbortSignal?.timeout === "function" ? AbortSignal.timeout(ms) : undefined);

/** Llama al Worker. Sin red: SinConexion (nada se guarda para después). Un 401 con sesión la cierra y vuelve al PIN. */
export async function pedir(ruta, { metodo = "GET", cuerpo, sinSesion = false } = {}) {
  const headers = {};
  const t = token();
  if (t && !sinSesion) headers.Authorization = `Bearer ${t}`;
  const s = sucursal();
  if (Number.isInteger(s) && !sinSesion) headers["X-Sucursal"] = String(s);
  const op = { method: metodo, headers, signal: limite(10000) };
  if (cuerpo !== undefined) {
    headers["Content-Type"] = "application/json";
    op.body = JSON.stringify(cuerpo);
  }
  let r;
  let datos;
  try {
    r = await fetch(API + ruta, op);
    datos = await r.json().catch((e) => { if (e instanceof SyntaxError) return null; throw e; });
  } catch {
    throw new SinConexion();
  }
  if (r.status === 401 && t && !sinSesion) {
    cerrarSesion();
    globalThis.dispatchEvent(new Event("oficina:bloquear"));
  }
  // Una sucursal que este equipo ya no tiene: se olvida y la app vuelve a la primera.
  if (r.status === 403 && datos?.error === "sucursal" && Number.isInteger(s)) {
    localStorage.removeItem(CLAVE_SUCURSAL);
    globalThis.dispatchEvent(new Event("oficina:sucursal"));
  }
  if (!r.ok) throw new ErrorApi(r.status, datos);
  // Cambió de sucursal mientras esto venía en camino: la respuesta es de la otra y no se pinta (la promesa no se cumple).
  if (!sinSesion && sucursal() !== s) return new Promise(() => {});
  return datos;
}
