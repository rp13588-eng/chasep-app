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
const CLAVE_PENDIENTES = "chasep.marcas-pendientes";
const almacenLocal = new Map([
  ["chasep.sesion", JSON.stringify({ token: "t", expira: "2099-01-01T00:00:00Z" })],
  [CLAVE_PENDIENTES, JSON.stringify([{ id: "c1", destino: "Grupo Norte" }, { id: "c2", destino: "Grupo Sur" }])],
]);
globalThis.localStorage = { getItem: (k) => almacenLocal.get(k) ?? null, setItem: (k, v) => almacenLocal.set(k, String(v)), removeItem: (k) => almacenLocal.delete(k) };
let compartidas = 0;
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: { clipboard: { writeText: () => Promise.resolve() }, canShare: () => true, share: () => { compartidas++; return Promise.resolve(); } },
});

// Red: `responder({ ruta, metodo })` devuelve los datos (200) o un Response.
const peticiones = [];
let responder = () => null;
let tiposConfig = [{ id: "budget", nombre: "Budget" }];
globalThis.fetch = async (url, op = {}) => {
  const u = new URL(url);
  const pedida = { ruta: u.pathname + u.search, metodo: op.method ?? "GET", cuerpo: op.body ? JSON.parse(op.body) : null };
  peticiones.push(pedida);
  const r = u.pathname === "/config" ? { tipos: tiposConfig } : responder(pedida);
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

test("bandeja: si falla el resumen de los reportes, lo dice y nunca dice que no hay tarjetas", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  empezar();
  almacenLocal.delete("chasep.vista");
  const hecha = resumen("c4", "Grupo Este", { estado: "reenviada", destinos: [{ destino: "Grupo Este", marcado_en: "2026-12-04T23:10:00Z" }] });
  responder = ({ ruta }) => {
    if (ruta === "/bandeja/resumen") return new Response(JSON.stringify({ error: "no disponible" }), { status: 503 });
    if (ruta.startsWith("/cards?")) return { cards: ruta.includes("filtro=por_reenviar") ? [] : [hecha], siguiente: null, por_reenviar: 0 };
    return ruta === "/cards/c4" ? { ...detalle("c4", "Grupo Este"), ...hecha } : null;
  };
  const vista = vistaBandeja();
  await esperar();

  const [seccion] = conClase(vista, "seccion-grupos");
  assert.match(texto(seccion), /No se pudieron cargar los reportes\./);
  assert.equal(conClase(vista, "boton-grupo").length, 0);
  salir(vista, "chasep:envio");
});

test("bandeja (Todo, mosaico): un botón por reporte, las por reenviar sueltas arriba y sin «Cargar más»", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  empezar();
  sembrarPendientes();
  almacenLocal.delete("chasep.vista");
  tiposConfig = [
    { id: "budget", nombre: "Budget", grupo: "Reportes CHASEP" }, { id: "compras", nombre: "Compras", grupo: "Reportes CHASEP" },
    { id: "smartick", nombre: "Smartick", grupo: "Smartick" }, { id: "avisos", nombre: "Avisos para mí", grupo: "Avisos para mí" },
  ];
  t.after(() => { tiposConfig = [{ id: "budget", nombre: "Budget" }]; });
  const p1 = resumen("p1", "Grupo Norte", { fecha: "2026-12-11T17:05:00-06:00" });
  const p2 = resumen("p2", "Grupo Sur", { tipo: "compras", fecha: "2026-12-10T17:05:00-06:00" });
  const aviso = resumen("a1", null, { tipo: "avisos", estado: "aviso", destinos: [], fecha: "2026-12-12T09:00:00-06:00" });
  const u = (c) => ({ id: c.id, titulo: c.titulo, fecha: c.fecha });
  responder = ({ ruta }) => {
    if (ruta === "/bandeja/resumen") {
      return { tipos: [
        { tipo: "budget", n: 4, nuevos: 0, por_reenviar: 1, ultima: u(p1) },
        { tipo: "compras", n: 1, nuevos: 0, por_reenviar: 1, ultima: u(p2) },
        { tipo: "smartick", n: 11, nuevos: 1, por_reenviar: 0, ultima: { id: "s1", titulo: "Smartick 11-dic", fecha: "2026-12-12T03:38:00Z" } },
        { tipo: "avisos", n: 2, nuevos: 0, por_reenviar: 0, ultima: u(aviso) },
      ] };
    }
    if (ruta.startsWith("/cards?") && ruta.includes("filtro=por_reenviar")) return { cards: [p1, p2], siguiente: null, por_reenviar: 2 };
    if (ruta.startsWith("/cards?")) return { cards: [aviso, p1, p2], siguiente: "otra-pagina", por_reenviar: 2, cambiadas: [] };
    return ruta.startsWith("/cards/") ? detalle(ruta.slice(7), "Grupo Norte") : null;
  };
  const vista = vistaBandeja();
  await esperar();

  const [panel] = conClase(vista, "panel-navy");
  assert.equal(panel.attrs["data-id"], "p1", "el panel es la por reenviar más reciente, no el aviso");
  const sueltas = conClase(vista, "tarjeta").map((x) => x.attrs["data-id"]);
  assert.deepEqual(sueltas, ["p2"], "la otra por reenviar, suelta; el aviso no");
  const botones = conClase(vista, "boton-grupo");
  assert.deepEqual(botones.map((b) => b.attrs.href), ["#/reporte/avisos", "#/reporte/smartick", "#/reporte/Reportes%20CHASEP"], "un grupo de un solo tipo abre ese tipo");
  const chasep = botones[2];
  assert.equal(texto(conClase(chasep, "boton-grupo-nombre")[0]), "Reportes CHASEP");
  assert.match(texto(conClase(chasep, "boton-grupo-cuenta")[0]), /^5 tarjetas · /);
  assert.equal(texto(conClase(chasep, "boton-grupo-ultima")[0]), "Corte p1");
  assert.equal(texto(conClase(chasep, "boton-grupo-marca marca-pendiente")[0]), "2 por reenviar");
  assert.equal(texto(conClase(botones[1], "boton-grupo-marca")[0]), "1 nueva");
  assert.equal(conClase(botones[0], "boton-grupo-marca").length, 0, "sin nada nuevo ni pendiente, sin marca");
  assert.equal(conClase(vista, "boton-mas").length, 0, "agrupada no pagina");
  assert.equal(conClase(vista, "fila-avisos").length, 0, "la fila de avisos ya es un botón");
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

// --- I2b: «Cambió después de reenviar» y el aviso de la bandeja ---

const CAMBIO = "2026-12-04T22:30:00Z";
const ETIQUETA = "Cambió después de reenviar";
const etiquetas = (vista) => conClase(vista, "etiqueta-cambio");

test("detalle: una grabación de Zoom sin destinos trae «Reenviar» y su botón dice el link_boton", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  empezar();
  const LINK = "https://example.com/rec/share/abc";
  const d = { ...detalle("z1", SIN_DESTINO), tipo: "zoom", link: LINK, link_boton: "Ver grabación" };
  responder = ({ ruta }) => (ruta === "/cards/z1" ? d : null);
  let vista = vistaDetalle({ id: "z1" });
  await esperar();
  const [boton] = buscar(vista, (x) => x.className?.split?.(" ").includes("enlace-dashboard"));
  assert.equal(texto(boton), "Ver grabación");
  assert.equal(boton.attrs.href, LINK);
  const [fila] = filasDestino(vista);
  assert.match(texto(fila), /^Reenviar/);
  assert.doesNotMatch(texto(fila), /Reenviar a /);
  salir(vista, "hashchange");

  const sinTexto = { ...d, id: "z2", link_boton: null };
  responder = ({ ruta }) => (ruta === "/cards/z2" ? sinTexto : null);
  vista = vistaDetalle({ id: "z2" });
  await esperar();
  assert.equal(texto(buscar(vista, (x) => x.className?.split?.(" ").includes("enlace-dashboard"))[0]), "Abrir dashboard");
  salir(vista, "hashchange");
});

test("detalle: una tarjeta por reenviar que cambió muestra la etiqueta y la línea; sin cambio, no", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  empezar();
  sembrarPendientes();
  const d = { ...detalle("e1", "Grupo Norte"), cambio_tras_reenvio: CAMBIO, version_archivos: 2 };
  responder = ({ ruta }) => (ruta === "/cards/e1" ? d : null);
  let vista = vistaDetalle({ id: "e1" });
  await esperar();
  assert.deepEqual(etiquetas(vista).map(texto), [ETIQUETA]);
  assert.equal(etiquetas(vista)[0].attrs["aria-hidden"], undefined, "los lectores de pantalla la leen");
  assert.match(texto(vista), /Llegaron archivos nuevos después de que la reenviaste\. Vuelve a reenviarla\./);
  salir(vista, "hashchange");

  const limpia = { ...detalle("e2", "Grupo Norte"), cambio_tras_reenvio: null, version_archivos: 1 };
  responder = ({ ruta }) => (ruta === "/cards/e2" ? limpia : null);
  vista = vistaDetalle({ id: "e2" });
  await esperar();
  assert.equal(etiquetas(vista).length, 0);
  assert.doesNotMatch(texto(vista), /Llegaron archivos nuevos/);
  salir(vista, "hashchange");
});

test("detalle: una tarjeta ya reenviada no muestra la etiqueta aunque guarde la fecha del cambio", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  empezar();
  sembrarPendientes();
  const d = marcada({ ...detalle("e3", "Grupo Norte"), cambio_tras_reenvio: CAMBIO });
  responder = ({ ruta }) => (ruta === "/cards/e3" ? d : null);
  const vista = vistaDetalle({ id: "e3" });
  await esperar();
  assert.equal(etiquetas(vista).length, 0);
  salir(vista, "hashchange");
});

test("bandeja (mosaico): la etiqueta va en el panel y en la tarjeta; el aviso trae un enlace por tarjeta cambiada, antes del panel", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  empezar();
  sembrarPendientes();
  almacenLocal.delete("chasep.vista");
  const a = resumen("f1", "Grupo Norte", { cambio_tras_reenvio: CAMBIO, version_archivos: 2 });
  const b = resumen("f2", "Grupo Sur", { fecha: "2026-12-03T17:05:00-06:00", cambio_tras_reenvio: CAMBIO, version_archivos: 3 });
  const c = resumen("f3", "Grupo Este", { fecha: "2026-12-02T17:05:00-06:00", cambio_tras_reenvio: null, version_archivos: 1 });
  const cambiadas = [
    { id: "f1", titulo: "Corte f1", cambio_tras_reenvio: CAMBIO },
    { id: "f2", titulo: "Corte f2", cambio_tras_reenvio: CAMBIO },
  ];
  responder = ({ ruta }) => {
    if (ruta.includes("filtro=avisos")) return { cards: [], siguiente: null, por_reenviar: 0 };
    if (ruta.startsWith("/cards?")) return { cards: [a, b, c], siguiente: null, por_reenviar: 3, cambiadas };
    return ruta === "/cards/f1" ? detalle("f1", "Grupo Norte") : null;
  };
  const vista = vistaBandeja();
  await esperar();

  const [bloque] = conClase(vista, "aviso-cambiadas");
  assert.ok(bloque, "hay bloque");
  assert.equal(bloque.etiqueta, "section");
  assert.equal(texto(buscar(bloque, (n) => n.etiqueta === "h2")[0]), "Cambiaron después de reenviarse");
  const enlaces = buscar(bloque, (n) => n.etiqueta === "a");
  assert.deepEqual(enlaces.map((x) => x.attrs.href), ["#/tarjeta/f1", "#/tarjeta/f2"]);
  assert.deepEqual(enlaces.map(texto), ["Corte f1", "Corte f2"]);
  assert.equal(buscar(bloque, (n) => n.etiqueta === "li").length, 2);
  // Con la hora del cambio; pasada una semana, textoFecha da la fecha corta ("4 dic").
  assert.match(texto(bloque), /Hoy 16:30|Ayer 16:30|\d{2}:\d{2}|· \d{1,2} [a-z]{3}/, "con la hora del cambio");

  const [panel] = conClase(vista, "panel-navy");
  const [tarjeta] = conClase(vista, "tarjeta");
  assert.equal(etiquetas(panel).length, 1);
  assert.equal(etiquetas(tarjeta).length, 1);
  assert.equal(etiquetas(vista).length, 2, "la tarjeta sin cambio no la lleva");
  const hijos = buscar(vista, (n) => n.className === "bandeja-contenido")[0].hijos;
  assert.ok(hijos.indexOf(bloque) < hijos.indexOf(panel), "el aviso va antes del panel");
  salir(vista, "chasep:envio");
});

test("bandeja (lista): el aviso y la etiqueta también salen en el modo lista", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  empezar();
  sembrarPendientes();
  almacenLocal.set("chasep.vista", "lista");
  const a = resumen("g1", "Grupo Norte", { cambio_tras_reenvio: CAMBIO, version_archivos: 2 });
  responder = ({ ruta }) => (ruta.startsWith("/cards?")
    ? { cards: [a], siguiente: null, por_reenviar: 1, cambiadas: [{ id: "g1", titulo: "Corte g1", cambio_tras_reenvio: CAMBIO }] } : null);
  const vista = vistaBandeja();
  await esperar();
  assert.equal(conClase(vista, "aviso-cambiadas").length, 1);
  assert.equal(etiquetas(conClase(vista, "lista")[0]).length, 1);
  salir(vista, "chasep:envio");
  almacenLocal.delete("chasep.vista");
});

test("bandeja: con `cambiadas` vacío, ausente o recargado sin elementos no hay bloque", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  empezar();
  sembrarPendientes();
  almacenLocal.delete("chasep.vista");
  const a = resumen("h1", "Grupo Norte");
  let cambiadas = [{ id: "h1", titulo: "Corte h1", cambio_tras_reenvio: CAMBIO }];
  let incluir = true;
  responder = ({ ruta }) => {
    if (ruta.includes("filtro=avisos")) return { cards: [], siguiente: null, por_reenviar: 0 };
    return ruta.startsWith("/cards?")
      ? { cards: [a], siguiente: null, por_reenviar: 1, ...(incluir ? { cambiadas } : {}) } : detalle("h1", "Grupo Norte");
  };
  const vista = vistaBandeja();
  await esperar();
  assert.equal(conClase(vista, "aviso-cambiadas").length, 1);

  // Al recargar se repinta con la respuesta nueva: así se va cuando se reenvía todo.
  cambiadas = [];
  globalThis.dispatchEvent(new CustomEvent("chasep:tarjeta", { detail: detalle("h1", "Grupo Norte") }));
  await esperar();
  assert.equal(conClase(vista, "aviso-cambiadas").length, 0, "[]: sin bloque");

  cambiadas = [{ id: "h1", titulo: "Corte h1", cambio_tras_reenvio: CAMBIO }];
  globalThis.dispatchEvent(new CustomEvent("chasep:tarjeta", { detail: detalle("h1", "Grupo Norte") }));
  await esperar();
  assert.equal(conClase(vista, "aviso-cambiadas").length, 1);
  incluir = false; // una respuesta vieja, sin el campo, cuenta como []
  globalThis.dispatchEvent(new CustomEvent("chasep:tarjeta", { detail: detalle("h1", "Grupo Norte") }));
  await esperar();
  assert.equal(conClase(vista, "aviso-cambiadas").length, 0, "sin el campo: sin bloque");
  salir(vista, "chasep:envio");
});

// --- "Marcar como enviado": el ✓ sin compartir nada (8-dic-2026) ---

/** Un servidor de juguete para una tarjeta: el PATCH marca o desmarca el destino y dice cómo (`mano` o `app`). */
function servidorDe(d) {
  let actual = d;
  responder = ({ ruta, metodo, cuerpo }) => {
    if (ruta !== `/cards/${d.id}`) return null;
    if (metodo === "PATCH" && cuerpo?.destino) {
      const { nombre, marcado, a_mano } = cuerpo.destino;
      const destinos = actual.destinos.map((x) => (x.destino !== nombre ? x
        : { ...x, marcado_en: marcado ? "2026-12-04T23:10:00Z" : null, marcado_por: a_mano ? "mano" : "app" }));
      actual = { ...actual, destinos, estado: destinos.every((x) => x.marcado_en) ? "reenviada" : "por_reenviar" };
    }
    return actual;
  };
}
const botonCon = (n, t) => buscar(n, (x) => x.etiqueta === "button" && texto(x) === t);

test("detalle: «Marcar como enviado» está en cada destino pendiente, pone el ✓ sin compartir y queda «Marcado a mano»", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  empezar();
  servidorDe(detalle("m1", "Grupo Uno"));
  const vista = vistaDetalle({ id: "m1" });
  await esperar();

  const [fila] = filasDestino(vista);
  assert.equal(buscar(fila, (n) => texto(n) === "Reenviar a Grupo Uno").length > 0, true, "Reenviar sigue ahí");
  const [boton] = botonCon(fila, "Marcar como enviado");
  assert.ok(boton, "el botón está siempre, sin haber compartido nada");
  assert.equal(desactivado(boton), false);
  assert.equal(botonCon(vista, "Marcar todo como enviado").length, 0, "con un solo destino no hay «Marcar todo»");

  boton.oyentes.click[0]();
  boton.oyentes.click[0](); // un segundo toque mientras guarda no manda otra marca
  await esperar();
  assert.equal(compartidas, 0, "no abre la hoja de compartir");
  assert.deepEqual(marcasPedidas(), [{ ruta: "/cards/m1", cuerpo: { destino: { nombre: "Grupo Uno", marcado: true, a_mano: true } } }]);
  const [hecha] = filasDestino(vista);
  assert.equal(hecha.className, "fila-destino hecho");
  assert.equal(texto(conClase(hecha, "destino-nombre")[0]), "Grupo Uno");
  assert.equal(texto(conClase(hecha, "destino-estado")[0]), "Marcado a mano");
  assert.match(conClase(hecha, "boton-marca")[0].attrs["aria-label"], /^Grupo Uno, marcado a mano, .+\. Quitar la marca$/);
  assert.doesNotMatch(almacenLocal.get(CLAVE_PENDIENTES) ?? "", /"m1"/, "una marca a mano no deja pendiente");

  // «Quitar marca» la deshace como cualquier otra.
  conClase(hecha, "boton-marca")[0].oyentes.click[0]();
  botonCon(vista, "Quitar marca")[0].oyentes.click[0]();
  await esperar();
  assert.deepEqual(marcasPedidas().at(-1), { ruta: "/cards/m1", cuerpo: { destino: { nombre: "Grupo Uno", marcado: false } } });
  assert.equal(botonCon(filasDestino(vista)[0], "Marcar como enviado").length, 1, "vuelve a quedar por reenviar");
  salir(vista, "hashchange");
});

test("detalle: «Marcar todo como enviado» pide confirmar y marca solo los destinos que faltan, todos a mano", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  empezar();
  const base = detalle("m2", "G1");
  servidorDe({ ...base, destinos: [
    { destino: "G1", marcado_en: "2026-12-04T23:00:00Z", marcado_por: "app" },
    { destino: "G2", marcado_en: null, marcado_por: null }, { destino: "G3", marcado_en: null, marcado_por: null }] });
  const vista = vistaDetalle({ id: "m2" });
  await esperar();

  const [todo] = botonCon(vista, "Marcar todo como enviado");
  assert.ok(todo, "con varios destinos pendientes hay «Marcar todo»");
  todo.oyentes.click[0]();
  assert.equal(marcasPedidas().length, 0, "primero pregunta");
  assert.equal(texto(conClase(vista, "confirmar-texto")[0]), "¿Marcar los 2 destinos que faltan como enviados? No se comparte nada.");
  botonCon(vista, "Cancelar")[0].oyentes.click[0]();
  assert.equal(marcasPedidas().length, 0);
  assert.equal(conClase(vista, "confirmar-texto").length, 0);

  botonCon(vista, "Marcar todo como enviado")[0].oyentes.click[0]();
  botonCon(vista, "Marcar todo")[0].oyentes.click[0]();
  await esperar();
  assert.equal(compartidas, 0);
  assert.deepEqual(marcasPedidas(), ["G2", "G3"].map((nombre) => ({ ruta: "/cards/m2", cuerpo: { destino: { nombre, marcado: true, a_mano: true } } })));
  const filas = filasDestino(vista);
  assert.deepEqual(filas.map((f) => f.className), ["fila-destino hecho", "fila-destino hecho", "fila-destino hecho"]);
  assert.deepEqual(filas.map((f) => conClase(f, "destino-estado").map(texto)), [[], ["Marcado a mano"], ["Marcado a mano"]], "el que se reenvió desde la app no dice «a mano»");
  assert.equal(botonCon(vista, "Marcar todo como enviado").length, 0, "ya no falta ninguno");
  salir(vista, "hashchange");
});

test("detalle: con un solo destino pendiente de varios no hay «Marcar todo»; la del portal no ofrece «Marcar como enviado»", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  empezar();
  const base = detalle("m3", "G1");
  servidorDe({ ...base, destinos: [{ destino: "G1", marcado_en: "2026-12-04T23:00:00Z", marcado_por: "app" }, { destino: "G2", marcado_en: null, marcado_por: null }] });
  const vista = vistaDetalle({ id: "m3" });
  await esperar();
  assert.equal(botonCon(vista, "Marcar todo como enviado").length, 0);
  assert.equal(botonCon(vista, "Marcar como enviado").length, 1);
  salir(vista, "hashchange");

  empezar();
  servidorDe({ ...detalle("m4", "Portal Hycite"), tipo: "portal" });
  const portal = vistaDetalle({ id: "m4" });
  await esperar();
  assert.equal(botonCon(portal, "Marcar como enviado").length, 0);
  assert.equal(botonCon(portal, "Marcar como hecha").length, 1);
  salir(portal, "hashchange");
});

// --- Pantalla de un reporte (#/reporte/<grupo>, 12-dic-2026) ---
const { vistaReporte } = await import("../../app/js/reporte.js");

test("reporte de un tipo: pide solo ese tipo, pone su dashboard arriba y pagina con «Cargar más»", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  empezar();
  tiposConfig = [
    { id: "budget", nombre: "Budget", grupo: "Reportes CHASEP" }, { id: "icebreakers", nombre: "Icebreakers", grupo: "Reportes CHASEP" },
    { id: "smartick", nombre: "Smartick", grupo: "Smartick" },
  ];
  t.after(() => { tiposConfig = [{ id: "budget", nombre: "Budget" }]; });
  const i1 = resumen("i1", "Grupo Norte", { tipo: "icebreakers", estado: "reenviada", fecha: "2026-12-09T17:05:00-06:00", dashboard: "https://ejemplo.test/icebreakers/" });
  const i2 = resumen("i2", "Grupo Sur", { tipo: "icebreakers", estado: "reenviada", fecha: "2026-12-08T17:05:00-06:00" });
  responder = ({ ruta }) => {
    if (!ruta.startsWith("/cards?")) return null;
    return ruta.includes("cursor=") ? { cards: [i2], siguiente: null, por_reenviar: 0 } : { cards: [i1], siguiente: "pag2", por_reenviar: 0 };
  };
  const vista = vistaReporte({ grupo: "icebreakers" });
  await esperar();

  const listas = peticiones.filter((p) => p.ruta.startsWith("/cards?")).map((p) => p.ruta);
  assert.deepEqual(listas, ["/cards?vista=bandeja&tipo=icebreakers&limite=30"], "solo Icebreakers, no todo el grupo");
  assert.equal(texto(buscar(vista, (n) => n.etiqueta === "h1")[0]), "Icebreakers");
  assert.equal(texto(conClase(vista, "subtitulo")[0]), "Reportes CHASEP");
  const contenido = conClase(vista, "bandeja-contenido")[0];
  const [primero] = contenido.hijos;
  assert.equal(primero.className, "boton boton-dashboard", "el dashboard va hasta arriba");
  assert.equal(primero.attrs.href, "https://ejemplo.test/icebreakers/");
  assert.equal(buscar(vista, (n) => n.etiqueta === "a" && n.attrs["data-id"] === "i1").length, 1);
  const [mas] = conClase(vista, "boton-mas");
  mas.oyentes.click[0]();
  await esperar();
  assert.equal(peticiones.at(-1).ruta, "/cards?vista=bandeja&tipo=icebreakers&limite=30&cursor=pag2");
  assert.deepEqual(buscar(vista, (n) => n.etiqueta === "a" && n.attrs["data-id"]).map((n) => n.attrs["data-id"]), ["i1", "i2"]);
  assert.equal(conClase(vista, "boton-mas").length, 0, "sin más páginas, sin botón");
  salir(vista, "chasep:tarjeta");
});

test("reporte de un grupo: un botón por tipo con tarjetas, y cada uno abre su reporte", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  empezar();
  tiposConfig = [
    { id: "budget", nombre: "Budget", grupo: "Reportes CHASEP" }, { id: "icebreakers", nombre: "Icebreakers", grupo: "Reportes CHASEP" },
    { id: "compras", nombre: "Compras", grupo: "Reportes CHASEP" },
  ];
  t.after(() => { tiposConfig = [{ id: "budget", nombre: "Budget" }]; });
  responder = ({ ruta }) => (ruta === "/bandeja/resumen" ? { tipos: [
    { tipo: "budget", n: 3, nuevos: 0, por_reenviar: 1, ultima: { id: "b1", titulo: "Corte D", fecha: "2026-12-09T17:05:00-06:00" } },
    { tipo: "icebreakers", n: 2, nuevos: 1, por_reenviar: 0, ultima: { id: "i1", titulo: "Icebreakers 12-dic", fecha: "2026-12-12T09:00:00-06:00" } },
    { tipo: "compras", n: 0, nuevos: 0, por_reenviar: 0, ultima: null },
  ] } : null);
  const vista = vistaReporte({ grupo: "Reportes CHASEP" });
  await esperar();

  assert.equal(peticiones.filter((p) => p.ruta.startsWith("/cards?")).length, 0, "un grupo no mezcla tarjetas");
  const botones = conClase(vista, "boton-grupo");
  assert.deepEqual(botones.map((b) => b.attrs.href), ["#/reporte/icebreakers", "#/reporte/budget"], "el más reciente primero; sin tarjetas, sin botón");
  assert.equal(texto(conClase(botones[0], "boton-grupo-nombre")[0]), "Icebreakers");
  assert.equal(texto(conClase(vista, "subtitulo")[0]), "Elige un reporte");
  salir(vista, "chasep:tarjeta");
});

test("reporte: un grupo sin tipos en la config no pide tarjetas y dice que no hay; si falla, ofrece Reintentar", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  empezar();
  responder = () => null;
  const vacia = vistaReporte({ grupo: "No existe" });
  await esperar();
  assert.equal(peticiones.filter((p) => p.ruta.startsWith("/cards?")).length, 0);
  assert.match(texto(vacia), /No hay tarjetas de este reporte en la bandeja\./);
  salir(vacia, "chasep:tarjeta");

  empezar();
  tiposConfig = [{ id: "smartick", nombre: "Smartick", grupo: "Smartick" }];
  t.after(() => { tiposConfig = [{ id: "budget", nombre: "Budget" }]; });
  responder = ({ ruta }) => (ruta.startsWith("/cards?") ? new Response("{}", { status: 503 }) : null);
  const conError = vistaReporte({ grupo: "Smartick" });
  await esperar();
  assert.match(texto(conError), /No se pudo cargar este reporte\./);
  assert.equal(buscar(conError, (n) => n.etiqueta === "button" && texto(n) === "Reintentar").length, 1);
  salir(conError, "chasep:tarjeta");
});
