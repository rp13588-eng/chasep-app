import { test } from "node:test";
import assert from "node:assert/strict";

// DOM de juguete: lo justo para `h()`, `icono()` y la vista de Ajustes.
globalThis.Node = class {};
class Nodo extends globalThis.Node {
  constructor(etiqueta) {
    super();
    Object.assign(this, { etiqueta, hijos: [], attrs: {}, oyentes: {}, className: "", value: "", hidden: false });
  }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(tipo, f) { (this.oyentes[tipo] ??= []).push(f); }
  append(...n) { this.hijos.push(...n); }
  replaceChildren(...n) { this.hijos = n; }
  get textContent() { return texto(this); }
  set textContent(t) { this.hijos = [{ t: String(t) }]; }
}
globalThis.document = { createElement: (e) => new Nodo(e), createElementNS: (_, e) => new Nodo(e), createTextNode: (t) => ({ t }) };
const texto = (n) => n.t ?? (n.hijos ?? []).map(texto).join("");
const buscar = (n, f) => (f(n) ? [n] : []).concat((n.hijos ?? []).flatMap((x) => buscar(x, f)));

globalThis.sessionStorage = { getItem: () => JSON.stringify({ token: "t", expira: "2099-01-01T00:00:00Z" }), setItem() {}, removeItem() {} };
const et = new EventTarget();
globalThis.addEventListener = et.addEventListener.bind(et);
globalThis.dispatchEvent = et.dispatchEvent.bind(et);

const esperar = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };
const config = {
  tipos: [{ id: "budget", nombre: "Budget", destinos: ["Grupo Norte"], pie: "Pie <fecha>", aviso: true, solo_lectura: false }],
  silencio: { activo: true, inicio: "22:00", fin: "07:00" },
  actualizado: "2026-12-03T15:00:00.000Z",
};
const mensaje = (vista) => texto(buscar(vista, (n) => n.className === "texto-suave")[0] ?? {});

const { vistaAjustes } = await import("../../app/js/ajustes.js");

test("ajustes: el nombre de un tipo admite hasta 60 caracteres, como el Worker", async () => {
  globalThis.fetch = async () => new Response(JSON.stringify(config), { status: 200 });
  const vista = vistaAjustes();
  await esperar();
  const [nombre] = buscar(vista, (n) => n.attrs?.["aria-label"] === "Nombre de Budget");
  assert.equal(nombre.attrs.maxlength, "60");
});

test("ajustes: en solo lectura y sin copia, Reintentar da señal (el texto cambia)", async () => {
  globalThis.fetch = async () => { throw new TypeError("Failed to fetch"); };
  const vista = vistaAjustes({ soloLectura: true });
  await esperar();
  assert.equal(mensaje(vista), "Sin conexión y sin copia guardada de los ajustes.");
  buscar(vista, (n) => n.etiqueta === "button" && texto(n) === "Reintentar")[0].oyentes.click[0]();
  await esperar();
  assert.equal(mensaje(vista), "Sin conexión y sin copia guardada de los ajustes. Sigue igual (intento 2).");
});
