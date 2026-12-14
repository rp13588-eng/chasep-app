import { test } from "node:test";
import assert from "node:assert/strict";

// Sin sesión ni eventos de verdad: solo lo que usa `pedir`.
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const et = new EventTarget();
globalThis.addEventListener = et.addEventListener.bind(et);
globalThis.dispatchEvent = et.dispatchEvent.bind(et);

/** Cambia `AbortSignal.timeout` por uno que vence a mano (`vencer()`) y anota los ms pedidos. */
function limiteFalso(t) {
  const limites = [];
  let vencer = null;
  t.mock.method(AbortSignal, "timeout", (ms) => {
    limites.push(ms);
    const c = new AbortController();
    vencer = () => c.abort(new DOMException("Tiempo agotado", "TimeoutError"));
    return c.signal;
  });
  return { limites, vencer: () => vencer() };
}

test("api: con mala señal se rinde a los 10 s y cuenta como sin conexión", async (t) => {
  const { limites, vencer } = limiteFalso(t);
  // La red nunca contesta: solo la señal la corta, como en fetch.
  globalThis.fetch = (_url, op) => new Promise((_, rechazar) => {
    op.signal.addEventListener("abort", () => rechazar(op.signal.reason));
  });
  const { pedir, SinConexion } = await import("../../app/js/api.js");
  const p = pedir("/cards/c1", { metodo: "PATCH", cuerpo: { visto: true } });
  assert.deepEqual(limites, [10000]);
  vencer();
  await assert.rejects(p, SinConexion);
});

test("api: si la respuesta se corta a medias, también es sin conexión (nunca datos null)", async () => {
  let cortar;
  globalThis.fetch = async () => new Response(new ReadableStream({
    start(c) { cortar = () => c.error(new DOMException("Tiempo agotado", "TimeoutError")); },
  }), { status: 200, headers: { "Content-Type": "application/json" } });
  const { pedir, SinConexion } = await import("../../app/js/api.js");
  const p = pedir("/cards?vista=bandeja&filtro=todo&limite=30");
  await new Promise((r) => setImmediate(r)); // ya llegaron las cabeceras; el cuerpo no termina
  cortar(); // el límite de 10 s (o la red) corta el cuerpo
  await assert.rejects(p, SinConexion);
});

test("api: una respuesta sin cuerpo JSON sigue dando null (no es falta de conexión)", async () => {
  globalThis.fetch = async () => new Response(null, { status: 204 });
  const { pedir } = await import("../../app/js/api.js");
  assert.equal(await pedir("/auth/salir", { metodo: "POST", sinBloqueo: true }), null);
});

test("pedirPortal: manda la orden con la sesión (pide el corte salvo { corte: false }) sin esperar; sin sesión no manda nada", async () => {
  const { pedirPortal } = await import("../../app/js/api.js");
  const llamadas = [];
  globalThis.fetch = (url, op) => { llamadas.push([url, op]); return Promise.reject(new TypeError("sin red")); };
  pedirPortal(); // sin sesión
  assert.equal(llamadas.length, 0);

  const original = globalThis.localStorage.getItem;
  globalThis.localStorage.getItem = (k) => (k === "chasep.sesion" ? JSON.stringify({ token: "tok-de-prueba", expira: "9999-12-31T23:59:59.999Z" }) : null);
  try {
    assert.equal(pedirPortal(), undefined); // no devuelve una promesa que alguien tenga que esperar
    await new Promise((r) => setImmediate(r)); // la falla de red no revienta ni queda sin atender
  } finally {
    globalThis.localStorage.getItem = original;
  }
  assert.equal(llamadas.length, 1);
  const [url, op] = llamadas[0];
  assert.match(url, /\/portal\/abrir$/);
  assert.equal(op.method, "POST");
  assert.equal(op.keepalive, true); // sale aunque la app se vaya al fondo al abrir Jump
  assert.deepEqual(op.headers, { Authorization: "Bearer tok-de-prueba", "Content-Type": "application/json" });
  assert.deepEqual(JSON.parse(op.body), { corte: true }); // lo normal: pide también el corte
  globalThis.localStorage.getItem = (k) => (k === "chasep.sesion" ? JSON.stringify({ token: "tok-de-prueba", expira: "9999-12-31T23:59:59.999Z" }) : null);
  try { pedirPortal({ corte: false }); } finally { globalThis.localStorage.getItem = original; }
  assert.deepEqual(JSON.parse(llamadas[1][1].body), { corte: false });
});

test("api: Pregúntale a Claude espera más que el resto (limiteMs)", async (t) => {
  const { limites } = limiteFalso(t);
  globalThis.fetch = async () => new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
  const { pedir } = await import("../../app/js/api.js");
  await pedir("/pregunta", { metodo: "POST", cuerpo: { texto: "hola" }, limiteMs: 35000 });
  await pedir("/cards");
  assert.deepEqual(limites, [35000, 10000]);
});

test("api: keepalive solo se manda si se pide", async () => {
  const ops = [];
  globalThis.fetch = async (_u, op) => { ops.push(op); return new Response(null, { status: 204 }); };
  const { pedir } = await import("../../app/js/api.js");
  await pedir("/pendientes/1", { metodo: "DELETE", keepalive: true });
  await pedir("/pendientes/1", { metodo: "DELETE" });
  assert.equal(ops[0].keepalive, true);
  assert.equal(ops[1].keepalive, undefined);
});
