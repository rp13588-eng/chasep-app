// Mis avisos (15-dic-2026): textos y validaciones puras de la pantalla #/mis-avisos y su acceso en el Inicio.

export const CONCEPTOS = [
  { id: "budget", nombre: "Budget (% de la meta)", corto: "budget" },
  { id: "ritmo", nombre: "Budget vs ritmo (100 = al ritmo)", corto: "budget vs ritmo" },
  { id: "compras", nombre: "Compras vs año pasado", corto: "compras vs año pasado" },
  { id: "financiamiento", nombre: "Financiamiento", corto: "financiamiento" },
];
export const MAX_CIFRA = 1000;
/** Lo que acepta POST /mis-avisos/entender. */
export const MIN_TEXTO = 3;
export const MAX_TEXTO = 200;
export const mensajeLimite = "Llegaste a 50 avisos: quita uno primero.";
const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

export const pct = (n) => `${Math.round(n * 10) / 10} %`;
const mayuscula = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const corto = (id) => CONCEPTOS.find((c) => c.id === id)?.corto ?? id;

/** "ALFA · budget abajo de 70 %" */
export function textoRegla(a) {
  return `${a.equipo} · ${corto(a.concepto)} ${a.condicion === "arriba" ? "arriba" : "abajo"} de ${pct(a.cifra)}`;
}

/** Cómo se lee un aviso: la regla con su cifra, o lo que Claude entendió de uno libre. */
export const textoAviso = (a) => (a.clase === "libre" ? a.entendido : textoRegla(a));

/** Un libre hoy: "Sin novedad" o "Se cumple: <motivo>". */
export function estadoLibre(a) {
  if (!a.cumple) return "Sin novedad";
  return a.motivo ? `Se cumple: ${a.motivo}` : "Se cumple";
}

/** "Último aviso 14 dic", más lo que decía ese push si el estado de hoy ya no lo dice; null si nunca ha avisado. */
export function ultimoLibre(a) {
  if (!a.ultimo_aviso) return null;
  const yaSeLee = a.cumple && a.motivo === a.motivo_aviso;
  return `Último aviso ${diaCorto(a.ultimo_aviso)}${a.motivo_aviso && !yaSeLee ? `: ${a.motivo_aviso}` : ""}`;
}

/** Lo escrito en "¿De qué te aviso?", listo para mandar (espacios juntados), o null si es muy corto o muy largo. */
export function textoListo(texto) {
  const t = String(texto ?? "").replace(/\s+/g, " ").trim();
  return t.length >= MIN_TEXTO && t.length <= MAX_TEXTO ? t : null;
}

/** Por qué no se están vigilando los libres (`vigilancia` de GET /mis-avisos), o null si todo va bien. */
export function notaVigilancia(v) {
  if (v?.claude === false) return "Los avisos libres necesitan a Claude";
  return v?.pausado ? "Pausados hasta mañana: se llegó al tope del día" : null;
}

export const textoErrorEntender = (err) => (err?.estado === 503 ? "Claude no está disponible" : "No se pudo entender; intenta otra vez");

/** `sinConexion`: la red falló o se agotó la espera. */
export function textoErrorGuardar(err, sinConexion) {
  if (sinConexion) return "Sin conexión: no se guardó.";
  if (err?.cuerpo?.error === "limite") return mensajeLimite;
  return err?.cuerpo?.error === "equipo" ? "No encuentro ese equipo en los datos." : "No se pudo guardar.";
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
