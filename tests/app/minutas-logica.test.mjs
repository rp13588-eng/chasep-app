import { test } from "node:test";
import assert from "node:assert/strict";
import { textoAcciones, pideRevision, notaMinutas, textoActualizado } from "../../app/js/minutas-logica.js";

test("acciones de cada minuta", () => {
  assert.equal(textoAcciones({ vieja: true }), "Minuta sin acciones revisadas");
  assert.equal(textoAcciones({ vieja: false, acciones: { total: 0 }, kpi: null }), "Sin pendientes para ti");
  assert.equal(textoAcciones({ vieja: false, acciones: { total: 3, listas: 2, faltan: 1 } }), "3 acciones · 2 listas · 1 por resolver");
  assert.equal(textoAcciones({ vieja: false, acciones: { total: 1, listas: 1, faltan: 0 } }), "1 acción · 1 lista");
  assert.equal(pideRevision({ vieja: false, acciones: { total: 1 } }), true);
  assert.equal(pideRevision({ vieja: true, acciones: null }), false);
});

test("nota cuando hay menos de 10 y fecha del corte", () => {
  assert.equal(notaMinutas(10), "");
  assert.match(notaMinutas(4), /^Hay 4 minutas en la app/);
  assert.match(notaMinutas(0), /^Todavía no llega/);
  assert.equal(textoActualizado("2026-12-21T10:20:00-06:00"), "Actualizado al 21 de diciembre");
  assert.equal(textoActualizado("raro"), "");
});
