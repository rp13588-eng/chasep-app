import { test } from "node:test";
import assert from "node:assert/strict";
import { dinero, pctTexto, clasePct, fechaCorta, mesCorto, mesDeClave, bloquesVentas, textoActualizado } from "../../app/js/ventas-logica.js";

const c = (actual, anterior, pct) => ({ actual, anterior, pct });
const par = (a, b, g) => ({ chasep: a, mejab: b, global: g });
const VENTAS = {
  budget: {
    corte: "D13", fecha: "2026-12-13",
    directo: { compras: 91500, meta: 300000, avance: 30.5 },
    global: { compras: 150000, meta: 450000, avance: 33.3 },
  },
  portal: {
    al: "2026-12-07", mes: "202612",
    mes_cifras: par(c(40000, 50000, -20), c(15000, 20000, -25), c(55000, 70000, -21.4)),
    anio: par(c(2500000, 2750000, -9.1), c(1200000, 1000000, 20), c(3700000, 3750000, -1.3)),
  },
  hycite: {
    fecha: "2026-12-01", mes: 10, anio_num: 2026,
    mes_cifras: par(c(230000, 250000, -8), c(90000, 100000, -10), c(320000, 350000, -8.6)),
    anio: par(c(2400000, 2700000, -11.1), c(1100000, 1000000, 10), c(3500000, 3700000, -5.4)),
  },
};

test("dinero: sin decimales, miles con coma, $ delante, menos tipográfico", () => {
  assert.equal(dinero(91500), "$91,500");
  assert.equal(dinero(3647519.4), "$3,647,519");
  assert.equal(dinero(0), "$0");
  assert.equal(dinero(-1234), "−$1,234");
  assert.equal(dinero(-0.3), "$0");
  assert.equal(dinero(null), "—");
});

test("pctTexto y clasePct", () => {
  assert.equal(pctTexto(4.2), "+4.2%");
  assert.equal(pctTexto(-7.2), "−7.2%");
  assert.equal(pctTexto(0), "0.0%");
  assert.equal(pctTexto(0.04), "0.0%");
  assert.equal(pctTexto(null), "—");
  assert.equal(pctTexto(NaN), "—");
  assert.equal(clasePct(4.2), "sube");
  assert.equal(clasePct(-7.2), "baja");
  assert.equal(clasePct(0), "");
  assert.equal(clasePct(null), "");
});

test("fechas cortas", () => {
  assert.equal(fechaCorta("2026-12-07"), "7 dic");
  assert.equal(fechaCorta("2026-01-31"), "31 ene");
  assert.equal(fechaCorta(""), "");
  assert.equal(fechaCorta(undefined), "");
  assert.equal(fechaCorta("basura"), "");
  assert.equal(mesCorto(0), "ene");
  assert.equal(mesCorto(11), "dic");
  assert.equal(mesDeClave("202612"), "dic");
  assert.equal(mesDeClave("202603"), "mar");
});

test("bloquesVentas: orden budget, portal, hycite y omite los null", () => {
  const todos = bloquesVentas(VENTAS);
  assert.deepEqual(todos.map((b) => b.id), ["budget", "portal", "hycite"]);
  assert.deepEqual(todos.map((b) => b.titulo), ["Budget", "CHASEP · portal", "HyCite"]);
  assert.deepEqual(todos.map((b) => b.tipo), ["budget", "chasep_interno", "hycite"]);
  assert.deepEqual(bloquesVentas({ ...VENTAS, portal: null }).map((b) => b.id), ["budget", "hycite"]);
  assert.deepEqual(bloquesVentas({ budget: null, portal: null, hycite: null }), []);
  assert.deepEqual(bloquesVentas(null), []);
  assert.deepEqual(bloquesVentas({}), []);
});

test("bloque budget: dos columnas con monto, avance y meta", () => {
  const b = bloquesVentas(VENTAS)[0];
  assert.equal(b.fecha, "Corte D13 · 13 dic");
  assert.deepEqual(b.columnas, [
    { nombre: "CHASEP Directo", monto: "$91,500", avance: 30.5, detalle: "30.5% de $300,000" },
    { nombre: "CHASEP Global", monto: "$150,000", avance: 33.3, detalle: "33.3% de $450,000" },
  ]);
});

test("bloque budget sin meta: sin barra y con guion", () => {
  const v = { ...VENTAS, budget: { ...VENTAS.budget, directo: { compras: 5, meta: 0, avance: null } } };
  const col = bloquesVentas(v)[0].columnas[0];
  assert.equal(col.avance, null);
  assert.equal(col.detalle, "— de $0");
});

test("bloque portal: tres filas, etiquetas de columnas y nota del año anterior", () => {
  const b = bloquesVentas(VENTAS)[1];
  assert.equal(b.fecha, "al 7 dic");
  assert.equal(b.etiquetaMes, "Mes (dic)");
  assert.equal(b.etiquetaAnio, "Año (ene–dic)");
  assert.equal(b.nota, "vs el mismo periodo de 2025");
  assert.deepEqual(b.filas.map((f) => f.nombre), ["CHASEP", "MEJAB", "CHASEP Global"]);
  assert.deepEqual(b.filas[0].mes, { monto: "$40,000", pct: "−20.0%", clase: "baja" });
  assert.deepEqual(b.filas[1].anio, { monto: "$1,200,000", pct: "+20.0%", clase: "sube" });
});

test("bloque hycite: mes por índice, fecha del correo y sin nota", () => {
  const b = bloquesVentas(VENTAS)[2];
  assert.equal(b.fecha, "correo del 1 dic");
  assert.equal(b.etiquetaMes, "Mes (nov)");
  assert.equal(b.etiquetaAnio, "Año (ene–nov)");
  assert.equal(b.nota, null);
  assert.equal(b.filas[2].anio.monto, "$3,500,000");
});

test("hycite sin fecha de corte: sin texto de fecha y sin romper; pct null sale —", () => {
  const v = { ...VENTAS, hycite: { ...VENTAS.hycite, fecha: "", mes_cifras: par(c(0, 0, null), c(0, 0, null), c(0, 0, null)) } };
  const b = bloquesVentas(v)[2];
  assert.equal(b.fecha, "");
  assert.deepEqual(b.filas[1].mes, { monto: "$0", pct: "—", clase: "" });
});

test("textoActualizado: hora de CDMX en 24 h", () => {
  assert.equal(textoActualizado(new Date("2026-12-14T05:41:00Z")), "Actualizado 23:41");
  assert.equal(textoActualizado(new Date("2026-12-14T15:05:00Z")), "Actualizado 09:05");
});
