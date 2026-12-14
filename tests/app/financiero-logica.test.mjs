// Parámetros financieros: datos inventados (el repo es público; las cifras reales no van aquí).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizar, territorio, periodos, periodoComparado, opcionesComparar, kpis, semaforo, delta, formatear, textoMeta, cartera,
  grupos, loMasPesa, distribuidores, fechaRiesgo, mesesFaltantes, mesesConError, ultimoDebido, textoMeses, serieFinanciamiento,
  geometriaGrafica, textoInforme, sumarMeses, nombreMes, INDICADORES, SIN_CLASIFICAR,
} from "../../app/js/financiero-logica.js";
import { analizar } from "../../app/js/rutas.js";
import { pestanaDeRuta } from "../../app/js/inicio-logica.js";

const fila = (red, periodo, v, extra = {}) => ({
  red, periodo, financiamiento: null, reserva: null, mor030: null, mor31: null, cesiones: null, markup: null, aprobacion: null,
  cxc: null, ord_fin: null, ord_tot: null, fuente: "excel", dist_dudoso: false, llego: null, ...v, ...extra,
});

const DATOS = {
  actualizado: "2026-12-14T10:00:00Z",
  territorio: [
    fila("chasep", "2025-09", { financiamiento: 50 }, { fuente: "grafica" }),
    fila("chasep", "2026-05", { financiamiento: 35, reserva: 21, mor030: 9.5, mor31: 6.5, cesiones: 1.1, markup: 3.3, cxc: 9e6, ord_fin: 35, ord_tot: 100 }, { llego: "2026-06-10" }),
    fila("chasep", "2026-06", { financiamiento: 30, reserva: 20, mor030: 11, mor31: 7, cesiones: 1.5, markup: 3.2 }, { fuente: "imagen", dist_dudoso: true, llego: "2026-07-12" }),
    fila("chasep", "2026-08", { financiamiento: 40, reserva: 22, mor030: 9, mor31: 6, cesiones: 1.0, markup: 3.3, cxc: 10e6, ord_fin: 40, ord_tot: 100 }, { llego: "2026-09-10" }),
    fila("chasep", "2026-09", { financiamiento: 36, reserva: 25, mor030: 10.5, mor31: 7.5, cesiones: 2.0, markup: 3.05, cxc: 12e6, ord_fin: 36, ord_tot: 100 }, { llego: "2026-10-14" }),
    fila("mejab", "2026-09", { financiamiento: 60, reserva: 15, mor030: 12, mor31: 5, cesiones: 0.5, markup: 3.5, cxc: 4e6, ord_fin: 60, ord_tot: 100 }, { llego: "2026-10-16" }),
    { red: "otra", periodo: "2026-09", financiamiento: 99 }, // red desconocida: fuera
    fila("chasep", "2026-13", { financiamiento: 1 }), // periodo raro: fuera
  ],
  distribuidores: {
    campos: ["red", "periodo", "dist", "cxc", "ord_fin", "ord_tot", "financiamiento", "reserva", "mor030", "mor31", "cesiones", "markup"],
    filas: [
      ["chasep", "2026-09", "1001", 6e6, 30, 50, 60, 21, 10, 8, 3, 3.2],
      ["chasep", "2026-09", "1002", 4e6, 4, 40, 10, 18, 12, 7, 1, 3.1],
      ["chasep", "2026-09", "1003", 2e6, 2, 10, null, 14, 9, 6, 0, null], // financiamiento de las órdenes: 20
      ["chasep", "2026-09", 1004, 1e6, 0, 0, null, null, null, null, null, null], // sin estructura, sin datos
      ["mejab", "2026-09", "2001", 4e6, 60, 100, 60, 15, 12, 5, 0.5, 3.5],
      ["chasep", "2026-06", "1001", 9e9, 1, 1, 100, 1, 1, 1, 1, 1], // mes dudoso: no se usa
    ],
  },
  riesgo: {
    campos: ["fecha", "dist", "en_riesgo", "calculado", "cxc", "reserva_pct", "cb6"],
    filas: [
      ["2026-08-20", "1003", true, true, 2e6, 14, 1.0],
      ["2026-08-20", "1002", false, true, 4e6, 18, 1.0],
      ["2026-10-06", "1003", true, false, 2e6, 13, 2.0],
      ["2026-10-06", "3001", true, false, 5e5, 12.8, 2.2],
      ["2026-10-06", "1001", false, false, 6e6, 21, 1.0],
    ],
  },
  estructura: {
    1001: { nombre: "Distribuidor Uno", sub: "ALFA", compania: "500", compania_nombre: "Compañía Quinientos", red: "CHASEP", nivel: "N1" },
    1002: { nombre: "Distribuidor Dos", sub: "ALFA", compania: "501", red: "CHASEP" },
    1003: { nombre: "Distribuidor Tres", sub: "BETA", compania: "502", compania_nombre: "Compañía Quinientos Dos", red: "CHASEP" },
    2001: { nombre: "Distribuidor MEJAB", sub: "GAMMA", compania: "600", red: "MEJAB" },
    3001: { nombre: "Distribuidor Riesgo", sub: "BETA", compania: "502", red: "CHASEP" },
  },
  correos: [
    { tipo: "informe", red: "chasep", periodo: "2026-07", llego: "2026-08-12", estado: "error", detalle: "sin adjunto" },
    { tipo: "fortalecimiento", red: "chasep", periodo: "2026-10", llego: "2026-10-06", estado: "ok", detalle: null },
  ],
};

const N = normalizar(DATOS);
const cerca = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg ?? ""} ${a} ≠ ${b}`);

test("normalizar: limpia filas raras y deja fuera los distribuidores de meses dudosos", () => {
  assert.equal(N.territorio.length, 6);
  assert.ok(N.dudosos.has("chasep|2026-06"));
  assert.equal(N.distribuidores.length, 5);
  assert.ok(N.distribuidores.every((d) => d.periodo !== "2026-06"));
  assert.equal(N.distribuidores.find((d) => d.dist === "1004").dist, "1004", "el número de distribuidor siempre es texto");
  cerca(N.distribuidores.find((d) => d.dist === "1003").financiamiento, 20, "sin columna, sale de las órdenes");
  const vacio = normalizar(null);
  assert.deepEqual([vacio.territorio, vacio.distribuidores, vacio.riesgo, vacio.correos], [[], [], [], []]);
  assert.equal(vacio.promedioNacional, null);
});

test("territorio de una red: la fila oficial tal cual", () => {
  const t = territorio(N, "chasep", "2026-09");
  assert.equal(t.valores.financiamiento, 36);
  assert.equal(t.valores.markup, 3.05);
  assert.deepEqual(t.aprox, {});
  assert.equal(t.llego, "2026-10-14");
  assert.equal(territorio(N, "mejab", "2026-08"), null);
  assert.equal(textoInforme(t), "Informe de septiembre 2026 · llegó 14 oct");
});

test("territorio global: financiamiento por órdenes, morosidad pesada por distribuidores, reserva y Mark Up aprox.", () => {
  const g = territorio(N, "global", "2026-09");
  cerca(g.valores.financiamiento, 48); // (36 + 60) / 200
  // Morosidad 0-30 pesada por la cartera de los distribuidores de las dos redes: (10·6 + 12·4 + 9·2 + 12·4) / 16
  cerca(g.valores.mor030, 174 / 16);
  cerca(g.valores.cesiones, (3 * 6 + 1 * 4 + 0 * 2 + 0.5 * 4) / 16);
  cerca(g.valores.reserva, (25 * 12 + 15 * 4) / 16); // por la cartera de cada red
  cerca(g.valores.markup, (3.05 * 12 + 3.5 * 4) / 16);
  assert.deepEqual(g.aprox, { financiamiento: true, reserva: true, markup: true });
  assert.equal(g.llego, "2026-10-16");
  assert.deepEqual(g.faltan, []);
  // Un mes sin MEJAB: global no inventa cifras y dice qué falta.
  const solo = territorio(N, "global", "2026-08");
  assert.deepEqual(solo.faltan, ["mejab"]);
  assert.ok(Object.values(solo.valores).every((v) => v === null));
});

test("global: el financiamiento oficial de cada red pesado por sus órdenes, aunque no sea la cuenta exacta", () => {
  const datos = structuredClone(DATOS);
  datos.territorio.find((f) => f.red === "chasep" && f.periodo === "2026-09").financiamiento = 36.3; // HyCite: 36.3, la cuenta: 36
  datos.territorio.find((f) => f.red === "mejab" && f.periodo === "2026-09").ord_tot = 50;
  cerca(territorio(normalizar(datos), "global", "2026-09").valores.financiamiento, (36.3 * 100 + 60 * 50) / 150);
  // Una red sin órdenes (de la imagen) ni distribuidores: por la cartera de cada red.
  const sinOrdenes = structuredClone(DATOS);
  const ch = sinOrdenes.territorio.find((f) => f.red === "chasep" && f.periodo === "2026-09");
  delete ch.ord_tot; delete ch.ord_fin;
  sinOrdenes.distribuidores.filas = sinOrdenes.distribuidores.filas.filter((f) => f[0] !== "chasep");
  cerca(territorio(normalizar(sinOrdenes), "global", "2026-09").valores.financiamiento, (36 * 12 + 60 * 4) / 16);
});

test("global sin detalle por distribuidor: morosidad pesada por la cartera de cada red, marcada aprox.", () => {
  const n = normalizar({ ...DATOS, distribuidores: { campos: [], filas: [] } });
  const g = territorio(n, "global", "2026-09");
  cerca(g.valores.mor030, (10.5 * 12 + 12 * 4) / 16);
  assert.equal(g.aprox.mor030, true);
});

test("periodos y comparación: mes anterior disponible, año anterior y otro mes", () => {
  assert.deepEqual(periodos(N, "chasep"), ["2026-09", "2026-08", "2026-06", "2026-05"]);
  assert.deepEqual(periodos(N, "chasep", { conGrafica: true }).at(-1), "2025-09");
  assert.deepEqual(periodos(N, "global"), ["2026-09", "2026-08", "2026-06", "2026-05"]);
  assert.equal(periodoComparado(N, "chasep", "2026-09", "anterior"), "2026-08");
  assert.equal(periodoComparado(N, "chasep", "2026-08", "anterior"), "2026-06", "salta el mes que no llegó");
  assert.equal(periodoComparado(N, "chasep", "2026-09", "anio"), "2025-09");
  assert.equal(periodoComparado(N, "chasep", "2026-09", "2026-05"), "2026-05");
  assert.equal(periodoComparado(N, "chasep", "2025-09", "anterior"), null);
  assert.deepEqual(opcionesComparar(N, "chasep", "2026-09").map((o) => o.valor), ["anterior", "anio", "2026-08", "2026-06", "2026-05", "2025-09"]);
});

test("kpis contra el mes anterior: mejor o peor según el sentido de la meta", () => {
  const k = kpis(N, { red: "chasep", periodo: "2026-09", comparar: "anterior" });
  assert.equal(k.comparado, "2026-08");
  assert.equal(k.etiquetaComparado, "ago");
  const por = Object.fromEntries(k.items.map((i) => [i.id, i]));
  assert.equal(por.financiamiento.texto, "36.00%"); // los KPI del territorio, con 2 decimales como HyCite
  assert.equal(por.financiamiento.semaforo, "rojo");
  assert.deepEqual([por.financiamiento.delta.flecha, por.financiamiento.delta.juicio], ["▼", "peor"]);
  assert.deepEqual([por.reserva.delta.flecha, por.reserva.delta.juicio], ["▲", "mejor"]);
  assert.deepEqual([por.mor030.delta.flecha, por.mor030.delta.juicio], ["▲", "peor"], "más morosidad es peor");
  assert.equal(por.markup.texto, "3.05");
  assert.equal(por.markup.antesTexto, "3.30");
  assert.equal(por.markup.semaforo, "ambar");
  assert.equal(por.cesiones.meta, "meta ≤ 1.2%");
});

test("kpis contra el año anterior: la gráfica solo trae financiamiento; lo demás sin comparación", () => {
  const k = kpis(N, { red: "chasep", periodo: "2026-09", comparar: "anio" });
  assert.equal(k.etiquetaComparado, "sep 2025");
  const por = Object.fromEntries(k.items.map((i) => [i.id, i]));
  assert.deepEqual([por.financiamiento.antes, por.financiamiento.delta.juicio], [50, "peor"]);
  assert.equal(por.reserva.delta, null);
  assert.equal(por.reserva.antesTexto, null);
  // Mejor al bajar: morosidad de 9.5 (may) a 9 (ago).
  const otro = kpis(N, { red: "chasep", periodo: "2026-08", comparar: "2026-05" });
  assert.equal(otro.items.find((i) => i.id === "mor030").delta.juicio, "mejor");
  assert.equal(otro.items.find((i) => i.id === "mor030").delta.flecha, "▼");
});

test("kpis global marca aprox. y un mes sin datos da guiones", () => {
  const k = kpis(N, { red: "global", periodo: "2026-09" });
  assert.equal(k.items.find((i) => i.id === "reserva").aprox, true);
  assert.equal(k.items.find((i) => i.id === "mor31").aprox, false);
  const vacio = kpis(N, { red: "mejab", periodo: "2020-01" });
  assert.equal(vacio.actual, null);
  assert.ok(vacio.items.every((i) => i.texto === "—" && i.semaforo === null && i.delta === null));
});

test("semáforo en los bordes de la meta (ámbar: a menos de 15 % de la meta)", () => {
  assert.equal(semaforo(80, "financiamiento"), "verde");
  assert.equal(semaforo(79.99, "financiamiento"), "ambar");
  assert.equal(semaforo(68.01, "financiamiento"), "ambar");
  assert.equal(semaforo(68, "financiamiento"), "rojo");
  assert.equal(semaforo(7, "mor31"), "verde");
  assert.equal(semaforo(8.04, "mor31"), "ambar");
  assert.equal(semaforo(8.05, "mor31"), "rojo");
  assert.equal(semaforo(1.2, "cesiones"), "verde");
  assert.equal(semaforo(1.37, "cesiones"), "ambar");
  assert.equal(semaforo(1.38, "cesiones"), "rojo");
  assert.equal(semaforo(3.2, "markup"), "verde");
  assert.equal(semaforo(2.73, "markup"), "ambar");
  assert.equal(semaforo(2.72, "markup"), "rojo");
  assert.equal(semaforo(-15.2, "reserva"), "rojo");
  assert.equal(semaforo(null, "reserva"), null);
  assert.equal(semaforo(NaN, "reserva"), null);
});

test("delta, formatos y metas", () => {
  assert.deepEqual(delta(10, 10.01, "mor030"), { dif: 0, flecha: "=", juicio: "igual" });
  assert.equal(delta(null, 3, "markup"), null);
  assert.equal(delta(3.25, 3.2, "markup").juicio, "mejor");
  assert.equal(formatear(-15.24, "reserva"), "−15.2%");
  assert.equal(formatear(null, "reserva"), "—");
  assert.equal(formatear(3.1, "markup"), "3.10");
  assert.deepEqual(INDICADORES.map(textoMeta), ["meta ≥ 80%", "meta ≥ 20%", "meta ≤ 10%", "meta ≤ 7%", "meta ≤ 1.2%", "meta ≥ 3.2"]);
  assert.equal(cartera(2654321), "$2.65 M");
  assert.equal(cartera(950000), "$950 mil");
  assert.equal(cartera(null), "—");
});

test("grupos por subterritorio: sumas del contrato y 'Sin clasificar' al final", () => {
  const g = grupos(N, { red: "chasep", periodo: "2026-09", por: "sub" });
  assert.deepEqual(g.filas.map((f) => f.nombre), ["ALFA", "BETA", SIN_CLASIFICAR]);
  const alfa = g.filas[0];
  assert.equal(alfa.cxc, 10e6);
  assert.equal(alfa.n, 2);
  cerca(alfa.valores.financiamiento, (34 / 90) * 100);
  cerca(alfa.valores.mor030, (10 * 6 + 12 * 4) / 10);
  cerca(alfa.valores.cesiones, (3 * 6 + 1 * 4) / 10);
  assert.equal(alfa.valores.reserva, null, "reserva no se suma por grupo");
  assert.equal(alfa.valores.markup, null, "Mark Up no se suma por grupo");
  assert.equal(alfa.semaforos.cesiones, "rojo");
  const sin = g.filas[2];
  assert.equal(sin.sinClasificar, true);
  assert.equal(sin.valores.financiamiento, null, "0 órdenes: sin financiamiento");
  assert.equal(sin.valores.mor030, null);
  cerca(g.financiamientoCalculado, (36 / 100) * 100);
});

test("grupos por compañía, filtrados por subterritorio; global junta las dos redes", () => {
  const g = grupos(N, { red: "chasep", periodo: "2026-09", por: "compania", sub: "ALFA" });
  assert.deepEqual(g.filas.map((f) => [f.clave, f.nombre]), [["500", "Compañía Quinientos"], ["501", "501"]]);
  const sin = grupos(N, { red: "chasep", periodo: "2026-09", por: "compania", sub: SIN_CLASIFICAR });
  assert.deepEqual(sin.filas.map((f) => f.nombre), [SIN_CLASIFICAR]);
  const global = grupos(N, { red: "global", periodo: "2026-09", por: "sub" });
  assert.deepEqual(global.filas.map((f) => f.nombre), ["ALFA", "GAMMA", "BETA", SIN_CLASIFICAR]);
  // Un mes dudoso no tiene detalle por distribuidor.
  assert.deepEqual(grupos(N, { red: "chasep", periodo: "2026-06", por: "sub" }).filas, []);
});

test("lo que más pesa: la cesión y la morosidad 31+ más altas y el mejor financiamiento", () => {
  const g = grupos(N, { red: "global", periodo: "2026-09", por: "sub" });
  const l = loMasPesa(g.filas);
  assert.equal(l[0].nombre, "ALFA");
  assert.match(l[0].texto, /^Cesiones 2\.2%/);
  assert.equal(l[1].nombre, "ALFA");
  assert.equal(l.at(-1).nombre, "GAMMA");
  assert.equal(l.at(-1).tono, "sube");
  assert.deepEqual(loMasPesa([]), []);
});

test("riesgo: la fecha más reciente que no pasa del fin del mes, o la más reciente si todas son posteriores", () => {
  assert.equal(fechaRiesgo(N, "2026-09"), "2026-08-20");
  assert.equal(fechaRiesgo(N, "2026-10"), "2026-10-06");
  assert.equal(fechaRiesgo(N, "2026-08"), "2026-08-20");
  assert.equal(fechaRiesgo(N, "2026-01"), "2026-10-06");
  assert.equal(fechaRiesgo(normalizar({}), "2026-09"), null);
});

test("distribuidores: riesgo calculado (antes de oct-2026) contra el del correo", () => {
  const sep = distribuidores(N, { red: "chasep", periodo: "2026-09" });
  assert.equal(sep.fecha, "2026-08-20");
  assert.equal(sep.calculado, true);
  const tres = sep.filas.find((f) => f.dist === "1003");
  assert.deepEqual([tres.enRiesgo, tres.riesgoCalculado], [true, true]);
  assert.deepEqual(sep.filas.map((f) => f.dist), ["1001", "1002", "1003", "1004"], "por cartera, mayor primero");
  assert.equal(sep.conCartera, 4);
  assert.equal(sep.enRiesgo, 1);
  assert.equal(sep.filas[0].nombre, "Distribuidor Uno");
  assert.equal(sep.filas[0].nivel, "N1");
  assert.equal(sep.filas[3].sub, SIN_CLASIFICAR);

  const oct = distribuidores(N, { red: "chasep", periodo: "2026-10" });
  assert.equal(oct.calculado, false);
  const r = oct.filas.find((f) => f.dist === "3001");
  assert.deepEqual([r.enRiesgo, r.riesgoCalculado, r.soloFortalecimiento], [true, false, true]);
  assert.equal(r.valores.reserva, 12.8, "la reserva sale del correo de fortalecimiento");
  assert.equal(r.valores.financiamiento, null);
  assert.equal(r.cxc, 5e5);
  assert.equal(distribuidores(N, { red: "mejab", periodo: "2026-10" }).filas.length, 0, "los del correo de 13588 no van en MEJAB");
});

test("distribuidores: solo en riesgo, filtros por sub y compañía, y orden por indicador (peor primero)", () => {
  const solo = distribuidores(N, { red: "chasep", periodo: "2026-10", soloRiesgo: true });
  assert.deepEqual(solo.filas.map((f) => f.dist), ["1003", "3001"]);
  assert.equal(solo.enRiesgo, 2);
  assert.deepEqual(distribuidores(N, { red: "chasep", periodo: "2026-09", sub: "ALFA" }).filas.map((f) => f.dist), ["1001", "1002"]);
  assert.deepEqual(distribuidores(N, { red: "chasep", periodo: "2026-09", compania: "502" }).filas.map((f) => f.dist), ["1003"]);
  // Financiamiento: menor primero; sin dato al final.
  assert.deepEqual(distribuidores(N, { red: "chasep", periodo: "2026-09", orden: "financiamiento" }).filas.map((f) => f.dist), ["1002", "1003", "1001", "1004"]);
  // Morosidad 0-30: mayor primero.
  assert.deepEqual(distribuidores(N, { red: "chasep", periodo: "2026-09", orden: "mor030" }).filas.map((f) => f.dist), ["1002", "1001", "1003", "1004"]);
  // Global junta las dos redes.
  assert.ok(distribuidores(N, { red: "global", periodo: "2026-09" }).filas.some((f) => f.dist === "2001"));
});

test("distribuidores vacío: la pantalla sigue con el territorio", () => {
  const n = normalizar({ territorio: DATOS.territorio, distribuidores: { campos: [], filas: [] } });
  assert.equal(territorio(n, "chasep", "2026-09").valores.financiamiento, 36);
  assert.deepEqual(grupos(n, { red: "chasep", periodo: "2026-09" }).filas, []);
  const d = distribuidores(n, { red: "chasep", periodo: "2026-09" });
  assert.deepEqual([d.filas, d.fecha], [[], null]);
});

test("meses que faltan: antes y después del día 16", () => {
  assert.equal(ultimoDebido("2026-12-15"), "2026-10");
  assert.equal(ultimoDebido("2026-12-16"), "2026-11");
  assert.equal(ultimoDebido("2026-01-03"), "2025-11");
  // Llegaron may, jun, ago, sep (jul llegó con error: no cuenta como faltante). La gráfica no cuenta.
  assert.deepEqual(mesesFaltantes(N, "chasep", "2026-12-15"), ["2026-10"]);
  assert.deepEqual(mesesFaltantes(N, "chasep", "2026-12-16"), ["2026-10", "2026-11"]);
  assert.deepEqual(mesesFaltantes(N, "chasep", "2026-10-14"), [], "sep aún no debía llegar");
  assert.deepEqual(mesesFaltantes(N, "global", "2026-12-16"), { chasep: ["2026-10", "2026-11"], mejab: ["2026-10", "2026-11"] });
  assert.deepEqual(mesesFaltantes(normalizar({}), "chasep", "2026-12-16"), []);
  assert.deepEqual(mesesConError(N, "chasep"), [{ red: "chasep", periodo: "2026-07", estado: "error" }]);
  assert.equal(textoMeses(["2026-10", "2025-12", "2026-01", "2026-07"]), "dic 2025, ene, jul y oct 2026");
  assert.equal(textoMeses([]), "");
});

test("serie de financiamiento con huecos y su gráfica", () => {
  const s = serieFinanciamiento(N, "chasep", "2026-12-14");
  assert.equal(s[0].periodo, "2025-09");
  assert.equal(s.at(-1).periodo, "2026-10", "llega hasta el último mes que ya debió llegar");
  assert.equal(s.length, 14);
  assert.equal(s.filter((x) => x.valor === null).length, 9);
  const g = geometriaGrafica(s);
  assert.deepEqual(g.tramos.map((t) => t.map((p) => p.periodo)), [["2025-09"], ["2026-05", "2026-06"], ["2026-08", "2026-09"]]);
  assert.equal(g.huecos.length, 9);
  assert.equal(g.promedio, null, "sin dato, sin línea del promedio nacional");
  assert.ok(g.tramos.flat().every((p) => p.y >= 0 && p.y <= g.alto && p.x >= 0 && p.x <= g.ancho));
  const conProm = geometriaGrafica(s, { promedio: 57 });
  assert.equal(conProm.promedio.texto, "promedio nacional 57.0%");
  assert.deepEqual(conProm.anios.map((a) => a.texto), ["2025", "2026"]);
  assert.equal(geometriaGrafica([]), null);
  assert.equal(geometriaGrafica([{ periodo: "2026-01", valor: null }]), null);
  // Global: la gráfica de 2023–2025 solo es de CHASEP, así que en global no hay serie hasta que hay las dos redes.
  assert.deepEqual(serieFinanciamiento(N, "global", "2026-12-14").map((x) => x.periodo)[0], "2026-09");
});

test("meses: sumar y nombres", () => {
  assert.equal(sumarMeses("2026-01", -2), "2025-11");
  assert.equal(sumarMeses("2025-12", 1), "2026-01");
  assert.equal(nombreMes("2026-09", { largo: true }), "septiembre 2026");
  assert.equal(nombreMes("raro"), "");
});

test("ruta #/financiero: se abre desde el Inicio y marca la pestaña Inicio", () => {
  assert.deepEqual(analizar("#/financiero"), { nombre: "financiero", id: null });
  assert.equal(pestanaDeRuta("financiero"), "inicio");
});
