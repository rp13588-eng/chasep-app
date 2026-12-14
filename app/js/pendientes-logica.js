// Pendientes del día (13-dic-2026): lógica sin DOM, probada en tests/app/pendientes-logica.test.mjs.
// Las fechas son días "AAAA-MM-DD" de CDMX: el día de hoy lo pasa la pantalla (diaHoy), nunca el día UTC.
import { ZONA } from "./config.js";

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const MS_DIA = 86_400_000;
const DIAS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/** "2026-12-15" real (no 2026-02-30). */
export function fechaValida(s) {
  if (typeof s !== "string" || !FECHA.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

const fmtDia = new Intl.DateTimeFormat("en-CA", { timeZone: ZONA, year: "numeric", month: "2-digit", day: "2-digit" });

/** El día de hoy en CDMX ("AAAA-MM-DD"). */
export const diaHoy = (ahora = new Date()) => fmtDia.format(ahora);

/** "WhatsApp", "Gmail", "iCloud" o "" (los que anotó él). */
export function etiquetaOrigen(p) {
  if (p?.origen === "whatsapp") return "WhatsApp";
  if (p?.origen === "correo") return p.cuenta === "icloud" ? "iCloud" : "Gmail";
  return "";
}

/** Lo que dice la fila del inicio: "3 abiertos · 1 vence hoy · 2 vencidos" o "Nada pendiente". */
export function textoFila(abiertos, hoy, vencidos = 0) {
  if (!abiertos) return "Nada pendiente";
  const partes = [`${abiertos} ${abiertos === 1 ? "abierto" : "abiertos"}`];
  if (hoy) partes.push(`${hoy} ${hoy === 1 ? "vence" : "vencen"} hoy`);
  if (vencidos) partes.push(`${vencidos} ${vencidos === 1 ? "vencido" : "vencidos"}`);
  return partes.join(" · ");
}

/** De `GET /pendientes`: cuántos abiertos, cuántos vencen hoy y cuántos ya vencieron. Null sin respuesta. */
export function cuentasFila(r) {
  if (!r) return null;
  const lista = Array.isArray(r.abiertos) ? r.abiertos : [];
  return {
    abiertos: lista.length,
    hoy: lista.filter((p) => p.vence === "hoy").length,
    vencidos: lista.filter((p) => p.vence === "vencido").length,
  };
}

/** "mar 15" si está a menos de una semana; si no, "15 dic". */
function dia(fecha, diferencia) {
  const d = new Date(`${fecha}T12:00:00Z`);
  return Math.abs(diferencia) < 7 ? `${DIAS[d.getUTCDay()]} ${d.getUTCDate()}` : `${d.getUTCDate()} ${MESES[d.getUTCMonth()]}`;
}

/** "Venció ayer", "Vence hoy", "Vence mañana", "Vence el mar 15" o "" (sin fecha). */
export function textoVence(p, hoy) {
  const f = p?.fecha_limite;
  if (!fechaValida(f) || !fechaValida(hoy)) return "";
  const dif = Math.round((Date.parse(`${f}T00:00:00Z`) - Date.parse(`${hoy}T00:00:00Z`)) / MS_DIA);
  if (dif === 0) return "Vence hoy";
  if (dif === -1) return "Venció ayer";
  if (dif === 1) return "Vence mañana";
  return dif < 0 ? `Venció el ${dia(f, dif)}` : `Vence el ${dia(f, dif)}`;
}

/** Lo que aparece al deslizar a la izquierda: los de correo no se borran (el correo no se toca), solo salen de la lista. */
/** Los de correo no llevan círculo: solo "Ya no" (deslizar) y tocar para abrirlos. */
export const llevaCirculo = (p) => p?.origen !== "correo";

export const textoDeslizar = (p) => (p?.origen === "correo" ? "Ya no" : "Borrar");

/**
 * Cola de "quitar" con Deshacer: `quitar(id)` programa `enviar(id)` a los `esperarMs`; `deshacer(id)` lo cancela
 * (true si alcanzó); `vaciar()` manda ya todo lo pendiente, una sola vez cada uno. Cada id lleva su propio reloj.
 */
export function colaQuitar({ esperarMs = 5000, enviar, reloj = { setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (t) => clearTimeout(t) } }) {
  const pendientes = new Map(); // id -> temporizador
  return {
    quitar(id) {
      if (pendientes.has(id)) return;
      pendientes.set(id, reloj.setTimeout(() => {
        pendientes.delete(id);
        enviar(id);
      }, esperarMs));
    },
    deshacer(id) {
      if (!pendientes.has(id)) return false;
      reloj.clearTimeout(pendientes.get(id));
      pendientes.delete(id);
      return true;
    },
    vaciar() {
      const ids = [...pendientes.keys()];
      for (const id of ids) reloj.clearTimeout(pendientes.get(id));
      pendientes.clear();
      for (const id of ids) enviar(id);
    },
  };
}
