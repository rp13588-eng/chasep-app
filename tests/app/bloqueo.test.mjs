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

// --- Lógica pura: equipo recordado (con sesión, sin plazo) y entrada sin red (15 minutos) ---

const decide = (o) => sigueDesbloqueada({ sesion: sesionValida, soloLectura: false, ocultoDesde: 0, ahora: 0, limiteMs: 15 * MIN, ...o });

test("sigueDesbloqueada: equipo recordado · con sesión guardada entra siempre, sin plazo", () => {
  assert.equal(decide({ ahora: 15 * MIN - 1000 }), "sesion");
  assert.equal(decide({ ahora: 15 * MIN }), "sesion");
  assert.equal(decide({ ahora: 90 * 24 * 60 * MIN }), "sesion");
});

test("sigueDesbloqueada: con sesión no hace falta ninguna hora guardada", () => {
  assert.equal(decide({ ocultoDesde: null }), "sesion");
  assert.equal(decide({ ocultoDesde: Number.NaN }), "sesion");
});

test("sigueDesbloqueada: sin sesión bloquea; la fecha `expira` guardada ya no cuenta (la sesión no vence sola)", () => {
  const ahora = Date.parse("2026-12-05T12:00:00Z");
  const ocultoDesde = ahora - MIN;
  assert.equal(decide({ sesion: null, ocultoDesde, ahora }), null);
  assert.equal(decide({ sesion: { token: "", expira: VIGENTE }, ocultoDesde, ahora }), null);
  assert.equal(decide({ sesion: { expira: VIGENTE }, ocultoDesde, ahora }), null);
  // Una sesión de 12 h guardada antes del cambio: si el Worker ya no la reconoce responde 401 y `pedir` bloquea.
  assert.equal(decide({ sesion: { token: "t", expira: "2026-12-05T11:59:00Z" }, ocultoDesde, ahora }), "sesion");
  assert.equal(decide({ sesion: { token: "t", expira: "basura" }, ocultoDesde, ahora }), "sesion");
  assert.equal(decide({ ocultoDesde, ahora }), "sesion");
});

test("sigueDesbloqueada: solo lectura dentro de 15 min sigue; después bloquea", () => {
  assert.equal(decide({ sesion: null, soloLectura: true, ahora: 15 * MIN - 1000 }), "solo-lectura");
  assert.equal(decide({ sesion: null, soloLectura: true, ahora: 15 * MIN }), null);
  assert.equal(decide({ sesion: null, soloLectura: true, ocultoDesde: null }), null);
});

test("sigueDesbloqueada: un reloj que retrocedió bloquea la entrada sin red; con sesión no importa", () => {
  assert.equal(decide({ sesion: null, soloLectura: true, ocultoDesde: 10 * MIN, ahora: 5 * MIN }), null);
  assert.equal(decide({ ocultoDesde: 10 * MIN, ahora: 5 * MIN }), "sesion");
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

test("estadoAlVolver: con sesión guardada entra sin plazo; la entrada sin red dura 15 min", () => {
  almacenLocal.clear();
  const ahora = Date.now();
  sesionJs.guardar(sesionValida);
  almacenLocal.delete("chasep.visible-en");
  assert.equal(sesionJs.estadoAlVolver(ahora), "sesion"); // en frío, sin ninguna hora guardada
  sesionJs.marcarOculta(ahora - 15 * MIN);
  assert.equal(sesionJs.estadoAlVolver(ahora), "sesion");
  sesionJs.marcarOculta(ahora - 30 * 24 * 60 * MIN);
  assert.equal(sesionJs.estadoAlVolver(ahora), "sesion");
  sesionJs.cerrar();
  assert.equal(sesionJs.estadoAlVolver(ahora), null);
  // Con la misma hora: si ponerSoloLectura tomara su propio Date.now(), un milisegundo de diferencia la dejaría
  // "en el futuro" respecto a `ahora` y bloquearía (antes fallaba a veces por eso).
  sesionJs.ponerSoloLectura(ahora);
  sesionJs.marcarOculta(ahora - 14 * MIN);
  assert.equal(sesionJs.estadoAlVolver(ahora), "solo-lectura");
  almacenLocal.set("chasep.visible-en", String(ahora - 15 * MIN));
  sesionJs.marcarOculta(ahora - 15 * MIN);
  assert.equal(sesionJs.estadoAlVolver(ahora), null);
});

test("ponerSoloLectura usa la hora que se le pasa", () => {
  almacenLocal.clear();
  const antes = Date.now() - 5 * MIN;
  sesionJs.ponerSoloLectura(antes);
  assert.equal(almacenLocal.get("chasep.visible-en"), String(antes));
  sesionJs.cerrar();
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

// Las vistas de pruebas anteriores se desmontan para que quiten sus oyentes.
const montadas = [];
function desmontarAnteriores() {
  for (const v of montadas.splice(0)) v.isConnected = false;
  globalThis.dispatchEvent(new Event("hashchange"));
}

/** Monta la vista con una passkey falsa; `autenticar` cuenta las llamadas. */
async function montar({ yaEntro = true, hidden = false, autenticar, conectada = true } = {}) {
  almacenLocal.clear();
  if (yaEntro) almacenLocal.set("chasep.ya-entro", "1");
  document.hidden = hidden;
  llamadasRed = [];
  const llamadas = [];
  const entradas = [];
  desmontarAnteriores();
  const vista = vistaBloqueo({
    alEntrar: () => entradas.push("entro"),
    alSoloLectura: () => entradas.push("solo-lectura"),
    autenticar: async (...a) => { llamadas.push(a); return (autenticar ?? (async () => ({ id: "cred" })))(); },
  });
  vista.isConnected = conectada;
  montadas.push(vista);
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

test("bloqueo: con la app oculta no intenta; al volver intenta una vez", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const { llamadas } = await montar({ hidden: true, autenticar: rechazo("NotAllowedError") });
  assert.equal(llamadas.length, 0);
  await cambiarVisibilidad(false);
  assert.equal(llamadas.length, 1);
});

test("bloqueo: al volver a visible con el bloqueo en pantalla hay un intento más, y solo uno", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const { llamadas } = await montar({ autenticar: rechazo("NotAllowedError") });
  assert.equal(llamadas.length, 1);
  await cambiarVisibilidad(true);
  assert.equal(llamadas.length, 1);
  t.mock.timers.tick(10_000);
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

// --- Ronda 1 ---

test("bloqueo: una vista desmontada antes de que lleguen las opciones no pide la passkey", async () => {
  const { llamadas, entradas } = await montar({ conectada: false });
  assert.equal(llamadas.length, 0);
  assert.deepEqual(entradas, []);
});

test("bloqueo: al volver con la red de vuelta no entra en solo lectura con el estado viejo", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const normal = globalThis.fetch;
  const usadas = [];
  globalThis.fetch = async () => { throw new TypeError("Failed to fetch"); };
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { credentials: { get: async (o) => { usadas.push(o); throw Object.assign(new Error("x"), { name: "NotAllowedError" }); } } },
  });
  globalThis.crypto ??= (await import("node:crypto")).webcrypto;
  try {
    const { llamadas, entradas } = await montar();
    assert.equal(usadas.length, 1); // el intento sin red del arranque
    await cambiarVisibilidad(true);
    t.mock.timers.tick(10_000);
    globalThis.fetch = normal; // volvió la red
    await cambiarVisibilidad(false);
    assert.equal(usadas.length, 1, "no usa la passkey local con el estado viejo");
    assert.equal(llamadas.length, 1, "con las opciones nuevas sí pide la del Worker");
    assert.deepEqual(entradas, ["entro"]);
    assert.equal(sesionJs.enSoloLectura(), false);
  } finally {
    globalThis.fetch = normal;
  }
});

test("bloqueo: un toque con las opciones en error muestra su mensaje (el intento sola no lo borra)", async () => {
  const normal = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ error: "x" }), { status: 500 });
  try {
    const { boton, mensaje, llamadas } = await montar();
    assert.equal(llamadas.length, 0);
    globalThis.fetch = normal; // la recarga del toque ya sale bien
    boton.oyentes.click[0]();
    await esperar();
    assert.equal(mensaje.hidden, false);
    assert.match(mensaje.textContent, /No se pudo preparar/);
    assert.equal(llamadas.length, 0);
  } finally {
    globalThis.fetch = normal;
  }
});

test("bloqueo: volver tras 3 s oculta no intenta; tras 10 s sí", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const { llamadas } = await montar({ autenticar: rechazo("NotAllowedError") });
  assert.equal(llamadas.length, 1);
  await cambiarVisibilidad(true);
  t.mock.timers.tick(3_000);
  await cambiarVisibilidad(false);
  assert.equal(llamadas.length, 1);
  await cambiarVisibilidad(true);
  t.mock.timers.tick(10_000);
  await cambiarVisibilidad(false);
  assert.equal(llamadas.length, 2);
});

// --- Ronda 1 · varias ventanas (latido chasep.visible-en) ---

test("resolverDesbloqueo: segunda ventana con otra visible hace 20 s sigue y no borra nada", () => {
  almacenLocal.clear();
  const ahora = Date.now();
  sesionJs.guardar(sesionValida); // sin hora de ocultarse, como la ventana A visible
  almacenLocal.set("chasep.visible-en", String(ahora - 20_000));
  assert.equal(sesionJs.resolverDesbloqueo(ahora), "sesion");
  assert.deepEqual(sesionJs.obtener(), sesionValida);
  assert.equal(almacenLocal.get("chasep.visible-en"), String(ahora));
});

test("resolverDesbloqueo: desminimizar tras 20 min con otra ventana visible sigue", () => {
  almacenLocal.clear();
  const ahora = Date.now();
  sesionJs.guardar(sesionValida);
  sesionJs.marcarOculta(ahora - 20 * MIN);
  almacenLocal.set("chasep.visible-en", String(ahora - 5_000));
  assert.equal(sesionJs.resolverDesbloqueo(ahora), "sesion");
  assert.deepEqual(sesionJs.obtener(), sesionValida);
});

test("resolverDesbloqueo: equipo recordado · una sola ventana oculta 15 min (o un mes) sigue y no borra nada", () => {
  almacenLocal.clear();
  const ahora = Date.now();
  sesionJs.guardar(sesionValida);
  almacenLocal.set("chasep.visible-en", String(ahora - 15 * MIN - 5_000));
  sesionJs.marcarOculta(ahora - 15 * MIN);
  assert.equal(sesionJs.resolverDesbloqueo(ahora), "sesion");
  sesionJs.marcarOculta(ahora - 30 * 24 * 60 * MIN);
  almacenLocal.delete("chasep.visible-en");
  assert.equal(sesionJs.resolverDesbloqueo(ahora), "sesion");
  assert.deepEqual(sesionJs.obtener(), sesionValida);
});

test("resolverDesbloqueo: sin red (solo lectura), una sola ventana oculta 15 min bloquea y borra", () => {
  almacenLocal.clear();
  const ahora = Date.now();
  sesionJs.ponerSoloLectura(ahora - 15 * MIN - 5_000);
  sesionJs.marcarOculta(ahora - 15 * MIN);
  assert.equal(sesionJs.resolverDesbloqueo(ahora), null);
  assert.deepEqual([...almacenLocal.keys()], ["chasep.ya-entro"]);
});

test("latido: solo con sesión o solo lectura; mostrar el bloqueo (cerrar) lo borra y lo apaga", () => {
  almacenLocal.clear();
  document.hidden = false;
  sesionJs.alOcultarse();
  sesionJs.latido(Date.now());
  assert.equal(almacenLocal.has("chasep.visible-en"), false);
  sesionJs.guardar(sesionValida); // desbloquear enciende el latido de esta ventana
  const ahora = Date.now() + 1000;
  sesionJs.latido(ahora);
  assert.equal(almacenLocal.get("chasep.visible-en"), String(ahora));
  sesionJs.cerrar();
  assert.equal(almacenLocal.has("chasep.visible-en"), false);
  sesionJs.latido(ahora);
  assert.equal(almacenLocal.has("chasep.visible-en"), false);
  sesionJs.ponerSoloLectura();
  assert.notEqual(almacenLocal.get("chasep.visible-en"), undefined);
});

// --- Ronda 2 · el latido no revive un plazo ni late sin esta ventana desbloqueada y visible ---

test("latido: sin red, un intervalo que corre antes del manejador tras 20 min oculta no escribe, y el regreso bloquea", () => {
  almacenLocal.clear();
  document.hidden = false;
  const ahora = Date.now();
  sesionJs.ponerSoloLectura(ahora - 20 * MIN);
  sesionJs.alOcultarse(ahora - 20 * MIN);
  sesionJs.latido(ahora); // WebKit: el intervalo corre con document.hidden en false antes del evento
  assert.equal(almacenLocal.get("chasep.visible-en"), String(ahora - 20 * MIN));
  assert.equal(sesionJs.resolverDesbloqueo(ahora), null);
});

test("latido: sin red, aunque la bandera siga encendida, no revive un plazo vencido", () => {
  almacenLocal.clear();
  document.hidden = false;
  const ahora = Date.now();
  sesionJs.ponerSoloLectura(ahora - 16 * MIN); // bandera encendida
  sesionJs.latido(ahora);
  assert.equal(almacenLocal.get("chasep.visible-en"), String(ahora - 16 * MIN));
});

test("latido: una ventana visible en el bloqueo o el alta no late por la sesión de otra", () => {
  almacenLocal.clear();
  document.hidden = false;
  sesionJs.alOcultarse();
  sesionJs.guardar(sesionValida); // la otra ventana desbloqueó
  sesionJs.alOcultarse(); // esta ventana nunca lo hizo
  const reciente = String(Date.now() - 20_000);
  almacenLocal.set("chasep.visible-en", reciente);
  assert.equal(sesionJs.resolverDesbloqueo(Date.now(), { latir: false }), "sesion");
  sesionJs.latido(Date.now());
  assert.equal(almacenLocal.get("chasep.visible-en"), reciente);
});

test("latido: un arranque con la página oculta no late", () => {
  almacenLocal.clear();
  sesionJs.alOcultarse();
  sesionJs.guardar(sesionValida);
  sesionJs.alOcultarse();
  const reciente = String(Date.now() - 20_000);
  almacenLocal.set("chasep.visible-en", reciente);
  document.hidden = true;
  try {
    assert.equal(sesionJs.resolverDesbloqueo(Date.now()), "sesion");
    sesionJs.latido(Date.now());
    assert.equal(almacenLocal.get("chasep.visible-en"), reciente);
  } finally {
    document.hidden = false;
  }
});

test("latido: tras desbloquear con Face ID / Touch ID sí late (en línea y sin red)", () => {
  for (const desbloquear of [() => sesionJs.guardar(sesionValida), () => sesionJs.ponerSoloLectura()]) {
    almacenLocal.clear();
    document.hidden = false;
    sesionJs.alOcultarse();
    desbloquear();
    const ahora = Date.now() + 5000;
    sesionJs.latido(ahora);
    assert.equal(almacenLocal.get("chasep.visible-en"), String(ahora));
  }
});

test("latido: al volver desbloqueada y visible esta ventana empieza a latir", () => {
  almacenLocal.clear();
  document.hidden = false;
  sesionJs.guardar(sesionValida);
  sesionJs.alOcultarse();
  const ahora = Date.now();
  assert.equal(sesionJs.resolverDesbloqueo(ahora), "sesion");
  sesionJs.latido(ahora + 1000);
  assert.equal(almacenLocal.get("chasep.visible-en"), String(ahora + 1000));
});

test("sigueDesbloqueada: sin red cuenta desde el mayor entre visibleEn y ocultoDesde; ignora inválidos", () => {
  const base = { sesion: null, soloLectura: true, limiteMs: 15 * MIN };
  const ahora = Date.parse("2026-12-05T12:00:00Z");
  assert.equal(sigueDesbloqueada({ ...base, ahora, ocultoDesde: ahora - 20 * MIN, visibleEn: ahora - 1000 }), "solo-lectura");
  assert.equal(sigueDesbloqueada({ ...base, ahora, ocultoDesde: null, visibleEn: ahora - 1000 }), "solo-lectura");
  assert.equal(sigueDesbloqueada({ ...base, ahora, ocultoDesde: Number.NaN, visibleEn: ahora - 16 * MIN }), null);
  assert.equal(sigueDesbloqueada({ ...base, ahora, ocultoDesde: null, visibleEn: null }), null);
  assert.equal(sigueDesbloqueada({ ...base, ahora, ocultoDesde: ahora - MIN, visibleEn: ahora + 5 * MIN }), null, "reloj hacia atrás");
  // Con sesión guardada nada de esto cuenta.
  assert.equal(sigueDesbloqueada({ ...base, sesion: sesionValida, ahora, ocultoDesde: null, visibleEn: null }), "sesion");
});
