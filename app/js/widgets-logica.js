// Widgets del Inicio (26-dic-2026, diseño "Eléctrico + Resplandor y mosaico"): lo que dice cada uno, sin DOM.
// Cada función recibe lo que ya trae el Worker y devuelve null si no hay con qué pintar el widget.
import { dinero } from "./ventas-logica.js";
import { nombreTipo, diaCDMX } from "./logica.js";
import { llevaCirculo } from "./pendientes-logica.js";

const numero = (n) => (typeof n === "number" && Number.isFinite(n) ? n : null);
/** "42.7%"; sin dato, "—". */
export const pct1 = (p) => (numero(p) === null ? "—" : `${p.toFixed(1)}%`);
const tope = (p) => Math.max(0, Math.min(100, p));

/**
 * Budget (de `GET /inicio/ventas`): el anillo con CHASEP Global contra su meta, el % esperado al día del corte y las filas
 * CHASEP (CHASEP DIRECTO) y MEJAB (MEJAB GLOBAL; sin ella, solo CHASEP).
 */
export function widgetBudget(ventas) {
  const b = ventas?.budget;
  if (!b?.global || numero(b.global.avance) === null) return null;
  const filas = [{ nombre: "CHASEP", pct: pct1(b.directo?.avance) }];
  if (b.mejab && numero(b.mejab.avance) !== null) filas.push({ nombre: "MEJAB", pct: pct1(b.mejab.avance) });
  return {
    corte: b.corte,
    pct: Math.round(b.global.avance),
    arco: tope(b.global.avance),
    esperado: numero(b.esperado) === null ? null : Math.round(b.esperado),
    marca: numero(b.esperado) === null ? null : tope(b.esperado),
    compras: dinero(b.global.compras),
    meta: dinero(b.global.meta),
    filas,
  };
}

/** Por reenviar (de `GET /bandeja/resumen`, sin el portal): cuántas y de qué reportes ("Compras y Budget", "Compras, Budget y 2 más"). */
export function widgetPorReenviar(resumenTipos, tipos) {
  const con = (resumenTipos ?? []).filter((f) => f?.tipo !== "portal" && (f.por_reenviar ?? 0) > 0);
  const n = con.reduce((a, f) => a + f.por_reenviar, 0);
  const nombres = con.map((f) => nombreTipo(f.tipo, tipos));
  const portal = (resumenTipos ?? []).some((f) => f?.tipo === "portal" && (f.por_reenviar ?? 0) > 0);
  let texto = "Todo reenviado";
  if (nombres.length === 1) texto = nombres[0];
  else if (nombres.length === 2) texto = `${nombres[0]} y ${nombres[1]}`;
  else if (nombres.length > 2) texto = `${nombres[0]}, ${nombres[1]} y ${nombres.length - 2} más`;
  return { n, texto, portal };
}

const ORDEN_VENCE = { vencido: 0, hoy: 1 };
/**
 * Pendientes de hoy (de `GET /pendientes`): hasta 3, primero los vencidos y los de hoy. `circulo`: se puede palomear ahí
 * mismo (los de correo no: se abren en Pendientes). `total`: cuántos abiertos hay en todo.
 */
export function widgetPendientes(r, max = 3) {
  if (!r) return null;
  const lista = Array.isArray(r.abiertos) ? r.abiertos : [];
  const orden = lista.map((p, i) => ({ p, i })).sort((a, b) => (ORDEN_VENCE[a.p.vence] ?? 2) - (ORDEN_VENCE[b.p.vence] ?? 2) || a.i - b.i);
  return {
    total: lista.length,
    items: orden.slice(0, max).map(({ p }) => ({ id: String(p.id), texto: p.texto, circulo: llevaCirculo(p), urgente: p.vence === "vencido" || p.vence === "hoy" })),
  };
}

/**
 * Subterritorios (de `GET /lideres`): los primeros `max` del más avanzado al más atrasado, con la raya del % esperado.
 * Colores: al ritmo (azul claro), cerca (plata) o atrasado (rojo suave). Las barras llegan a 100 %.
 */
export function widgetSubterritorios(l, max = 4) {
  const filas = (l?.filas ?? []).filter((f) => numero(f.pct) !== null);
  if (!filas.length) return null;
  return {
    esperado: numero(l.esperado) === null ? null : tope(l.esperado),
    total: filas.length,
    filas: filas.slice(0, max).map((f) => ({ nombre: f.nombre, pct: `${Math.round(f.pct)}%`, ancho: tope(f.pct), estado: f.estado ?? "cerca" })),
  };
}

const fmtHora = new Intl.DateTimeFormat("es-MX", { timeZone: "America/Mexico_City", hour: "numeric", minute: "2-digit", hour12: false });
const fmtDiaSemana = new Intl.DateTimeFormat("es-MX", { timeZone: "America/Mexico_City", weekday: "short" });
/** Próximo (de `GET /estado`): el siguiente reporte que se espera, con su hora ("19:25") y, si no es hoy, el día ("mañana", "lun"). */
export function widgetProximo(e, ahora = new Date()) {
  const ms = ahora.getTime();
  const futuras = (e?.filas ?? []).filter((f) => f.horario?.vigilar !== false && f.proxima && new Date(f.proxima).getTime() > ms)
    .sort((a, b) => new Date(a.proxima) - new Date(b.proxima));
  const f = futuras[0];
  if (!f) return null;
  const d = new Date(f.proxima);
  const hoy = diaCDMX(ahora);
  const manana = diaCDMX(new Date(ms + 86400000));
  const dia = diaCDMX(d) === hoy ? "" : diaCDMX(d) === manana ? "mañana" : fmtDiaSemana.format(d).replace(".", "");
  return { hora: fmtHora.format(d), dia, nombre: f.nombre };
}

/** Correo: cuántos importantes llegaron hoy (sin los de "No era") y de quién son los dos primeros. `null`: Gmail sin conectar. */
export function widgetCorreo(correo, ahora = new Date()) {
  if (!correo) return null;
  if (!correo.conectado) return { conectado: false, n: 0, de: "" };
  const hoy = diaCDMX(ahora);
  const imp = (correo.importantes ?? []).filter((m) => m.opinion !== "no" && diaCDMX(new Date(m.fecha)) === hoy);
  const nombres = [...new Set(imp.map((m) => m.de?.nombre).filter(Boolean))].slice(0, 2);
  return { conectado: true, n: imp.length, de: nombres.join(" · ") };
}
