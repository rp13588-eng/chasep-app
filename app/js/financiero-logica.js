// Parámetros financieros (14-dic-2026; docs/financiero/contrato.md): lógica sin DOM, probada en
// tests/app/financiero-logica.test.mjs. Con la respuesta de GET /financiero arma todo lo que pinta #/financiero:
// filtros por red y periodo, comparación, semáforo, grupos por subterritorio o compañía, distribuidores con
// "en riesgo", meses que no han llegado y la serie de la gráfica. El Worker no calcula vistas: todo sale de aquí.
import { ZONA } from "./config.js";

export const REDES = [
  { id: "chasep", nombre: "CHASEP" },
  { id: "mejab", nombre: "MEJAB" },
  { id: "global", nombre: "CHASEP Global" },
];
const REDES_BASE = ["chasep", "mejab"];

/** Los 6 indicadores con su meta. `sentido`: "mayor" (≥ meta cumple) o "menor" (≤ meta cumple). */
export const INDICADORES = [
  { id: "financiamiento", nombre: "Financiamiento", corto: "Financ.", meta: 80, sentido: "mayor", pct: true },
  { id: "reserva", nombre: "Reserva", corto: "Reserva", meta: 20, sentido: "mayor", pct: true },
  { id: "mor030", nombre: "Morosidad 0-30", corto: "Mor 0-30", meta: 10, sentido: "menor", pct: true },
  { id: "mor31", nombre: "Morosidad 31+", corto: "Mor 31+", meta: 7, sentido: "menor", pct: true },
  { id: "cesiones", nombre: "Cesiones", corto: "Ces.", meta: 1.2, sentido: "menor", pct: true },
  { id: "markup", nombre: "Mark Up", corto: "Mark Up", meta: 3.2, sentido: "mayor", pct: false },
];
const IDS = INDICADORES.map((i) => i.id);
const POR_ID = new Map(INDICADORES.map((i) => [i.id, i]));
export const indicador = (id) => POR_ID.get(id) ?? null;

/** Lo que se suma por grupo (sub, compañía): reserva y mark up solo van por distribuidor y territorio. */
export const EN_GRUPOS = ["financiamiento", "mor030", "mor31", "cesiones"];
const PESADOS = ["mor030", "mor31", "cesiones"];

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const MESES_LARGOS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const MENOS = "−";
export const SIN_CLASIFICAR = "Sin clasificar";

const num = (n) => (typeof n === "number" && Number.isFinite(n) ? n : null);
export const esPeriodo = (p) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(p ?? ""));
const esFecha = (f) => /^\d{4}-\d{2}-\d{2}/.test(String(f ?? ""));

/** "2026-01" + (−2) = "2025-11". */
export function sumarMeses(periodo, n) {
  const [a, m] = String(periodo).split("-").map(Number);
  const t = a * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

/** "2026-09" → "sep 2026"; con `largo`, "septiembre 2026". */
export function nombreMes(periodo, { largo = false, anio = true } = {}) {
  if (!esPeriodo(periodo)) return "";
  const i = Number(periodo.slice(5, 7)) - 1;
  const mes = (largo ? MESES_LARGOS : MESES)[i];
  return anio ? `${mes} ${periodo.slice(0, 4)}` : mes;
}

/** "2026-10-14" → "14 oct". */
export function fechaCorta(iso) {
  if (!esFecha(iso)) return "";
  const s = String(iso);
  const m = Number(s.slice(5, 7));
  if (m < 1 || m > 12) return "";
  return `${Number(s.slice(8, 10))} ${MESES[m - 1]}`;
}

/** Una cifra: porcentaje "41.5%" (con `exacto`, "41.52%", como lo escribe HyCite) o Mark Up "3.30"; sin dato, "—". */
export function formatear(v, ind, { exacto = false } = {}) {
  const x = num(v);
  if (x === null) return "—";
  const i = typeof ind === "string" ? indicador(ind) : ind;
  const t = Math.abs(x).toFixed(i?.pct === false || exacto ? 2 : 1);
  const signo = x < 0 && Number(t) !== 0 ? MENOS : "";
  return `${signo}${t}${i?.pct === false ? "" : "%"}`;
}

/** "meta ≥ 80%", "meta ≤ 1.2%", "meta ≥ 3.2". */
export function textoMeta(ind) {
  return `meta ${ind.sentido === "mayor" ? "≥" : "≤"} ${ind.meta}${ind.pct ? "%" : ""}`;
}

/** Cartera en pesos: "$2.65 M" desde un millón; abajo, "$950 mil"; sin dato, "—". */
export function cartera(n) {
  const v = num(n);
  if (v === null) return "—";
  const a = Math.abs(v);
  const s = v < 0 ? MENOS : "";
  if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(2)} M`;
  if (a >= 1e3) return `${s}$${Math.round(a / 1e3)} mil`;
  return `${s}$${Math.round(a)}`;
}

/** Cartera en millones con un decimal para las tablas ("7.4"). */
export const millones = (n) => (num(n) === null ? "—" : (n / 1e6).toFixed(1));

const EPS = 1e-9;

/**
 * Semáforo: verde cumple la meta; ámbar no la cumple pero está a menos de 15 % de ella (relativo a la meta);
 * rojo lo demás. Sin dato, null.
 */
export function semaforo(v, ind) {
  const x = num(v);
  const i = typeof ind === "string" ? indicador(ind) : ind;
  if (x === null || !i) return null;
  const falta = i.sentido === "mayor" ? i.meta - x : x - i.meta;
  if (falta <= EPS) return "verde";
  return falta / i.meta < 0.15 - EPS ? "ambar" : "rojo";
}

/** Cambio contra la comparación: flecha y si es mejor o peor según el sentido de la meta. */
export function delta(actual, antes, ind) {
  const a = num(actual);
  const b = num(antes);
  const i = typeof ind === "string" ? indicador(ind) : ind;
  if (a === null || b === null || !i) return null;
  const dif = a - b;
  if (Math.abs(dif) < (i.pct ? 0.05 : 0.005)) return { dif: 0, flecha: "=", juicio: "igual" };
  const sube = dif > 0;
  const mejor = i.sentido === "mayor" ? sube : !sube;
  return { dif, flecha: sube ? "▲" : "▼", juicio: mejor ? "mejor" : "peor" };
}

function tabla(t) {
  if (!t || !Array.isArray(t.campos) || !Array.isArray(t.filas)) return [];
  return t.filas.filter(Array.isArray).map((f) => Object.fromEntries(t.campos.map((c, i) => [c, f[i] ?? null])));
}

/**
 * La respuesta de GET /financiero, limpia: distribuidores y riesgo como objetos, sin filas raras, y sin los
 * distribuidores de los meses con `dist_dudoso` (su Excel trae distribuidores de otro territorio).
 */
export function normalizar(datos) {
  const territorio = (Array.isArray(datos?.territorio) ? datos.territorio : [])
    .filter((f) => f && REDES_BASE.includes(f.red) && esPeriodo(f.periodo));
  const dudosos = new Set(territorio.filter((f) => f.dist_dudoso).map((f) => `${f.red}|${f.periodo}`));
  const distribuidores = tabla(datos?.distribuidores)
    .filter((d) => d.dist !== null && REDES_BASE.includes(d.red) && esPeriodo(d.periodo) && !dudosos.has(`${d.red}|${d.periodo}`))
    .map((d) => {
      const f = { ...d, dist: String(d.dist) };
      // Formatos A y B: sin columna de financiamiento, pero con las órdenes.
      if (num(f.financiamiento) === null && num(f.ord_tot) > 0 && num(f.ord_fin) !== null) f.financiamiento = (f.ord_fin / f.ord_tot) * 100;
      return f;
    });
  const riesgo = tabla(datos?.riesgo)
    .filter((r) => r.dist !== null && esFecha(r.fecha))
    .map((r) => ({ ...r, dist: String(r.dist), fecha: String(r.fecha).slice(0, 10) }));
  const estructura = datos?.estructura && typeof datos.estructura === "object" ? datos.estructura : {};
  const correos = (Array.isArray(datos?.correos) ? datos.correos : []).filter((c) => c && esPeriodo(c.periodo));
  return {
    actualizado: datos?.actualizado ?? null,
    territorio,
    distribuidores,
    riesgo,
    estructura,
    correos,
    promedioNacional: num(datos?.promedio_nacional),
    dudosos,
  };
}

const PRIORIDAD = { excel: 0, imagen: 1, calculado: 2, grafica: 3 };

/** La fila oficial de una red en un mes; si hay varias fuentes, manda el Excel y lo que falte sale de las otras. */
export function filaRed(n, red, periodo) {
  const filas = n.territorio.filter((f) => f.red === red && f.periodo === periodo)
    .sort((a, b) => (PRIORIDAD[a.fuente] ?? 9) - (PRIORIDAD[b.fuente] ?? 9));
  if (!filas.length) return null;
  const base = { ...filas[0] };
  for (const k of [...IDS, "cxc", "ord_fin", "ord_tot"]) {
    if (num(base[k]) !== null) continue;
    const otra = filas.find((f) => num(f[k]) !== null);
    base[k] = otra ? otra[k] : null;
  }
  base.dist_dudoso = filas.some((f) => f.dist_dudoso);
  base.llego = filas.map((f) => f.llego).filter(esFecha).sort().pop() ?? null;
  return base;
}

/** Los distribuidores de una red (global: las dos) en un mes, sin los de meses dudosos. */
export function distDe(n, red, periodo) {
  const redes = red === "global" ? REDES_BASE : [red];
  return n.distribuidores.filter((d) => d.periodo === periodo && redes.includes(d.red));
}

/** Σ(v × cxc) ÷ Σ cxc de quienes traen el dato; sin cartera, null. */
function pesado(filas, id, peso = (f) => num(f.cxc)) {
  let s = 0;
  let w = 0;
  for (const f of filas) {
    const v = num(f[id]);
    const p = peso(f);
    if (v === null || p === null || p <= 0) continue;
    s += v * p;
    w += p;
  }
  return w > 0 ? s / w : null;
}

/** Σ financiadas ÷ Σ totales, en puntos. */
function porOrdenes(filas) {
  let fin = 0;
  let tot = 0;
  for (const f of filas) {
    if (num(f.ord_fin) === null || num(f.ord_tot) === null) return null;
    fin += f.ord_fin;
    tot += f.ord_tot;
  }
  return tot > 0 ? (fin / tot) * 100 : null;
}

const valoresDe = (f) => Object.fromEntries(IDS.map((id) => [id, num(f?.[id])]));

/**
 * Los 6 indicadores del territorio en un mes. Una red: su fila oficial. Global: financiamiento = Σ financiadas ÷
 * Σ totales; morosidad y cesiones pesadas por la cartera de los distribuidores; reserva y Mark Up pesadas por la
 * cartera de cada red (aprox.). Global sin alguna de las dos redes en ese mes: todo en null y `faltan` lo dice.
 */
export function territorio(n, red, periodo) {
  if (red !== "global") {
    const f = filaRed(n, red, periodo);
    if (!f) return null;
    return { red, periodo, valores: valoresDe(f), aprox: {}, llego: f.llego, fuente: f.fuente ?? null, dist_dudoso: f.dist_dudoso, faltan: [] };
  }
  const filas = REDES_BASE.map((r) => filaRed(n, r, periodo));
  const presentes = filas.filter(Boolean);
  if (!presentes.length) return null;
  const faltan = REDES_BASE.filter((_, i) => !filas[i]);
  const valores = Object.fromEntries(IDS.map((id) => [id, null]));
  const aprox = {};
  if (!faltan.length) {
    const dist = distDe(n, "global", periodo);
    const conDist = REDES_BASE.every((r) => dist.some((d) => d.red === r));
    // Peso de cada red: su cartera oficial o, si no viene, la suma de sus distribuidores.
    const cxcRed = new Map(filas.map((f) => {
      const propia = num(f.cxc);
      const suma = dist.filter((d) => d.red === f.red).reduce((s, d) => s + (num(d.cxc) ?? 0), 0);
      return [f.red, propia !== null && propia > 0 ? propia : suma > 0 ? suma : null];
    }));
    const porRed = (id) => (filas.every((f) => num(f[id]) !== null && cxcRed.get(f.red) !== null) ? pesado(filas, id, (f) => cxcRed.get(f.red)) : null);

    // La cifra oficial de cada red, pesada por sus órdenes totales (Σ financiadas ÷ Σ totales cuando la oficial es esa
    // cuenta); si a una red le faltan las órdenes, por las de sus distribuidores, y si no, por su cartera.
    const ordenes = (f) => {
      if (num(f.ord_tot) > 0) return f.ord_tot;
      const s = dist.filter((d) => d.red === f.red).reduce((a, d) => a + (num(d.ord_tot) ?? 0), 0);
      return s > 0 ? s : null;
    };
    valores.financiamiento = filas.every((f) => num(f.financiamiento) !== null && ordenes(f) !== null)
      ? pesado(filas, "financiamiento", ordenes)
      : porRed("financiamiento") ?? porOrdenes(filas) ?? (conDist ? porOrdenes(dist.filter((d) => num(d.ord_tot) !== null)) : null);
    if (valores.financiamiento !== null) aprox.financiamiento = true;
    for (const id of PESADOS) {
      valores[id] = conDist ? pesado(dist, id) : null;
      if (valores[id] === null) {
        valores[id] = porRed(id);
        if (valores[id] !== null) aprox[id] = true;
      }
    }
    for (const id of ["reserva", "markup"]) {
      valores[id] = porRed(id);
      if (valores[id] !== null) aprox[id] = true;
    }
  }
  return {
    red,
    periodo,
    valores,
    aprox,
    llego: presentes.map((f) => f.llego).filter(esFecha).sort().pop() ?? null,
    fuente: "global",
    dist_dudoso: presentes.some((f) => f.dist_dudoso),
    faltan,
  };
}

/** Meses con territorio de la red (global: de cualquiera), del más nuevo al más viejo. Sin la gráfica, salvo `conGrafica`. */
export function periodos(n, red, { conGrafica = false } = {}) {
  const redes = red === "global" ? REDES_BASE : [red];
  const set = new Set(n.territorio.filter((f) => redes.includes(f.red) && (conGrafica || f.fuente !== "grafica")).map((f) => f.periodo));
  return [...set].sort().reverse();
}

/** Opciones de "Comparar contra": mes anterior disponible, mismo mes del año anterior u otro mes. */
export function opcionesComparar(n, red, periodo) {
  return [
    { valor: "anterior", texto: "Mes anterior" },
    { valor: "anio", texto: "Mismo mes del año anterior" },
    ...periodos(n, red, { conGrafica: true }).filter((p) => p !== periodo).map((p) => ({ valor: p, texto: nombreMes(p) })),
  ];
}

/** El mes contra el que se compara: "anterior" (el último con datos antes del elegido), "anio" (12 meses antes) o "AAAA-MM". */
export function periodoComparado(n, red, periodo, comparar = "anterior") {
  if (!esPeriodo(periodo)) return null;
  if (comparar === "anio") return sumarMeses(periodo, -12);
  if (esPeriodo(comparar)) return comparar === periodo ? null : comparar;
  return periodos(n, red, { conGrafica: true }).find((p) => p < periodo) ?? null;
}

/** Los 6 KPI del territorio: valor, semáforo, meta y el cambio contra la comparación. */
export function kpis(n, { red, periodo, comparar = "anterior" }) {
  const actual = territorio(n, red, periodo);
  const comparado = periodoComparado(n, red, periodo, comparar);
  const antes = comparado ? territorio(n, red, comparado) : null;
  const mismoAnio = comparado && comparado.slice(0, 4) === String(periodo).slice(0, 4);
  return {
    actual,
    comparado,
    etiquetaComparado: comparado ? nombreMes(comparado, { anio: !mismoAnio }) : "",
    items: INDICADORES.map((ind) => {
      const v = actual?.valores[ind.id] ?? null;
      const a = antes?.valores[ind.id] ?? null;
      return {
        ...ind,
        valor: v,
        texto: formatear(v, ind, { exacto: true }),
        semaforo: semaforo(v, ind),
        meta: textoMeta(ind),
        aprox: Boolean(actual?.aprox?.[ind.id]),
        antes: a,
        antesTexto: a === null ? null : formatear(a, ind, { exacto: true }),
        delta: delta(v, a, ind),
      };
    }),
  };
}

/** La clasificación de un distribuidor (hoja de distribuciones); el que no está ahí va como "Sin clasificar". */
export function clasificacion(n, dist) {
  const e = n.estructura[dist];
  return {
    nombre: e?.nombre || null,
    sub: e?.sub || null,
    compania: e?.compania ? String(e.compania) : null,
    compania_nombre: e?.compania_nombre || null,
    nivel: e?.nivel || null,
    red: e?.red ? String(e.red).toLowerCase() : null,
  };
}

/**
 * Los distribuidores de un mes por subterritorio (`por: "sub"`) o compañía (`por: "compania"`, que se puede filtrar
 * por `sub`). Cartera sumada; financiamiento = Σ financiadas ÷ Σ totales (aprox.); morosidad y cesiones pesadas por
 * cartera; reserva y Mark Up no van ("—"). De mayor a menor cartera, "Sin clasificar" al final.
 */
export function grupos(n, { red, periodo, por = "sub", sub = null }) {
  let dist = distDe(n, red, periodo);
  if (sub) dist = dist.filter((d) => (clasificacion(n, d.dist).sub ?? SIN_CLASIFICAR) === sub);
  const mapa = new Map();
  for (const d of dist) {
    const c = clasificacion(n, d.dist);
    const clave = (por === "compania" ? c.compania : c.sub) ?? "";
    if (!mapa.has(clave)) {
      const nombre = clave === "" ? SIN_CLASIFICAR : por === "compania" ? c.compania_nombre || clave : clave;
      mapa.set(clave, { clave, nombre, sub: por === "compania" ? c.sub : null, filas: [] });
    }
    mapa.get(clave).filas.push(d);
  }
  const filas = [...mapa.values()].map((g) => {
    const cxc = g.filas.reduce((s, d) => s + (num(d.cxc) ?? 0), 0);
    const valores = {
      financiamiento: porOrdenes(g.filas.filter((d) => num(d.ord_tot) !== null)),
      reserva: null,
      mor030: pesado(g.filas, "mor030"),
      mor31: pesado(g.filas, "mor31"),
      cesiones: pesado(g.filas, "cesiones"),
      markup: null,
    };
    return {
      clave: g.clave,
      nombre: g.nombre,
      sinClasificar: g.clave === "",
      n: g.filas.length,
      cxc,
      valores,
      semaforos: Object.fromEntries(IDS.map((id) => [id, semaforo(valores[id], id)])),
    };
  });
  filas.sort((a, b) => a.sinClasificar - b.sinClasificar || b.cxc - a.cxc || a.nombre.localeCompare(b.nombre));
  return {
    filas,
    // La cuenta de todo el territorio con los distribuidores, para compararla con la cifra oficial de HyCite.
    financiamientoCalculado: porOrdenes(dist.filter((d) => num(d.ord_tot) !== null)),
  };
}

/** Lo que más pesa en los grupos: la cesión más alta y la morosidad 31+ más alta (si no cumplen) y el mejor financiamiento. */
export function loMasPesa(filas) {
  const lista = (filas ?? []).filter((f) => !f.sinClasificar);
  if (lista.length < 2) return [];
  const extremo = (id, mayor) => lista.filter((f) => f.valores[id] !== null)
    .reduce((m, f) => (m === null || (mayor ? f.valores[id] > m.valores[id] : f.valores[id] < m.valores[id]) ? f : m), null);
  const out = [];
  const ces = extremo("cesiones", true);
  if (ces && semaforo(ces.valores.cesiones, "cesiones") !== "verde") out.push({ nombre: ces.nombre, texto: `Cesiones ${formatear(ces.valores.cesiones, "cesiones")} · la más alta`, tono: "baja" });
  const mor = extremo("mor31", true);
  if (mor && semaforo(mor.valores.mor31, "mor31") !== "verde") out.push({ nombre: mor.nombre, texto: `Moros. 31+ ${formatear(mor.valores.mor31, "mor31")}`, tono: "baja" });
  const fin = extremo("financiamiento", true);
  if (fin) out.push({ nombre: fin.nombre, texto: `Financ. ${formatear(fin.valores.financiamiento, "financiamiento")} · el más alto`, tono: "sube" });
  return out;
}

/**
 * La fecha de "en riesgo" que vale para un mes: la más reciente que no pasa del fin del mes elegido; si todas son
 * posteriores, la más reciente.
 */
export function fechaRiesgo(n, periodo) {
  const fechas = [...new Set(n.riesgo.map((r) => r.fecha))].sort().reverse();
  if (!fechas.length) return null;
  const fin = `${periodo}-31`;
  return fechas.find((f) => f <= fin) ?? fechas[0];
}

/** ¿El distribuidor que solo viene en el correo de fortalecimiento es de esta red? Sin dato, se toma como CHASEP. */
function deLaRed(c, red) {
  if (red === "global") return true;
  const r = c.red ?? "";
  if (r.includes("mejab")) return red === "mejab";
  return red === "chasep";
}

const ORDENES = new Set(["cartera", ...IDS]);

/**
 * Lista de distribuidores de un mes: los del informe más los que solo vienen en el correo de fortalecimiento.
 * `orden`: "cartera" (mayor primero) o un indicador (el peor primero, según su meta); sin dato, al final.
 * `riesgoCalculado`: la marca salió de la regla reserva real < 15 % (antes de oct-2026 el correo no la trae).
 */
export function distribuidores(n, { red, periodo, orden = "cartera", soloRiesgo = false, sub = null, compania = null }) {
  const fecha = fechaRiesgo(n, periodo);
  const riesgo = new Map(n.riesgo.filter((r) => r.fecha === fecha).map((r) => [r.dist, r]));
  const filasMes = new Map(distDe(n, red, periodo).map((d) => [d.dist, d]));
  for (const r of riesgo.values()) {
    if (!filasMes.has(r.dist) && deLaRed(clasificacion(n, r.dist), red)) filasMes.set(r.dist, { dist: r.dist, soloRiesgo: true });
  }
  let filas = [...filasMes.values()].map((d) => {
    const r = riesgo.get(d.dist) ?? null;
    const c = clasificacion(n, d.dist);
    const valores = valoresDe(d);
    if (valores.reserva === null) valores.reserva = num(r?.reserva_pct);
    return {
      dist: d.dist,
      nombre: c.nombre,
      sub: c.sub ?? SIN_CLASIFICAR,
      compania: c.compania,
      compania_nombre: c.compania_nombre,
      nivel: c.nivel,
      cxc: num(d.cxc) ?? num(r?.cxc),
      valores,
      semaforos: Object.fromEntries(IDS.map((id) => [id, semaforo(valores[id], id)])),
      enRiesgo: r?.en_riesgo === true,
      riesgoCalculado: r?.en_riesgo === true && r?.calculado === true,
      soloFortalecimiento: Boolean(d.soloRiesgo),
    };
  });
  if (sub) filas = filas.filter((f) => f.sub === sub);
  if (compania !== null && compania !== undefined) filas = filas.filter((f) => (f.compania ?? "") === compania);
  const conCartera = filas.filter((f) => f.cxc !== null && f.cxc > 0).length;
  const enRiesgo = filas.filter((f) => f.enRiesgo).length;
  if (soloRiesgo) filas = filas.filter((f) => f.enRiesgo);
  const o = ORDENES.has(orden) ? orden : "cartera";
  const ind = indicador(o);
  const clave = (f) => (o === "cartera" ? f.cxc : f.valores[o]);
  filas.sort((a, b) => {
    const x = clave(a);
    const y = clave(b);
    if (x === null || y === null) return (x === null) - (y === null) || (b.cxc ?? -Infinity) - (a.cxc ?? -Infinity);
    const d = o === "cartera" || ind.sentido === "menor" ? y - x : x - y;
    return d || (b.cxc ?? -Infinity) - (a.cxc ?? -Infinity) || a.dist.localeCompare(b.dist);
  });
  return {
    fecha,
    calculado: [...riesgo.values()].some((r) => r.calculado === true),
    filas,
    conCartera,
    enRiesgo,
  };
}

const fmtDia = new Intl.DateTimeFormat("en-CA", { timeZone: ZONA, year: "numeric", month: "2-digit", day: "2-digit" });

/** `hoy`: "AAAA-MM-DD" o un Date (se lee en la hora de CDMX). */
export function partesHoy(hoy = new Date()) {
  const s = typeof hoy === "string" ? hoy : fmtDia.format(hoy);
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (!m) return null;
  return { anio: Number(m[1]), mes: Number(m[2]), dia: Number(m[3]) };
}

/** El último informe que ya debió llegar: el del mes anterior desde el día 16; antes, el de dos meses atrás. */
export function ultimoDebido(hoy = new Date()) {
  const p = partesHoy(hoy);
  if (!p) return null;
  const actual = `${p.anio}-${String(p.mes).padStart(2, "0")}`;
  return sumarMeses(actual, p.dia >= 16 ? -1 : -2);
}

/** Los meses que llegaron de una red: con fila de territorio (sin la gráfica) o con su correo de informe. */
function llegados(n, red) {
  const set = new Set(n.territorio.filter((f) => f.red === red && f.fuente !== "grafica").map((f) => f.periodo));
  for (const c of n.correos) if (c.tipo === "informe" && c.red === red) set.add(c.periodo);
  return set;
}

/**
 * Los informes que no han llegado (no es error): cada mes entre el primero que hay y el último que ya debió llegar.
 * En global, una lista por red.
 */
export function mesesFaltantes(n, red, hoy = new Date()) {
  if (red === "global") return Object.fromEntries(REDES_BASE.map((r) => [r, mesesFaltantes(n, r, hoy)]));
  const set = llegados(n, red);
  const ultimo = ultimoDebido(hoy);
  if (!set.size || !ultimo) return [];
  const primero = [...set].sort()[0];
  const faltan = [];
  for (let p = primero; p <= ultimo; p = sumarMeses(p, 1)) if (!set.has(p)) faltan.push(p);
  return faltan;
}

/** Los informes que llegaron pero no se pudieron leer (y no tienen cifras de otra fuente). */
export function mesesConError(n, red) {
  const redes = red === "global" ? REDES_BASE : [red];
  const conDatos = new Set(n.territorio.filter((f) => redes.includes(f.red) && f.fuente !== "grafica").map((f) => `${f.red}|${f.periodo}`));
  return n.correos
    .filter((c) => c.tipo === "informe" && redes.includes(c.red) && c.estado && c.estado !== "ok" && !conDatos.has(`${c.red}|${c.periodo}`))
    .map((c) => ({ red: c.red, periodo: c.periodo, estado: c.estado }))
    .sort((a, b) => a.periodo.localeCompare(b.periodo));
}

const unir = (xs) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} y ${xs[xs.length - 1]}`);

/** ["2025-12", "2026-01", "2026-02"] → "dic 2025, ene y feb 2026". */
export function textoMeses(lista) {
  const porAnio = new Map();
  for (const p of [...(lista ?? [])].filter(esPeriodo).sort()) {
    const a = p.slice(0, 4);
    if (!porAnio.has(a)) porAnio.set(a, []);
    porAnio.get(a).push(nombreMes(p, { anio: false }));
  }
  return [...porAnio].map(([a, meses]) => `${unir(meses)} ${a}`).join(", ");
}

/**
 * La serie mensual de financiamiento para la gráfica, desde `desde` (o el primer mes con dato, si es después) hasta
 * el último mes con dato o el último que ya debió llegar. Un mes sin dato va con `valor: null` (hueco gris).
 */
export function serieFinanciamiento(n, red, hoy = new Date(), desde = "2023-01") {
  const conDato = periodos(n, red, { conGrafica: true })
    .filter((p) => p >= desde && (territorio(n, red, p)?.valores.financiamiento ?? null) !== null)
    .sort();
  if (!conDato.length) return [];
  const ultimo = ultimoDebido(hoy);
  const hasta = ultimo && ultimo > conDato[conDato.length - 1] ? ultimo : conDato[conDato.length - 1];
  const serie = [];
  for (let p = conDato[0]; p <= hasta; p = sumarMeses(p, 1)) {
    serie.push({ periodo: p, valor: territorio(n, red, p)?.valores.financiamiento ?? null });
  }
  return serie;
}

const r1 = (x) => Math.round(x * 10) / 10;

/**
 * Coordenadas de la gráfica (SVG de `ancho` × `alto`): tramos de línea sin huecos (un tramo de un punto se pinta
 * como punto), los huecos grises abajo, las marcas de año y la línea del promedio nacional (solo si hay dato).
 */
export function geometriaGrafica(serie, { ancho = 320, alto = 120, promedio = null } = {}) {
  if (!Array.isArray(serie) || !serie.length) return null;
  const valores = serie.map((s) => num(s.valor)).filter((v) => v !== null);
  const prom = num(promedio);
  if (!valores.length) return null;
  const todos = prom === null ? valores : [...valores, prom];
  let min = Math.max(0, Math.floor((Math.min(...todos) - 5) / 10) * 10);
  let max = Math.min(100, Math.ceil((Math.max(...todos) + 5) / 10) * 10);
  if (max <= min) { min = Math.max(0, max - 10); max = min + 10; }
  const izq = 10;
  const der = 10;
  const arr = 8;
  const abj = 22;
  const base = alto - abj;
  const paso = serie.length > 1 ? (ancho - izq - der) / (serie.length - 1) : 0;
  const x = (i) => r1(serie.length > 1 ? izq + i * paso : ancho / 2);
  const y = (v) => r1(arr + ((max - v) / (max - min)) * (base - arr));
  const tramos = [];
  let tramo = null;
  const huecos = [];
  serie.forEach((s, i) => {
    const v = num(s.valor);
    if (v === null) {
      tramo = null;
      huecos.push({ x: x(i), y: r1(base + 6), periodo: s.periodo });
      return;
    }
    if (!tramo) tramos.push((tramo = []));
    tramo.push({ x: x(i), y: y(v), periodo: s.periodo, valor: v });
  });
  const anios = serie.map((s, i) => ({ s, i }))
    .filter(({ s, i }) => i === 0 || s.periodo.endsWith("-01"))
    .map(({ s, i }) => ({ x: x(i), texto: s.periodo.slice(0, 4) }))
    // Si el primer mes no es enero, su año queda pegado al siguiente: solo si hay espacio.
    .filter((a, i, xs) => i === xs.length - 1 || xs[i + 1].x - a.x >= 24);
  return {
    ancho,
    alto,
    min,
    max,
    tramos,
    huecos,
    anios,
    yAnios: alto - 2,
    promedio: prom === null ? null : { y: y(prom), texto: `promedio nacional ${formatear(prom, "financiamiento")}` },
  };
}

/** El subtítulo de la pantalla: "Informe de septiembre 2026 · llegó 14 oct". */
export function textoInforme(t) {
  if (!t) return "";
  const llego = fechaCorta(t.llego);
  return `Informe de ${nombreMes(t.periodo, { largo: true })}${llego ? ` · llegó ${llego}` : ""}`;
}

export const AVISO_DUDOSO = "El Excel de ese mes trae distribuidores de otro territorio; se usan las cifras de la imagen y no hay detalle por distribuidor.";
export const QUE_ES_RIESGO = "En el correo de fortalecimiento de oct-2026, \"At Risk\" sale justo cuando la reserva real del distribuidor queda abajo de 15% de su cartera. La meta de reserva es 20%. Antes de oct-2026 el correo no trae la columna: la marca se calcula con esa regla.";
