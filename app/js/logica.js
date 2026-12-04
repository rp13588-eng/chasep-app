// Funciones puras: sin DOM, sin red. Todas las fechas se leen en hora de CDMX.
import { ZONA } from "./config.js";

const fmtDia = new Intl.DateTimeFormat("en-CA", { timeZone: ZONA, year: "numeric", month: "2-digit", day: "2-digit" });
const fmtHora = new Intl.DateTimeFormat("es-MX", { timeZone: ZONA, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const fmtSemana = new Intl.DateTimeFormat("es-MX", { timeZone: ZONA, weekday: "short" });
const fmtMes = new Intl.DateTimeFormat("es-MX", { timeZone: ZONA, month: "short" });
const fmtNumDia = new Intl.DateTimeFormat("es-MX", { timeZone: ZONA, day: "numeric" });

const limpiar = (t) => t.replace(".", "").toLowerCase();

/** "2026-12-03": el día calendario de CDMX. */
export function diaCDMX(fecha) {
  return fmtDia.format(new Date(fecha));
}

function diasEntre(diaA, diaB) {
  return Math.round((Date.parse(diaB) - Date.parse(diaA)) / 86400000);
}

function fechaCorta(d) {
  return `${fmtNumDia.format(d)} ${limpiar(fmtMes.format(d))}`;
}

/** "Hoy 18:38" | "Ayer 21:43" | "lun 18:46" | "2 dic" */
export function textoFecha(iso, ahora = new Date()) {
  const d = new Date(iso);
  const dif = diasEntre(diaCDMX(d), diaCDMX(ahora));
  const hora = fmtHora.format(d);
  if (dif === 0) return `Hoy ${hora}`;
  if (dif === 1) return `Ayer ${hora}`;
  if (dif > 1 && dif < 7) return `${limpiar(fmtSemana.format(d))} ${hora}`;
  return fechaCorta(d);
}

/** Agrupa tarjetas por día de CDMX, en el orden recibido. Etiqueta: "Hoy", "Ayer" o "lun 30 nov". */
export function agruparPorDia(cards, ahora = new Date()) {
  const hoy = diaCDMX(ahora);
  const grupos = [];
  const porDia = new Map();
  for (const c of cards) {
    const d = new Date(c.fecha);
    const dia = diaCDMX(d);
    let g = porDia.get(dia);
    if (!g) {
      const dif = diasEntre(dia, hoy);
      const etiqueta = dif === 0 ? "Hoy" : dif === 1 ? "Ayer" : `${limpiar(fmtSemana.format(d))} ${fechaCorta(d)}`;
      g = { dia, etiqueta, cards: [] };
      porDia.set(dia, g);
      grupos.push(g);
    }
    g.cards.push(c);
  }
  return grupos;
}

/** "1 de 3", "✓ Reenviado" (todos marcados) o "" (ninguno, o un solo destino pendiente). */
export function progresoDestinos(card) {
  const destinos = card.destinos ?? [];
  const total = destinos.length;
  const hechos = destinos.filter((d) => d.marcado_en).length;
  let texto = "";
  if (total > 0 && hechos === total) texto = "✓ Reenviado";
  else if (hechos > 0) texto = `${hechos} de ${total}`;
  return { hechos, total, texto };
}

/** {PNG: 7, PDF: 2} -> "7 PNG · 2 PDF" */
export function resumenArchivos(porTipo) {
  return Object.entries(porTipo ?? {}).map(([tipo, n]) => `${n} ${tipo}`).join(" · ");
}

/** Cerrar la hoja de compartir sin enviar no es un error. */
export function clasificarErrorCompartir(error) {
  return error?.name === "AbortError" ? "cancelado" : "fallo";
}

const VACIOS = {
  todo: "No hay tarjetas en la bandeja",
  por_reenviar: "Nada por reenviar",
  reenviadas: "Todavía no hay reenviados",
  avisos: "Sin avisos",
};

/** Texto de la bandeja vacía para cada filtro de la API. */
export function mensajeFiltro(filtro) {
  return VACIOS[filtro] ?? VACIOS.todo;
}
