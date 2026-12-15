#!/usr/bin/env node
// CHASEP Oficina · carga el histórico de los dos Sheets (nómina y gastos) al Worker, una vez, antes del 1-ene-2027.
//
//   node tools/oficina/cargar-sheets.mjs [<historico.json>] [--seco] [--url https://…] [--sucursal <id>]
//
// --sucursal: a qué sucursal va (su id de Ajustes › Oficina; sin él, la 1, Boulevares). Un JSON con "sucursal_nombre"
// (el de Zentrika) no se manda sin --sucursal, para no cargarlo en Boulevares por error.
//
// <historico.json> (por omisión ~/chasep-app/estado/oficina-historico.json) vive FUERA del repo: trae nombres y sueldos reales.
// Lo arma una sesión a mano, leyendo los Sheets con el conector de Google Sheets. Montos en centavos. Forma:
//   { "personas":   [ { "nombre": "…", "alta": "AAAA-MM-DD", "baja": null, "sueldos": [ { "desde": "AAAA-MM-DD", "mensual": 1100000 } ] } ],
//     "conceptos":  [ { "nombre": "Renta de la oficina", "bloque": "fijo", "monto_fijo": 2800000, "quincena": 2, "alta": "AAAA-MM-DD" } ],
//     "quincenas":  [ { "id": "2026-11-2", "totales": { "sueldos": 0, "fijos": 0, "variables": 0, "caja": 0, "imss": 0, "impuestos": 0, "honorarios": 0 },
//                       "gastos": [ { "concepto": "Luz", "monto": 185000, "nota": null } ] } ],
//     "nombres_por_hoja": { "nomina": ["…"], "gastos": ["…"] } }
// Antes de mandar lista lo que no cuadra (nombres entre hojas, 29 de febrero, conceptos que faltan) y NO manda si hay algo:
// Alejandro decide cómo queda, se corrige el JSON y se vuelve a correr. Sin --seco sube a POST /ingest/oficina/cargar
// con el token de ingesta del Llavero. Recargar el mismo JSON es seguro (no duplica).
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { revisarHistorico, resumenHistorico } from "./revisar-historico.mjs";

const args = process.argv.slice(2);
const seco = args.includes("--seco");
const iUrl = args.indexOf("--url");
const url = iUrl >= 0 ? args[iUrl + 1] : "https://chasep-reportes.chasep13588.workers.dev";
const iSuc = args.indexOf("--sucursal");
const sucursal = iSuc >= 0 ? Number(args[iSuc + 1]) : null;
if (iSuc >= 0 && !(Number.isInteger(sucursal) && sucursal > 0)) { console.error("--sucursal pide el id de la sucursal (un número)."); process.exit(1); }
const ruta = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--url" && args[i - 1] !== "--sucursal") ?? join(homedir(), "chasep-app", "estado", "oficina-historico.json");

const historico = JSON.parse(readFileSync(ruta, "utf8"));
console.log(`Histórico: ${resumenHistorico(historico)}${historico.sucursal_nombre ? ` · ${historico.sucursal_nombre}` : ""}${sucursal ? ` → sucursal ${sucursal}` : ""}`);
if (historico.sucursal_nombre && !sucursal) {
  console.error(`Este histórico es de ${historico.sucursal_nombre}: dime a qué sucursal va con --sucursal <id>. No mandé nada.`);
  process.exit(1);
}

const avisos = revisarHistorico(historico);
if (avisos.length) {
  console.log(`\nAntes de cargar, decide cómo quedan (${avisos.length}):`);
  for (const a of avisos) console.log(`  - ${a}`);
  console.log("\nNo mandé nada. Corrige el JSON y vuelve a correrlo.");
  process.exit(1);
}
if (seco) {
  console.log("Todo cuadra. --seco: no mandé nada.");
  process.exit(0);
}

const { nombres_por_hoja: _hojas, sucursal_nombre: _nombre, ...resto } = historico;
const cuerpo = sucursal ? { ...resto, sucursal } : resto;
const token = execFileSync("security", ["find-generic-password", "-s", "chasep-reportes", "-a", "ingest", "-w"], { encoding: "utf8" }).trim();
const r = await fetch(`${url}/ingest/oficina/cargar`, {
  method: "POST",
  headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  body: JSON.stringify(cuerpo),
});
const respuesta = await r.json().catch(() => ({}));
if (!r.ok) {
  console.error(`El Worker respondió ${r.status}: ${respuesta.error ?? ""}${respuesta.choca ? ` (${respuesta.choca.join(", ")})` : ""}`);
  process.exit(1);
}
console.log(`Cargado: ${respuesta.personas} personas nuevas, ${respuesta.sueldos} sueldos, ${respuesta.conceptos} conceptos nuevos, ${respuesta.quincenas} quincenas, ${respuesta.gastos} gastos.`);
