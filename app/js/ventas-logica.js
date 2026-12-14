// Bloque Ventas del Inicio (14-dic-2026): lógica sin DOM, probada en tests/app/ventas-logica.test.mjs.
// Convierte la respuesta de GET /inicio/ventas en bloques listos para pintar (budget, portal CHASEP, HyCite).
import { ZONA } from "./config.js";
import { filaTerritorio, totalesHycite } from "./encabezado-logica.js";

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const MENOS = "−";

export const mesCorto = (i) => MESES[i] ?? "";
export const mesDeClave = (clave) => mesCorto(Number(String(clave).slice(4, 6)) - 1);

const numero = (n) => (typeof n === "number" && Number.isFinite(n) ? n : null);

/** "$12,345": sin decimales, miles con coma; negativo con "−". */
export function dinero(n) {
  const v = numero(n);
  if (v === null) return "—";
  const r = Math.round(Math.abs(v));
  const t = `$${String(r).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
  return v < 0 && r > 0 ? `${MENOS}${t}` : t;
}

/** "+4.2%", "−7.2%", "0.0%"; sin dato, "—". */
export function pctTexto(p) {
  const v = numero(p);
  if (v === null) return "—";
  const t = Math.abs(v).toFixed(1);
  if (t === "0.0") return "0.0%";
  return `${v < 0 ? MENOS : "+"}${t}%`;
}

export function clasePct(p) {
  const v = numero(p);
  if (v === null || Math.abs(v).toFixed(1) === "0.0") return "";
  return v > 0 ? "sube" : "baja";
}

/** "2026-12-07" a "7 dic"; una fecha vacía o rara da "". */
export function fechaCorta(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ""));
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return "";
  return `${Number(m[3])} ${mesCorto(Number(m[2]) - 1)}`;
}

const celda = (c) => ({ monto: dinero(c?.actual), pct: pctTexto(c?.pct), clase: clasePct(c?.pct) });
const FILAS = [["chasep", "CHASEP"], ["mejab", "MEJAB"], ["global", "CHASEP Global"]];
const filas = (mes, anio) => FILAS.map(([k, nombre]) => ({ nombre, mes: celda(mes?.[k]), anio: celda(anio?.[k]) }));

function columna(nombre, a) {
  const avance = numero(a?.avance);
  return {
    nombre,
    monto: dinero(a?.compras),
    avance: avance === null ? null : Math.max(0, Math.min(100, avance)),
    detalle: `${avance === null ? "—" : `${avance.toFixed(1)}%`} de ${dinero(a?.meta)}`,
  };
}

/**
 * Los bloques de Ventas en orden budget, portal, hycite; los que vengan null no salen.
 * `tipo` es el tipo de reporte al que abre cada bloque (la ruta la arma quien pinta: rutaReporte(tipo)).
 */
export function bloquesVentas(v) {
  const out = [];
  if (v?.budget) {
    const b = v.budget;
    const dia = fechaCorta(b.fecha);
    out.push({
      id: "budget", titulo: "Budget", tipo: "budget",
      fecha: `Corte ${b.corte}${dia ? ` · ${dia}` : ""}`,
      columnas: [columna("CHASEP Directo", b.directo), columna("CHASEP Global", b.global)],
    });
  }
  if (v?.portal) {
    const p = v.portal;
    const mes = mesDeClave(p.mes);
    const dia = fechaCorta(p.al);
    const anio = Number(String(p.mes).slice(0, 4));
    out.push({
      id: "portal", titulo: "CHASEP · portal", tipo: "chasep_interno",
      fecha: dia ? `al ${dia}` : "",
      etiquetaMes: `Mes (${mes})`, etiquetaAnio: `Año (ene–${mes})`,
      filas: filas(p.mes_cifras, p.anio),
      nota: anio > 0 ? `vs el mismo periodo de ${anio - 1}` : null,
    });
  }
  if (v?.hycite) {
    const y = v.hycite;
    const mes = mesCorto(y.mes);
    const dia = fechaCorta(y.fecha);
    if (y.total) {
      // Todo México (14-dic-2026): solo del correo "Mexico Purchase Growth"; CHASEP y MEJAB, resaltados con su lugar.
      out.push({
        id: "hycite", titulo: "HyCite · México", tipo: "hycite",
        fecha: dia ? `correo del ${dia}` : "",
        totales: totalesHycite(y.total, y.mes, y.anio_num),
        ranking: (y.destacados ?? []).map(filaTerritorio),
        nota: "Lugar por el año, entre los directores de territorio",
      });
    } else {
      out.push({
        id: "hycite", titulo: "HyCite", tipo: "hycite",
        fecha: dia ? `correo del ${dia}` : "",
        etiquetaMes: `Mes (${mes})`, etiquetaAnio: `Año (ene–${mes})`,
        filas: filas(y.mes_cifras, y.anio),
        nota: null,
      });
    }
  }
  return out;
}

const fmtHora = new Intl.DateTimeFormat("es-MX", { timeZone: ZONA, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** "Actualizado 23:41" con la hora de CDMX en 24 h. */
export function textoActualizado(fecha) {
  return `Actualizado ${fmtHora.format(fecha)}`;
}
