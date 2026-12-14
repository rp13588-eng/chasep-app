// Secciones TMR e I-TEAM Bootcamp del Inicio (14-dic-2026, maquetas aprobadas): lógica sin DOM, probada en
// tests/app/encabezados-secciones.test.mjs. Salen de las tarjetas (`GET /cards?vista=historial`): títulos y KPI que ya
// dejan las tareas. Si un título no trae lo esperado, la sección muestra lo que sí hay (el título tal cual).
import { diaCDMX } from "./logica.js";
import { fechaCorta } from "./ventas-logica.js";

export const TIPOS_TMR = ["tmr_flyer", "tmr_ponentes", "tmr_recordatorio", "tmr_resumen"];
export const TIPOS_BOOTCAMP = ["bootcamp_corte", "bootcamp_registrados"];

const MESES = { ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6, jul: 7, ago: 8, sep: 9, oct: 10, nov: 11, dic: 12 };
const DIAS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
const sinAcentos = (t) => String(t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const ms = (c) => Date.parse(c?.fecha) || 0;
const recientes = (cards, tipos) => (cards ?? []).filter((c) => tipos.includes(c?.tipo)).sort((a, b) => ms(b) - ms(a));
const diasEntre = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const partes = (titulo) => String(titulo ?? "").split("·").map((p) => p.trim()).filter(Boolean);
const hecha = (c) => c?.estado === "reenviada";

/**
 * La sesión que anuncia un flyer: "🎙️ TMR · Flyer · Mony · 15-dic" (o "Flyer TMR · 8 dic", sin ponente).
 * El año sale de la fecha de la tarjeta; un mes muy anterior al de la tarjeta es del año siguiente.
 */
export function sesionDeFlyer(card) {
  if (!card) return null;
  const titulo = String(card.titulo ?? "");
  const f = /(\d{1,2})[-\s]+([a-z]{3})[a-z]*\.?(?:[-\s]+(\d{4}))?\s*$/i.exec(sinAcentos(titulo));
  if (!f || !MESES[f[2]]) return null;
  const dia = Number(f[1]);
  const mes = MESES[f[2]];
  const base = diaCDMX(card.fecha);
  let anio = Number(base.slice(0, 4));
  if (f[3]) anio = Number(f[3]);
  else if (mes < Number(base.slice(5, 7)) - 6) anio += 1;
  const iso = `${anio}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
  if (Number.isNaN(Date.parse(iso)) || dia < 1 || dia > 31) return null;
  const p = partes(titulo);
  const i = p.findIndex((x) => sinAcentos(x) === "flyer");
  const ponente = i >= 0 && p.length > i + 2 ? p[i + 1] : null;
  return { dia: iso, ponente };
}

function textoFalta(dias) {
  if (dias === 0) return "hoy";
  if (dias === 1) return "mañana";
  if (dias > 1) return `en ${dias} días`;
  return dias === -1 ? "fue ayer" : `fue hace ${-dias} días`;
}

function etiquetaTmr(c) {
  if (c.tipo === "tmr_flyer") return "Flyer";
  if (c.tipo === "tmr_recordatorio") return "Recordatorio";
  const p = partes(c.titulo);
  return `Ponente · ${p[p.length - 1] ?? "aviso"}`;
}

/**
 * TMR: la próxima sesión (del flyer más reciente), lo que ya salió para ella (✓ si ya se reenvió) y el resumen
 * de la última. Lo de una sesión: lo de los 7 días antes de su fecha, más lo del ponente desde el día de la anterior.
 */
export function seccionTmr(cards, ahora = new Date()) {
  const tmr = recientes(cards, TIPOS_TMR);
  if (!tmr.length) return null;
  const flyer = tmr.find((c) => c.tipo === "tmr_flyer") ?? null;
  const sesion = sesionDeFlyer(flyer);
  let cab = null;
  let items = [];
  if (sesion) {
    const fecha = new Date(`${sesion.dia}T12:00:00Z`);
    const dias = diasEntre(diaCDMX(ahora), sesion.dia);
    cab = {
      texto: `${DIAS[fecha.getUTCDay()]} ${fechaCorta(sesion.dia)}${sesion.ponente ? ` · ponente: ${sesion.ponente}` : ""}`,
      lado: textoFalta(dias),
      titulo: dias < 0 ? "última sesión" : "próxima sesión",
    };
    const clave = sesion.ponente ? sinAcentos(sesion.ponente).slice(0, 3) : null;
    items = tmr
      .filter((c) => c.tipo !== "tmr_resumen")
      .filter((c) => {
        const d = diasEntre(diaCDMX(c.fecha), sesion.dia);
        if (d < 0) return false;
        if (d < 7) return true;
        return d === 7 && clave !== null && c.tipo === "tmr_ponentes" && partes(c.titulo).slice(1, 2).some((p) => sinAcentos(p).startsWith(clave));
      })
      .sort((a, b) => ms(a) - ms(b))
      .map((c) => ({ id: c.id, texto: etiquetaTmr(c), ok: hecha(c) }));
  } else if (flyer) {
    cab = { texto: flyer.titulo, lado: "", titulo: "flyer" };
  }
  const resumen = tmr.find((c) => c.tipo === "tmr_resumen");
  return {
    cab,
    items,
    resumen: resumen ? { id: resumen.id, texto: "Resumen de la última sesión", lado: fechaCorta(diaCDMX(resumen.fecha)) } : null,
  };
}

/** "Registrados 28 · Calificados 🟢 0 · 🔵 0 · Meta compras dic: FORZA 11% · DAMARO 13%" en sus partes. */
export function partirKpiBootcamp(kpi) {
  const t = String(kpi ?? "");
  const reg = /Registrados\s+(\d+)/i.exec(t);
  const cal = /Calificados\s+(.*?)\s*(?:·\s*Meta\b|$)/i.exec(t);
  const meta = /Meta\s+compras\s+([^:·]+):\s*(.+)$/i.exec(t);
  const filas = meta
    ? meta[2].split("·").map((x) => /^(.+?)\s+(\d+(?:[.,]\d+)?)\s*%$/.exec(x.trim())).filter(Boolean)
      .map((m) => ({ nombre: m[1].trim(), pct: Number(m[2].replace(",", ".")) }))
      .sort((a, b) => b.pct - a.pct)
    : [];
  return {
    registrados: reg ? Number(reg[1]) : null,
    calificados: cal ? cal[1].trim() : null,
    meta: filas.length ? { mes: meta[1].trim(), filas } : null,
  };
}

/** Bootcamp: el último corte (registrados, calificados y meta de compras por compañía) y el último registro. */
export function seccionBootcamp(cards) {
  const lista = recientes(cards, TIPOS_BOOTCAMP);
  if (!lista.length) return null;
  const corte = lista.find((c) => c.tipo === "bootcamp_corte" && String(c.kpi ?? "").trim()) ?? lista.find((c) => c.tipo === "bootcamp_corte") ?? null;
  const k = partirKpiBootcamp(corte?.kpi);
  const filas = [];
  if (k.registrados !== null) filas.push({ nombre: "Registrados", valor: String(k.registrados) });
  if (k.calificados) filas.push({ nombre: "Calificados", valor: k.calificados });
  const entendido = filas.length > 0 || k.meta !== null;
  const registro = lista.find((c) => c.tipo === "bootcamp_registrados");
  return {
    corte: corte ? { id: corte.id, lado: `corte ${fechaCorta(diaCDMX(corte.fecha))}` } : null,
    filas,
    meta: k.meta ? { titulo: `Meta de compras de ${k.meta.mes}, por compañía`, filas: k.meta.filas.map((f) => ({ ...f, texto: `${f.pct}%`, ancho: Math.max(0, Math.min(100, f.pct)) })) } : null,
    // Un KPI que no se entiende se muestra tal cual.
    texto: !entendido && corte ? String(corte.kpi ?? corte.titulo ?? "") : null,
    registro: registro ? { id: registro.id, texto: "Registrados", lado: fechaCorta(diaCDMX(registro.fecha)) } : null,
  };
}
