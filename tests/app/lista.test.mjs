import { test } from "node:test";
import assert from "node:assert/strict";

// DOM de juguete: lo justo para `h()` e `icono()`.
globalThis.Node = class {};
const nodo = (etiqueta) => Object.assign(new globalThis.Node(), {
  etiqueta, hijos: [], attrs: {}, oyentes: {}, className: "",
  setAttribute(k, v) { this.attrs[k] = v; },
  addEventListener(tipo, f) { (this.oyentes[tipo] ??= []).push(f); },
  append(...n) { this.hijos.push(...n); },
});
const desactivado = (n) => "disabled" in n.attrs;
globalThis.document = { createElement: nodo, createElementNS: (_, e) => nodo(e), createTextNode: (t) => ({ t }) };
const texto = (n) => n.t ?? (n.hijos ?? []).map(texto).join("");
const buscar = (n, f) => (f(n) ? [n] : []).concat((n.hijos ?? []).flatMap((x) => buscar(x, f)));

const { listaPorDia, botonCargarMas, mensajePanel, rutaTarjeta } = await import("../../app/js/lista.js");

const ahora = new Date("2026-12-04T01:00:00Z");
const cards = [
  { id: "a", tipo: "budget", titulo: "Corte uno", fecha: "2026-12-03T22:00:00Z", estado: "por_reenviar", roja: false, kpi: null, miniatura: null, destinos: [{ destino: "Grupo Norte", marcado_en: null }] },
  { id: "b", tipo: "otros", titulo: "Corte dos", fecha: "2026-12-02T22:00:00Z", estado: "reenviada", roja: false, kpi: "92%", miniatura: null, destinos: [{ destino: "Grupo Norte", marcado_en: "2026-12-02T23:00:00Z" }] },
];

test("rutaTarjeta codifica el id", () => {
  assert.equal(rutaTarjeta("a b/c"), "#/tarjeta/a%20b%2Fc");
});

test("listaPorDia: un grupo por día con una fila enlazada por tarjeta y el nombre del tipo", () => {
  const lista = listaPorDia(cards, { tipos: [{ id: "budget", nombre: "Budget" }], ahora });
  assert.equal(buscar(lista, (n) => n.className === "grupo-titulo").length, 2);
  const filas = buscar(lista, (n) => n.etiqueta === "a");
  assert.deepEqual(filas.map((f) => f.attrs.href), ["#/tarjeta/a", "#/tarjeta/b"]);
  assert.match(texto(filas[0]), /Budget/);
  assert.match(texto(filas[0]), /Corte uno/);
});

test("botonCargarMas: mientras carga queda desactivado y dice Cargando…", () => {
  let n = 0;
  const reposo = botonCargarMas({ cargando: false, alPulsar: () => n++ });
  assert.equal(desactivado(reposo), false);
  assert.equal(texto(reposo), "Cargar más");
  reposo.oyentes.click[0]();
  assert.equal(n, 1);
  const cargando = botonCargarMas({ cargando: true, alPulsar: () => n++ });
  assert.equal(desactivado(cargando), true);
  assert.equal(texto(cargando), "Cargando…");
});

test("mensajePanel: el botón Reintentar solo existe si hay con qué reintentar", () => {
  assert.equal(buscar(mensajePanel("Sin avisos"), (n) => n.etiqueta === "button").length, 0);
  const con = mensajePanel("No se pudo cargar", { alReintentar: () => {} });
  assert.equal(buscar(con, (n) => n.etiqueta === "button").length, 1);
  assert.match(texto(con), /No se pudo cargar.*Reintentar/);
});

test("listaPorDia: la fila de una tarjeta nueva lleva el punto de nuevo junto al tipo, como el mosaico", () => {
  // La misma lista arma la bandeja en modo lista y el Historial.
  const lista = listaPorDia([{ ...cards[0], nuevo: true }, { ...cards[1], nuevo: false }], { ahora });
  const [nueva, vista] = buscar(lista, (n) => n.etiqueta === "a");
  const lectores = (f) => buscar(f, (n) => n.className === "sr").map(texto);
  assert.ok(lectores(nueva).includes("Nuevo"));
  assert.ok(!lectores(vista).includes("Nuevo"));
  const [arriba] = buscar(nueva, (n) => n.className === "fila-arriba");
  assert.ok(arriba, "el tipo y el punto van en la misma línea");
  assert.equal(buscar(arriba, (n) => n.className === "punto").length, 1);
  assert.equal(buscar(vista, (n) => n.className === "fila-arriba").flatMap((a) => buscar(a, (n) => n.className === "punto")).length, 0);
  // El punto de «por reenviar» del lado sigue igual.
  assert.ok(lectores(nueva).includes("Por reenviar"));
});
