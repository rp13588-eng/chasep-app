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

// --- Quitar la marca borra el pendiente viejo (residual R1) ---

const sembrarPendientes = (...lista) => almacenLocal.set(CLAVE_PENDIENTES, JSON.stringify(lista));
const pendientesGuardados = () => JSON.parse(almacenLocal.get(CLAVE_PENDIENTES) ?? "[]");
const quitada = (d) => ({ ...d, estado: "por_reenviar", destinos: d.destinos.map((x) => ({ ...x, marcado_en: null })) });
/** Abre «¿Quitar la marca?» del primer destino y devuelve el botón «Quitar marca». */
function abrirConfirmar(vista) {
  conClase(vista, "boton-marca")[0].oyentes.click[0]();
  return buscar(vista, (n) => n.className === "boton boton-quitar")[0];
}

test("detalle: quitar la marca borra un pendiente viejo antes del PATCH; ese PATCH es el único y un reintento no vuelve a marcar", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  empezar();
  const { reintentarMarcas } = await import("../../app/js/reenviar.js");
  sembrarPendientes({ id: "c5", destino: "Grupo Oeste" }); // el servidor sí guardó el ✓, pero la respuesta se perdió
  const d = marcada(detalle("c5", "Grupo Oeste"));
  let pendienteAlPatch = null;
  responder = ({ ruta, metodo }) => {
    if (ruta !== "/cards/c5") return null;
    if (metodo !== "PATCH") return d;
    pendienteAlPatch = pendientesGuardados().length;
    return quitada(d);
  };
  const vista = vistaDetalle({ id: "c5" });
  await esperar();
  assert.equal(filasDestino(vista)[0].className, "fila-destino hecho");

  abrirConfirmar(vista).oyentes.click[0]();
  await esperar();
  assert.deepEqual(marcasPedidas(), [{ ruta: "/cards/c5", cuerpo: { destino: { nombre: "Grupo Oeste", marcado: false } } }]);
  assert.equal(pendienteAlPatch, 0, "el pendiente ya no estaba cuando salió el PATCH");
  assert.deepEqual(pendientesGuardados(), []);

  await reintentarMarcas();
  assert.equal(marcasPedidas().length, 1, "el reintento no manda ningún PATCH");
  salir(vista, "hashchange");
});

test("detalle: si el PATCH que quita la marca falla, el pendiente tampoco vuelve y un reintento no manda marcado: true", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  empezar();
  const { reintentarMarcas } = await import("../../app/js/reenviar.js");
  sembrarPendientes({ id: "c5", destino: "Grupo Oeste" });
  const d = marcada(detalle("c5", "Grupo Oeste"));
  responder = ({ ruta, metodo }) => (ruta !== "/cards/c5" ? null
    : metodo === "PATCH" ? new Response(JSON.stringify({ error: "falla" }), { status: 503 }) : d);
  const vista = vistaDetalle({ id: "c5" });
  await esperar();

  abrirConfirmar(vista).oyentes.click[0]();
  await esperar();
  assert.equal(marcasPedidas().length, 1);
  assert.deepEqual(pendientesGuardados(), []);
  assert.equal(filasDestino(vista)[0].className, "fila-destino hecho", "el ✓ sigue en el servidor");

  await reintentarMarcas();
  assert.deepEqual(marcasPedidas().filter((p) => p.cuerpo.destino.marcado), []);
  assert.equal(marcasPedidas().length, 1);
  salir(vista, "hashchange");
});

test("detalle: con un reintento en curso para ese destino, el ✓ y «Quitar marca» están desactivados y quitarMarca no manda nada", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  empezar();
  const { guardarMarcaPendiente, envioEnCurso } = await import("../../app/js/reenviar.js");
  sembrarPendientes({ id: "c6", destino: "Grupo Centro" });
  const d = marcada(detalle("c6", "Grupo Centro"));
  responder = ({ ruta }) => (ruta === "/cards/c6" ? d : null);
  const vista = vistaDetalle({ id: "c6" });
  await esperar();
  const botonQuitar = abrirConfirmar(vista); // la fila de confirmar ya está abierta cuando sale el reintento
  assert.equal(desactivado(botonQuitar), false);

  // El PATCH del reintento se queda esperando.
  const red = globalThis.fetch;
  let soltar;
  const puerta = new Promise((r) => { soltar = r; });
  globalThis.fetch = async (...a) => { if (a[1]?.method === "PATCH") await puerta; return red(...a); };
  const reintento = guardarMarcaPendiente("c6", "Grupo Centro");
  await esperar();
  assert.equal(envioEnCurso("c6", "Grupo Centro"), true);
  assert.equal(desactivado(buscar(vista, (n) => n.className === "boton boton-quitar")[0]), true, "Quitar marca desactivado");
  botonQuitar.oyentes.click[0](); // el clic que llegue igual no hace nada
  await esperar();
  assert.equal(marcasPedidas().length, 0, "quitarMarca no mandó nada (el PATCH del reintento sigue esperando)");

  soltar();
  await reintento;
  globalThis.fetch = red;
  assert.deepEqual(marcasPedidas().map((p) => p.cuerpo.destino.marcado), [true], "solo el PATCH del reintento");
  salir(vista, "hashchange");
});

test("detalle: el ✓ de la fila queda desactivado mientras va un envío de ese destino", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  empezar();
  const { guardarMarcaPendiente } = await import("../../app/js/reenviar.js");
  sembrarPendientes({ id: "c6", destino: "Grupo Centro" });
  const d = marcada(detalle("c6", "Grupo Centro"));
  responder = ({ ruta }) => (ruta === "/cards/c6" ? d : null);
  const vista = vistaDetalle({ id: "c6" });
  await esperar();
  assert.equal(desactivado(conClase(vista, "boton-marca")[0]), false);

  const red = globalThis.fetch;
  let soltar;
  const puerta = new Promise((r) => { soltar = r; });
  globalThis.fetch = async (...a) => { if (a[1]?.method === "PATCH") await puerta; return red(...a); };
  const reintento = guardarMarcaPendiente("c6", "Grupo Centro");
  await esperar();
  assert.equal(desactivado(conClase(vista, "boton-marca")[0]), true);
  soltar();
  await reintento;
  globalThis.fetch = red;
  await esperar();
  assert.equal(desactivado(conClase(vista, "boton-marca")[0]), false);
  salir(vista, "hashchange");
});

test("marca pendiente: si otra pestaña borra el pendiente, esta página no lo reintenta con su copia vieja", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  empezar();
  const { reintentarMarcas, marcaPendiente } = await import("../../app/js/reenviar.js");
  sembrarPendientes({ id: "c7", destino: "Grupo Sur" });
  assert.equal(marcaPendiente("c7", "Grupo Sur"), true, "esta página ya leyó la lista");
  almacenLocal.delete(CLAVE_PENDIENTES); // la otra pestaña quitó la marca y borró el pendiente
  globalThis.dispatchEvent(new Event("storage"));
  responder = () => ({});
  await reintentarMarcas();
  assert.deepEqual(marcasPedidas(), []);
  assert.equal(marcaPendiente("c7", "Grupo Sur"), false);
});

test("marca pendiente: sin almacenamiento sigue valiendo la copia en memoria de esta página", async () => {
  const { marcaPendiente } = await import("../../app/js/reenviar.js");
  sembrarPendientes({ id: "c8", destino: "Grupo Este" });
  assert.equal(marcaPendiente("c8", "Grupo Este"), true);
  const local = globalThis.localStorage;
  // defineProperty: Node trae un accesorio `localStorage` que avisa (ExperimentalWarning) si se lee estando sin archivo.
  const poner = (valor) => Object.defineProperty(globalThis, "localStorage", { value: valor, configurable: true, writable: true });
  try {
    poner({ getItem() { throw new DOMException("bloqueado", "SecurityError"); } });
    assert.equal(marcaPendiente("c8", "Grupo Este"), true, "getItem lanza");
    poner(undefined);
    assert.equal(marcaPendiente("c8", "Grupo Este"), true, "no hay localStorage");
  } finally {
    poner(local);
    almacenLocal.delete(CLAVE_PENDIENTES);
  }
});

test("marca pendiente: si getItem funciona pero setItem lanza (cuota llena), la copia en memoria sigue valiendo y se reintenta", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  empezar();
  const { reenviar, marcaPendiente, reintentarMarcas } = await import("../../app/js/reenviar.js");
  almacenLocal.delete(CLAVE_PENDIENTES);
  const local = globalThis.localStorage;
  globalThis.localStorage = { ...local, setItem() { throw new DOMException("cuota llena", "QuotaExceededError"); } };
  let conSenal = false;
  const red = globalThis.fetch;
  globalThis.fetch = async (...a) => {
    if (a[1]?.method === "PATCH" && !conSenal) { peticiones.push({ ruta: "PATCH", cuerpo: JSON.parse(a[1].body) }); throw new TypeError("Failed to fetch"); }
    return red(...a);
  };
  try {
    const card = { ...detalle("c9", "Grupo Norte"), lista_archivos: [] };
    await reenviar(card, "Grupo Norte", []);
    assert.equal(marcaPendiente("c9", "Grupo Norte"), true, "el almacén no lo tiene, pero la página sí");
    assert.equal(reenviar(card, "Grupo Norte", []), null, "Reenviar sigue frenado");
    conSenal = true;
    responder = ({ ruta }) => (ruta === "/cards/c9" ? marcada(detalle("c9", "Grupo Norte")) : null);
    await reintentarMarcas();
    assert.equal(peticiones.filter((p) => p.cuerpo?.destino?.marcado === true).length, 2, "el reintento sí manda la marca");
    assert.equal(marcaPendiente("c9", "Grupo Norte"), false);
  } finally {
    globalThis.fetch = red;
    globalThis.localStorage = local;
    almacenLocal.delete(CLAVE_PENDIENTES);
  }
});
