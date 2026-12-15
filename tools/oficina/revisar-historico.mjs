// CHASEP Oficina · revisa el histórico armado a mano desde los dos Sheets antes de cargarlo (lo usa cargar-sheets.mjs).
// Avisa lo que Alejandro tiene que decidir: nombres que no cuadran entre hojas, fechas de 29 de febrero que no existen
// y gastos con un concepto que no está. No cambia nada: solo lista.

const normalizar = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const bisiesto = (a) => (a % 4 === 0 && a % 100 !== 0) || a % 400 === 0;
const FEB29 = /^(\d{4})-02-29$/;
const NOTA_FEB29 = /29\s*(?:de\s*)?feb\w*/i;

function revisarFecha(quien, campo, f, avisos) {
  const m = FEB29.exec(f ?? "");
  if (m && !bisiesto(+m[1])) avisos.push(`${quien}: ${campo} ${f} no existe (${m[1]} no es bisiesto).`);
}

/** Lista de avisos en texto; vacía si todo cuadra. */
export function revisarHistorico(h) {
  const avisos = [];
  const personas = (h.personas ?? []).map((p) => p.nombre);
  const exactas = new Set(personas);
  const hojas = Object.entries(h.nombres_por_hoja ?? {});
  const hojaDe = (nombre) => hojas.find(([, ns]) => ns.includes(nombre))?.[0] ?? "personas";
  for (const [hoja, nombres] of hojas) {
    for (const n of nombres) {
      if (exactas.has(n)) continue;
      const parecido = personas.find((p) => normalizar(p) === normalizar(n));
      avisos.push(parecido
        ? `“${n}” (${hoja}) se parece a “${parecido}” (${hojaDe(parecido)}): ¿es la misma persona?`
        : `“${n}” sale en ${hoja} pero no en personas.`);
    }
  }
  for (const p of h.personas ?? []) {
    revisarFecha(p.nombre, "alta", p.alta, avisos);
    revisarFecha(p.nombre, "baja", p.baja, avisos);
    for (const s of p.sueldos ?? []) revisarFecha(p.nombre, "sueldo desde", s.desde, avisos);
  }
  for (const k of h.conceptos ?? []) {
    revisarFecha(k.nombre, "alta", k.alta, avisos);
    revisarFecha(k.nombre, "baja", k.baja, avisos);
  }
  const conceptos = new Set((h.conceptos ?? []).map((k) => k.nombre));
  for (const q of h.quincenas ?? []) {
    for (const g of q.gastos ?? []) {
      if (!conceptos.has(g.concepto)) avisos.push(`${q.id}: el gasto “${g.concepto}” no está en conceptos.`);
      const m = NOTA_FEB29.exec(g.nota ?? "");
      if (m) avisos.push(`${q.id} · ${g.concepto}: la nota dice “${m[0]}”; revisa la fecha.`);
    }
  }
  return avisos;
}

const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

/** Una línea para la pantalla, sin montos ni nombres. */
export function resumenHistorico(h) {
  const ids = (h.quincenas ?? []).map((q) => q.id).sort();
  const rango = ids.length ? ` (${ids[0]} a ${ids.at(-1)})` : "";
  return `${plural((h.personas ?? []).length, "persona", "personas")}, ${plural((h.conceptos ?? []).length, "concepto", "conceptos")}, ${plural(ids.length, "quincena", "quincenas")}${rango}`;
}
