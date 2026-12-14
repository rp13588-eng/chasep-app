import { test } from "node:test";
import assert from "node:assert/strict";
import { TEMAS_VENTAS, textoAgenda, horaEvento, fechaResumen, esDeHoy, nombreCuenta, pendientesDe } from "../../app/js/resumen-logica.js";
import { analizar } from "../../app/js/rutas.js";

test("rótulos de Ventas", () => {
  assert.deepEqual(Object.keys(TEMAS_VENTAS), ["budget", "mes", "hycite", "atrasado"]);
});

test("agenda: qué decir en cada caso", () => {
  assert.equal(textoAgenda("ok"), null);
  assert.match(textoAgenda("sin_permiso"), /Conectar de nuevo/);
  assert.match(textoAgenda("no_activada"), /Google Cloud/);
  assert.match(textoAgenda("sin_conexion"), /Correo/);
  assert.match(textoAgenda("error"), /No se pudo/);
});

test("hora de un evento en CDMX", () => {
  assert.equal(horaEvento({ todo_el_dia: true, inicio: null, fin: null }), "Todo el día");
  assert.equal(horaEvento({ todo_el_dia: false, inicio: "2026-12-15T09:00:00-06:00", fin: "2026-12-15T10:30:00-06:00" }), "9:00 – 10:30");
  assert.equal(horaEvento({ todo_el_dia: false, inicio: "2026-12-15T19:00:00-06:00", fin: null }), "19:00");
});

test("fecha del resumen y si es de hoy", () => {
  assert.equal(fechaResumen("2026-12-15"), "Martes 15 de diciembre");
  assert.equal(fechaResumen("x"), "");
  assert.equal(esDeHoy("2026-12-15", new Date("2026-12-15T12:00:00Z")), true);
  assert.equal(esDeHoy("2026-12-15", new Date("2026-12-16T07:00:00Z")), false);
});

test("cuenta del correo y la ruta #/resumen", () => {
  assert.equal(nombreCuenta("icloud"), "iCloud");
  assert.equal(nombreCuenta("gmail"), "Gmail");
  assert.deepEqual(analizar("#/resumen"), { nombre: "resumen", id: null });
});

test("pendientes del resumen: los viejos no los traen y no truena", () => {
  assert.equal(pendientesDe({ fecha: "2026-12-12", ventas: {}, correo: [], agenda: {}, urgente: [] }), null);
  assert.equal(pendientesDe(null), null);
  assert.equal(pendientesDe({ pendientes: { abiertos: "x", lineas: null } }), null);
  const p = { abiertos: 4, lineas: [{ texto: "Hoy · Llamar al banco", ruta: "#/pendientes" }, { texto: "sin ruta" }, { ruta: "#/x" }] };
  assert.deepEqual(pendientesDe({ pendientes: p }), {
    abiertos: 4,
    lineas: [{ texto: "Hoy · Llamar al banco", ruta: "#/pendientes" }, { texto: "sin ruta", ruta: "#/pendientes" }],
    mas: 2,
  });
  assert.deepEqual(pendientesDe({ pendientes: { abiertos: 0, lineas: [] } }), { abiertos: 0, lineas: [], mas: 0 });
});

test("pendientesDe: deja pasar el link de Google Calendar y nada más de https", () => {
  const cal = "https://calendar.google.com/calendar/r/day/2026/12/15";
  const p = { abiertos: 3, lineas: [
    { texto: "Hoy · Junta", ruta: cal },
    { texto: "otro sitio", ruta: "https://ejemplo.com/x" },
    { texto: "falso", ruta: "https://calendar.google.com.malo.com/x" },
    { texto: "js", ruta: "javascript:alert(1)" },
  ] };
  assert.deepEqual(pendientesDe({ pendientes: p }).lineas.map((l) => l.ruta), [cal, "#/pendientes", "#/pendientes", "#/pendientes"]);
});

test("atributosRuta: https abre en pestaña nueva y sin opener; #/ queda igual", async () => {
  const { atributosRuta } = await import("../../app/js/resumen-logica.js");
  assert.deepEqual(atributosRuta("https://calendar.google.com/calendar/r/day/2026/12/17"),
    { href: "https://calendar.google.com/calendar/r/day/2026/12/17", target: "_blank", rel: "noopener" });
  assert.deepEqual(atributosRuta("#/pendientes"), { href: "#/pendientes" });
});
