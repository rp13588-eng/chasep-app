import { test } from "node:test";
import assert from "node:assert/strict";

// Sin sesión ni eventos de verdad: solo lo que usa `pedir`.
globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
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
