import { test } from "node:test";
import assert from "node:assert/strict";
import { estadoVigia } from "../../app/js/vigia-logica.js";

test("sin pregunta del vigía no hay sección", () => {
  assert.equal(estadoVigia(null), null);
  assert.equal(estadoVigia(undefined), null);
});

test("abierta: Sí y No; contestada: deshacer; aplicada: sin botones", () => {
  assert.equal(estadoVigia({ respuesta: null, aplicado: false }).botones, "si-no");
  assert.equal(estadoVigia({ respuesta: "si", aplicado: false }).botones, "deshacer");
  assert.match(estadoVigia({ respuesta: "si", aplicado: false }).texto, /15 minutos/);
  assert.equal(estadoVigia({ respuesta: "no", aplicado: false }).botones, "deshacer");
  const hecha = estadoVigia({ respuesta: "si", aplicado: true });
  assert.equal(hecha.botones, "ninguno");
  assert.match(hecha.texto, /ya lo hizo/);
  assert.match(estadoVigia({ respuesta: "no", aplicado: true }).texto, /no hizo nada/);
});
