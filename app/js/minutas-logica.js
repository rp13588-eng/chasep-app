// Pantallas Plaud y Mis bonos (14-dic-2026): lógica sin DOM, probada en tests/app/minutas-logica.test.mjs.
import { diaCDMX } from "./logica.js";

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** La línea de acciones de una minuta: lo que hay para verificar. */
export function textoAcciones(m) {
  if (!m) return "";
  if (m.vieja) return "Minuta sin acciones revisadas";
  const a = m.acciones;
  if (!a || a.total === 0) return m.kpi || "Sin pendientes para ti";
  const partes = [`${a.total} ${a.total === 1 ? "acción" : "acciones"}`];
  if (a.listas) partes.push(`${a.listas} ${a.listas === 1 ? "lista" : "listas"}`);
  if (a.faltan) partes.push(`${a.faltan} por resolver`);
  return partes.join(" · ");
}

/** Hay algo que revisar (acciones listas o por resolver): la fila va en azul. */
export const pideRevision = (m) => Boolean(m && !m.vieja && m.acciones && m.acciones.total > 0);

/** Nota del pie de Plaud: cuántas hay cuando son menos de 10. */
export function notaMinutas(n, max = 10) {
  if (n >= max) return "";
  if (n === 0) return "Todavía no llega ninguna minuta. Cada grabación nueva de Plaud deja la suya aquí.";
  return `Hay ${n} ${n === 1 ? "minuta" : "minutas"} en la app. Las grabaciones anteriores llegan cuando la tarea procese tus últimas ${max}.`;
}

/** "Actualizado al 21 de diciembre" (día de CDMX de la fecha del corte). */
export function textoActualizado(iso) {
  const ms = Date.parse(iso ?? "");
  if (Number.isNaN(ms)) return "";
  const [, m, d] = diaCDMX(new Date(ms)).split("-").map(Number);
  return `Actualizado al ${d} de ${MESES[m - 1]}`;
}
