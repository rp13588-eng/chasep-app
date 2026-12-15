// Mis avisos (15-dic-2026): textos y validaciones puras de la pantalla #/mis-avisos y su acceso en el Inicio.

export const CONCEPTOS = [
  { id: "budget", nombre: "Budget (% de la meta)", corto: "budget" },
  { id: "ritmo", nombre: "Budget vs ritmo (100 = al ritmo)", corto: "budget vs ritmo" },
  { id: "compras", nombre: "Compras vs año pasado", corto: "compras vs año pasado" },
  { id: "financiamiento", nombre: "Financiamiento", corto: "financiamiento" },
];
export const MAX_CIFRA = 1000;
const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

export const pct = (n) => `${Math.round(n * 10) / 10} %`;
const mayuscula = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const corto = (id) => CONCEPTOS.find((c) => c.id === id)?.corto ?? id;

/** "ALFA · budget abajo de 70 %" */
export function textoRegla(a) {
  return `${a.equipo} · ${corto(a.concepto)} ${a.condicion === "arriba" ? "arriba" : "abajo"} de ${pct(a.cifra)}`;
}

/** Fecha corta en CDMX: "10 dic". */
function diaCorto(iso) {
  const d = new Date(Date.parse(iso) - 6 * 3_600_000);
  return `${d.getUTCDate()} ${MESES[d.getUTCMonth()]}`;
}

/** Lo último que vio: "Corte X10: 64 %", "Sin dato" o la nota; más " · avisado 10 dic". */
export function textoActual(a) {
  if (a.nota) return a.nota;
  const l = a.actual ?? {};
  let t = !l.etiqueta ? "Sin dato" : l.valor === null || l.valor === undefined ? `${mayuscula(l.etiqueta)}: sin dato` : `${mayuscula(l.etiqueta)}: ${pct(l.valor)}`;
  if (a.ultimo_aviso) t += ` · avisado ${diaCorto(a.ultimo_aviso)}`;
  return t;
}

/** "70", "70 %", "70,5", "-5" → número; lo demás (o fuera de ±1000) → null. */
export function validarCifra(texto) {
  const s = String(texto ?? "").replace(/%/g, "").replace(",", ".").trim();
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Math.abs(n) <= MAX_CIFRA ? n : null;
}

/** Nota del acceso rápido: cuántos activos; en azul si alguno avisó en las últimas 24 h. */
export function notaAcceso(avisos, ahoraMs = Date.now()) {
  const activos = avisos.filter((a) => a.activo).length;
  const aviso = avisos.some((a) => a.ultimo_aviso && ahoraMs - Date.parse(a.ultimo_aviso) < 86_400_000);
  return { nota: activos ? `${activos} ${activos === 1 ? "activo" : "activos"}` : avisos.length ? "Todos en pausa" : "Ninguno aún", aviso };
}
