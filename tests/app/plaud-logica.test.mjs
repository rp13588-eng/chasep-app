import { test } from "node:test";
import assert from "node:assert/strict";
import { textoPara, fechaLimite, accionesDe, resumenAcciones, separarAcciones, resumenPrevistas } from "../../app/js/plaud-logica.js";

test("para: la fecha en corto, un texto libre tal cual", () => {
  assert.equal(textoPara("2026-12-18"), "vie 18 dic");
  assert.equal(textoPara("esta semana"), "esta semana");
  assert.equal(textoPara(null), null);
  assert.equal(fechaLimite("2026-12-18"), "2026-12-18");
  assert.equal(fechaLimite("esta semana"), null);
});

test("acciones: entregables contra los archivos de la tarjeta, y el resumen", () => {
  const card = {
    lista_archivos: [{ nombre: "Lista.pdf", url: "https://x/f/1", mime: "application/pdf" }],
    acciones: [
      { texto: "Lista VIP", pidio: "Persona Uno", para: "2026-12-18", estado: "listo", entregables: ["Lista.pdf", "No_esta.pdf"], borrador: null, falta: null },
      { texto: "Confirmar salón", pidio: null, para: null, estado: "falta", entregables: [], borrador: null, falta: null },
    ],
  };
  const [a, b] = accionesDe(card);
  assert.equal(a.detalle, "Pidió: Persona Uno · Para: vie 18 dic");
  assert.deepEqual(a.archivos.map((f) => f.nombre), ["Lista.pdf"]);
  assert.equal(a.listo, true);
  assert.equal(b.falta, "No se pudo preparar solo");
  assert.equal(b.detalle, "");
  assert.equal(resumenAcciones([a, b]), "2 acciones · 1 lista para revisar · 1 falta");
  assert.deepEqual(accionesDe({}), []);
});

test("previstas aparte de los pedidos", () => {
  const card = { acciones: [
    { texto: "Pedido", estado: "listo", borrador: "x" },
    { texto: "Recordatorio", estado: "listo", origen: "prevista", por_que: "Es el viernes", borrador: "y" },
  ] };
  const { previstas, pedidos } = separarAcciones(accionesDe(card));
  assert.deepEqual(previstas.map((a) => a.texto), ["Recordatorio"]);
  assert.equal(previstas[0].porQue, "Es el viernes");
  assert.deepEqual(pedidos.map((a) => a.texto), ["Pedido"]);
  assert.equal(resumenPrevistas(previstas), "1 lista para lanzar");
  assert.equal(resumenPrevistas([]), "");
});

test("acciones palomeadas (28-dic-2026): hecho viene del servidor y el resumen cuenta las hechas", () => {
  const [a, b] = accionesDe({ acciones: [{ texto: "A", estado: "falta", hecho: true }, { texto: "B", estado: "listo" }] });
  assert.equal(a.hecho, true);
  assert.equal(b.hecho, false);
  assert.equal(resumenAcciones([a, b]), "1 de 2 hechas");
  assert.equal(resumenAcciones([a]), "1 acción hecha");
});
