import { test } from "node:test";
import assert from "node:assert/strict";
import { CONCEPTOS, textoRegla, textoActual, validarCifra, notaAcceso } from "../../app/js/mis-avisos-logica.js";

const base = { concepto: "budget", por: "subterritorio", equipo: "ALFA", condicion: "abajo", cifra: 70, activo: true, ultimo_aviso: null, nota: null, actual: { dato: "2026-12-10 X", etiqueta: "corte X10", valor: 64 } };

test("conceptos", () => {
  assert.deepEqual(CONCEPTOS.map((c) => c.id), ["budget", "ritmo", "compras", "financiamiento"]);
});

test("textoRegla", () => {
  assert.equal(textoRegla(base), "ALFA · budget abajo de 70 %");
  assert.equal(textoRegla({ ...base, concepto: "compras", equipo: "MEJAB", condicion: "arriba", cifra: 10.5 }), "MEJAB · compras vs año pasado arriba de 10.5 %");
});

test("textoActual: valor, sin dato, nota y avisado", () => {
  assert.equal(textoActual(base), "Corte X10: 64 %");
  assert.equal(textoActual({ ...base, actual: { dato: null, etiqueta: null, valor: null } }), "Sin dato");
  assert.equal(textoActual({ ...base, actual: { dato: "202611", etiqueta: "nov 2026", valor: null } }), "Nov 2026: sin dato");
  assert.equal(textoActual({ ...base, nota: "No encuentro a ALFA en budget" }), "No encuentro a ALFA en budget");
  assert.equal(textoActual({ ...base, ultimo_aviso: "2026-12-10T18:00:00.000Z" }), "Corte X10: 64 % · avisado 10 dic");
});

test("validarCifra", () => {
  assert.equal(validarCifra("70"), 70);
  assert.equal(validarCifra(" 70 % "), 70);
  assert.equal(validarCifra("70.5"), 70.5);
  assert.equal(validarCifra("70,5"), 70.5);
  assert.equal(validarCifra("-5"), -5);
  assert.equal(validarCifra(""), null);
  assert.equal(validarCifra("setenta"), null);
  assert.equal(validarCifra("5000"), null);
});

test("notaAcceso: activos y si avisó en las últimas 24 h", () => {
  const ahora = Date.parse("2026-12-15T12:00:00Z");
  assert.deepEqual(notaAcceso([], ahora), { nota: "Ninguno aún", aviso: false });
  assert.deepEqual(notaAcceso([base, { ...base, activo: false }], ahora), { nota: "1 activo", aviso: false });
  assert.deepEqual(notaAcceso([base, { ...base, ultimo_aviso: "2026-12-15T02:00:00Z" }], ahora), { nota: "2 activos", aviso: true });
});

test("textoRegla de ritmo", () => {
  assert.equal(textoRegla({ ...base, concepto: "ritmo", cifra: 90 }), "ALFA · budget vs ritmo abajo de 90 %");
});
