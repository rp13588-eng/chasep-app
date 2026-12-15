import { test } from "node:test";
import assert from "node:assert/strict";
import { revisarHistorico, resumenHistorico } from "../../tools/oficina/revisar-historico.mjs";

const base = () => ({
  personas: [
    { nombre: "Ana Prueba", alta: "2024-03-01", sueldos: [{ desde: "2024-03-01", mensual: 1000000 }] },
    { nombre: "José Pérez", alta: "2024-03-01", sueldos: [] },
  ],
  conceptos: [{ nombre: "Luz", bloque: "variable", alta: "2024-01-01" }],
  quincenas: [{ id: "2026-11-1", totales: { sueldos: 1000000 }, gastos: [{ concepto: "Luz", monto: 100 }] }],
  nombres_por_hoja: { nomina: ["Ana Prueba", "José Pérez"], gastos: ["Ana Prueba", "Jose Perez "] },
});

test("sin problemas: lista vacía", () => {
  const h = base();
  h.nombres_por_hoja.gastos = ["Ana Prueba", "José Pérez"];
  assert.deepEqual(revisarHistorico(h), []);
});

test("nombres que no cuadran entre hojas (acentos, mayúsculas o espacios) y los que faltan en personas", () => {
  const h = base();
  h.nombres_por_hoja.gastos.push("Carla Nueva");
  assert.deepEqual(revisarHistorico(h), [
    "“Jose Perez ” (gastos) se parece a “José Pérez” (nomina): ¿es la misma persona?",
    "“Carla Nueva” sale en gastos pero no en personas.",
  ]);
});

test("29 de febrero en un año que no es bisiesto, en fechas y en notas", () => {
  const h = base();
  h.nombres_por_hoja.gastos = ["Ana Prueba", "José Pérez"];
  h.personas[0].alta = "2026-02-29";
  h.quincenas[0].gastos[0].nota = "Pagado el 29 feb";
  assert.deepEqual(revisarHistorico(h), [
    "Ana Prueba: alta 2026-02-29 no existe (2026 no es bisiesto).",
    "2026-11-1 · Luz: la nota dice “29 feb”; revisa la fecha.",
  ]);
});

test("conceptos usados que no existen", () => {
  const h = base();
  h.nombres_por_hoja.gastos = ["Ana Prueba", "José Pérez"];
  h.quincenas[0].gastos.push({ concepto: "Agua", monto: 5 });
  assert.deepEqual(revisarHistorico(h), ["2026-11-1: el gasto “Agua” no está en conceptos."]);
});

test("resumen para la pantalla, sin montos", () => {
  assert.equal(resumenHistorico(base()), "2 personas, 1 concepto, 1 quincena (2026-11-1 a 2026-11-1)");
});
