import { test } from "node:test";
import assert from "node:assert/strict";

// Entorno mínimo del navegador: almacenes, eventos del documento, red y un DOM de juguete.
const MIN = 60 * 1000;
const VIGENTE = "2099-01-01T00:00:00Z";
const almacenLocal = new Map();
globalThis.localStorage = { getItem: (k) => almacenLocal.get(k) ?? null, setItem: (k, v) => almacenLocal.set(k, String(v)), removeItem: (k) => almacenLocal.delete(k) };
globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.Node = class {};
const nodo = (etiqueta) => Object.assign(new globalThis.Node(), {
  etiqueta, hijos: [], attrs: {}, oyentes: {}, className: "",
  setAttribute(k, v) { this.attrs[k] = v; },
  addEventListener(tipo, f) { (this.oyentes[tipo] ??= []).push(f); },
  append(...n) { this.hijos.push(...n); },
});
const eventosDocumento = new EventTarget();
globalThis.document = {
  createElement: nodo, createElementNS: (_ns, e) => nodo(e), createTextNode: (t) => ({ t }), hidden: false,
  addEventListener: eventosDocumento.addEventListener.bind(eventosDocumento),
  removeEventListener: eventosDocumento.removeEventListener.bind(eventosDocumento),
  dispatchEvent: eventosDocumento.dispatchEvent.bind(eventosDocumento),
};
const et = new EventTarget();
globalThis.addEventListener = et.addEventListener.bind(et);
globalThis.removeEventListener = et.removeEventListener.bind(et);
globalThis.dispatchEvent = et.dispatchEvent.bind(et);
// El reloj de 30 s de la vista no debe mantener vivo el proceso de pruebas.
const setIntervalReal = globalThis.setInterval;
globalThis.setInterval = (...a) => setIntervalReal(...a).unref();
let llamadasRed;
globalThis.fetch = async (url) => {
  llamadasRed.push(String(url));
  if (String(url).endsWith("/auth/entrada/opciones")) return new Response(JSON.stringify({ challenge: "reto" }), { status: 200 });
  if (String(url).endsWith("/auth/entrada/verificar")) return new Response(JSON.stringify({ token: "nuevo", expira: VIGENTE }), { status: 200 });
  return new Response("{}", { status: 404 });
};

const { sigueDesbloqueada } = await import("../../app/js/logica.js");
const sesionJs = await import("../../app/js/sesion.js");
const { vistaBloqueo } = await import("../../app/js/bloqueo.js");

const sesionValida = { token: "t", expira: VIGENTE };

// --- Lógica pura: plazo de 15 minutos ---

const decide = (o) => sigueDesbloqueada({ sesion: sesionValida, soloLectura: false, ocultoDesde: 0, ahora: 0, limiteMs: 15 * MIN, ...o });

test("sigueDesbloqueada: con 14:59 oculta sigue; con 15:00 bloquea", () => {
  assert.equal(decide({ ahora: 15 * MIN - 1000 }), "sesion");
  assert.equal(decide({ ahora: 15 * MIN }), null);
  assert.equal(decide({ ahora: 3 * 60 * MIN }), null);
});

test("sigueDesbloqueada: sin hora de ocultarse bloquea", () => {
  assert.equal(decide({ ocultoDesde: null }), null);
  assert.equal(decide({ ocultoDesde: Number.NaN }), null);
});

test("sigueDesbloqueada: sin sesión o con la sesión vencida bloquea", () => {
  const ahora = Date.parse("2026-12-05T12:00:00Z");
  const ocultoDesde = ahora - MIN;
  assert.equal(decide({ sesion: null, ocultoDesde, ahora }), null);
  assert.equal(decide({ sesion: { token: "t", expira: "2026-12-05T11:59:00Z" }, ocultoDesde, ahora }), null);
  assert.equal(decide({ sesion: { token: "t", expira: "basura" }, ocultoDesde, ahora }), null);
  assert.equal(decide({ sesion: { token: "", expira: VIGENTE }, ocultoDesde, ahora }), null);
  assert.equal(decide({ ocultoDesde, ahora }), "sesion");
});

test("sigueDesbloqueada: solo lectura dentro de 15 min sigue; después bloquea", () => {
  assert.equal(decide({ sesion: null, soloLectura: true, ahora: 15 * MIN - 1000 }), "solo-lectura");
  assert.equal(decide({ sesion: null, soloLectura: true, ahora: 15 * MIN }), null);
  assert.equal(decide({ sesion: null, soloLectura: true, ocultoDesde: null }), null);
});

test("sigueDesbloqueada: un reloj que retrocedió bloquea", () => {
  assert.equal(decide({ ocultoDesde: 10 * MIN, ahora: 5 * MIN }), null);
});

// --- Guardado ---

test("guardar usa localStorage, borra la hora de ocultarse y marca el equipo", () => {
  almacenLocal.clear();
  almacenLocal.set("chasep.oculta-desde", "123");
  sesionJs.guardar({ token: "t", expira: VIGENTE, otro: "x" });
  assert.deepEqual(JSON.parse(almacenLocal.get("chasep.sesion")), sesionValida);
  assert.equal(almacenLocal.has("chasep.oculta-desde"), false);
  assert.equal(almacenLocal.get("chasep.ya-entro"), "1");
  assert.deepEqual(sesionJs.obtener(), sesionValida);
});

test("marcarOculta guarda la hora en milisegundos", () => {
  almacenLocal.clear();
  sesionJs.marcarOculta(1234567);
  assert.equal(almacenLocal.get("chasep.oculta-desde"), "1234567");
  assert.equal(sesionJs.leerOculta(), 1234567);
});

test("leerOculta: sin valor o dañado da null", () => {
  almacenLocal.clear();
  assert.equal(sesionJs.leerOculta(), null);
  almacenLocal.set("chasep.oculta-desde", "ayer");
  assert.equal(sesionJs.leerOculta(), null);
});

test("cerrar borra sesión, hora y solo lectura, pero no ya-entro", () => {
  almacenLocal.clear();
  sesionJs.guardar(sesionValida);
  sesionJs.marcarOculta(1);
  sesionJs.ponerSoloLectura();
  assert.equal(sesionJs.enSoloLectura(), true);
  sesionJs.cerrar();
  assert.deepEqual([...almacenLocal.keys()], ["chasep.ya-entro"]);
  assert.equal(sesionJs.obtener(), null);
  assert.equal(sesionJs.enSoloLectura(), false);
});

test("ponerSoloLectura marca el equipo como ya usado", () => {
  almacenLocal.clear();
  sesionJs.ponerSoloLectura();
  assert.equal(almacenLocal.get("chasep.solo-lectura"), "1");
  assert.equal(sesionJs.yaEntro(), true);
});

test("estadoAlVolver: lee lo guardado; a los 15 min borra nada pero pide bloquear", () => {
  almacenLocal.clear();
  const ahora = Date.now();
  sesionJs.guardar(sesionValida);
  assert.equal(sesionJs.estadoAlVolver(ahora), null); // sin hora de ocultarse, en frío bloquea
  sesionJs.marcarOculta(ahora - 15 * MIN + 1000);
  assert.equal(sesionJs.estadoAlVolver(ahora), "sesion");
  sesionJs.marcarOculta(ahora - 15 * MIN);
  assert.equal(sesionJs.estadoAlVolver(ahora), null);
  sesionJs.cerrar();
  sesionJs.ponerSoloLectura();
  sesionJs.marcarOculta(ahora - 14 * MIN);
  assert.equal(sesionJs.estadoAlVolver(ahora), "solo-lectura");
});

test("la salida manual se toma una sola vez", () => {
  assert.equal(sesionJs.tomarSalidaManual(), false);
  sesionJs.marcarSalidaManual();
  assert.equal(sesionJs.tomarSalidaManual(), true);
  assert.equal(sesionJs.tomarSalidaManual(), false);
});

// --- Vista del bloqueo: intento automático ---

const esperar = () => new Promise((r) => setImmediate(r));
const buscar = (n, clase) => (n.className === clase ? n : (n.hijos ?? []).map((x) => buscar(x, clase)).find(Boolean));

/** Monta la vista con una passkey falsa; `autenticar` cuenta las llamadas. */
async function montar({ yaEntro = true, hidden = false, autenticar } = {}) {
  almacenLocal.clear();
  if (yaEntro) almacenLocal.set("chasep.ya-entro", "1");
  document.hidden = hidden;
  llamadasRed = [];
  const llamadas = [];
  const entradas = [];
  const vista = vistaBloqueo({
    alEntrar: () => entradas.push("entro"),
    alSoloLectura: () => entradas.push("solo-lectura"),
    autenticar: async (...a) => { llamadas.push(a); return (autenticar ?? (async () => ({ id: "cred" })))(); },
  });
  vista.isConnected = true;
  await esperar();
  return { vista, llamadas, entradas, boton: buscar(vista, "boton"), mensaje: buscar(vista, "mensaje-error") };
}
const cambiarVisibilidad = async (hidden) => {
  document.hidden = hidden;
  document.dispatchEvent(new Event("visibilitychange"));
  await esperar();
};
const rechazo = (nombre) => async () => { throw Object.assign(new Error(nombre), { name: nombre }); };

test("bloqueo: con ya-entro y opciones listas pide la passkey sola, una vez, y entra", async () => {
  const { llamadas, entradas } = await montar();
  assert.equal(llamadas.length, 1);
  assert.deepEqual(llamadas[0][0], { optionsJSON: { challenge: "reto" } });
  assert.deepEqual(entradas, ["entro"]);
  assert.equal(sesionJs.obtener().token, "nuevo");
});

test("bloqueo: si el intento automático falla no muestra mensaje y deja el botón habilitado", async () => {
  const { llamadas, boton, mensaje, entradas } = await montar({ autenticar: rechazo("NotAllowedError") });
  assert.equal(llamadas.length, 1);
  assert.equal(mensaje.hidden, true);
  assert.equal(mensaje.textContent, "");
  assert.equal(boton.disabled, false);
  assert.equal(boton.textContent, "Desbloquear con Face ID / Touch ID");
  assert.deepEqual(entradas, []);
});

test("bloqueo: un toque al botón sí muestra el error", async () => {
  const { llamadas, boton, mensaje } = await montar({ autenticar: rechazo("NotAllowedError") });
  boton.oyentes.click[0]();
  await esperar();
  assert.equal(llamadas.length, 2);
  assert.equal(mensaje.hidden, false);
  assert.match(mensaje.textContent, /Se canceló/);
});

test("bloqueo: sin ya-entro no intenta sola", async () => {
  const { llamadas, boton } = await montar({ yaEntro: false });
  assert.equal(llamadas.length, 0);
  assert.equal(boton.disabled, false);
});

test("bloqueo: con la app oculta no intenta; al volver intenta una vez", async () => {
  const { llamadas } = await montar({ hidden: true, autenticar: rechazo("NotAllowedError") });
  assert.equal(llamadas.length, 0);
  await cambiarVisibilidad(false);
  assert.equal(llamadas.length, 1);
});

test("bloqueo: al volver a visible con el bloqueo en pantalla hay un intento más, y solo uno", async () => {
  const { llamadas } = await montar({ autenticar: rechazo("NotAllowedError") });
  assert.equal(llamadas.length, 1);
  await cambiarVisibilidad(true);
  assert.equal(llamadas.length, 1);
  await cambiarVisibilidad(false);
  assert.equal(llamadas.length, 2);
  await esperar();
  assert.equal(llamadas.length, 2);
});

test("bloqueo: tras Salir no intenta sola esa vez", async () => {
  sesionJs.marcarSalidaManual();
  const { llamadas, boton } = await montar({ autenticar: rechazo("NotAllowedError") });
  assert.equal(llamadas.length, 0);
  assert.equal(boton.disabled, false);
});

test("bloqueo: si el reto se gastó en el Worker, el intento automático falla en silencio y pide opciones nuevas", async () => {
  const normal = globalThis.fetch;
  globalThis.fetch = async (url) => {
    llamadasRed.push(String(url));
    if (String(url).endsWith("/auth/entrada/opciones")) return new Response(JSON.stringify({ challenge: "reto" }), { status: 200 });
    return new Response(JSON.stringify({ error: "x" }), { status: 401 });
  };
  try {
    const { llamadas, boton, mensaje, entradas } = await montar();
    assert.equal(llamadas.length, 1);
    assert.equal(mensaje.hidden, true);
    assert.equal(boton.disabled, false);
    assert.deepEqual(entradas, []);
    assert.equal(llamadasRed.filter((u) => u.endsWith("/opciones")).length, 2);
  } finally {
    globalThis.fetch = normal;
  }
});

test("bloqueo: sin red intenta sola con la passkey local y entra en solo lectura", async () => {
  const normal = globalThis.fetch;
  const usadas = [];
  globalThis.fetch = async () => { throw new TypeError("Failed to fetch"); };
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { credentials: { get: async (o) => { usadas.push(o); return {}; } } },
  });
  globalThis.crypto ??= (await import("node:crypto")).webcrypto;
  try {
    const { entradas, llamadas } = await montar();
    assert.equal(usadas.length, 1);
    assert.equal(llamadas.length, 0);
    assert.deepEqual(entradas, ["solo-lectura"]);
    assert.equal(sesionJs.enSoloLectura(), true);
  } finally {
    globalThis.fetch = normal;
  }
});
