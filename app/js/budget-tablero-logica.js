// Dashboard del Budget (26-dic-2026): lo que dice, sin DOM. Datos de `GET /budget/tablero`.
// Filtros: día del corte (todos, miércoles, domingo), Semana (cada corte del mes elegido) o Mes (el último corte de cada
// mes), grupo (CHASEP Global, CHASEP, MEJAB), subterritorio y distribuidor. Los distribuidores son del Sheet, al momento.
import { dinero } from "./ventas-logica.js";
import { estadoRitmo } from "./budget-hoja-logica.js";

const numero = (n) => (typeof n === "number" && Number.isFinite(n) ? n : null);
const MESES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const MESES_CORTOS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

export const DIAS = [{ id: "todos", texto: "Todos" }, { id: "X", texto: "Miércoles" }, { id: "D", texto: "Domingo" }];
export const PERIODOS = [{ id: "semana", texto: "Semana" }, { id: "mes", texto: "Mes" }];
export const GRUPOS = [{ id: "global", texto: "CHASEP Global" }, { id: "chasep", texto: "CHASEP" }, { id: "mejab", texto: "MEJAB" }];
export const ORDENES = [{ id: "asc", texto: "Menor a mayor" }, { id: "desc", texto: "Mayor a menor" }];
const TOTAL_DE = { global: "CHASEP GLOBAL", chasep: "CHASEP DIRECTO", mejab: "MEJAB GLOBAL" };
/** Cuántos meses enseña la vista Mes. */
export const MESES_VISTA = 6;

export const nombreMes = (clave) => {
  const m = /^(\d{4})-(\d{2})/.exec(String(clave ?? ""));
  return m ? `${MESES[Number(m[2]) - 1]} ${m[1]}` : "";
};
const mesCorto = (clave) => MESES_CORTOS[Number(String(clave).slice(5, 7)) - 1] ?? "";
export const pct1 = (p) => (numero(p) === null ? "—" : `${p.toFixed(1)}%`);

/** Los meses que tienen cortes, del más nuevo al más viejo: [{ valor: "2026-12", texto: "Diciembre 2026" }]. */
export function opcionesMeses(cortes) {
  const meses = [...new Set((cortes ?? []).map((c) => c.fecha.slice(0, 7)))].sort().reverse();
  return meses.map((valor) => ({ valor, texto: nombreMes(valor) }));
}

/**
 * Los cortes que se ven, del más viejo al más nuevo. `dia`: letra del corte (X miércoles, D domingo) o "todos".
 * Semana: los cortes del mes elegido. Mes: el último corte de cada mes (los últimos MESES_VISTA).
 */
export function filtrarCortes(cortes, { dia = "todos", periodo = "semana", mes = null } = {}) {
  const delDia = (cortes ?? []).filter((c) => dia === "todos" || String(c.corte).startsWith(dia));
  if (periodo === "mes") {
    const ultimo = new Map();
    for (const c of delDia) ultimo.set(c.fecha.slice(0, 7), c);
    return [...ultimo.values()].slice(-MESES_VISTA);
  }
  const elegido = mes ?? delDia.at(-1)?.fecha.slice(0, 7);
  return delDia.filter((c) => c.fecha.slice(0, 7) === elegido);
}

/** Los subterritorios de un grupo en un corte (sin totales). Global = CHASEP y MEJAB juntos. */
export function subsDelGrupo(corte, grupo) {
  return (corte?.filas ?? []).filter((f) => f.grupo !== "total" && (grupo === "global" || f.grupo === grupo));
}

/** La fila elegida de un corte: el subterritorio, o el total del grupo. */
export function filaElegida(corte, { grupo = "global", sub = null } = {}) {
  const filas = corte?.filas ?? [];
  return sub ? filas.find((f) => f.sub === sub) ?? null : filas.find((f) => f.sub === TOTAL_DE[grupo]) ?? null;
}

/** Ritmo = % de la meta ÷ % del mes ya pasado (100 = al ritmo). */
export const ritmoDe = (pct, esperado) => (numero(pct) === null || !numero(esperado) ? null : Math.round((pct / esperado) * 100));

/** El panel "Avance vs meta": real, budget, % de cumplimiento, cuánto falta y el semáforo contra lo esperado. */
export function avance(fila, esperado) {
  if (!fila) return null;
  const pct = numero(fila.pct);
  const ritmo = ritmoDe(pct, esperado);
  return {
    nombre: fila.nombre ?? fila.sub,
    real: dinero(fila.compras),
    meta: dinero(fila.meta),
    pct: pct1(pct),
    ancho: pct === null ? 0 : Math.min(100, pct),
    falta: fila.meta > fila.compras ? dinero(fila.meta - fila.compras) : null,
    esperado: numero(esperado) === null ? null : `${Math.round(esperado)}%`,
    ritmo: ritmo === null ? null : `${ritmo}%`,
    estado: estadoRitmo(ritmo),
  };
}

/** La tendencia: un punto por corte (o por mes) con su % y lo esperado ese día. */
export function serie(cortes, sel, periodo = "semana") {
  return (cortes ?? []).map((c) => {
    const f = filaElegida(c, sel);
    return { etiqueta: periodo === "mes" ? mesCorto(c.fecha) : c.corte, pct: numero(f?.pct), esperado: numero(c.esperado) };
  });
}

/** Coordenadas para la gráfica (SVG de ancho × alto); null con menos de 2 puntos con dato. */
export function geometria(puntos, { ancho = 320, alto = 150, margen = 18 } = {}) {
  const conDato = puntos.filter((p) => p.pct !== null);
  if (conDato.length < 2) return null;
  const tope = Math.max(100, ...puntos.flatMap((p) => [p.pct ?? 0, p.esperado ?? 0]));
  const paso = (ancho - margen * 2) / Math.max(1, puntos.length - 1);
  const y = (v) => Math.round((alto - margen - (v / tope) * (alto - margen * 2)) * 10) / 10;
  const x = (i) => Math.round((margen + i * paso) * 10) / 10;
  return {
    ancho, alto,
    linea: puntos.flatMap((p, i) => (p.pct === null ? [] : [{ x: x(i), y: y(p.pct), texto: pct1(p.pct) }])),
    esperado: puntos.flatMap((p, i) => (p.esperado === null ? [] : [{ x: x(i), y: y(p.esperado) }])),
    meta: y(100),
    etiquetas: puntos.map((p, i) => ({ x: x(i), texto: p.etiqueta })),
    yEtiquetas: alto - 3,
  };
}

/** Ranking de subterritorios del grupo en el corte, del más avanzado al más atrasado (sin meta, al final). */
export function ranking(corte, grupo) {
  const esperado = numero(corte?.esperado);
  return subsDelGrupo(corte, grupo)
    .map((f) => {
      const ritmo = ritmoDe(f.pct, esperado);
      return { sub: f.sub, nombre: f.nombre, pct: pct1(f.pct), valor: numero(f.pct), ancho: numero(f.pct) === null ? 0 : Math.min(100, f.pct), estado: estadoRitmo(ritmo) };
    })
    .sort((a, b) => (b.valor ?? -1) - (a.valor ?? -1));
}

/** Los distribuidores del grupo o del subterritorio, ordenados por cumplimiento; los que no tienen meta van al final. */
export function listaDistribuidores(filas, { grupo = "global", sub = null, orden = "asc", subsGrupo = null } = {}) {
  const deGrupo = subsGrupo ? new Set(subsGrupo) : null;
  const lista = (filas ?? []).filter((d) => (sub ? d.sub === sub : !deGrupo || deGrupo.has(d.sub)));
  const conMeta = lista.filter((d) => numero(d.pct) !== null).sort((a, b) => (orden === "asc" ? a.pct - b.pct : b.pct - a.pct) || a.nombre.localeCompare(b.nombre));
  const sinMeta = lista.filter((d) => numero(d.pct) === null).sort((a, b) => b.compras - a.compras || a.nombre.localeCompare(b.nombre));
  return [...conMeta, ...sinMeta];
}

/** Una fila de distribuidor para pintar: nombre, cifras, % y semáforo contra lo esperado hoy. */
export function filaDistribuidor(d, esperadoHoy) {
  const ritmo = ritmoDe(d.pct, esperadoHoy);
  return {
    clave: `${d.sub}|${d.id ?? d.nombre}`,
    nombre: d.id ? `${d.id} ${d.nombre}` : d.nombre,
    detalle: [d.nivel, d.compania, d.sub].filter(Boolean).join(" · "),
    cifras: `${dinero(d.compras)} de ${d.meta > 0 ? dinero(d.meta) : "sin meta"}`,
    pct: numero(d.pct) === null ? "—" : pct1(d.pct),
    ancho: numero(d.pct) === null ? 0 : Math.min(100, d.pct),
    estado: numero(d.pct) === null ? null : estadoRitmo(ritmo),
  };
}

/** Un distribuidor como fila de "Avance vs meta" (del Sheet, al momento). */
export const filaDeDistribuidor = (d) => d && { sub: d.sub, nombre: d.id ? `${d.id} ${d.nombre}` : d.nombre, meta: d.meta, compras: d.compras, pct: d.pct };

/** "Sheet del budget leído a las 11:43" / "… el 24 dic"; sin lectura, null. */
export function textoLeido(leido, ahora = new Date()) {
  const t = Date.parse(leido ?? "");
  if (!Number.isFinite(t)) return null;
  const f = new Date(t);
  const zona = { timeZone: "America/Mexico_City" };
  const dia = (x) => x.toLocaleDateString("en-CA", zona);
  if (dia(f) === dia(ahora)) return `Sheet del budget leído a las ${f.toLocaleTimeString("es-MX", { ...zona, hour: "2-digit", minute: "2-digit", hour12: false })}`;
  return `Sheet del budget leído el ${f.toLocaleDateString("es-MX", { ...zona, day: "numeric", month: "short" })}`;
}

/** Qué decir si los distribuidores no se pudieron leer. */
export function avisoDistribuidores(error) {
  if (!error) return null;
  if (error === "sin_archivo") return "Falta decirle a la app cuál es el Sheet del budget.";
  if (error === "sin_permiso") return "Google no deja leer el Sheet del budget: reconecta Google en Ajustes › Correo.";
  return "No se pudo leer el Sheet del budget ahorita; se ve lo último que se leyó.";
}
