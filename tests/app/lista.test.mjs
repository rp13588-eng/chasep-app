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

const { listaPorDia, botonCargarMas, mensajePanel, esqueleto, rutaTarjeta, avisoCambiadas } = await import("../../app/js/lista.js");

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

test("filaLista: «Cambió después de reenviar» solo con cambio_tras_reenvio y por reenviar", () => {
  const cambio = "2026-12-03T23:00:00Z";
  const con = { ...cards[0], id: "x", cambio_tras_reenvio: cambio };
  const sin = { ...cards[0], id: "y", cambio_tras_reenvio: null };
  const hecha = { ...cards[1], id: "z", cambio_tras_reenvio: cambio }; // ya reenviada: la fecha no cuenta
  const lista = listaPorDia([con, sin, hecha], { ahora });
  const fila = (id) => buscar(lista, (n) => n.etiqueta === "a" && n.attrs["data-id"] === id)[0];
  const etiqueta = (id) => buscar(fila(id), (n) => n.className === "etiqueta-cambio");
  assert.deepEqual(etiqueta("x").map(texto), ["Cambió después de reenviar"]);
  assert.equal(etiqueta("x")[0].attrs["aria-hidden"], undefined);
  assert.equal(etiqueta("y").length, 0);
  assert.equal(etiqueta("z").length, 0);
});

test("avisoCambiadas: un enlace por tarjeta con su hora; vacío o ausente no da bloque", () => {
  const cambiadas = [
    { id: "a b", titulo: "Corte uno", cambio_tras_reenvio: "2026-12-03T23:00:00Z" },
    { id: "c", titulo: "Corte dos", cambio_tras_reenvio: "2026-12-02T23:00:00Z" },
  ];
  const bloque = avisoCambiadas(cambiadas, ahora);
  assert.equal(texto(buscar(bloque, (n) => n.etiqueta === "h2")[0]), "Cambiaron después de reenviarse");
  assert.deepEqual(buscar(bloque, (n) => n.etiqueta === "a").map((n) => n.attrs.href), ["#/tarjeta/a%20b", "#/tarjeta/c"]);
  assert.match(texto(buscar(bloque, (n) => n.etiqueta === "li")[0]), /Corte uno.*Hoy 17:00/);
  assert.equal(avisoCambiadas([], ahora), null);
  assert.equal(avisoCambiadas(undefined, ahora), null);
});

test("avisoCambiadas: la sección se nombra por su h2, sin aria-label repetido", () => {
  const bloque = avisoCambiadas([{ id: "c1", titulo: "Corte", cambio_tras_reenvio: "2026-12-04T17:00:00Z" }], ahora);
  assert.equal(bloque.attrs["aria-label"], undefined);
  assert.equal(texto(buscar(bloque, (n) => n.etiqueta === "h2")[0]), "Cambiaron después de reenviarse");
});

test("filaLista: un aviso sin kpi muestra su resumen (las primeras líneas del pie); las demás filas no", () => {
  const aviso = { id: "av", tipo: "avisos", titulo: "🎙️ Plaud · Brindis", fecha: "2026-12-03T22:00:00Z", estado: "aviso", roja: false, kpi: null,
    resumen: "🎙️ Nueva nota: Planeación brindis\n5 acciones listas para revisar", miniatura: null, destinos: [] };
  const lista = listaPorDia([aviso, ...cards], { tipos: [], ahora });
  const [filaAviso, ...otras] = buscar(lista, (n) => n.etiqueta === "a");
  const resumen = buscar(filaAviso, (n) => n.className === "resumen-aviso");
  assert.deepEqual(resumen.map(texto), ["🎙️ Nueva nota: Planeación brindis\n5 acciones listas para revisar"]);
  for (const f of otras) assert.equal(buscar(f, (n) => n.className === "resumen-aviso").length, 0);
});

test("filaLista (Historial): una tarjeta marcada a mano lo dice a la vista y al lector de pantalla", () => {
  const hecho = (destino, por) => ({ destino, marcado_en: "2026-12-02T23:00:00Z", marcado_por: por });
  const mano = { ...cards[1], id: "m", destinos: [hecho("Grupo Norte", "mano")] };
  const mixta = { ...cards[1], id: "x", destinos: [hecho("Grupo Norte", "app"), hecho("Grupo Sur", "mano")] };
  const app = { ...cards[1], id: "p", destinos: [hecho("Grupo Norte", "app")] };
  const lista = listaPorDia([mano, mixta, app], { ahora });
  const [fMano, fMixta, fApp] = buscar(lista, (n) => n.etiqueta === "a");
  const sub = (f) => texto(buscar(f, (n) => n.className === "fila-sub")[0]);
  const lectores = (f) => buscar(f, (n) => n.className === "sr").map(texto);
  assert.equal(sub(fMano), "Marcado a mano · Para Grupo Norte");
  assert.ok(lectores(fMano).includes("Marcado a mano"));
  assert.equal(sub(fMixta), "1 a mano · Para Grupo Norte, Grupo Sur");
  assert.ok(lectores(fMixta).includes("Reenviado"));
  assert.equal(sub(fApp), "Para Grupo Norte");
  assert.ok(lectores(fApp).includes("Reenviado"));
});

test("esqueleto: panel con N barras grises (3 por defecto) y Cargando… solo para lectores", () => {
  const p = esqueleto();
  assert.equal(p.attrs["aria-busy"], undefined, "sin aria-busy: así el lector anuncia el status");
  assert.equal(buscar(p, (n) => n.className === "esqueleto-barra").length, 3);
  assert.equal(buscar(p, (n) => n.className === "solo-lectores").map(texto).join(""), "Cargando…");
  assert.equal(buscar(esqueleto(5), (n) => n.className === "esqueleto-barra").length, 5);
  assert.equal(buscar(esqueleto(0), (n) => n.className === "esqueleto-barra").length, 1, "mínimo una barra");
});
