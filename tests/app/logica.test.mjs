import { test } from "node:test";
import assert from "node:assert/strict";
import {
  agruparPorDia, textoFecha, progresoDestinos, resumenArchivos,
  clasificarErrorCompartir, mensajeFiltro,
} from "../../app/js/logica.js";

// 3-dic-2026 19:00 en CDMX (UTC-6)
const ahora = new Date("2026-12-04T01:00:00Z");

test("textoFecha", () => {
  assert.equal(textoFecha("2026-12-04T00:38:00Z", ahora), "Hoy 18:38");
  assert.equal(textoFecha("2026-12-03T03:43:00Z", ahora), "Ayer 21:43");
});

test("textoFecha: día de la semana reciente y fecha corta", () => {
  // lun 30-nov 18:46 CDMX; ahora es jue 3-dic: hace 3 días
  assert.equal(textoFecha("2026-12-01T00:46:00Z", ahora), "lun 18:46");
  assert.equal(textoFecha("2026-12-01T12:00:00Z", ahora), "mar 06:00");
  // hace 7 días o más: fecha corta
  assert.equal(textoFecha("2026-12-03T00:00:00Z", new Date("2026-12-10T18:00:00Z")), "2 dic");
});

test("textoFecha: la medianoche de CDMX decide el día, no la de UTC", () => {
  // 2-dic 23:30 CDMX = 3-dic 05:30Z; ahora 3-dic 19:00 CDMX → Ayer
  assert.equal(textoFecha("2026-12-03T05:30:00Z", ahora), "Ayer 23:30");
});

test("agruparPorDia usa días de CDMX", () => {
  const cards = [
    { id: "a", fecha: "2026-12-04T00:38:00Z" },  // 3-dic 18:38 → Hoy
    { id: "b", fecha: "2026-12-03T13:58:00Z" },  // 3-dic 07:58 → Hoy
    { id: "c", fecha: "2026-12-03T05:30:00Z" },  // 2-dic 23:30 → Ayer (en UTC sería 3-dic)
    { id: "d", fecha: "2026-12-01T00:46:00Z" },  // 30-nov 18:46
  ];
  const g = agruparPorDia(cards, ahora);
  assert.deepEqual(g.map((x) => [x.dia, x.etiqueta, x.cards.map((c) => c.id)]), [
    ["2026-12-03", "Hoy", ["a", "b"]],
    ["2026-12-02", "Ayer", ["c"]],
    ["2026-11-30", "lun 30 nov", ["d"]],
  ]);
});

test("progresoDestinos", () => {
  assert.equal(progresoDestinos({ destinos: [{ marcado_en: "x" }, { marcado_en: null }, { marcado_en: null }] }).texto, "1 de 3");
  assert.deepEqual(progresoDestinos({ destinos: [{ marcado_en: "x" }, { marcado_en: "y" }] }), { hechos: 2, total: 2, texto: "✓ Reenviado" });
  assert.deepEqual(progresoDestinos({ destinos: [{ marcado_en: null }] }), { hechos: 0, total: 1, texto: "" });
  assert.deepEqual(progresoDestinos({ destinos: [] }), { hechos: 0, total: 0, texto: "" });
});

test("resumenArchivos", () => {
  assert.equal(resumenArchivos({ PNG: 7, PDF: 2 }), "7 PNG · 2 PDF");
  assert.equal(resumenArchivos({}), "");
});

test("clasificarErrorCompartir", () => {
  assert.equal(clasificarErrorCompartir(new DOMException("x", "AbortError")), "cancelado");
  assert.equal(clasificarErrorCompartir(new Error("x")), "fallo");
});

test("mensajeFiltro", () => {
  assert.equal(mensajeFiltro("todo"), "No hay tarjetas en la bandeja");
  assert.equal(mensajeFiltro("por_reenviar"), "Nada por reenviar");
  assert.equal(mensajeFiltro("reenviadas"), "Todavía no hay reenviados");
  assert.equal(mensajeFiltro("avisos"), "Sin avisos");
});

test("api: 401 dispara chasep:bloquear y conserva la caché", async () => {
  const almacen = new Map([["chasep.sesion", JSON.stringify({ token: "t", expira: "2099-01-01T00:00:00Z" })]]);
  globalThis.sessionStorage = {
    getItem: (k) => (almacen.has(k) ? almacen.get(k) : null),
    setItem: (k, v) => almacen.set(k, String(v)),
    removeItem: (k) => almacen.delete(k),
  };
  const et = new EventTarget();
  globalThis.addEventListener = et.addEventListener.bind(et);
  globalThis.dispatchEvent = et.dispatchEvent.bind(et);
  let cachesBorradas = 0;
  globalThis.caches = { delete: async () => { cachesBorradas++; return true; } };
  let auth = null;
  globalThis.fetch = async (_url, op) => {
    auth = op.headers.Authorization;
    return new Response(JSON.stringify({ error: "sesion" }), { status: 401 });
  };
  const sesion = await import("../../app/js/sesion.js");
  const { pedir } = await import("../../app/js/api.js");
  let bloqueos = 0;
  globalThis.addEventListener("chasep:bloquear", () => bloqueos++);
  await assert.rejects(pedir("/cards?vista=bandeja"));
  assert.equal(auth, "Bearer t");
  assert.equal(bloqueos, 1);
  assert.equal(sesion.obtener(), null);
  assert.equal(cachesBorradas, 0);
});

test("api: sin red lanza SinConexion", async () => {
  globalThis.fetch = async () => { throw new TypeError("Failed to fetch"); };
  const { pedir, SinConexion } = await import("../../app/js/api.js");
  await assert.rejects(pedir("/config"), SinConexion);
});
