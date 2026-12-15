// Inicio (13-dic-2026, diseño tipo Apple): lógica sin DOM, probada en tests/app/inicio-logica.test.mjs.
import { notaAcceso } from "./mis-avisos-logica.js";
import { ZONA } from "./config.js";
import { nombreTipo, grupoDeTipo, partirKpi } from "./logica.js";
import { rutaOficina } from "./oficina-logica.js";
import { notaRecordatorios } from "./recordatorios-logica.js";

/**
 * Las tarjetas del inicio por tema. Cada tipo de reporte va en un tema; lo que no esté aquí va en "Otros".
 * `kpi`: los tipos cuyo KPI más reciente se destaca arriba de la tarjeta (el primero que tenga uno).
 */
export const TEMAS = [
  { id: "ventas", nombre: "Ventas", tipos: ["budget", "icebreakers", "radiografia", "hycite", "portal"], kpi: ["budget"] },
  { id: "finanzas", nombre: "Finanzas", tipos: ["compras", "chasep_interno", "quincena"], kpi: ["compras", "chasep_interno"] },
  // TMR e I-TEAM Bootcamp con sección propia, debajo de Ventas (14-dic-2026).
  { id: "tmr", nombre: "The Mentor's Room", tipos: ["tmr_flyer", "tmr_recordatorio", "tmr_resumen", "tmr_ponentes"], kpi: [] },
  { id: "bootcamp", nombre: "I-TEAM Bootcamp", tipos: ["bootcamp_corte", "bootcamp_registrados"], kpi: [] },
  { id: "equipo", nombre: "Equipo", tipos: ["zoom", "invitaciones"], kpi: [] },
];
export const TEMA_OTROS = { id: "otros", nombre: "Otros", tipos: [], kpi: [] };

export function temaDeTipo(tipo) {
  return TEMAS.find((t) => t.tipos.includes(tipo)) ?? TEMA_OTROS;
}

/**
 * Junta el resumen por tipo (`GET /bandeja/resumen`) en los temas. Cada fila es un tipo con tarjetas en la bandeja y
 * abre su reporte (`grupo` de la config). Dentro del tema, primero lo que espera reenvío y luego lo más reciente.
 * Un tema sin tarjetas no sale, salvo los fijos (Ventas, TMR, Bootcamp, Finanzas, Equipo), que salen vacíos.
 */
export function temasInicio(resumenTipos, tipos) {
  const porTema = new Map([...TEMAS, TEMA_OTROS].map((t) => [t.id, { id: t.id, nombre: t.nombre, filas: [], por_reenviar: 0 }]));
  for (const f of resumenTipos ?? []) {
    if (!f || !(f.n > 0)) continue;
    const tema = porTema.get(temaDeTipo(f.tipo).id);
    tema.filas.push({
      tipo: f.tipo,
      nombre: nombreTipo(f.tipo, tipos),
      grupo: grupoDeTipo(f.tipo, tipos),
      n: f.n,
      nuevos: f.nuevos ?? 0,
      por_reenviar: f.por_reenviar ?? 0,
      ultima: f.ultima ?? null,
    });
    tema.por_reenviar += f.por_reenviar ?? 0;
  }
  const ms = (fila) => (fila.ultima ? Date.parse(fila.ultima.fecha) || 0 : 0);
  for (const t of porTema.values()) t.filas.sort((a, b) => (b.por_reenviar > 0) - (a.por_reenviar > 0) || ms(b) - ms(a));
  return [...porTema.values()].filter((t) => t.id !== "otros" || t.filas.length);
}

/** El KPI que encabeza un tema: el de la tarjeta más reciente de sus tipos de `kpi`. Sin KPI, null. */
export function kpiDeTema(temaId, cards) {
  const tema = TEMAS.find((t) => t.id === temaId);
  if (!tema) return null;
  const conKpi = (cards ?? []).filter((c) => tema.kpi.includes(c.tipo) && String(c.kpi ?? "").trim());
  conKpi.sort((a, b) => (Date.parse(b.fecha) || 0) - (Date.parse(a.fecha) || 0));
  const c = conKpi[0];
  if (!c) return null;
  const partes = partirKpi(c.kpi);
  // "… (24.0%)" al final de lo principal: se dibuja como barra (el avance del budget).
  const m = /\((\d+(?:\.\d+)?)%\)\s*$/.exec(partes.principal);
  const avance = m ? Math.max(0, Math.min(100, Number(m[1]))) : null;
  // La primera línea de "Qué cambió" (Claude), si ya la hay para ese reporte.
  const explicacion = String(c.explicacion_breve ?? "").trim() || null;
  return { ...partes, avance, tipo: c.tipo, fecha: c.fecha, explicacion };
}

const fmtHora = new Intl.DateTimeFormat("es-MX", { timeZone: ZONA, hour: "numeric", hourCycle: "h23" });
const fmtLarga = new Intl.DateTimeFormat("es-MX", { timeZone: ZONA, weekday: "long", day: "numeric", month: "long" });

/** "Buenos días" (5 a 12), "Buenas tardes" (12 a 19) o "Buenas noches", con la hora de CDMX. */
export function saludo(ahora = new Date()) {
  const h = Number(fmtHora.format(ahora));
  if (h >= 5 && h < 12) return "Buenos días";
  if (h >= 12 && h < 19) return "Buenas tardes";
  return "Buenas noches";
}

/** "Domingo 13 de diciembre". */
export function fechaLarga(ahora = new Date()) {
  const t = fmtLarga.format(ahora).replace(",", "");
  return t.charAt(0).toUpperCase() + t.slice(1);
}

const fmtDia = new Intl.DateTimeFormat("en-CA", { timeZone: ZONA, year: "numeric", month: "2-digit", day: "2-digit" });

/**
 * Los tres números de arriba: por reenviar (sin contar el portal, que tiene su número), correos importantes que
 * llegaron hoy (sin los que Alejandro dijo "No era") y si el portal sigue pendiente. `importantes` null: sin Correo.
 */
export function cuentasHoy(resumenTipos, importantes, ahora = new Date()) {
  let porReenviar = 0;
  let portal = 0;
  for (const f of resumenTipos ?? []) {
    if (f?.tipo === "portal") portal += f.por_reenviar ?? 0;
    else porReenviar += f?.por_reenviar ?? 0;
  }
  const hoy = fmtDia.format(ahora);
  const importantesHoy = importantes === null ? null
    : importantes.filter((m) => m.opinion !== "no" && fmtDia.format(new Date(m.fecha)) === hoy).length;
  return { porReenviar, importantesHoy, portal };
}

/** Las pestañas de la barra de abajo, en orden. */
export const PESTANAS_RUTAS = ["inicio", "bandeja", "correo", "pendientes", "ajustes"];

const ENLISTA = new Set(["bandeja", "tarjeta", "reporte"]);

/** Qué pestaña queda marcada en una ruta: el resumen, los parámetros financieros y la oficina cuelgan del Inicio y el estado de los reportes, de Ajustes. */
export function pestanaDeRuta(nombre) {
  if (ENLISTA.has(nombre)) return "bandeja";
  if (nombre === "resumen" || nombre === "financiero" || nombre === "oficina") return "inicio";
  if (nombre === "estado") return "ajustes";
  if (nombre === "plaud" || nombre === "bonos") return "inicio";
  if (nombre === "recordatorios") return "pendientes";
  if (nombre === "mis-avisos") return "ajustes";
  return nombre;
}

/**
 * Accesos rápidos del Inicio (14-dic-2026): Acciones Plaud, Mis bonos y una por sucursal de CHASEP Oficina, siempre a
 * la vista aunque no haya tarjetas. `resumenTipos` es `GET /bandeja/resumen`; `oficinas`, un resumen por sucursal.
 */
export function accesosInicio(resumenTipos, oficinas, pendientes = null, misAvisos = null) {
  const fila = (tipo) => (resumenTipos ?? []).find((f) => f?.tipo === tipo);
  const nota = (tipo, vacio, palabra) => {
    const f = fila(tipo);
    if (!f || !(f.n > 0)) return { nota: vacio, aviso: false };
    if (f.nuevos > 0) return { nota: `${f.nuevos} ${f.nuevos === 1 ? palabra[0] : palabra[1]}`, aviso: true };
    return { nota: `${f.n} en la bandeja`, aviso: false };
  };
  const accesos = [
    { clave: "plaud", titulo: "Plaud", icono: "🎙️", href: "#/plaud", ...nota("plaud", "Sin grabaciones aún", ["nueva", "nuevas"]) },
    { clave: "bonos", titulo: "Mis bonos", icono: "🔒", href: "#/bonos", ...nota("bonos", "Llega con el corte", ["nuevo", "nuevos"]) },
  ];
  for (const r of oficinas ?? []) {
    const o = r?.oficina;
    if (!o) continue;
    const quitar = r.quitar_pendientes ?? 0;
    const porRevisar = r.quincena?.estado === "enviada";
    accesos.push({
      clave: `oficina-${o.id}`, titulo: o.nombre || "Oficina", icono: "🏢", href: rutaOficina(o.id),
      nota: porRevisar ? "Quincena por revisar" : quitar ? (quitar === 1 ? "1 cargo por quitar" : `${quitar} cargos por quitar`)
        : o.ensayo ? "En ensayo" : "Al día",
      aviso: porRevisar || quitar > 0,
    });
  }
  // Recordatorios de iCloud (14-dic-2026): `pendientes` es cuentasFila de GET /pendientes (null mientras no llega).
  accesos.push({ clave: "recordatorios", titulo: "Recordatorios", icono: "⏰", href: "#/recordatorios", ...notaRecordatorios(pendientes) });
  // Mis avisos (15-dic-2026): `misAvisos` es la lista de GET /mis-avisos (null si no llegó: no se pinta).
  if (Array.isArray(misAvisos)) accesos.push({ clave: "mis-avisos", titulo: "Mis avisos", icono: "🔔", href: "#/mis-avisos", ...notaAcceso(misAvisos) });
  return accesos;
}
