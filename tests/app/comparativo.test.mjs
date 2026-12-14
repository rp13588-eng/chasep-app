import { test } from "node:test";
import assert from "node:assert/strict";
import { claseCelda, anchos, nombreImagen } from "../../app/js/comparativo.js";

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
