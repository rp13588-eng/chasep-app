import { test } from "node:test";
import assert from "node:assert/strict";
import { API } from "../../app/js/config.js";

// Entorno mínimo del navegador: eventos globales, sesión, red y un DOM de juguete para los avisos.
const et = new EventTarget();
globalThis.addEventListener = et.addEventListener.bind(et);
globalThis.removeEventListener = et.removeEventListener.bind(et);
globalThis.dispatchEvent = et.dispatchEvent.bind(et);
const almacen = new Map([["chasep.sesion", JSON.stringify({ token: "t", expira: "2099-01-01T00:00:00Z" })]]);
globalThis.sessionStorage = { getItem: (k) => almacen.get(k) ?? null, setItem: (k, v) => almacen.set(k, v), removeItem: (k) => almacen.delete(k) };
globalThis.Node = class {};
const nodo = () => Object.assign(new globalThis.Node(), {
  hijos: [], setAttribute() {}, addEventListener() {}, append(...n) { this.hijos.push(...n); }, remove() {}, click() {},
});
globalThis.document = { querySelector: () => null, createElement: nodo, createTextNode: (t) => ({ t }), body: nodo() };
// El aviso de "✓ Marcado" también va a body: se cuentan solo las hojas de respaldo.
const hojasRespaldo = () => document.body.hijos.filter((n) => n.className === "hoja-respaldo").length;

let llamadas;
let peticiones;
function preparar({ compartir = () => Promise.resolve(), puede = true } = {}) {
  llamadas = [];
  peticiones = [];
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      clipboard: { writeText: (t) => { llamadas.push(["copiar", t]); return Promise.resolve(); } },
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
