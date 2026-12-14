// Resumen de las 6:00 (13-dic-2026): lógica sin DOM, probada en tests/app/resumen-logica.test.mjs.
import { ZONA } from "./config.js";

/** El rótulo de cada línea de Ventas (lo que pidió Alejandro: Budget, el mes, HyCite y el subterritorio más atrás). */
export const TEMAS_VENTAS = { budget: "Budget", mes: "En el mes", hycite: "HyCite", atrasado: "Más atrás" };

/** Qué decir cuando la agenda no está. Null si está bien. */
export function textoAgenda(estado) {
  if (estado === "ok") return null;
  if (estado === "sin_conexion") return "Gmail no está conectado. Conéctalo en la pestaña Correo y aquí saldrá tu agenda.";
  if (estado === "sin_permiso") return "Falta un paso: en Ajustes › Correo toca «Conectar de nuevo» y acepta que la app vea tu calendario.";
  if (estado === "no_activada") return "Falta un paso: activar Google Calendar en Google Cloud (la guía está en Ajustes › Correo).";
  return "No se pudo leer la agenda esta mañana.";
}

const fmtHora = new Intl.DateTimeFormat("es-MX", { timeZone: ZONA, hour: "numeric", minute: "2-digit", hourCycle: "h23" });

const hora = (iso) => fmtHora.format(new Date(iso)).replace(/^0(\d)/, "$1");

/** "9:00 – 10:30", "19:00" (sin fin) o "Todo el día". */
export function horaEvento(e) {
  if (!e || e.todo_el_dia || !e.inicio) return "Todo el día";
  return e.fin ? `${hora(e.inicio)} – ${hora(e.fin)}` : hora(e.inicio);
}

const fmtLarga = new Intl.DateTimeFormat("es-MX", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" });

/** "2026-12-15" → "Martes 15 de diciembre". */
export function fechaResumen(fecha) {
  const d = new Date(`${fecha}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return "";
  const t = fmtLarga.format(d).replace(",", "");
  return t.charAt(0).toUpperCase() + t.slice(1);
}

const fmtDia = new Intl.DateTimeFormat("en-CA", { timeZone: ZONA, year: "numeric", month: "2-digit", day: "2-digit" });

/** ¿El resumen es el de hoy (día de CDMX)? */
export const esDeHoy = (fecha, ahora = new Date()) => fecha === fmtDia.format(ahora);

/** "De la cuenta de iCloud" o "De Gmail": para la fila de cada correo. */
export const nombreCuenta = (cuenta) => (cuenta === "icloud" ? "iCloud" : "Gmail");

/** Solo rutas de la app (#/…) o el día en Google Calendar: cualquier otro https se descarta. */
const rutaPermitida = (r) => typeof r === "string" && (r.startsWith("#/") || r.startsWith("https://calendar.google.com/"));

/**
 * La sección Pendientes del resumen. Null si el resumen no la trae (los de antes del 13-dic) o viene mal. Una línea sin
 * texto no sale; sin ruta abre la lista. `mas`: los abiertos que no caben en las líneas.
 */
export function pendientesDe(contenido) {
  const p = contenido?.pendientes;
  if (!p || !Number.isFinite(p.abiertos) || !Array.isArray(p.lineas)) return null;
  const lineas = p.lineas
    .filter((l) => typeof l?.texto === "string" && l.texto)
    .map((l) => ({ texto: l.texto, ruta: rutaPermitida(l.ruta) ? l.ruta : "#/pendientes" }));
  return { abiertos: p.abiertos, lineas, mas: Math.max(0, p.abiertos - lineas.length) };
}

/** Atributos del enlace de una línea del resumen: un https abre en otra pestaña (Google Calendar); un #/ navega dentro de la app. */
export function atributosRuta(ruta) {
  return ruta.startsWith("https://") ? { href: ruta, target: "_blank", rel: "noopener" } : { href: ruta };
}
