import { API, CLAVE, DIA_ENSAYO } from "./config.js";

export class SinConexion extends Error {
  constructor() { super("Sin conexión, intenta de nuevo"); this.name = "SinConexion"; }
}
export class ErrorApi extends Error {
  constructor(estado, cuerpo) { super(cuerpo?.error ?? `Error ${estado}`); this.name = "ErrorApi"; this.estado = estado; this.cuerpo = cuerpo; }
}

/** La clave de la liga: la de la dirección (?b=) manda y se guarda; si no viene, la guardada. */
export function clave() {
  const b = new URLSearchParams(globalThis.location.search).get("b");
  if (b && /^[A-Za-z0-9_-]{20,100}$/.test(b)) {
    localStorage.setItem(CLAVE, b);
    return b;
  }
  return localStorage.getItem(CLAVE);
}

const limite = (ms) => (typeof globalThis.AbortSignal?.timeout === "function" ? AbortSignal.timeout(ms) : undefined);

export async function pedir(ruta, { metodo = "GET", cuerpo } = {}) {
  const headers = { Authorization: `Bearer ${clave() ?? ""}` };
  // En un budget de ensayo, el día que se simula (el Worker lo ignora en uno real).
  const dia = sessionStorage.getItem(DIA_ENSAYO);
  if (dia) headers["X-Dia-Ensayo"] = dia;
  const op = { method: metodo, headers, signal: limite(15000) };
  if (cuerpo !== undefined) {
    headers["Content-Type"] = "application/json";
    op.body = JSON.stringify(cuerpo);
  }
  let r, datos;
  try {
    r = await fetch(API + ruta, op);
    datos = await r.json().catch(() => null);
  } catch {
    throw new SinConexion();
  }
  if (!r.ok) throw new ErrorApi(r.status, datos);
  return datos;
}
