import { test } from "node:test";
import assert from "node:assert/strict";

// DOM de juguete: lo justo para `h()`, la lista por día y los campos del Historial.
globalThis.Node = class {};
class Nodo extends globalThis.Node {
  constructor(etiqueta) {
    super();
    Object.assign(this, { etiqueta, hijos: [], attrs: {}, oyentes: {}, className: "", hidden: false, isConnected: true });
  }
  setAttribute(k, v) { this.attrs[k] = v; if (k === "value") this.valor = v; }
  addEventListener(tipo, f) { (this.oyentes[tipo] ??= []).push(f); }
  append(...n) { this.hijos.push(...n); }
  replaceChildren(...n) { this.hijos = n; }
  focus() {}
  get options() { return this.hijos.filter((n) => n.etiqueta === "option"); }
  // Como un <select> de verdad: sin valor elegido, vale la primera opción.
  get value() { return this.valor ?? (this.etiqueta === "select" ? this.options[0]?.value ?? "" : ""); }
  set value(v) { this.valor = v; }
  get textContent() { return texto(this); }
  set textContent(t) { this.hijos = [{ t: String(t) }]; }
}
globalThis.document = { createElement: (e) => new Nodo(e), createElementNS: (_, e) => new Nodo(e), createTextNode: (t) => ({ t }) };
const texto = (n) => n.t ?? (n.hijos ?? []).map(texto).join("");
const buscar = (n, f) => (f(n) ? [n] : []).concat((n.hijos ?? []).flatMap((x) => buscar(x, f)));

// Sesión, eventos y red.
globalThis.sessionStorage = { getItem: () => JSON.stringify({ token: "t", expira: "2099-01-01T00:00:00Z" }), setItem() {}, removeItem() {} };
const et = new EventTarget();
globalThis.addEventListener = et.addEventListener.bind(et);
globalThis.dispatchEvent = et.dispatchEvent.bind(et);
const peticiones = [];
let responder = () => ({ cards: [], siguiente: null });
globalThis.fetch = async (url) => {
  const ruta = new URL(url).pathname + new URL(url).search;
  peticiones.push(ruta);
  const datos = ruta === "/config" ? { tipos: [{ id: "budget", nombre: "Budget" }, { id: "otros", nombre: "Otros" }] } : responder(ruta);
  return new Response(JSON.stringify(datos), { status: 200, headers: { "Content-Type": "application/json" } });
};

const tarjeta = (id) => ({
  id, tipo: "budget", titulo: `Tarjeta ${id}`, fecha: "2026-12-02T18:00:00-06:00", estado: "reenviada",
  destinos: [], kpi: null, miniatura: null, nuevo: false, roja: false,
});
const pagina = (ids, siguiente) => ({ cards: ids.map(tarjeta), siguiente });
const esperar = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };
const campo = (vista, etiqueta) => buscar(vista, (n) => n.attrs?.["aria-label"] === etiqueta)[0];
const escribir = (vista, valor) => { const c = campo(vista, "Buscar"); c.value = valor; c.oyentes.input[0](); };
const cambiar = (nodo, valor) => { nodo.value = valor; nodo.oyentes.change[0](); };
const botonMas = (vista) => buscar(vista, (n) => n.className === "boton-mas")[0];
const titulos = (vista) => buscar(vista, (n) => n.className === "fila-titulo").map(texto);
const rutasCards = () => peticiones.filter((r) => r.startsWith("/cards"));

test("historial: «Cargar más» sigue la búsqueda que trajo el cursor y no cancela la que está por salir", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { vistaHistorial } = await import("../../app/js/historial.js?prueba=cargar-mas");
  responder = (ruta) => (ruta.includes("cursor=") ? pagina(["b"], null) : pagina(["a"], "cur1"));
  const vista = vistaHistorial();
  await esperar();
  escribir(vista, "radio"); // y antes de los 350 ms…
  botonMas(vista).oyentes.click[0](); // …«Cargar más»
  await esperar();
  t.mock.timers.tick(350);
  await esperar();
  assert.deepEqual(rutasCards(), [
    "/cards?vista=historial&limite=30",
    "/cards?vista=historial&limite=30&cursor=cur1",
    "/cards?vista=historial&limite=30&q=radio",
  ]);
});

test("historial: al volver de una tarjeta conserva el texto, el tipo, las fechas y las páginas", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { vistaHistorial } = await import("../../app/js/historial.js?prueba=volver");
  responder = (ruta) => (ruta.includes("cursor=") ? pagina(["c"], null) : pagina(["b"], "cur2"));
  const v1 = vistaHistorial();
  await esperar();
  cambiar(campo(v1, "Tipo"), "budget");
  await esperar();
  cambiar(campo(v1, "Desde"), "2026-11-03");
  await esperar();
  escribir(v1, "radio");
  t.mock.timers.tick(350);
  await esperar();
  botonMas(v1).oyentes.click[0]();
  await esperar();
  assert.deepEqual(titulos(v1), ["Tarjeta b", "Tarjeta c"]);
  const pedidas = peticiones.length;

  v1.isConnected = false; // se abrió una tarjeta…
  const v2 = vistaHistorial(); // …y al volver, app.js arma la vista otra vez
  await esperar();
  assert.equal(campo(v2, "Buscar").value, "radio");
  assert.equal(campo(v2, "Tipo").value, "budget");
  assert.equal(campo(v2, "Desde").value, "2026-11-03");
  assert.deepEqual(titulos(v2), ["Tarjeta b", "Tarjeta c"]);
  assert.equal(peticiones.length, pedidas, "lo cargado se conserva: no se vuelve a pedir");
});
