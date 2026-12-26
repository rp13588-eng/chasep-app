// Widgets del Inicio (26-dic-2026). Datos inventados.
import { test } from "node:test";
import assert from "node:assert/strict";
import { widgetBudget, widgetPorReenviar, widgetPendientes, widgetSubterritorios, widgetProximo, widgetCorreo, pct1 } from "../../app/js/widgets-logica.js";

const av = (compras, meta) => ({ compras, meta, avance: Math.round((compras / meta) * 1000) / 10 });

test("widgetBudget: anillo de CHASEP Global, esperado y filas CHASEP y MEJAB", () => {
  const w = widgetBudget({ budget: { corte: "X16", fecha: "2026-12-16", directo: av(100, 250), global: av(150, 350), mejab: av(50, 100), esperado: 51.6 } });
  assert.deepEqual(w, {
    corte: "X16", pct: 43, arco: 42.9, esperado: 52, marca: 51.6, compras: "$150", meta: "$350",
    filas: [{ nombre: "CHASEP", pct: "40.0%" }, { nombre: "MEJAB", pct: "50.0%" }],
  });
});

test("widgetBudget: sin MEJAB va solo CHASEP; sin budget, null", () => {
  const w = widgetBudget({ budget: { corte: "D13", directo: av(1, 2), global: av(1, 2), mejab: null, esperado: null } });
  assert.deepEqual(w.filas, [{ nombre: "CHASEP", pct: "50.0%" }]);
  assert.equal(w.esperado, null);
  assert.equal(w.marca, null);
  assert.equal(widgetBudget({ budget: null }), null);
  assert.equal(widgetBudget(null), null);
  assert.equal(widgetBudget({ budget: { global: { compras: 1, meta: 0, avance: null } } }), null);
});

test("widgetBudget: el arco no pasa de 100", () => {
  assert.equal(widgetBudget({ budget: { corte: "D1", directo: av(3, 2), global: av(3, 2), esperado: 10 } }).arco, 100);
});

test("widgetPorReenviar: cuenta sin el portal y nombra los reportes", () => {
  const tipos = [{ id: "compras", nombre: "Compras" }, { id: "budget", nombre: "Budget" }, { id: "tmr", nombre: "TMR" }];
  const fila = (tipo, por_reenviar) => ({ tipo, por_reenviar });
  assert.deepEqual(widgetPorReenviar([fila("compras", 1), fila("budget", 1), fila("portal", 1)], tipos), { n: 2, texto: "Compras y Budget", portal: true });
  assert.deepEqual(widgetPorReenviar([fila("compras", 2), fila("budget", 1), fila("tmr", 1), fila("x", 1)], tipos).texto, "Compras, Budget y 2 más");
  assert.deepEqual(widgetPorReenviar([fila("budget", 0)], tipos), { n: 0, texto: "Todo reenviado", portal: false });
});

test("widgetPendientes: primero vencidos y de hoy, hasta 3; los de correo sin círculo", () => {
  const w = widgetPendientes({ abiertos: [
    { id: 1, texto: "Uno", origen: "mano" },
    { id: "correo:9", texto: "Contestar", origen: "correo", vence: "hoy" },
    { id: 3, texto: "Tres", origen: "whatsapp", vence: "vencido" },
    { id: 4, texto: "Cuatro", origen: "mano" },
  ] });
  assert.equal(w.total, 4);
  assert.deepEqual(w.items, [
    { id: "3", texto: "Tres", circulo: true, urgente: true },
    { id: "correo:9", texto: "Contestar", circulo: false, urgente: true },
    { id: "1", texto: "Uno", circulo: true, urgente: false },
  ]);
  assert.equal(widgetPendientes(null), null);
  assert.deepEqual(widgetPendientes({}), { total: 0, items: [] });
});

test("widgetSubterritorios: los primeros 4 con la raya del esperado", () => {
  const filas = [["Alfa", 98.4, "ritmo"], ["Beta", 46.3, "cerca"], ["Gama", 42.4, "cerca"], ["Delta", 39, "atrasado"], ["Épsilon", 30, "atrasado"], ["Sin", null, null]]
    .map(([nombre, pct, estado]) => ({ nombre, pct, estado }));
  const w = widgetSubterritorios({ esperado: 51.6, filas });
  assert.equal(w.total, 5);
  assert.equal(w.esperado, 51.6);
  assert.deepEqual(w.filas[0], { nombre: "Alfa", pct: "98%", ancho: 98.4, estado: "ritmo" });
  assert.equal(w.filas.length, 4);
  assert.equal(widgetSubterritorios({ filas: [] }), null);
  assert.equal(widgetSubterritorios({ esperado: 200, filas: [{ nombre: "X", pct: 130, estado: "ritmo" }] }).filas[0].ancho, 100);
});

test("widgetProximo: el siguiente reporte esperado, con día si no es hoy", () => {
  const ahora = new Date("2026-12-16T23:30:00Z"); // 17:30 CDMX
  const filas = [
    { nombre: "Pasado", horario: { vigilar: true }, proxima: "2026-12-16T20:00:00Z" },
    { nombre: "Icebreakers", horario: { vigilar: true }, proxima: "2026-12-17T01:25:00Z" }, // 19:25 CDMX
    { nombre: "Apagado", horario: { vigilar: false }, proxima: "2026-12-17T00:00:00Z" },
    { nombre: "Budget", horario: { vigilar: true }, proxima: "2026-12-17T23:00:00Z" },
  ];
  assert.deepEqual(widgetProximo({ filas }, ahora), { hora: "19:25", dia: "", nombre: "Icebreakers" });
  assert.deepEqual(widgetProximo({ filas: filas.slice(3) }, ahora), { hora: "17:00", dia: "mañana", nombre: "Budget" });
  assert.equal(widgetProximo({ filas: [] }, ahora), null);
});

test("widgetCorreo: importantes de hoy y quién los manda", () => {
  const ahora = new Date("2026-12-16T23:30:00Z");
  const m = (nombre, fecha, opinion = null) => ({ de: { nombre }, fecha, opinion });
  const w = widgetCorreo({ conectado: true, importantes: [m("Ana", "2026-12-16T18:00:00Z"), m("Ana", "2026-12-16T19:00:00Z"), m("Beto", "2026-12-16T20:00:00Z"), m("Viejo", "2026-12-10T20:00:00Z"), m("No", "2026-12-16T20:00:00Z", "no")] }, ahora);
  assert.deepEqual(w, { conectado: true, n: 3, de: "Ana · Beto" });
  assert.deepEqual(widgetCorreo({ conectado: false }), { conectado: false, n: 0, de: "" });
  assert.equal(widgetCorreo(null), null);
});

test("pct1: un decimal", () => {
  assert.equal(pct1(42.66), "42.7%");
  assert.equal(pct1(null), "—");
});
