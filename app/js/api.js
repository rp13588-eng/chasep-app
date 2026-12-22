import { API } from "./config.js";
import { obtener, cerrar } from "./sesion.js";
import { anotarToquePortal } from "./portal-logica.js";
import { llaveBonos, olvidarLlave } from "./bonos-llave.js";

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

// Con mala señal, iOS espera cerca de 1 min antes de fallar: a los 10 s más vale la copia o "sin conexión".
// La red primero del service worker se rinde antes (sw.js), para que la página reciba su copia.
const LIMITE_MS = 10000;
const limite = (ms, senal) => {
  const t = typeof globalThis.AbortSignal?.timeout === "function" ? AbortSignal.timeout(ms) : undefined;
  if (!senal) return t;
  return t && typeof AbortSignal.any === "function" ? AbortSignal.any([t, senal]) : senal;
};

/** `limiteMs`: para lo que tarda más de 10 s a propósito (Pregúntale a Claude). `keepalive`: que la petición sobreviva al cierre de la página. `senal`: un AbortSignal para cancelar (el "Cancelar" de Pregúntale). */
export async function pedir(ruta, { metodo = "GET", cuerpo, sinBloqueo = false, limiteMs = LIMITE_MS, keepalive = false, senal } = {}) {
  const headers = {};
  const s = obtener();
  if (s) headers.Authorization = `Bearer ${s.token}`;
  const llave = llaveBonos(); // Mis bonos abierto con su contraseña (bonos-pin.js)
  if (llave) headers["X-Bonos-Llave"] = llave;
  const op = { method: metodo, headers, signal: limite(limiteMs, senal) };
  if (keepalive) op.keepalive = true; // sigue aunque la página se cierre (pagehide)
  if (cuerpo !== undefined) {
    headers["Content-Type"] = "application/json";
    op.body = JSON.stringify(cuerpo);
  }
  let r;
  let datos;
  try {
    r = await fetch(API + ruta, op);
    // Un cuerpo que no es JSON (204, texto) da null; uno que se corta (el límite o la red) es falta de conexión.
    datos = await r.json().catch((err) => {
      if (err instanceof SyntaxError) return null;
      throw err;
    });
  } catch {
    throw new SinConexion();
  }
  // `sinBloqueo`: un 401 de /auth/* es "passkey no verificada", no una sesión vencida.
  if (r.status === 401 && !sinBloqueo) {
    // Solo se cierra la sesión: la copia sin conexión del service worker se conserva.
    cerrar();
    globalThis.dispatchEvent(new Event("chasep:bloquear"));
  }
  // El Worker ya no acepta la llave de Mis bonos (venció o se cerró): se olvida y la pantalla pide la contraseña.
  if (r.status === 423 && datos?.error === "bonos_pin") olvidarLlave();
  if (!r.ok) throw new ErrorApi(r.status, datos);
  return datos;
}

/**
 * "Entrar al portal": le pide a la Mac mini poner Chrome al frente en el portal Hycite (el watcher lee la orden
 * en segundos) y, con `corte` (lo normal), arrancar además la tarea CHASEP interno si no está corriendo, para que
 * el corte salga en cuanto Alejandro inicie sesión. No se espera ni se avisa si falla: el botón abre Jump Desktop
 * de todos modos, y `keepalive` deja salir la petición aunque la app se vaya al fondo en ese instante. La orden
 * lleva solo ese sí o no. Al volver a la app, `portal-estado.js` dice qué contestó la Mac (19-dic-2026).
 */
export function pedirPortal({ corte = true } = {}) {
  const s = obtener();
  if (!s) return;
  anotarToquePortal();
  try {
    fetch(`${API}/portal/abrir`, {
      method: "POST", keepalive: true,
      headers: { Authorization: `Bearer ${s.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ corte: corte === true }),
    }).catch(() => {});
  } catch { /* un navegador sin keepalive o sin red: el botón sigue su camino */ }
}
