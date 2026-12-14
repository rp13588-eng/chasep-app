import { test } from "node:test";
import assert from "node:assert/strict";
import { temaDeTipo, temasInicio, kpiDeTema, saludo, fechaLarga, cuentasHoy } from "../../app/js/inicio-logica.js";
import { analizar } from "../../app/js/rutas.js";

const TIPOS = [
  { id: "budget", nombre: "Budget", grupo: "Reportes CHASEP" },
  { id: "compras", nombre: "Compras CHASEP", grupo: "Reportes CHASEP" },
  { id: "portal", nombre: "Entrar al portal", grupo: "Reportes HyCite" },
  { id: "tmr_flyer", nombre: "TMR flyer del lunes", grupo: "TMR" },
  { id: "smartick", nombre: "Smartick", grupo: "Smartick" },
];
const fila = (tipo, n, por_reenviar, fecha) => ({ tipo, n, nuevos: 0, por_reenviar, ultima: fecha ? { id: `${tipo}-1`, titulo: tipo, fecha } : null });

test("el inicio es la ruta por defecto", () => {
  assert.deepEqual(analizar(""), { nombre: "inicio", id: null });
  assert.deepEqual(analizar("#/inicio"), { nombre: "inicio", id: null });
  assert.deepEqual(analizar("#/algo-raro"), { nombre: "inicio", id: null });
});

test("cada tipo cae en su tema; lo desconocido, en Otros", () => {
  assert.equal(temaDeTipo("budget").id, "ventas");
  assert.equal(temaDeTipo("quincena").id, "finanzas");
  assert.equal(temaDeTipo("zoom").id, "equipo");
  assert.equal(temaDeTipo("smartick").id, "otros");
});

test("temasInicio: filas por tipo con su grupo, primero lo por reenviar; Otros solo si tiene", () => {
  const r = temasInicio([
    fila("budget", 3, 0, "2026-12-13T01:00:00Z"),
    fila("portal", 1, 1, "2026-12-10T15:30:00Z"),
    fila("compras", 0, 0, null),
    fila("tmr_flyer", 2, 1, "2026-12-08T15:00:00Z"),
  ], TIPOS);
  assert.deepEqual(r.map((t) => t.id), ["ventas", "finanzas", "tmr", "bootcamp", "equipo"]);
  assert.equal(r[2].filas[0].tipo, "tmr_flyer", "TMR tiene su propio tema (14-dic-2026)");
  const ventas = r[0];
  assert.deepEqual(ventas.filas.map((f) => f.tipo), ["portal", "budget"]);
  assert.equal(ventas.filas[0].grupo, "Reportes HyCite");
  assert.equal(ventas.filas[1].nombre, "Budget");
  assert.equal(ventas.por_reenviar, 1);
  assert.equal(r[1].filas.length, 0, "compras sin tarjetas no sale");
  const conOtros = temasInicio([fila("smartick", 1, 0, "2026-12-12T12:00:00Z")], TIPOS);
  assert.equal(conOtros.at(-1).id, "otros");
  assert.equal(conOtros.at(-1).filas[0].grupo, "Smartick");
});

test("kpiDeTema: el más reciente de sus tipos, con barra si trae (NN%)", () => {
  const cards = [
    { tipo: "budget", fecha: "2026-12-06T23:00:00Z", kpi: "CHASEP DIRECTO: $1 de $2 (14.1%) · ritmo 73%" },
    { tipo: "budget", fecha: "2026-12-10T23:00:00Z", kpi: "CHASEP DIRECTO: $74,028 de $309,068 (24.0%) · ritmo 83%", explicacion_breve: "Damaro subió $7,954." },
    { tipo: "compras", fecha: "2026-12-08T12:00:00Z", kpi: "Compras ene-dic 2026: $3,647,519 USD · -4.2% vs año anterior" },
    { tipo: "chasep_interno", fecha: "2026-12-01T12:00:00Z", kpi: "Compras mes -8.8% · año -4.2% vs 2025" },
  ];
  const v = kpiDeTema("ventas", cards);
  assert.equal(v.principal, "CHASEP DIRECTO: $74,028 de $309,068 (24.0%)");
  assert.equal(v.resto, "ritmo 83%");
  assert.equal(v.avance, 24);
  assert.equal(v.explicacion, "Damaro subió $7,954.");
  const f = kpiDeTema("finanzas", cards);
  assert.equal(f.explicacion, null);
  assert.equal(f.tipo, "compras");
  assert.equal(f.avance, null);
  assert.equal(kpiDeTema("equipo", cards), null);
  assert.equal(kpiDeTema("otros", cards), null);
});

test("saludo según la hora de CDMX y fecha larga", () => {
  assert.equal(saludo(new Date("2026-12-13T14:00:00Z")), "Buenos días"); // 8:00
  assert.equal(saludo(new Date("2026-12-13T20:00:00Z")), "Buenas tardes"); // 14:00
  assert.equal(saludo(new Date("2026-12-13T05:10:00Z")), "Buenas noches"); // 23:10 del 12
  assert.equal(fechaLarga(new Date("2026-12-13T18:00:00Z")), "Domingo 13 de diciembre");
});

test("cuentasHoy: por reenviar sin el portal, importantes de hoy sin los 'No era'", () => {
  const ahora = new Date("2026-12-13T05:10:00Z"); // sábado 12, 23:10 CDMX
  const resumen = [fila("budget", 3, 2), fila("portal", 1, 1), fila("tmr_flyer", 2, 1)];
  const imp = [
    { fecha: "2026-12-13T03:00:00Z", opinion: null }, // 21:00 del 12: hoy
    { fecha: "2026-12-13T04:00:00Z", opinion: "no" }, // hoy, pero "No era"
    { fecha: "2026-12-12T03:00:00Z", opinion: "si" }, // del 11
  ];
  assert.deepEqual(cuentasHoy(resumen, imp, ahora), { porReenviar: 3, importantesHoy: 1, portal: 1 });
  assert.equal(cuentasHoy(resumen, null, ahora).importantesHoy, null);
});

test("pestanaDeRuta: Pendientes tiene su pestaña; Resumen marca Inicio; Estado marca Ajustes", async () => {
  const { pestanaDeRuta, PESTANAS_RUTAS } = await import("../../app/js/inicio-logica.js");
  assert.deepEqual(PESTANAS_RUTAS, ["inicio", "bandeja", "correo", "pendientes", "ajustes"]);
  assert.equal(pestanaDeRuta("resumen"), "inicio");
  assert.equal(pestanaDeRuta("pendientes"), "pendientes");
  assert.equal(pestanaDeRuta("estado"), "ajustes");
  assert.equal(pestanaDeRuta("ajustes"), "ajustes");
  assert.equal(pestanaDeRuta("tarjeta"), "bandeja");
  assert.equal(pestanaDeRuta("correo"), "correo");
});
