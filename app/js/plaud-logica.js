// Acciones Plaud (14-dic-2026, migración 0020): lógica pura de la sección "Lo que te pidieron" del detalle.
// Cada acción viene del meta de la tarea "Acciones Plaud": qué le pidieron a Alejandro, quién, para cuándo, y su
// entregable ya preparado ("listo") o qué falta para prepararlo ("falta"). La app no envía nada.

const DIA = /^\d{4}-\d{2}-\d{2}$/;
const DIAS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/** "2026-12-18" → "vie 18 dic"; un texto libre ("esta semana") se queda igual; sin nada, null. */
export function textoPara(para) {
  if (!para) return null;
  if (!DIA.test(para)) return para;
  const [a, m, d] = para.split("-").map(Number);
  const f = new Date(Date.UTC(a, m - 1, d));
  if (f.getUTCMonth() !== m - 1) return para;
  return `${DIAS[f.getUTCDay()]} ${d} ${MESES[m - 1]}`;
}

/** La fecha límite para Pendientes (AAAA-MM-DD), solo si `para` es una fecha. */
export const fechaLimite = (para) => (para && DIA.test(para) ? para : null);

/** Las acciones de la tarjeta, con sus entregables resueltos contra los archivos (los que no están se omiten). */
export function accionesDe(card) {
  const archivos = new Map((card?.lista_archivos ?? []).map((a) => [a.nombre, a]));
  return (card?.acciones ?? []).map((a, i) => ({
    clave: i,
    texto: a.texto,
    detalle: [a.pidio ? `Pidió: ${a.pidio}` : null, textoPara(a.para) ? `Para: ${textoPara(a.para)}` : null].filter(Boolean).join(" · "),
    listo: a.estado === "listo",
    falta: a.estado === "falta" ? (a.falta || "No se pudo preparar solo") : null,
    archivos: (a.entregables ?? []).map((n) => archivos.get(n)).filter(Boolean),
    borrador: a.borrador || null,
    fecha: fechaLimite(a.para),
    prevista: a.origen === "prevista",
    porQue: a.por_que || null,
    hecho: a.hecho === true,
  }));
}

/** Las previstas (Claude se adelantó; listas para lanzar) y los pedidos, cada grupo en su orden. */
export function separarAcciones(acciones) {
  return { previstas: acciones.filter((a) => a.prevista), pedidos: acciones.filter((a) => !a.prevista) };
}

/** "2 listas para lanzar". */
export function resumenPrevistas(previstas) {
  const n = previstas.length;
  return n ? `${n} ${n === 1 ? "lista" : "listas"} para lanzar` : "";
}

/** "3 acciones · 2 listas para revisar · 1 falta". */
export function resumenAcciones(acciones) {
  const n = acciones.length;
  if (!n) return "";
  const hechas = acciones.filter((a) => a.hecho).length;
  if (hechas === n) return `${n} ${n === 1 ? "acción hecha" : "acciones hechas"}`;
  if (hechas) return `${hechas} de ${n} hechas`;
  const listas = acciones.filter((a) => a.listo).length;
  const faltan = n - listas;
  return [`${n} ${n === 1 ? "acción" : "acciones"}`, listas ? `${listas} ${listas === 1 ? "lista" : "listas"} para revisar` : null,
    faltan ? `${faltan} ${faltan === 1 ? "falta" : "faltan"}` : null].filter(Boolean).join(" · ");
}
