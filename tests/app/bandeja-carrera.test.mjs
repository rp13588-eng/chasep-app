// Regresión de F1 (revisión final 2): ¿el panel de la bandeja puede compartir los archivos viejos con la versión nueva
// después de un 409? (detallePanel se reemplaza por `chasep:tarjeta`, archivosPanel no).
import { test } from "node:test";
import assert from "node:assert/strict";

const APP = "../../app/js/";
globalThis.Node = class {};
class Nodo extends globalThis.Node {
  constructor(etiqueta) {
    super();
    Object.assign(this, { etiqueta, hijos: [], attrs: {}, oyentes: {}, className: "", hidden: false, isConnected: true, dataset: {} });
    this.classList = { toggle() {}, add() {}, remove() {} };
  }
  setAttribute(k, v) { this.attrs[k] = v; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(tipo, f) { (this.oyentes[tipo] ??= []).push(f); }
  append(...n) { for (const x of n) if (x instanceof Nodo) x.padre = this; this.hijos.push(...n); }
  replaceChildren(...n) { this.hijos = []; this.append(...n); }
  remove() { if (this.padre) this.padre.hijos = this.padre.hijos.filter((x) => x !== this); }
  querySelectorAll() { return []; }
  focus() {}
  get offsetParent() { return {}; }
  get childElementCount() { return this.hijos.filter((x) => x instanceof Nodo).length; }
  get textContent() { return texto(this); }
  set textContent(t) { this.hijos = [{ t: String(t) }]; }
}
const eventosDocumento = new EventTarget();
globalThis.document = {
  hidden: false, body: new Nodo("body"), querySelector: () => null,
  createElement: (e) => new Nodo(e), createElementNS: (_, e) => new Nodo(e), createTextNode: (t) => ({ t }),
  addEventListener: eventosDocumento.addEventListener.bind(eventosDocumento),
  removeEventListener: eventosDocumento.removeEventListener.bind(eventosDocumento),
};
const et = new EventTarget();
globalThis.addEventListener = et.addEventListener.bind(et);
globalThis.removeEventListener = et.removeEventListener.bind(et);
globalThis.dispatchEvent = et.dispatchEvent.bind(et);
globalThis.location = { hash: "#/bandeja" };
const almacenLocal = new Map([["chasep.sesion", JSON.stringify({ token: "t", expira: "2099-01-01T00:00:00Z" })]]);
globalThis.localStorage = { getItem: (k) => almacenLocal.get(k) ?? null, setItem: (k, v) => almacenLocal.set(k, String(v)), removeItem: (k) => almacenLocal.delete(k) };
const compartidos = [];
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: { clipboard: { writeText: () => Promise.resolve() }, canShare: () => true,
    share: (datos) => { compartidos.push((datos.files ?? []).map((f) => f.name)); return Promise.resolve(); } },
});

const API = "https://chasep-reportes.chasep13588.workers.dev";
let servidor = { version: 1, archivos: [{ nombre: "a.pdf", mime: "application/pdf", bytes: 3, url: `${API}/f/tok-a1` }] };
const peticiones = [];
let retener = false;
const retenidas = [];
const json = (d, status = 200) => new Response(JSON.stringify(d), { status, headers: { "Content-Type": "application/json" } });
const resumen = () => ({
  id: "r1", tipo: "budget", titulo: "Corte r1", fecha: "2026-12-04T17:05:00-06:00", creado: "2026-12-04T23:05:10Z", kpi: null,
  estado: "por_reenviar", en_bandeja: true, nuevo: false, roja: false, destinos: [{ destino: "Grupo Norte", marcado_en: null }],
  miniatura: null, archivos: { total: servidor.archivos.length, por_tipo: { PDF: servidor.archivos.length } },
  version_archivos: servidor.version, cambio_tras_reenvio: null,
});
const detalle = () => ({ ...resumen(), pie: "Pie", pie_editado: false, texto_extra: null, link: null, confirmacion: false,
  generado: "2026-12-04T17:05:00-06:00", actualizado: "2026-12-04T23:05:10Z", visto_en: "2026-12-04T23:06:00Z",
  lista_archivos: servidor.archivos });
globalThis.fetch = async (url, op = {}) => {
  const u = new URL(url);
  const metodo = op.method ?? "GET";
  const cuerpo = op.body ? JSON.parse(op.body) : null;
  peticiones.push({ ruta: u.pathname + u.search, metodo, cuerpo });
  if (u.origin !== API) throw new Error("red real no permitida en la prueba");
  if (u.pathname === "/f/tok-b2" && retener) await new Promise((r) => retenidas.push(r)); // la precarga de v2 también tarda
  if (u.pathname.startsWith("/f/")) return new Response(`bytes de ${u.pathname}`, { status: 200 });
  if (u.pathname === "/config") return json({ tipos: [{ id: "budget", nombre: "Budget" }] });
  if (u.pathname === "/cards") {
    if (retener) await new Promise((r) => retenidas.push(r)); // red lenta: la recarga de la lista tarda
    return json({ cards: [resumen()], siguiente: null, por_reenviar: 1, cambiadas: [] });
  }
  if (u.pathname === "/cards/r1" && metodo === "GET") return json(detalle());
  if (u.pathname === "/cards/r1" && metodo === "PATCH") {
    const v = cuerpo.version_archivos;
    if (v !== undefined && v !== servidor.version) {
      return json({ error: "la tarjeta cambió después de compartir", campo: "version_archivos", version_archivos: servidor.version }, 409);
    }
    return json({ ...detalle(), estado: "reenviada", destinos: [{ destino: "Grupo Norte", marcado_en: "2026-12-04T23:10:00Z" }] });
  }
  throw new Error(`ruta no prevista ${u.pathname}`);
};

const { vistaBandeja } = await import(APP + "bandeja.js");
const texto = (n) => n.t ?? (n.hijos ?? []).map(texto).join("");
const buscar = (n, f) => (f(n) ? [n] : []).concat((n.hijos ?? []).flatMap((x) => buscar(x, f)));
const esperar = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
const botonPanel = (vista) => buscar(buscar(vista, (n) => n.className === "panel-navy")[0], (n) => n.etiqueta === "button")[0];

test("panel: tras un 409, no comparte los archivos viejos con la versión nueva", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const vista = vistaBandeja();
  await esperar();
  let b = botonPanel(vista);
  assert.equal(texto(b), "Reenviar", "precarga v1 lista");
  // Llega un archivo nuevo (v2) mientras la bandeja muestra v1; la recarga de la lista va lenta.
  servidor = { version: 2, archivos: [servidor.archivos[0], { nombre: "b.pdf", mime: "application/pdf", bytes: 3, url: `${API}/f/tok-b2` }] };
  retener = true;
  b.oyentes.click[0]();
  await esperar();
  const patches = () => peticiones.filter((p) => p.metodo === "PATCH").map((p) => p.cuerpo);
  assert.deepEqual(patches(), [{ destino: { nombre: "Grupo Norte", marcado: true }, version_archivos: 1 }], "primer PATCH con v1 → 409");
  // El detalle nuevo (v2) ya está en el panel, pero sus archivos aún no se precargan: el botón espera.
  b = botonPanel(vista);
  assert.equal(Boolean(b.disabled), true, "tras el 409 el botón espera la precarga de v2");
  assert.notEqual(texto(b), "Reenviar");
  // Un toque en la ventana no comparte nada ni manda otro PATCH.
  const yaCompartidos = compartidos.length; // el primer toque sí compartió a.pdf (v1)
  b.oyentes.click[0]();
  await esperar();
  assert.equal(compartidos.length, yaCompartidos, "no se compartió nada con archivos viejos");
  assert.equal(patches().length, 1, "ningún segundo PATCH");
  // Llega la lista y la precarga de v2: ahora sí, con los dos archivos y la versión 2.
  retener = false;
  retenidas.forEach((r) => r());
  await esperar();
  b = botonPanel(vista);
  assert.equal(texto(b), "Reenviar");
  assert.equal(Boolean(b.disabled), false);
  b.oyentes.click[0]();
  await esperar();
  assert.deepEqual(compartidos.at(-1), ["a.pdf", "b.pdf"]);
  assert.deepEqual(patches().at(-1), { destino: { nombre: "Grupo Norte", marcado: true }, version_archivos: 2 });
});
