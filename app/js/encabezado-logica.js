// Encabezados de reporte (14-dic-2026, maquetas aprobadas): lógica sin DOM, probada en tests/app/encabezados-secciones.test.mjs.
// Convierte `GET /reporte/encabezado/:tipo` en lo que se pinta arriba del reporte de Budget, Icebreakers y HyCite.
import { dinero, pctTexto, clasePct, fechaCorta, mesCorto } from "./ventas-logica.js";

export const TIPOS_CON_ENCABEZADO = ["budget", "icebreakers", "hycite"];
export const CHASEP = "13588";
export const MEJAB = "29365";

const numero = (n) => (typeof n === "number" && Number.isFinite(n) ? n : null);
const ancho = (p) => (numero(p) === null ? null : Math.max(0, Math.min(100, p)));

/** "$48.2 M" desde un millón; abajo de eso, "$950,000". */
export function dineroCorto(n) {
  const v = numero(n);
  if (v === null) return "—";
  if (Math.abs(v) < 1e6) return dinero(v);
  return `${v < 0 ? "−" : ""}$${(Math.abs(v) / 1e6).toFixed(1)} M`;
}

/**
 * Color del avance de un subterritorio contra el de CHASEP Directo: al nivel o arriba, verde; desde el 60 %, ámbar;
 * abajo, rojo. Sin total con qué comparar, sin color.
 */
export function claseAvance(pct, total) {
  const p = numero(pct);
  const t = numero(total);
  if (p === null || t === null || t <= 0) return "";
  if (p >= t) return "sube";
  return p >= t * 0.6 ? "medio" : "baja";
}

const pct1 = (p) => (numero(p) === null ? "—" : `${p.toFixed(1)}%`);

export function vistaBudget(d) {
  if (!d || !Array.isArray(d.subs)) return null;
  const totalPct = d.total?.pct ?? null;
  const dia = fechaCorta(d.fecha);
  return {
    tipo: "budget",
    subtitulo: `Corte ${d.corte}${dia ? ` · ${dia}` : ""}`,
    total: d.total
      ? { nombre: "CHASEP Directo", texto: `${dinero(d.total.archivado)} de ${dinero(d.total.meta)}`, pct: pct1(totalPct), ancho: ancho(totalPct) }
      : null,
    filas: d.subs.map((s) => ({
      nombre: s.sub,
      pct: pct1(s.pct),
      clase: claseAvance(s.pct, totalPct),
      ancho: ancho(s.pct),
      detalle: s.archivado === null || s.archivado === undefined
        ? `Sin archivado · compras ${dinero(s.compras)} de ${dinero(s.meta)}`
        : `${dinero(s.archivado)} de ${dinero(s.meta)}`,
    })),
  };
}

const celda = (c, texto = String(c?.actual ?? "—")) => ({ texto, pct: pctTexto(c?.pct), clase: clasePct(c?.pct) });

export function vistaIcebreakers(d) {
  if (!d || !Array.isArray(d.subs) || !d.total) return null;
  const mesI = Number(String(d.mes).slice(5, 7)) - 1;
  const anio = Number(String(d.mes).slice(0, 4));
  const corte = /^\d{4}-\d{2}-(\d{2})/.exec(String(d.corte ?? ""));
  const dia = corte ? Number(corte[1]) : null;
  const mes = mesCorto(mesI);
  const etiquetaMes = d.cerrado || !dia ? `Mes (${mes})` : `Mes (1–${dia} ${mes})`;
  const etiquetaAnio = d.cerrado || !dia ? `Año (ene–${mes})` : `Año (ene–${dia} ${mes})`;
  const fecha = fechaCorta(d.corte);
  return {
    tipo: "icebreakers",
    subtitulo: fecha ? `Corte al ${fecha}${d.cerrado ? " · mes cerrado" : " · mes a la fecha"}` : "",
    comparado: anio > 0 ? `vs mismo periodo ${anio - 1}` : "",
    totales: [
      { nombre: etiquetaMes, ...celda(d.total.mes), antes: `${anio - 1}: ${d.total.mes.anterior}` },
      { nombre: etiquetaAnio, ...celda(d.total.anio), antes: `${anio - 1}: ${d.total.anio.anterior}` },
    ],
    filas: d.subs.map((s) => ({ nombre: s.sub, mes: celda(s.mes), anio: celda(s.anio) })),
    nota: `Mes: del 1 al día del corte, contra los mismos días de ${anio - 1}. "—": el año pasado fue 0.`,
  };
}

const nombreTerritorio = (t) => (t.id === CHASEP ? "CHASEP" : t.id === MEJAB ? "MEJAB" : t.nombre || t.id);

/** Una fila del ranking de HyCite: lugar, nombre (CHASEP y MEJAB por su nombre corto), año y su %. */
export function filaTerritorio(t) {
  return {
    lugar: t.lugar === null || t.lugar === undefined ? "" : String(t.lugar),
    nombre: nombreTerritorio(t),
    monto: dineroCorto(t.anio?.actual),
    pct: pctTexto(t.anio?.pct),
    clase: clasePct(t.anio?.pct),
    propio: t.id === CHASEP || t.id === MEJAB,
  };
}

export function totalesHycite(total, mes, anioNum) {
  const m = mesCorto(mes);
  return [
    { nombre: `Mes (${m})`, ...celda(total.mes, dineroCorto(total.mes?.actual)), antes: `${m} ${anioNum - 1}: ${dineroCorto(total.mes?.anterior)}` },
    { nombre: `Año (ene–${m})`, ...celda(total.anio, dineroCorto(total.anio?.actual)), antes: `${anioNum - 1}: ${dineroCorto(total.anio?.anterior)}` },
  ];
}

export function vistaHycite(d) {
  if (!d || !Array.isArray(d.territorios) || !d.total) return null;
  const dia = fechaCorta(d.fecha);
  return {
    tipo: "hycite",
    subtitulo: dia ? `Correo del ${dia} · al cierre de ${mesCorto(d.mes)}` : "",
    totales: totalesHycite(d.total, d.mes, d.anio_num),
    filas: d.territorios.map(filaTerritorio),
    nota: "Ordenado por el año. \"Otros\" (sin director asignado) cuenta en el total de México, sin lugar.",
  };
}

const VISTAS = { budget: vistaBudget, icebreakers: vistaIcebreakers, hycite: vistaHycite };

/** La respuesta de la ruta a lo que se pinta; un tipo desconocido o sin datos da null. */
export function vistaEncabezado(r) {
  const f = VISTAS[r?.tipo];
  return f ? f(r.datos) : null;
}
