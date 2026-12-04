import { test } from "node:test";
import assert from "node:assert/strict";

// Las vistas con una marca ✓ pendiente: el envío ya se compartió, pero el PATCH no llegó (F1). También los
// textos de la fila sin grupo (F16) y la fila de avisos cuando su petición falla (F14).
// DOM de juguete, red y navegador simulados. Las marcas pendientes ya están en localStorage, como las deja `reenviar`.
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
globalThis.sessionStorage = {
  getItem: (k) => (k === "chasep.sesion" ? JSON.stringify({ token: "t", expira: "2099-01-01T00:00:00Z" }) : null),
  setItem() {}, removeItem() {},
};
const CLAVE_PENDIENTES = "chasep.marcas-pendientes";
const almacenLocal = new Map([[CLAVE_PENDIENTES, JSON.stringify([{ id: "c1", destino: "Grupo Norte" }, { id: "c2", destino: "Grupo Sur" }])]]);
globalThis.localStorage = { getItem: (k) => almacenLocal.get(k) ?? null, setItem: (k, v) => almacenLocal.set(k, String(v)), removeItem: (k) => almacenLocal.delete(k) };
let compartidas = 0;
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: { clipboard: { writeText: () => Promise.resolve() }, canShare: () => true, share: () => { compartidas++; return Promise.resolve(); } },
});

// Red: `responder({ ruta, metodo })` devuelve los datos (200) o un Response.
const peticiones = [];
let responder = () => null;
globalThis.fetch = async (url, op = {}) => {
  const u = new URL(url);
  const pedida = { ruta: u.pathname + u.search, metodo: op.method ?? "GET", cuerpo: op.body ? JSON.parse(op.body) : null };
  peticiones.push(pedida);
  const r = u.pathname === "/config" ? { tipos: [{ id: "budget", nombre: "Budget" }] } : responder(pedida);
  return r instanceof Response ? r : new Response(JSON.stringify(r), { status: 200, headers: { "Content-Type": "application/json" } });
};

const { SIN_DESTINO } = await import("../../app/js/logica.js");
const { vistaDetalle } = await import("../../app/js/detalle.js");
const { vistaBandeja } = await import("../../app/js/bandeja.js");

const resumen = (id, destino, extra = {}) => ({
  id, tipo: "budget", titulo: `Corte ${id}`, fecha: "2026-12-04T17:05:00-06:00", creado: "2026-12-04T23:05:10Z", kpi: null,
  estado: "por_reenviar", en_bandeja: true, nuevo: false, roja: false, destinos: [{ destino, marcado_en: null }],
  miniatura: null, archivos: { total: 0, por_tipo: {} }, ...extra,
});
const detalle = (id, destino) => ({
  ...resumen(id, destino), pie: "Pie del corte", pie_editado: false, texto_extra: null, link: null, confirmacion: false,
  generado: "2026-12-04T17:05:00-06:00", actualizado: "2026-12-04T23:05:10Z", visto_en: "2026-12-04T23:06:00Z", lista_archivos: [],
});
const marcada = (d) => ({ ...d, estado: "reenviada", destinos: d.destinos.map((x) => ({ ...x, marcado_en: "2026-12-04T23:10:00Z" })) });

const texto = (n) => n.t ?? (n.hijos ?? []).map(texto).join("");
const buscar = (n, f) => (f(n) ? [n] : []).concat((n.hijos ?? []).flatMap((x) => buscar(x, f)));
const conClase = (n, clase) => buscar(n, (x) => x.className === clase);
const filasDestino = (vista) => buscar(vista, (x) => x.className?.startsWith?.("fila-destino"));
const desactivado = (b) => Boolean(b.disabled) || "disabled" in b.attrs;
const marcasPedidas = () => peticiones.filter((p) => p.metodo === "PATCH" && p.cuerpo?.destino).map(({ ruta, cuerpo }) => ({ ruta, cuerpo }));
const esperar = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };
function empezar() {
  peticiones.length = 0;
  compartidas = 0;
}
/** Sale de la vista como al cambiar de ruta: suelta sus oyentes. */
function salir(vista, evento) {
  vista.isConnected = false;
  globalThis.dispatchEvent(new Event(evento));
}

test("detalle: un envío compartido sin marca dice «Enviado · falta guardar la marca» y su botón solo hace el PATCH", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  empezar();
  const d = detalle("c1", "Grupo Norte");
  responder = ({ ruta, metodo }) => (ruta === "/cards/c1" ? (metodo === "PATCH" ? marcada(d) : d) : null);
  const vista = vistaDetalle({ id: "c1" });
  await esperar();

  const [fila] = filasDestino(vista);
  assert.equal(fila.className, "fila-destino falta-marca");
  assert.equal(texto(conClase(fila, "destino-nombre")[0]), "Grupo Norte");
  assert.equal(texto(conClase(fila, "destino-estado")[0]), "Enviado · falta guardar la marca");
  assert.equal(buscar(vista, (n) => texto(n) === "Reenviar a Grupo Norte").length, 0, "no invita a reenviarlo otra vez");
  const [boton] = buscar(fila, (n) => n.etiqueta === "button");
  assert.equal(texto(boton), "Guardar marca");
  assert.equal(desactivado(boton), false);

  boton.oyentes.click[0]();
  await esperar();
  assert.equal(compartidas, 0, "no abre otra hoja de compartir");
  assert.deepEqual(marcasPedidas(), [{ ruta: "/cards/c1", cuerpo: { destino: { nombre: "Grupo Norte", marcado: true } } }]);
  assert.equal(filasDestino(vista)[0].className, "fila-destino hecho");
  assert.doesNotMatch(almacenLocal.get(CLAVE_PENDIENTES) ?? "", /"c1"/, "ya guardada, el pendiente se borra");
  salir(vista, "hashchange");
});

test("detalle: la fila sin grupo ya reenviada dice «Reenviado» y pregunta por «este envío»", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  empezar();
  const d = marcada(detalle("c3", SIN_DESTINO));
  responder = ({ ruta }) => (ruta === "/cards/c3" ? d : null);
  const vista = vistaDetalle({ id: "c3" });
  await esperar();

  const [fila] = filasDestino(vista);
  assert.equal(texto(conClase(fila, "destino-nombre")[0]), "Reenviado");
  const [marca] = conClase(fila, "boton-marca");
  assert.match(marca.attrs["aria-label"], /^Reenviado, .+\. Quitar la marca$/);
  marca.oyentes.click[0]();
  assert.equal(texto(conClase(vista, "confirmar-texto")[0]), "¿Quitar la marca de este envío? Volverá a quedar por reenviar.");
  salir(vista, "hashchange");
});

test("bandeja: el panel navy de un envío compartido sin marca lo dice y su botón solo hace el PATCH", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  empezar();
  const d = detalle("c2", "Grupo Sur");
  responder = ({ ruta, metodo }) => {
    if (ruta.startsWith("/cards?")) return { cards: ruta.includes("filtro=avisos") ? [] : [resumen("c2", "Grupo Sur")], siguiente: null, por_reenviar: 1 };
    return ruta === "/cards/c2" ? (metodo === "PATCH" ? marcada(d) : d) : null;
  };
  const vista = vistaBandeja();
  await esperar();

  const [panel] = conClase(vista, "panel-navy");
  const [boton] = buscar(panel, (n) => n.etiqueta === "button" && n.className === "boton");
  assert.equal(texto(boton), "Enviado · falta guardar la marca");
  assert.equal(desactivado(boton), false);

  boton.oyentes.click[0]();
  await esperar();
  assert.equal(compartidas, 0, "no abre otra hoja de compartir");
  assert.deepEqual(marcasPedidas(), [{ ruta: "/cards/c2", cuerpo: { destino: { nombre: "Grupo Sur", marcado: true } } }]);
  assert.equal(almacenLocal.has(CLAVE_PENDIENTES), false, "sin pendientes, se borra la clave");
  salir(vista, "chasep:envio");
});

test("bandeja: si falla la petición de avisos, la fila de avisos no dice «Sin avisos»", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  empezar();
  const hecha = resumen("c4", "Grupo Este", { estado: "reenviada", destinos: [{ destino: "Grupo Este", marcado_en: "2026-12-04T23:10:00Z" }] });
  responder = ({ ruta }) => {
    if (ruta.includes("filtro=avisos")) return new Response(JSON.stringify({ error: "no disponible" }), { status: 503 });
    if (ruta.startsWith("/cards?")) return { cards: [hecha], siguiente: null, por_reenviar: 0 };
    return ruta === "/cards/c4" ? { ...detalle("c4", "Grupo Este"), ...hecha } : null;
  };
  const vista = vistaBandeja();
  await esperar();

  assert.equal(texto(conClase(vista, "fila-avisos-ultimo")[0]), "No se pudieron cargar los avisos");
  salir(vista, "chasep:envio");
});
