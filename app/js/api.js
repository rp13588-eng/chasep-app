import { API } from "./config.js";
import { obtener, cerrar } from "./sesion.js";

export class SinConexion extends Error {
  constructor() { super("Sin conexión"); this.name = "SinConexion"; }
}

export class ErrorApi extends Error {
  constructor(estado, cuerpo) {
    super(cuerpo?.error ?? `Error ${estado}`);
    this.name = "ErrorApi";
    this.estado = estado;
    this.cuerpo = cuerpo;
  }
}

export async function pedir(ruta, { metodo = "GET", cuerpo, sinBloqueo = false } = {}) {
  const headers = {};
  const s = obtener();
  if (s) headers.Authorization = `Bearer ${s.token}`;
  const op = { method: metodo, headers };
  if (cuerpo !== undefined) {
    headers["Content-Type"] = "application/json";
    op.body = JSON.stringify(cuerpo);
  }
  let r;
  try {
    r = await fetch(API + ruta, op);
  } catch {
    throw new SinConexion();
  }
  const datos = await r.json().catch(() => null);
  // `sinBloqueo`: un 401 de /auth/* es "passkey no verificada", no una sesión vencida.
  if (r.status === 401 && !sinBloqueo) {
    // Solo se cierra la sesión: la copia sin conexión del service worker se conserva.
    cerrar();
    globalThis.dispatchEvent(new Event("chasep:bloquear"));
  }
  if (!r.ok) throw new ErrorApi(r.status, datos);
  return datos;
}
