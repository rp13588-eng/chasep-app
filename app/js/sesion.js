// La sesión vive en localStorage (misma clave y mismo origen, chasep-app.pages.dev, para todas las pestañas).
// Equipo recordado (7-dic-2026): mientras exista, la app entra directo, sin Face ID / Touch ID y sin plazo; se cierra
// desde Ajustes › Dispositivos. Junto a ella se guardan la hora en que se ocultó la app y el latido de la ventana
// visible (`chasep.visible-en`), que ya solo cuentan para la entrada sin red (solo lectura, 15 min), y la marca de "este equipo ya entró".
import { CLAVE_SESION, CLAVE_OCULTA, CLAVE_SOLO_LECTURA, CLAVE_YA_ENTRO, CLAVE_VISIBLE, BLOQUEO_MS } from "./config.js";
import { sigueDesbloqueada } from "./logica.js";

// Esta ventana late solo si ella misma quedó desbloqueada (al volver o arrancar visible, o con Face ID / Touch ID):
// ver `latido`. Se apaga al ocultarse y al cerrar la sesión.
let late = false;

const leer = (clave) => { try { return globalThis.localStorage.getItem(clave); } catch { return null; } };
const escribir = (clave, valor) => { try { globalThis.localStorage.setItem(clave, valor); } catch { /* sin almacenamiento */ } };
const borrar = (clave) => { try { globalThis.localStorage.removeItem(clave); } catch { /* sin almacenamiento */ } };

export function obtener() {
  try {
    const s = JSON.parse(leer(CLAVE_SESION));
    if (s && typeof s.token === "string" && s.token) return s;
  } catch { /* JSON dañado */ }
  return null;
}

// Sesión nueva: el equipo queda recordado.
export function guardar(s) {
  globalThis.localStorage.setItem(CLAVE_SESION, JSON.stringify({ token: s.token, expira: s.expira }));
  borrar(CLAVE_OCULTA);
  escribir(CLAVE_VISIBLE, String(Date.now()));
  escribir(CLAVE_YA_ENTRO, "1");
  late = true;
}

/** Cierra la sesión local: sesión, hora de ocultarse y solo lectura. "Este equipo ya entró" se conserva. */
export function cerrar() {
  late = false;
  borrar(CLAVE_SESION);
  borrar(CLAVE_OCULTA);
  borrar(CLAVE_VISIBLE);
  borrar(CLAVE_SOLO_LECTURA);
}

/** Hora (ms) en que se ocultó la app; sobrevive si iOS la cierra. */
export function marcarOculta(ahora = Date.now()) {
  escribir(CLAVE_OCULTA, String(ahora));
}

/** Esta ventana se oculta: guarda la hora y deja de latir hasta que vuelva a quedar desbloqueada. */
export function alOcultarse(ahora = Date.now()) {
  late = false;
  marcarOculta(ahora);
}

export const leerOculta = () => leerHora(CLAVE_OCULTA);
const leerVisible = () => leerHora(CLAVE_VISIBLE);

function leerHora(clave) {
  const valor = leer(clave);
  const n = valor === null ? Number.NaN : Number(valor);
  return Number.isFinite(n) ? n : null;
}

/** Entró sin red con la passkey local: cuenta como equipo que ya entró. */
export function ponerSoloLectura(ahora = Date.now()) {
  escribir(CLAVE_SOLO_LECTURA, "1");
  escribir(CLAVE_VISIBLE, String(ahora));
  escribir(CLAVE_YA_ENTRO, "1");
  late = true;
}

export const enSoloLectura = () => leer(CLAVE_SOLO_LECTURA) === "1";

/**
 * Latido de la ventana visible: otra ventana que se abre o vuelve lo ve y no cierra la sesión compartida.
 * Solo si esta ventana quedó desbloqueada, está visible y el plazo de 15 min no ha vencido: un latido nunca lo revive.
 */
export function latido(ahora = Date.now()) {
  if (!late || globalThis.document?.hidden) return;
  if (estadoAlVolver(ahora) !== null) escribir(CLAVE_VISIBLE, String(ahora));
}

/** Al abrir la app o al volver a ella: "sesion" (equipo recordado), "solo-lectura" (menos de 15 min sin señal) o null. */
export function estadoAlVolver(ahora = Date.now()) {
  return sigueDesbloqueada({
    sesion: obtener(), soloLectura: enSoloLectura(), ocultoDesde: leerOculta(), visibleEn: leerVisible(), ahora, limiteMs: BLOQUEO_MS,
  });
}

/**
 * Decide al abrir en frío o al volver: si no sigue desbloqueada, borra lo guardado.
 * Esta ventana empieza a latir solo si sigue desbloqueada, está visible y `latir` (falso en #/bloqueo y #/alta).
 */
export function resolverDesbloqueo(ahora = Date.now(), { latir = true } = {}) {
  const estado = estadoAlVolver(ahora);
  if (estado === null) cerrar();
  else if (latir && !globalThis.document?.hidden) {
    late = true;
    latido(ahora);
  }
  return estado;
}

/** ¿Este equipo ya desbloqueó alguna vez? Sin eso no se pide Face ID / Touch ID sola. */
export const yaEntro = () => leer(CLAVE_YA_ENTRO) === "1";

// "Salir" lleva al bloqueo, pero ahí no debe volver a entrar solo: se avisa a la vista una sola vez.
let salidaManual = false;
export function marcarSalidaManual() { salidaManual = true; }
export function tomarSalidaManual() {
  const v = salidaManual;
  salidaManual = false;
  return v;
}
