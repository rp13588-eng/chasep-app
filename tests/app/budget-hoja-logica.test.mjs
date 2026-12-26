// Hoja del Budget estilo Wallet (26-dic-2026). Datos inventados.
import { test } from "node:test";
import assert from "node:assert/strict";
import { textoPila, siguiente, fechaDeTarjeta, estadoRitmo, resumenCorte } from "../../app/js/budget-hoja-logica.js";

test("textoPila y siguiente: la pila da la vuelta", () => {
  assert.equal(textoPila(0, 7), "1 de 7 · toca");
  assert.equal(textoPila(0, 1), "");
  assert.equal(siguiente(6, 7), 0);
  assert.equal(siguiente(2, 7), 3);
  assert.equal(siguiente(0, 0), 0);
});

test("fechaDeTarjeta: el día del corte", () => {
  assert.equal(fechaDeTarjeta({ fecha: "2026-12-16T17:05:00-06:00" }), "2026-12-16");
  assert.equal(fechaDeTarjeta({ fecha: "mañana" }), null);
  assert.equal(fechaDeTarjeta(null), null);
});

test("estadoRitmo: misma regla que Líderes", () => {
  assert.deepEqual(estadoRitmo(104), { clase: "ritmo", texto: "Al ritmo" });
  assert.deepEqual(estadoRitmo(85), { clase: "cerca", texto: "Cerca del ritmo" });
  assert.deepEqual(estadoRitmo(40), { clase: "atrasado", texto: "Atrasado" });
  assert.equal(estadoRitmo(null), null);
});

test("resumenCorte: CHASEP, ritmo, alertas con nombres y cambios", () => {
  const r = resumenCorte({
    corte: "X16", fecha: "2026-12-16", esperado: 51.6,
    chasep: { compras: 1000, meta: 2500, pct: 40, ritmo: 78 },
    cumplieron: ["Alfa"], cayeron: [], en_cero: ["Delta"],
    anterior: { corte: "D13", fecha: "2026-12-13" },
    cambios: [{ sub: "Alfa", delta: 500 }, { sub: "Beta", delta: 200 }, { sub: "Gama", delta: 100 }, { sub: "Épsilon", delta: 50 }, { sub: "Zeta", delta: -30 }],
  });
  assert.equal(r.compras, "$1,000");
  assert.equal(r.pct, "40.0%");
  assert.equal(r.esperado, "52%");
  assert.equal(r.ritmo, "78%");
  assert.equal(r.estado.clase, "atrasado");
  assert.deepEqual(r.alertas.map((a) => a.titulo), ["Cumplieron", "Siguen en cero"]);
  assert.equal(r.anterior, "D13");
  assert.deepEqual(r.cambios.map((c) => `${c.sub} ${c.texto}`), ["Alfa +$500", "Beta +$200", "Gama +$100", "Zeta −$30"]);
});

test("resumenCorte: sin corte, null; sin CHASEP, guiones", () => {
  assert.equal(resumenCorte(null), null);
  const r = resumenCorte({ corte: "D1", chasep: null, esperado: null, anterior: null });
  assert.equal(r.compras, "—");
  assert.equal(r.ritmo, null);
  assert.equal(r.estado, null);
  assert.deepEqual(r.alertas, []);
  assert.deepEqual(r.cambios, []);
});
