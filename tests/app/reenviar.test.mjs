import { test } from "node:test";
import assert from "node:assert/strict";
import { API } from "../../app/js/config.js";

// Entorno mínimo del navegador: eventos globales, sesión, red y un DOM de juguete para los avisos.
const et = new EventTarget();
globalThis.addEventListener = et.addEventListener.bind(et);
globalThis.removeEventListener = et.removeEventListener.bind(et);
globalThis.dispatchEvent = et.dispatchEvent.bind(et);
const almacen = new Map([["chasep.sesion", JSON.stringify({ token: "t", expira: "2099-01-01T00:00:00Z" })]]);
globalThis.Node = class {};
let clics = []; // enlaces de descarga tocados
const nodo = (etiqueta) => Object.assign(new globalThis.Node(), {
  etiqueta, hijos: [], attrs: {}, oyentes: {},
  setAttribute(k, v) { this.attrs[k] = v; },
  addEventListener(tipo, f) { (this.oyentes[tipo] ??= []).push(f); },
  append(...n) { for (const x of n) if (x instanceof globalThis.Node) x.padre = this; this.hijos.push(...n); },
  remove() { if (this.padre) this.padre.hijos = this.padre.hijos.filter((x) => x !== this); },
  click() { clics.push(this); },
});
// Los eventos del documento (visibilitychange) van aparte de los globales (online, chasep:*).
const eventosDocumento = new EventTarget();
globalThis.document = {
  querySelector: () => null, createElement: nodo, createTextNode: (t) => ({ t }), body: nodo("body"), hidden: false,
  addEventListener: eventosDocumento.addEventListener.bind(eventosDocumento),
  removeEventListener: eventosDocumento.removeEventListener.bind(eventosDocumento),
  dispatchEvent: eventosDocumento.dispatchEvent.bind(eventosDocumento),
};
const almacenLocal = almacen; // la sesión también vive en localStorage
globalThis.localStorage = { getItem: (k) => almacenLocal.get(k) ?? null, setItem: (k, v) => almacenLocal.set(k, String(v)), removeItem: (k) => almacenLocal.delete(k) };
// El aviso de "✓ Marcado" también va a body: se cuentan solo las hojas de respaldo.
const hojas = () => document.body.hijos.filter((n) => n.className === "hoja-respaldo");
const hojasRespaldo = () => hojas().length;
const textoDe = (n) => n.textContent ?? n.t ?? (n.hijos ?? []).map(textoDe).join("");
const buscar = (n, clase) => (n.className === clase ? n : (n.hijos ?? []).map((x) => buscar(x, clase)).find(Boolean));
const ultimoAviso = () => textoDe(document.body.hijos.filter((n) => n.className === "aviso").at(-1) ?? {});
const descargados = () => clics.filter((n) => n.attrs.download).map((n) => n.attrs.download);
const compartidas = () => llamadas.filter((l) => l[0] === "share").length;
const marcasPedidas = () => peticiones.filter((p) => p.metodo === "PATCH").length;
const esperar = () => new Promise((r) => setImmediate(r));
/** Ir a otra app y volver: `visibilitychange` oculto y luego visible. */
function irYVolver() {
  document.hidden = true;
  document.dispatchEvent(new Event("visibilitychange"));
  document.hidden = false;
  document.dispatchEvent(new Event("visibilitychange"));
}
// Cerrar la hoja de respaldo como al cambiar de pantalla.
const cerrarHojas = () => globalThis.dispatchEvent(new Event("hashchange"));

let llamadas;
let peticiones;
// `copiar(n)`: resultado del n-ésimo writeText (0, 1…); por omisión, siempre se copia.
function preparar({ compartir = () => Promise.resolve(), puede = true, copiar = () => Promise.resolve() } = {}) {
  llamadas = [];
  peticiones = [];
  clics = [];
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      clipboard: { writeText: (t) => { llamadas.push(["copiar", t]); return copiar(llamadas.filter((l) => l[0] === "copiar").length - 1); } },
      canShare: () => puede,
      share: (datos) => { llamadas.push(["share", datos]); return compartir(); },
    },
  });
  globalThis.fetch = async (url, op = {}) => {
    peticiones.push({ url: String(url), metodo: op.method ?? "GET", cuerpo: op.body ? JSON.parse(op.body) : null });
    if (op.method === "PATCH") return new Response(JSON.stringify({ id: "c1", estado: "reenviada" }), { status: 200 });
    return new Response(new Blob(["datos"]), { status: 200 });
  };
}

const card = {
  id: "c1", pie: "Pie del corte", destinos: [{ destino: "Grupo Norte", marcado_en: null }],
  lista_archivos: [{ nombre: "a.pdf", mime: "application/pdf", bytes: 5, url: "http://localhost:8787/f/tok1" }],
};

test("reenviar: copia y abre la hoja de compartir dentro del toque, sin esperar nada", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  preparar();
  const { reenviar } = await import("../../app/js/reenviar.js");
  const archivo = new File(["x"], "a.pdf", { type: "application/pdf" });
  let evento = null;
  globalThis.addEventListener("chasep:tarjeta", (e) => { evento = e.detail; }, { once: true });

  const p = reenviar(card, "Grupo Norte", [archivo]);
  // share ya se llamó al volver de reenviar(): ningún await lo precede
  assert.deepEqual(llamadas.map((l) => l[0]), ["copiar", "share"]);
  assert.equal(llamadas[0][1], "Pie del corte");
  assert.deepEqual(llamadas[1][1], { files: [archivo] });

  await p;
  assert.deepEqual(peticiones, [{ url: `${API}/cards/c1`, metodo: "PATCH", cuerpo: { destino: { nombre: "Grupo Norte", marcado: true } } }]);
  assert.equal(evento?.estado, "reenviada");
});

test("reenviar: sin archivos comparte el pie como texto", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  preparar();
  const { reenviar } = await import("../../app/js/reenviar.js");
  await reenviar({ ...card, lista_archivos: [] }, "Grupo Norte", []);
  assert.deepEqual(llamadas[1], ["share", { text: "Pie del corte" }]);
});

test("reenviar: cerrar la hoja sin enviar no marca", async () => {
  preparar({ compartir: () => Promise.reject(new DOMException("cancelado", "AbortError")) });
  const { reenviar } = await import("../../app/js/reenviar.js");
  await reenviar(card, "Grupo Norte", []);
  assert.deepEqual(peticiones, []);
});

test("precargar: File con nombre y tipo, y la memoria por id evita volver a descargar", async () => {
  preparar();
  const { precargar } = await import("../../app/js/reenviar.js");
  const [f] = await precargar(card);
  assert.ok(f instanceof File);
  assert.equal(f.name, "a.pdf");
  assert.equal(f.type, "application/pdf");
  assert.equal(await f.text(), "datos");
  await precargar(card);
  assert.equal(peticiones.length, 1);
  // si cambian los archivos de la tarjeta, se descargan otra vez
  await precargar({ ...card, lista_archivos: [{ ...card.lista_archivos[0], url: "http://localhost:8787/f/tok2" }] });
  assert.deepEqual(peticiones.map((p) => p.url), ["http://localhost:8787/f/tok1", "http://localhost:8787/f/tok2"]);
});

test("precargar: un fallo se olvida y el siguiente intento descarga de nuevo", async () => {
  preparar();
  const { precargar } = await import("../../app/js/reenviar.js");
  const otra = { ...card, id: "c2" };
  globalThis.fetch = async () => new Response("no", { status: 404 });
  await assert.rejects(precargar(otra));
  preparar();
  const [f] = await precargar(otra);
  assert.equal(f.name, "a.pdf");
});

test("reenviar: un doble toque abre una sola hoja de compartir y no cae en el respaldo", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let abiertas = 0;
  let terminar = null;
  preparar({
    // Como el navegador: con una hoja abierta, otro share se rechaza con InvalidStateError.
    compartir: () => {
      if (abiertas) return Promise.reject(new DOMException("ya hay una hoja abierta", "InvalidStateError"));
      abiertas++;
      return new Promise((r) => { terminar = () => { abiertas--; r(); }; });
    },
  });
  const { reenviar } = await import("../../app/js/reenviar.js");
  const antes = hojasRespaldo();
  const p1 = reenviar(card, "Grupo Norte", []);
  const p2 = reenviar(card, "Grupo Norte", []);
  assert.equal(llamadas.filter((l) => l[0] === "share").length, 1);
  terminar();
  await Promise.all([p1, p2]);
  assert.equal(hojasRespaldo(), antes, "sin hoja de respaldo");
  assert.ok(!peticiones.some((p) => p.url.includes("descargar=1")), "sin descargas");
  assert.equal(peticiones.filter((p) => p.metodo === "PATCH").length, 1, "una sola marca");
  // cerrada la hoja, el siguiente toque vuelve a compartir
  const p3 = reenviar(card, "Grupo Norte", []);
  assert.equal(llamadas.filter((l) => l[0] === "share").length, 2);
  terminar();
  await p3;
});

test("reenviar: si share lanza al llamarse, va al respaldo y no deja Reenviar bloqueado", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  preparar({ compartir: () => { throw new TypeError("datos no válidos"); } });
  const { reenviar } = await import("../../app/js/reenviar.js");
  const antes = hojasRespaldo();
  await reenviar({ ...card, lista_archivos: [] }, "Grupo Norte", []);
  assert.equal(hojasRespaldo(), antes + 1, "muestra la hoja de respaldo");
  preparar();
  await reenviar(card, "Grupo Norte", []);
  assert.equal(llamadas.filter((l) => l[0] === "share").length, 1);
});

const dosArchivos = {
  id: "r1", pie: "Pie del corte", destinos: [{ destino: "Grupo Norte", marcado_en: null }],
  lista_archivos: [
    { nombre: "a.pdf", mime: "application/pdf", bytes: 5, url: "http://localhost:8787/f/tok-a" },
    { nombre: "b.png", mime: "image/png", bytes: 5, url: "http://localhost:8787/f/tok-b" },
  ],
};

test("respaldo: sin hoja de compartir descarga cada archivo, copia el pie y lo dice", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  preparar({ puede: false });
  const { reenviar } = await import("../../app/js/reenviar.js");
  await reenviar(dosArchivos, "Grupo Norte", []);
  assert.deepEqual(peticiones.map((p) => p.url), ["http://localhost:8787/f/tok-a?descargar=1", "http://localhost:8787/f/tok-b?descargar=1"]);
  assert.deepEqual(descargados(), ["a.pdf", "b.png"]);
  assert.equal(hojasRespaldo(), 1);
  assert.equal(textoDe(buscar(hojas()[0], "hoja-texto")),
    "No se abrió el menú Compartir: se descargan los 2 archivos y el pie queda copiado.");
  assert.equal(llamadas.filter((l) => l[0] === "copiar").length, 1, "el pie se copió una sola vez");
  cerrarHojas();
  assert.equal(hojasRespaldo(), 0);
});

test("respaldo: si el pie no se pudo copiar, la hoja no dice que quedó copiado", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  preparar({ puede: false, copiar: () => Promise.reject(new DOMException("sin foco", "NotAllowedError")) });
  const { reenviar } = await import("../../app/js/reenviar.js");
  await reenviar(dosArchivos, "Grupo Norte", []);
  const texto = textoDe(buscar(hojas()[0], "hoja-texto"));
  assert.equal(texto, "No se abrió el menú Compartir: se descargan los 2 archivos. El pie no se copió: usa Copiar pie.");
  cerrarHojas();
});

test("respaldo: un doble toque sin hoja de compartir descarga una sola vez", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  preparar({ puede: false });
  const { reenviar } = await import("../../app/js/reenviar.js");
  const p1 = reenviar(dosArchivos, "Grupo Norte", []);
  const p2 = reenviar(dosArchivos, "Grupo Norte", []);
  await Promise.all([p1, p2]);
  assert.equal(peticiones.filter((p) => p.url.includes("descargar=1")).length, 2, "dos archivos, una vez cada uno");
  assert.deepEqual(descargados(), ["a.pdf", "b.png"]);
  assert.equal(hojasRespaldo(), 1);
  // cerrada la hoja, otro toque vuelve a descargar
  cerrarHojas();
  await reenviar(dosArchivos, "Grupo Norte", []);
  assert.equal(peticiones.filter((p) => p.url.includes("descargar=1")).length, 4);
  cerrarHojas();
});

test("respaldo: un error de share que no es cancelar descarga los precargados y respeta el pie ya copiado", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  // Como en iOS: el pie se copia dentro del toque; fuera de él, copiar otra vez fallaría.
  preparar({
    compartir: () => Promise.reject(new DOMException("no permitido", "NotAllowedError")),
    copiar: (n) => (n === 0 ? Promise.resolve() : Promise.reject(new DOMException("sin gesto", "NotAllowedError"))),
  });
  const { reenviar, precargar } = await import("../../app/js/reenviar.js");
  const archivos = await precargar(dosArchivos);
  peticiones = [];
  await reenviar(dosArchivos, "Grupo Norte", archivos);
  assert.equal(llamadas.filter((l) => l[0] === "share").length, 1);
  assert.equal(hojasRespaldo(), 1);
  assert.deepEqual(peticiones, [], "usa los archivos ya en memoria");
  assert.deepEqual(descargados(), ["a.pdf", "b.png"]);
  assert.equal(textoDe(buscar(hojas()[0], "hoja-texto")),
    "No se abrió el menú Compartir: se descargan los 2 archivos y el pie queda copiado.");
  cerrarHojas();
});

test("marcar: si el PATCH falla no avisa a las vistas, devuelve null y lo dice", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  preparar();
  const { marcar } = await import("../../app/js/reenviar.js");
  let eventos = 0;
  const contar = () => eventos++;
  globalThis.addEventListener("chasep:tarjeta", contar);
  globalThis.fetch = async () => new Response(JSON.stringify({ error: "falla" }), { status: 500 });
  assert.equal(await marcar("c1", "Grupo Norte", true), null);
  assert.equal(ultimoAviso(), "No se pudo guardar la marca");
  globalThis.fetch = async () => { throw new TypeError("Failed to fetch"); };
  assert.equal(await marcar("c1", "Grupo Norte", false), null);
  assert.equal(ultimoAviso(), "Sin conexión: no se guardó la marca");
  assert.equal(eventos, 0);
  globalThis.removeEventListener("chasep:tarjeta", contar);
});

test("precargar: la memoria guarda 4 tarjetas y suelta la que se usó hace más tiempo", async () => {
  preparar();
  const { precargar } = await import("../../app/js/reenviar.js");
  const tarjeta = (id) => ({ ...card, id, lista_archivos: [{ ...card.lista_archivos[0], url: `http://localhost:8787/f/${id}` }] });
  const bajadas = () => peticiones.map((p) => p.url.split("/").at(-1));
  for (const id of ["m1", "m2", "m3", "m4"]) await precargar(tarjeta(id));
  await precargar(tarjeta("m1")); // usada otra vez: pasa al final
  assert.deepEqual(bajadas(), ["m1", "m2", "m3", "m4"]);
  await precargar(tarjeta("m5")); // sale m2, la usada hace más tiempo
  await precargar(tarjeta("m1"));
  await precargar(tarjeta("m3"));
  assert.deepEqual(bajadas(), ["m1", "m2", "m3", "m4", "m5"]);
  await precargar(tarjeta("m2"));
  assert.deepEqual(bajadas(), ["m1", "m2", "m3", "m4", "m5", "m2"]);
});

test("reenviar: mientras viaja la marca, otro toque al mismo destino no abre otra hoja (no se manda dos veces)", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  preparar();
  const marcas = []; // PATCH en camino, con la red lenta del celular
  globalThis.fetch = async (url, op = {}) => {
    peticiones.push({ url: String(url), metodo: op.method ?? "GET", cuerpo: op.body ? JSON.parse(op.body) : null });
    await new Promise((listo) => marcas.push(listo));
    return new Response(JSON.stringify({ id: "c1", estado: "reenviada" }), { status: 200 });
  };
  const vaciar = () => new Promise((r) => setImmediate(r));
  const shares = () => llamadas.filter((l) => l[0] === "share").length;
  const { reenviar } = await import("../../app/js/reenviar.js");
  const dos = { ...card, destinos: [{ destino: "Grupo Norte", marcado_en: null }, { destino: "Grupo Sur", marcado_en: null }] };

  const p1 = reenviar(dos, "Grupo Norte", []);
  await vaciar(); // ya se mandó desde la hoja y la marca va en camino
  assert.equal(peticiones.length, 1);
  assert.equal(reenviar(dos, "Grupo Norte", []), null, "la fila todavía dice Reenviar, pero no abre otra hoja");
  assert.equal(shares(), 1);
  // Otro destino de la misma tarjeta sí.
  const p2 = reenviar(dos, "Grupo Sur", []);
  assert.equal(shares(), 2);
  await vaciar();
  for (const listo of marcas.splice(0)) listo();
  await Promise.all([p1, p2]);
  // Con la marca ya guardada, ese destino vuelve a poder reenviarse (p. ej. tras quitar la marca).
  const p3 = reenviar(dos, "Grupo Norte", []);
  assert.equal(shares(), 3);
  await vaciar();
  for (const listo of marcas.splice(0)) listo();
  await p3;
});

test("envioEnCurso: es verdadero mientras viaja la marca y avisa con chasep:envio al empezar y al terminar", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  preparar();
  const marcas = [];
  globalThis.fetch = async (url, op = {}) => {
    await new Promise((listo) => marcas.push(listo));
    return new Response(JSON.stringify({ id: "c1", estado: "reenviada" }), { status: 200 });
  };
  const vaciar = () => new Promise((r) => setImmediate(r));
  const { reenviar, envioEnCurso } = await import("../../app/js/reenviar.js");
  const eventos = [];
  const oyente = () => eventos.push(envioEnCurso("c1", "Grupo Norte"));
  globalThis.addEventListener("chasep:envio", oyente);

  assert.equal(envioEnCurso("c1", "Grupo Norte"), false);
  const p = reenviar(card, "Grupo Norte", []);
  await vaciar();
  assert.equal(envioEnCurso("c1", "Grupo Norte"), true);
  assert.equal(envioEnCurso("c1", "Otro destino"), false);
  assert.equal(envioEnCurso("c2", "Grupo Norte"), false);
  for (const listo of marcas.splice(0)) listo();
  await p;
  assert.equal(envioEnCurso("c1", "Grupo Norte"), false);
  assert.deepEqual(eventos, [true, false]);
  globalThis.removeEventListener("chasep:envio", oyente);
});

// --- Ola final de arreglos ---

test("copiarPie: sin pie no copia nada y lo dice (en vez de «Pie copiado»)", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  preparar();
  const { copiarPie } = await import("../../app/js/reenviar.js");
  await copiarPie({ pie: "  " });
  assert.deepEqual(llamadas, []);
  assert.equal(ultimoAviso(), "No hay pie que copiar");
  await copiarPie({ pie: "Pie del corte" });
  assert.equal(ultimoAviso(), "Pie copiado");
});

test("marca pendiente: si el PATCH falla tras compartir queda guardada; «Guardar marca» no abre otra hoja; `online` la guarda y la borra", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  preparar();
  const { reenviar, marcaPendiente, guardarMarcaPendiente, reintentarMarcas, vigilarMarcasPendientes } =
    await import("../../app/js/reenviar.js");
  const guardadas = () => JSON.parse(localStorage.getItem("chasep.marcas-pendientes") ?? "[]");
  let conSenal = false; // al volver de WhatsApp, sin señal
  globalThis.fetch = async (url, op = {}) => {
    peticiones.push({ url: String(url), metodo: op.method ?? "GET", cuerpo: op.body ? JSON.parse(op.body) : null });
    if (!conSenal) throw new TypeError("Failed to fetch");
    return new Response(JSON.stringify({ id: "c1", estado: "reenviada" }), { status: 200 });
  };
  vigilarMarcasPendientes();
  const antes = hojasRespaldo();

  await reenviar(card, "Grupo Norte", []);
  assert.equal(compartidas(), 1);
  assert.equal(marcasPedidas(), 1);
  assert.equal(marcaPendiente("c1", "Grupo Norte"), true, "ya se mandó: falta guardar la marca");
  assert.deepEqual(guardadas(), [{ id: "c1", destino: "Grupo Norte" }]);
  assert.equal(reenviar(card, "Grupo Norte", []), null, "Reenviar no invita a mandarlo otra vez");

  // «Guardar marca»: solo el PATCH, sin la hoja de compartir ni la de respaldo.
  await guardarMarcaPendiente("c1", "Grupo Norte");
  assert.equal(compartidas(), 1);
  assert.equal(hojasRespaldo(), antes);
  assert.equal(marcasPedidas(), 2);
  assert.equal(marcaPendiente("c1", "Grupo Norte"), true, "sigue sin señal: sigue pendiente");

  // En solo lectura (sin sesión) no se reintenta.
  conSenal = true;
  const sesion = localStorage.getItem("chasep.sesion");
  localStorage.removeItem("chasep.sesion");
  globalThis.dispatchEvent(new Event("online"));
  await reintentarMarcas();
  assert.equal(marcasPedidas(), 2);
  localStorage.setItem("chasep.sesion", sesion);

  // Vuelve la red: se guarda sola, se borra y las vistas reciben la tarjeta nueva.
  let evento = null;
  globalThis.addEventListener("chasep:tarjeta", (e) => { evento = e.detail; }, { once: true });
  globalThis.dispatchEvent(new Event("online"));
  await reintentarMarcas();
  assert.equal(marcasPedidas(), 3);
  assert.deepEqual(peticiones.at(-1).cuerpo, { destino: { nombre: "Grupo Norte", marcado: true } });
  assert.equal(marcaPendiente("c1", "Grupo Norte"), false);
  assert.deepEqual(guardadas(), []);
  assert.equal(evento?.estado, "reenviada");
});

test("marca pendiente: también se reintenta al volver a la app", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  preparar();
  const { reenviar, marcaPendiente, reintentarMarcas, vigilarMarcasPendientes } = await import("../../app/js/reenviar.js");
  let conSenal = false;
  globalThis.fetch = async (url, op = {}) => {
    peticiones.push({ url: String(url), metodo: op.method ?? "GET", cuerpo: op.body ? JSON.parse(op.body) : null });
    if (!conSenal) return new Response(JSON.stringify({ error: "falla" }), { status: 503 });
    return new Response(JSON.stringify({ id: "c1", estado: "reenviada" }), { status: 200 });
  };
  vigilarMarcasPendientes();
  await reenviar(card, "Grupo Norte", []);
  assert.equal(marcaPendiente("c1", "Grupo Norte"), true);
  conSenal = true;
  irYVolver();
  await reintentarMarcas();
  assert.equal(marcaPendiente("c1", "Grupo Norte"), false);
});

test("reenviar: una hoja que nunca termina suelta la guarda a los 60 s, sin abrir el respaldo mientras siga viva", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let cerrarPrimera = null;
  preparar({
    // iOS: la primera promesa de share nunca termina; mientras siga viva, otro share se rechaza.
    compartir: () => (cerrarPrimera
      ? Promise.reject(new DOMException("ya hay una hoja abierta", "InvalidStateError"))
      : new Promise((_, rechazar) => { cerrarPrimera = () => rechazar(new DOMException("cerrada", "AbortError")); })),
  });
  const { reenviar } = await import("../../app/js/reenviar.js");
  const antes = hojasRespaldo();
  const p1 = reenviar(card, "Grupo Norte", []);
  assert.equal(reenviar(card, "Grupo Norte", []), null, "con la hoja abierta otro toque no hace nada");
  t.mock.timers.tick(59999);
  assert.equal(reenviar(card, "Grupo Norte", []), null);
  t.mock.timers.tick(1);
  // Ya suelta, Reenviar vuelve a responder; el navegador rechaza el share porque la primera sigue viva…
  const p2 = reenviar(card, "Grupo Norte", []);
  assert.notEqual(p2, null);
  assert.equal(compartidas(), 2);
  await p2;
  // …y eso no abre el respaldo (sería otra hoja) ni marca.
  assert.equal(hojasRespaldo(), antes);
  assert.deepEqual(peticiones, []);
  cerrarPrimera();
  await p1;
});

test("reenviar: al volver a la app la guarda se suelta (tras 3 s) y lo que diga tarde la primera hoja no abre el respaldo", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let fallarPrimera = null;
  preparar({
    compartir: () => (fallarPrimera ? Promise.resolve() : new Promise((_, rechazar) => { fallarPrimera = rechazar; })),
  });
  const { reenviar } = await import("../../app/js/reenviar.js");
  const antes = hojasRespaldo();
  const p1 = reenviar(card, "Grupo Norte", []);
  irYVolver(); // se fue a otra app y volvió: la hoja no terminó
  assert.equal(reenviar(card, "Grupo Norte", []), null, "justo al volver todavía no: la hoja suele terminar sola");
  t.mock.timers.tick(3000);
  const p2 = reenviar(card, "Grupo Norte", []);
  assert.equal(compartidas(), 2);
  await p2;
  assert.equal(marcasPedidas(), 1, "la segunda sí se mandó: se marca");
  fallarPrimera(new DOMException("no permitido", "NotAllowedError"));
  await p1;
  assert.equal(hojasRespaldo(), antes, "un fallo que llega tarde no abre el respaldo");
});

// --- I2b: las marcas llevan la versión de los archivos y un 409 de versión no guarda la marca ---

const CLAVE_PEND = "chasep.marcas-pendientes";
const guardadasV = () => JSON.parse(localStorage.getItem(CLAVE_PEND) ?? "[]");
const avisosV = () => document.body.hijos.filter((n) => n.className === "aviso").map(textoDe);
const CUERPO_409 = (v) => ({ error: "la tarjeta cambió después de compartir", campo: "version_archivos", version_archivos: v });
const cardV = (id, version, destino = "Grupo Norte") => ({
  id, pie: "Pie", version_archivos: version, destinos: [{ destino, marcado_en: null }], lista_archivos: [],
});

test("versión: tras compartir el pendiente y el PATCH llevan version_archivos; guardar la marca después también", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  preparar();
  const { reenviar, guardarMarcaPendiente } = await import("../../app/js/reenviar.js");
  let conSenal = false;
  globalThis.fetch = async (url, op = {}) => {
    peticiones.push({ url: String(url), metodo: op.method ?? "GET", cuerpo: op.body ? JSON.parse(op.body) : null });
    if (!conSenal) throw new TypeError("Failed to fetch");
    return new Response(JSON.stringify({ id: "v1", estado: "reenviada" }), { status: 200 });
  };
  await reenviar(cardV("v1", 3), "Grupo Norte", []);
  assert.deepEqual(peticiones.at(-1).cuerpo, { destino: { nombre: "Grupo Norte", marcado: true }, version_archivos: 3 });
  assert.deepEqual(guardadasV(), [{ id: "v1", destino: "Grupo Norte", version_archivos: 3 }]);
  conSenal = true;
  await guardarMarcaPendiente("v1", "Grupo Norte");
  assert.deepEqual(peticiones.at(-1).cuerpo, { destino: { nombre: "Grupo Norte", marcado: true }, version_archivos: 3 });
  assert.deepEqual(guardadasV(), []);
});

test("versión: quitar la marca nunca lleva version_archivos", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  preparar();
  const { marcar } = await import("../../app/js/reenviar.js");
  await marcar("v2", "Grupo Norte", false);
  assert.deepEqual(peticiones.at(-1).cuerpo, { destino: { nombre: "Grupo Norte", marcado: false } });
});

test("versión: un pendiente viejo sin versión (o con una inválida) manda el PATCH sin versión y sigue valiendo", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  preparar();
  const { guardarMarcaPendiente, marcaPendiente } = await import("../../app/js/reenviar.js");
  localStorage.setItem(CLAVE_PEND, JSON.stringify([
    { id: "v3", destino: "Grupo Norte" },
    { id: "v4", destino: "Grupo Norte", version_archivos: 0 },
    { id: "v5", destino: "Grupo Norte", version_archivos: "2" },
  ]));
  for (const id of ["v3", "v4", "v5"]) {
    assert.equal(marcaPendiente(id, "Grupo Norte"), true);
    await guardarMarcaPendiente(id, "Grupo Norte");
    assert.deepEqual(peticiones.at(-1).cuerpo, { destino: { nombre: "Grupo Norte", marcado: true } }, id);
  }
});

test("versión: la hoja de respaldo manda la versión de la tarjeta para la que se abrió", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  preparar({ puede: false });
  const { reenviar } = await import("../../app/js/reenviar.js");
  await reenviar(cardV("v6", 5), "Grupo Norte", []);
  const hoja = hojas().at(-1);
  const botonMarcar = hoja.hijos.at(-1).hijos[0];
  botonMarcar.oyentes.click[0]();
  await esperar();
  assert.deepEqual(peticiones.at(-1).cuerpo, { destino: { nombre: "Grupo Norte", marcado: true }, version_archivos: 5 });
  cerrarHojas();
});

test("versión: sin version_archivos en la tarjeta (copia vieja) el PATCH va sin versión", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  preparar();
  const { reenviar } = await import("../../app/js/reenviar.js");
  await reenviar(cardV("v7", undefined), "Grupo Norte", []);
  assert.deepEqual(peticiones.at(-1).cuerpo, { destino: { nombre: "Grupo Norte", marcado: true } });
});

/** Red con 409 de versión en el PATCH con marca ✓ y el detalle nuevo en `GET /cards/:id`. */
function red409(version) {
  globalThis.fetch = async (url, op = {}) => {
    const metodo = op.method ?? "GET";
    peticiones.push({ url: String(url), metodo, cuerpo: op.body ? JSON.parse(op.body) : null });
    if (metodo === "PATCH") return new Response(JSON.stringify(CUERPO_409(version)), { status: 409 });
    return new Response(JSON.stringify({ id: String(url).split("/cards/")[1], version_archivos: version, estado: "por_reenviar" }), { status: 200 });
  };
}

test("409 de versión al compartir: borra el pendiente, avisa, no dice «Marcado» y repinta con el detalle nuevo", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  preparar();
  const { reenviar, marcaPendiente } = await import("../../app/js/reenviar.js");
  red409(4);
  const eventos = [];
  const oir = (e) => eventos.push(e.detail);
  globalThis.addEventListener("chasep:tarjeta", oir);
  const antes = avisosV().length;
  await reenviar(cardV("v8", 3), "Grupo Norte", []);
  globalThis.removeEventListener("chasep:tarjeta", oir);
  assert.equal(marcaPendiente("v8", "Grupo Norte"), false);
  const nuevos = avisosV().slice(antes);
  assert.deepEqual(nuevos, ["La tarjeta cambió después de compartir. Revísala y reenvíala."]);
  assert.ok(peticiones.some((p) => p.metodo === "GET" && p.url.endsWith("/cards/v8")));
  assert.deepEqual(eventos, [{ id: "v8", version_archivos: 4, estado: "por_reenviar" }]);
});

test("409 de versión en «Guardar marca»: lo mismo, y si el GET falla no hace nada más", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  preparar();
  const { guardarMarcaPendiente, marcaPendiente } = await import("../../app/js/reenviar.js");
  localStorage.setItem(CLAVE_PEND, JSON.stringify([{ id: "v9", destino: "Grupo Norte", version_archivos: 2 }]));
  globalThis.fetch = async (url, op = {}) => {
    peticiones.push({ url: String(url), metodo: op.method ?? "GET", cuerpo: null });
    if (op.method === "PATCH") return new Response(JSON.stringify(CUERPO_409(3)), { status: 409 });
    throw new TypeError("Failed to fetch");
  };
  let eventos = 0;
  const contar = () => eventos++;
  globalThis.addEventListener("chasep:tarjeta", contar);
  const antes = avisosV().length;
  await guardarMarcaPendiente("v9", "Grupo Norte");
  globalThis.removeEventListener("chasep:tarjeta", contar);
  assert.equal(marcaPendiente("v9", "Grupo Norte"), false);
  assert.deepEqual(avisosV().slice(antes), ["La tarjeta cambió después de compartir. Revísala y reenvíala."]);
  assert.equal(eventos, 0);
});

test("409 de versión en los reintentos: un aviso por tarjeta y destino, un solo GET por tarjeta", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  preparar();
  const { reintentarMarcas, marcaPendiente } = await import("../../app/js/reenviar.js");
  localStorage.setItem(CLAVE_PEND, JSON.stringify([
    { id: "w1", destino: "Grupo Norte", version_archivos: 1 },
    { id: "w1", destino: "Grupo Sur", version_archivos: 1 },
    { id: "w2", destino: "Grupo Norte", version_archivos: 1 },
  ]));
  red409(2);
  let eventos = 0;
  const contar = () => eventos++;
  globalThis.addEventListener("chasep:tarjeta", contar);
  const antes = avisosV().length;
  await reintentarMarcas();
  globalThis.removeEventListener("chasep:tarjeta", contar);
  assert.deepEqual(guardadasV(), []);
  assert.equal(marcaPendiente("w1", "Grupo Sur"), false);
  assert.deepEqual(avisosV().slice(antes), Array(3).fill("La tarjeta cambió después de compartir. Revísala y reenvíala."));
  assert.deepEqual(peticiones.filter((p) => p.metodo === "GET").map((p) => p.url.split("/cards/")[1]), ["w1", "w2"]);
  assert.equal(eventos, 2);
});

test("409 de versión en la hoja de respaldo: la hoja se cierra y no queda un segundo toque posible", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  preparar({ puede: false });
  const { reenviar } = await import("../../app/js/reenviar.js");
  await reenviar(cardV("v10", 2), "Grupo Norte", []);
  const hoja = hojas().at(-1);
  const botonMarcar = hoja.hijos.at(-1).hijos[0];
  red409(3);
  botonMarcar.oyentes.click[0]();
  await esperar();
  assert.equal(hojas().includes(hoja), false, "la hoja salió del DOM");
  assert.equal(hojasRespaldo(), 0);
  assert.equal(avisosV().at(-1), "La tarjeta cambió después de compartir. Revísala y reenvíala.");
  // Reenviar otra vez con los archivos nuevos abre una hoja nueva (hojaAbierta quedó en null).
  await reenviar(cardV("v10", 3), "Grupo Norte", []);
  assert.equal(hojasRespaldo(), 1);
  cerrarHojas();
});

test("B1: «Guardar marca» sin pendiente no manda nada", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  preparar();
  const { guardarMarcaPendiente } = await import("../../app/js/reenviar.js");
  assert.equal(await guardarMarcaPendiente("sin-pendiente", "Grupo Norte"), null);
  assert.equal(marcasPedidas(), 0, "ningún PATCH: un ✓ sin versión valdría para archivos que nadie compartió");
});

test("F2: el respaldo no usa archivos precargados de otra versión de la tarjeta", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  preparar();
  const { precargar, respaldo } = await import("../../app/js/reenviar.js");
  const vieja = { id: "f2", pie: "Pie", destinos: [{ destino: "Grupo Norte", marcado_en: null }],
    lista_archivos: [{ nombre: "viejo.pdf", mime: "application/pdf", bytes: 5, url: "http://localhost:8787/f/tok-viejo" }] };
  await precargar(vieja);
  cerrarHojas();
  // Llegó un archivo nuevo que queda ordenado antes que el viejo: la lista cambia y la precarga ya no vale.
  const nueva = { ...vieja, lista_archivos: [
    { nombre: "nuevo.pdf", mime: "application/pdf", bytes: 5, url: "http://localhost:8787/f/tok-nuevo" }, vieja.lista_archivos[0]] };
  peticiones.length = 0;
  clics = [];
  await respaldo(nueva, "Grupo Norte");
  const bajadas = peticiones.filter((p) => p.url.includes("descargar=1")).map((p) => new URL(p.url).pathname);
  assert.ok(bajadas.includes("/f/tok-nuevo"), "el archivo nuevo se baja de la red");
  assert.deepEqual(descargados().sort(), ["nuevo.pdf", "viejo.pdf"]);
  cerrarHojas();
});

// El .html del dashboard va con el PDF (7-dic-2026); en el detalle se puede apagar ("Incluir al reenviar").
const conHtml = {
  ...card, id: "c-html",
  lista_archivos: [
    { nombre: "a.pdf", mime: "application/pdf", bytes: 5, url: "http://localhost:8787/f/tok-pdf" },
    { nombre: "dash.html", mime: "text/html", bytes: 5, url: "http://localhost:8787/f/tok-html" },
  ],
};

test("dashboards: Reenviar comparte el PDF y el HTML; con el HTML apagado, solo el PDF", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  preparar();
  const { reenviar } = await import("../../app/js/reenviar.js");
  const pdf = new File(["x"], "a.pdf", { type: "application/pdf" });
  const html = new File(["<p>"], "dash.html", { type: "text/html" });
  await reenviar(conHtml, "Grupo Norte", [pdf, html]);
  assert.deepEqual(llamadas.find((l) => l[0] === "share")[1], { files: [pdf, html] });

  preparar();
  await reenviar({ ...conHtml, excluir: new Set(["dash.html"]) }, "Grupo Norte", [pdf, html]);
  assert.deepEqual(llamadas.find((l) => l[0] === "share")[1], { files: [pdf] });
});

test("dashboards: el respaldo descarga solo lo que se reenvía", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  preparar({ puede: false });
  const { reenviar } = await import("../../app/js/reenviar.js");
  await reenviar({ ...conHtml, id: "c-html-2", excluir: new Set(["dash.html"]) }, "Grupo Norte", []);
  assert.deepEqual(descargados(), ["a.pdf"]);
  assert.equal(textoDe(buscar(hojas()[0], "hoja-texto")),
    "No se abrió el menú Compartir: se descarga el archivo y el pie queda copiado.");
  cerrarHojas();
  preparar({ puede: false });
  await reenviar({ ...conHtml, id: "c-html-3" }, "Grupo Norte", []);
  assert.deepEqual(descargados().sort(), ["a.pdf", "dash.html"]);
  cerrarHojas();
});

// Fotos en WhatsApp (7-dic-2026): las imágenes se comparten aparte del PDF; juntas, WhatsApp las manda como archivo.
const conImagenes = {
  ...card, id: "c-fotos", version_archivos: 2,
  lista_archivos: [
    { nombre: "01 Global.png", mime: "image/png", bytes: 5, url: "http://localhost:8787/f/tok-1" },
    { nombre: "02 NORTE.png", mime: "image/png", bytes: 5, url: "http://localhost:8787/f/tok-2" },
    { nombre: "Corte.pdf", mime: "application/pdf", bytes: 5, url: "http://localhost:8787/f/tok-3" },
  ],
};
const archivosFotos = () => [
  new File(["1"], "01 Global.png", { type: "image/png" }),
  new File(["2"], "02 NORTE.png", { type: "image/png" }),
  new File(["3"], "Corte.pdf", { type: "application/pdf" }),
];

test("fotos: «Reenviar imágenes» comparte solo las imágenes, en su orden y con su tipo, sin tocar el portapapeles ni marcar", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  preparar();
  const { reenviar, partesEnviadas } = await import("../../app/js/reenviar.js");
  const archivos = archivosFotos();
  await reenviar(conImagenes, "Grupo Norte", archivos, "imagenes");
  const datos = llamadas.find((l) => l[0] === "share")[1];
  assert.deepEqual(datos.files.map((f) => [f.name, f.type]), [["01 Global.png", "image/png"], ["02 NORTE.png", "image/png"]]);
  assert.equal(llamadas.filter((l) => l[0] === "copiar").length, 0, "el pie va con el PDF");
  assert.equal(marcasPedidas(), 0, "falta el PDF: el destino no se marca");
  assert.deepEqual([...partesEnviadas("c-fotos", "Grupo Norte", 2)], ["imagenes"]);
  assert.equal(ultimoAviso(), "Imágenes compartidas. Falta el PDF.");
});

test("fotos: «Reenviar PDF» comparte lo demás con el pie copiado y, con las dos partes, marca el destino", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  preparar();
  const { reenviar, partesEnviadas } = await import("../../app/js/reenviar.js");
  const archivos = archivosFotos();
  await reenviar(conImagenes, "Grupo Norte", archivos, "documentos");
  const datos = llamadas.find((l) => l[0] === "share")[1];
  assert.deepEqual(datos.files, [archivos[2]]);
  assert.deepEqual(llamadas.find((l) => l[0] === "copiar"), ["copiar", "Pie del corte"]);
  const patch = peticiones.find((p) => p.metodo === "PATCH");
  assert.deepEqual(patch.cuerpo, { destino: { nombre: "Grupo Norte", marcado: true }, version_archivos: 2 });
  assert.deepEqual([...partesEnviadas("c-fotos", "Grupo Norte", 2)], [], "ya marcado: no queda nada apuntado");
});

test("fotos: las partes de otra versión de los archivos no cuentan", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  preparar();
  const { reenviar, partesEnviadas } = await import("../../app/js/reenviar.js");
  const tarjeta = { ...conImagenes, id: "c-fotos-v" };
  await reenviar(tarjeta, "Grupo Norte", archivosFotos(), "imagenes");
  assert.deepEqual([...partesEnviadas("c-fotos-v", "Grupo Norte", 3)], []);
  await reenviar({ ...tarjeta, version_archivos: 3 }, "Grupo Norte", archivosFotos(), "documentos");
  assert.equal(marcasPedidas(), 0, "las imágenes que salieron eran de la versión anterior");
  assert.deepEqual([...partesEnviadas("c-fotos-v", "Grupo Norte", 3)], ["documentos"]);
});

test("fotos: «Marcar como reenviado» cierra el destino con una sola parte enviada", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  preparar();
  const { reenviar, marcarReenviado, partesEnviadas } = await import("../../app/js/reenviar.js");
  const tarjeta = { ...conImagenes, id: "c-fotos-m" };
  await reenviar(tarjeta, "Grupo Norte", archivosFotos(), "imagenes");
  await marcarReenviado(tarjeta, "Grupo Norte");
  assert.equal(marcasPedidas(), 1);
  assert.deepEqual([...partesEnviadas("c-fotos-m", "Grupo Norte", 2)], []);
});

test("fotos: sin parte (una tarjeta de solo imágenes o solo PDF) todo sigue como antes", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  preparar();
  const { reenviar } = await import("../../app/js/reenviar.js");
  const soloFotos = { ...conImagenes, id: "c-solo-fotos", lista_archivos: conImagenes.lista_archivos.slice(0, 2) };
  const archivos = archivosFotos().slice(0, 2);
  await reenviar(soloFotos, "Grupo Norte", archivos);
  assert.deepEqual(llamadas.find((l) => l[0] === "share")[1], { files: archivos });
  assert.equal(marcasPedidas(), 1);
});

test("fotos: el respaldo de una parte descarga solo esa parte", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  preparar({ puede: false });
  const { reenviar } = await import("../../app/js/reenviar.js");
  await reenviar({ ...conImagenes, id: "c-fotos-r" }, "Grupo Norte", [], "imagenes");
  assert.deepEqual(descargados().sort(), ["01 Global.png", "02 NORTE.png"]);
  assert.equal(llamadas.filter((l) => l[0] === "copiar").length, 0);
  assert.equal(textoDe(buscar(hojas()[0], "hoja-texto")), "No se abrió el menú Compartir: se descargan los 2 archivos.");
  cerrarHojas();
});

test("fotos: con «Imágenes como JPEG» la precarga las convierte y se comparten como .jpg; el PDF no cambia", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  preparar();
  const { reenviar, precargar, ponerImagenesJpeg, imagenesJpeg } = await import("../../app/js/reenviar.js");
  globalThis.createImageBitmap = async () => ({ width: 100, height: 50, close() {} });
  globalThis.OffscreenCanvas = class {
    constructor(w, h) { this.width = w; this.height = h; }
    getContext() { return { fillRect() {}, drawImage() {} }; }
    async convertToBlob({ type }) { return new Blob(["jpeg"], { type }); }
  };
  ponerImagenesJpeg(true);
  assert.equal(imagenesJpeg(), true);
  try {
    const tarjeta = { ...conImagenes, id: "c-jpeg" };
    const archivos = await precargar(tarjeta);
    await reenviar(tarjeta, "Grupo Norte", archivos, "imagenes");
    const fotos = llamadas.find((l) => l[0] === "share")[1].files;
    assert.deepEqual(fotos.map((f) => [f.name, f.type]), [["01 Global.jpg", "image/jpeg"], ["02 NORTE.jpg", "image/jpeg"]]);
    preparar();
    await reenviar(tarjeta, "Grupo Norte", archivos, "documentos");
    assert.deepEqual(llamadas.find((l) => l[0] === "share")[1].files.map((f) => f.name), ["Corte.pdf"]);
  } finally {
    ponerImagenesJpeg(false);
    delete globalThis.createImageBitmap;
    delete globalThis.OffscreenCanvas;
  }
  assert.equal(imagenesJpeg(), false);
});

test("fotos: si la conversión a JPEG falla, la imagen sale en PNG", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  preparar();
  const { reenviar, precargar, ponerImagenesJpeg } = await import("../../app/js/reenviar.js");
  globalThis.createImageBitmap = async () => { throw new Error("sin memoria"); };
  ponerImagenesJpeg(true);
  try {
    const tarjeta = { ...conImagenes, id: "c-jpeg-falla" };
    const archivos = await precargar(tarjeta);
    await reenviar(tarjeta, "Grupo Norte", archivos, "imagenes");
    assert.deepEqual(llamadas.find((l) => l[0] === "share")[1].files.map((f) => f.type), ["image/png", "image/png"]);
  } finally {
    ponerImagenesJpeg(false);
    delete globalThis.createImageBitmap;
  }
});

test("guardar en Fotos: abre la hoja solo con las imágenes y no marca nada", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  preparar();
  const { guardarImagenes } = await import("../../app/js/reenviar.js");
  const archivos = archivosFotos();
  await guardarImagenes({ ...conImagenes, id: "c-guardar" }, archivos);
  assert.deepEqual(llamadas.find((l) => l[0] === "share")[1], { files: archivos.slice(0, 2) });
  assert.equal(marcasPedidas(), 0);
  assert.equal(llamadas.filter((l) => l[0] === "copiar").length, 0);
  assert.equal(document.body.hijos.filter((n) => n.className === "hoja-galeria").length, 0);
});

test("guardar en Fotos: sin hoja de compartir (o si falla) muestra cada imagen para guardarla a mano; cancelar no", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const galerias = () => document.body.hijos.filter((n) => n.className === "hoja-galeria");
  const { guardarImagenes } = await import("../../app/js/reenviar.js");
  preparar({ puede: false });
  await guardarImagenes({ ...conImagenes, id: "c-galeria" }, null);
  assert.equal(galerias().length, 1);
  const fotos = [];
  (function juntar(n) { if (n.etiqueta === "img") fotos.push(n.attrs.src ?? n.src); (n.hijos ?? []).forEach(juntar); })(galerias()[0]);
  assert.deepEqual(fotos, ["http://localhost:8787/f/tok-1", "http://localhost:8787/f/tok-2"]);
  cerrarHojas();
  assert.equal(galerias().length, 0, "se cierra al cambiar de pantalla");

  preparar({ compartir: () => Promise.reject(Object.assign(new Error("x"), { name: "NotAllowedError" })) });
  await guardarImagenes({ ...conImagenes, id: "c-galeria-2" }, archivosFotos());
  assert.equal(galerias().length, 1);
  cerrarHojas();

  preparar({ compartir: () => Promise.reject(Object.assign(new Error("x"), { name: "AbortError" })) });
  await guardarImagenes({ ...conImagenes, id: "c-galeria-3" }, archivosFotos());
  assert.equal(galerias().length, 0, "cerrar la hoja no abre la galería");
});

test("fotos: una imagen mayor que el lienzo del iPhone se reduce con su proporción; las que caben no", async () => {
  const { escalaJpeg } = await import("../../app/js/reenviar.js");
  assert.equal(escalaJpeg(1200, 900), 1);
  assert.equal(escalaJpeg(4096, 3000), 1);
  const e = escalaJpeg(4587, 5557); // "07 HLC GLOBAL" del Budget D: 25.5 megapixeles
  assert.ok(Math.round(5557 * e) <= 4096 && Math.round(4587 * e) * Math.round(5557 * e) <= 16_000_000);
  assert.ok(Math.abs(e - 4096 / 5557) < 1e-9, "manda el lado mayor");
  assert.ok(Math.abs(escalaJpeg(5661, 2747) - 4096 / 5661) < 1e-9);
});
