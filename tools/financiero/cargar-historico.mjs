#!/usr/bin/env node
// Parámetros financieros (14-dic-2026): carga el histórico desde la Mac al Worker, con el MISMO lector que usa el
// Worker (worker/src/xlsx.ts y financiero-lectura.ts; node quita los tipos). Se usa una vez, o para recargar.
//
//   node tools/financiero/cargar-historico.mjs <indice.json> [--seco] [--url https://…]
//
// <indice.json> vive FUERA del repo (trae cifras reales) y dice qué es cada Excel bajado de Gmail:
//   { "carpeta": "/ruta/a/los/xlsx",
//     "archivos": [ { "archivo": "fin-2026-09.xlsx", "tipo": "informe", "red": "chasep", "periodo": "2026-09", "llego": "2026-10-14" },
//                   { "archivo": "fin-2025-05-v1.xlsx", "tipo": "informe", "red": "chasep", "periodo": null },
//                   { "archivo": "fort-2026-10-06.xlsx", "tipo": "fortalecimiento", "fecha": "2026-10-06" } ],
//     "territorio": [ { "red": "chasep", "periodo": "2023-01", "financiamiento": 50.0, "fuente": "grafica" } ] }
// "territorio" son las cifras leídas a mano de las imágenes (fuente "imagen" o "grafica").
// Sin --seco sube todo a POST /ingest/financiero/cargar con el token de ingesta del Llavero.
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const aqui = dirname(fileURLToPath(import.meta.url));
const { leerXlsx } = await import(resolve(aqui, "../../worker/src/xlsx.ts"));
const { leerInforme, leerFortalecimiento } = await import(resolve(aqui, "../../worker/src/financiero-lectura.ts"));

const args = process.argv.slice(2);
const seco = args.includes("--seco");
const iUrl = args.indexOf("--url");
const url = iUrl >= 0 ? args[iUrl + 1] : "https://chasep-reportes.chasep13588.workers.dev";
const rutaIndice = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--url");
if (!rutaIndice) {
  console.error("Uso: node tools/financiero/cargar-historico.mjs <indice.json> [--seco] [--url …]");
  process.exit(2);
}
const indice = JSON.parse(readFileSync(rutaIndice, "utf8"));

const informes = [];
const riesgo = [];
for (const a of indice.archivos) {
  const filas = await leerXlsx(new Uint8Array(readFileSync(join(indice.carpeta, a.archivo))));
  if (a.tipo === "fortalecimiento") {
    const r = leerFortalecimiento(filas, a.fecha);
    if (!r.length) throw new Error(`${a.archivo}: no se entiende el Excel de fortalecimiento`);
    riesgo.push(...r);
    console.log(`${a.archivo}: ${r.length} distribuidores, ${r.filter((x) => x.en_riesgo).length} en riesgo${r[0].calculado ? " (calculado)" : ""}`);
    continue;
  }
  const inf = leerInforme(filas, a.red, a.periodo ?? null, Boolean(a.anual));
  if (!inf) throw new Error(`${a.archivo}: no se entiende el Excel del informe`);
  if (inf.formato === "anual") { console.log(`${a.archivo}: anual, no se guarda`); continue; }
  // Un informe grande (el pivote) se parte: cada llamada al Worker debe caber en los 10 ms de CPU del plan gratis.
  for (let i = 0; i < Math.max(1, inf.dists.length); i += 1200) {
    informes.push({ informe: { ...inf, territorio: i === 0 ? inf.territorio : null, dists: inf.dists.slice(i, i + 1200) }, llego: a.llego ?? null });
  }
  console.log(`${a.archivo}: formato ${inf.formato}, ${inf.dists.length} filas${inf.territorio ? `, ${inf.territorio.periodo}` : ""}`);
}
const territorio = indice.territorio ?? [];
console.log(`Total: ${informes.length} informes, ${riesgo.length} filas de riesgo, ${territorio.length} filas a mano.`);
if (seco) process.exit(0);

// INGEST_TOKEN solo para el Worker local (wrangler dev); en producción, el del Llavero.
const token = process.env.INGEST_TOKEN
  || execFileSync("security", ["find-generic-password", "-s", "chasep-reportes", "-a", "ingest", "-w"], { encoding: "utf8" }).trim();
// En tandas: el pivote pesa; cada tanda es una llamada al Worker.
const tandas = [];
let tanda = [];
let filasTanda = 0;
for (const i of informes) {
  if (tanda.length && filasTanda + i.informe.dists.length > 1200) { tandas.push({ informes: tanda }); tanda = []; filasTanda = 0; }
  tanda.push(i);
  filasTanda += i.informe.dists.length;
}
if (tanda.length) tandas.push({ informes: tanda });
tandas.push({ riesgo, territorio }); // al final: lo leído a mano gana sobre el Excel
for (const cuerpo of tandas) {
  const r = await fetch(`${url}/ingest/financiero/cargar`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(cuerpo),
  });
  const texto = await r.text();
  if (!r.ok) throw new Error(`El Worker respondió ${r.status}: ${texto.slice(0, 300)}`);
  console.log("Subido:", texto);
}
