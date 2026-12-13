// Ajustes 13-dic-2026: cada reporte con solo su tipo, su dashboard arriba y las cifras en color.
import { test } from "node:test";
import assert from "node:assert/strict";
import { idsDeReporte, dashboardDeReporte, tramosCifras } from "../../app/js/logica.js";

const tipos = [
  { id: "budget", nombre: "Budget", grupo: "Reportes CHASEP" },
  { id: "icebreakers", nombre: "Icebreakers", grupo: "Reportes CHASEP" },
  { id: "compras", nombre: "Compras", grupo: "Reportes CHASEP" },
  { id: "zoom", nombre: "Grabaciones Zoom" },
];

test("idsDeReporte: un tipo abre solo ese tipo; un grupo, sus tipos", () => {
  assert.deepEqual(idsDeReporte("icebreakers", tipos), { tipo: "icebreakers", ids: ["icebreakers"] });
  assert.deepEqual(idsDeReporte("Reportes CHASEP", tipos), { tipo: null, ids: ["budget", "icebreakers", "compras"] });
  assert.deepEqual(idsDeReporte("Otros", tipos), { tipo: null, ids: ["zoom"] });
  assert.deepEqual(idsDeReporte("nada", tipos), { tipo: null, ids: [] });
});

test("dashboardDeReporte: el de la tarjeta más reciente que tenga", () => {
  assert.equal(dashboardDeReporte([{ dashboard: null }, { dashboard: "https://a/" }, { dashboard: "https://b/" }]), "https://a/");
  assert.equal(dashboardDeReporte([{ dashboard: null }]), null);
  assert.equal(dashboardDeReporte([]), null);
});

const tonos = (t) => tramosCifras(t).filter((x) => x.tono).map((x) => [x.texto, x.tono]);

test("tramosCifras: el signo con unidad dice si sube o baja", () => {
  assert.deepEqual(tonos("92% · +4 pts vs D"), [["+4 pts", "sube"]]);
  assert.deepEqual(tonos("Compras mes -8.8% · año -4.2% vs 2025"), [["-8.8%", "baja"], ["-4.2%", "baja"]]);
  assert.deepEqual(tonos("Registrados 28 · −3 pp"), [["−3 pp", "baja"]]);
});

test("tramosCifras: lo que no dice si es bueno o malo queda igual", () => {
  assert.deepEqual(tonos("WhatsApp: +525573984510"), []);
  assert.deepEqual(tonos("CHASEP 12 · MEJAB 4 · año 962"), []);
  assert.deepEqual(tonos("$74,028 de $309,068 (24.0%)"), []);
  assert.deepEqual(tonos("del 2025-12-01"), []);
});

test("tramosCifras: ritmo 100% o más verde, 90 a 99 ámbar, menos rojo", () => {
  assert.deepEqual(tonos("ritmo 83%"), [["83%", "baja"]]);
  assert.deepEqual(tonos("ritmo 95%"), [["95%", "medio"]]);
  assert.deepEqual(tonos("Ritmo: 104.5%"), [["104.5%", "sube"]]);
});

test("tramosCifras: subió / bajó en las líneas de Qué cambió", () => {
  assert.deepEqual(tonos("Budget subió 4 pts y Compras bajó a 83%"), [["subió 4 pts", "sube"], ["bajó a 83%", "baja"]]);
  assert.deepEqual(tonos("cayó 2.1% contra el corte anterior"), [["cayó 2.1%", "baja"]]);
});

test("tramosCifras: los tramos vuelven a armar el texto", () => {
  const t = "CHASEP DIRECTO: $74,028 de $309,068 (24.0%) · ritmo 83% · +4 pts";
  assert.equal(tramosCifras(t).map((x) => x.texto).join(""), t);
  assert.deepEqual(tramosCifras(""), [{ texto: "", tono: null }]);
});
