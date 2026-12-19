import { test } from "node:test";
import assert from "node:assert/strict";
import { claseCelda, anchos, nombreImagen, escalaSegura, MAX_PIXELES } from "../../app/js/comparativo.js";

test("color de cada celda: sube, baja o neutro", () => {
  assert.equal(claseCelda("+12.3%"), "sube");
  assert.equal(claseCelda("-4.0%"), "baja");
  assert.equal(claseCelda("$1,200"), "");
  assert.equal(claseCelda("—"), "");
});

test("barras relativas a la fila más alta; sin dato, sin barra", () => {
  assert.deepEqual(anchos([{ barra: 50 }, { barra: 100 }, { barra: null }]), [0.5, 1, null]);
  assert.deepEqual(anchos([{ barra: 0 }]), [null]);
});

test("nombre de la imagen sin acentos ni espacios", () => {
  assert.equal(nombreImagen("Compras Hycite por compañía"), "comparativo-compras-hycite-por-compania.png");
});

test("escala de la imagen: 2 en tablas normales; menos en las grandes, para no pasar el límite del canvas de iOS", () => {
  assert.equal(escalaSegura(640, 800), 2);
  assert.equal(escalaSegura(640, 800, 1), 1);
  // 60 filas y 25 columnas: 3100 × 2790 a escala 2 serían 34.6 MP.
  const k = escalaSegura(3100, 2790);
  assert.ok(k < 2 && k > 1);
  assert.ok(Math.ceil(3100 * k) * Math.ceil(2790 * k) <= MAX_PIXELES);
  assert.ok(MAX_PIXELES <= 16_000_000);
});
