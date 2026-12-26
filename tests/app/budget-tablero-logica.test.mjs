// Dashboard del Budget (26-dic-2026). Datos inventados.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  opcionesMeses, filtrarCortes, subsDelGrupo, filaElegida, avance, serie, geometria, ranking, listaDistribuidores,
  filaDistribuidor, filaDeDistribuidor, textoLeido, avisoDistribuidores, ritmoDe,
} from "../../app/js/budget-tablero-logica.js";

const f = (sub, grupo, compras, meta) => ({ sub, nombre: sub[0] + sub.slice(1).toLowerCase(), grupo, compras, meta, pct: meta > 0 ? Math.round((compras / meta) * 1000) / 10 : null });
const corte = (c, fecha, esperado, filas) => ({ corte: c, fecha, esperado, filas });
const CORTES = [
  corte("D29", "2026-11-29", 96.7, [f("CHASEP GLOBAL", "total", 900, 1000), f("ALFA", "chasep", 500, 500)]),
  corte("X03", "2026-12-03", 9.7, [f("CHASEP GLOBAL", "total", 100, 1000), f("CHASEP DIRECTO", "total", 80, 700), f("MEJAB GLOBAL", "total", 20, 300),
    f("ALFA", "chasep", 50, 400), f("BETA", "chasep", 30, 300), f("MEJAB", "mejab", 20, 300)]),
  corte("L07", "2026-12-07", 22.6, [f("CHASEP GLOBAL", "total", 200, 1000)]),
  corte("D13", "2026-12-13", 41.9, [f("CHASEP GLOBAL", "total", 450, 1000), f("CHASEP DIRECTO", "total", 350, 700), f("MEJAB GLOBAL", "total", 100, 300),
    f("ALFA", "chasep", 300, 400), f("BETA", "chasep", 50, 300), f("MEJAB", "mejab", 100, 300), f("GAMA", "chasep", 10, 0)]),
];

test("opcionesMeses: del más nuevo al más viejo", () => {
  assert.deepEqual(opcionesMeses(CORTES), [{ valor: "2026-12", texto: "Diciembre 2026" }, { valor: "2026-11", texto: "Noviembre 2026" }]);
  assert.deepEqual(opcionesMeses(null), []);
});

test("filtrarCortes: semana = cortes del mes (por día), mes = último corte de cada mes", () => {
  assert.deepEqual(filtrarCortes(CORTES).map((c) => c.corte), ["X03", "L07", "D13"]);
  assert.deepEqual(filtrarCortes(CORTES, { dia: "D" }).map((c) => c.corte), ["D13"]);
  assert.deepEqual(filtrarCortes(CORTES, { dia: "X" }).map((c) => c.corte), ["X03"]);
  assert.deepEqual(filtrarCortes(CORTES, { mes: "2026-11" }).map((c) => c.corte), ["D29"]);
  assert.deepEqual(filtrarCortes(CORTES, { periodo: "mes" }).map((c) => c.corte), ["D29", "D13"]);
  assert.deepEqual(filtrarCortes(CORTES, { periodo: "mes", dia: "X" }).map((c) => c.corte), ["X03"]);
});

test("subsDelGrupo y filaElegida", () => {
  const c = CORTES[3];
  assert.deepEqual(subsDelGrupo(c, "global").map((x) => x.sub), ["ALFA", "BETA", "MEJAB", "GAMA"]);
  assert.deepEqual(subsDelGrupo(c, "mejab").map((x) => x.sub), ["MEJAB"]);
  assert.equal(filaElegida(c, { grupo: "chasep" }).sub, "CHASEP DIRECTO");
  assert.equal(filaElegida(c, { grupo: "global", sub: "BETA" }).compras, 50);
  assert.equal(filaElegida(CORTES[2], { grupo: "mejab" }), null);
});

test("avance: real, meta, %, falta y semáforo contra lo esperado", () => {
  const a = avance(filaElegida(CORTES[3], { grupo: "global" }), 41.9);
  assert.equal(a.real, "$450");
  assert.equal(a.meta, "$1,000");
  assert.equal(a.pct, "45.0%");
  assert.equal(a.falta, "$550");
  assert.equal(a.ritmo, "107%");
  assert.equal(a.estado.clase, "ritmo");
  assert.equal(avance(f("X", "chasep", 120, 100), 50).falta, null);
  assert.equal(avance(f("X", "chasep", 10, 100), 50).estado.clase, "atrasado");
  assert.equal(avance(null, 50), null);
  assert.equal(ritmoDe(null, 50), null);
  assert.equal(ritmoDe(40, 0), null);
});

test("serie y geometria: un punto por corte; sin 2 puntos no hay gráfica", () => {
  const s = serie(filtrarCortes(CORTES), { grupo: "global" });
  assert.deepEqual(s.map((p) => [p.etiqueta, p.pct]), [["X03", 10], ["L07", 20], ["D13", 45]]);
  const g = geometria(s);
  assert.equal(g.linea.length, 3);
  assert.equal(g.linea[0].x, 18);
  assert.ok(g.linea[2].y < g.linea[0].y);
  assert.equal(g.esperado.length, 3);
  assert.deepEqual(serie(filtrarCortes(CORTES, { periodo: "mes" }), { grupo: "global" }, "mes").map((p) => p.etiqueta), ["nov", "dic"]);
  assert.equal(geometria([{ etiqueta: "a", pct: 10, esperado: 5 }]), null);
  assert.equal(geometria(serie(filtrarCortes(CORTES), { grupo: "mejab" })).linea.length, 2); // L07 sin MEJAB: hueco
});

test("ranking: del más avanzado al más atrasado, sin meta al final", () => {
  const r = ranking(CORTES[3], "chasep");
  assert.deepEqual(r.map((x) => [x.sub, x.pct]), [["ALFA", "75.0%"], ["BETA", "16.7%"], ["GAMA", "—"]]);
  assert.equal(r[0].estado.clase, "ritmo");
  assert.equal(r[1].estado.clase, "atrasado");
  assert.equal(r[2].estado, null);
});

test("listaDistribuidores: por subterritorio o grupo, de menor a mayor o al revés; sin meta al final", () => {
  const d = (sub, nombre, compras, meta) => ({ sub, id: null, nombre, nivel: "", compania: "", compras, meta, pct: meta > 0 ? (compras / meta) * 100 : null });
  const filas = [d("ALFA", "Uno", 50, 100), d("ALFA", "Dos", 10, 100), d("ALFA", "Tres", 90, 0), d("BETA", "Cuatro", 80, 100), d("MEJAB", "Cinco", 5, 100)];
  assert.deepEqual(listaDistribuidores(filas, { sub: "ALFA" }).map((x) => x.nombre), ["Dos", "Uno", "Tres"]);
  assert.deepEqual(listaDistribuidores(filas, { sub: "ALFA", orden: "desc" }).map((x) => x.nombre), ["Uno", "Dos", "Tres"]);
  assert.deepEqual(listaDistribuidores(filas, { subsGrupo: ["ALFA", "BETA"], orden: "desc" }).map((x) => x.nombre), ["Cuatro", "Uno", "Dos", "Tres"]);
  assert.equal(listaDistribuidores(filas).length, 5);
});

test("filaDistribuidor y filaDeDistribuidor", () => {
  const d = { sub: "ALFA", id: "11111", nombre: "Ana Uno", nivel: "N1", compania: "COMPANY", compras: 1200, meta: 8000, pct: 15 };
  const x = filaDistribuidor(d, 50);
  assert.equal(x.nombre, "11111 Ana Uno");
  assert.equal(x.detalle, "N1 · COMPANY · ALFA");
  assert.equal(x.cifras, "$1,200 de $8,000");
  assert.equal(x.pct, "15.0%");
  assert.equal(x.estado.clase, "atrasado");
  assert.equal(filaDistribuidor({ ...d, meta: 0, pct: null }, 50).cifras, "$1,200 de sin meta");
  assert.deepEqual(filaDeDistribuidor(d), { sub: "ALFA", nombre: "11111 Ana Uno", meta: 8000, compras: 1200, pct: 15 });
});

test("textoLeido y avisoDistribuidores", () => {
  const ahora = new Date("2026-12-26T18:00:00Z");
  assert.equal(textoLeido("2026-12-26T17:43:00Z", ahora), "Sheet del budget leído a las 11:43");
  assert.match(textoLeido("2026-12-24T17:43:00Z", ahora), /^Sheet del budget leído el 24/);
  assert.equal(textoLeido(null, ahora), null);
  assert.equal(avisoDistribuidores(null), null);
  assert.match(avisoDistribuidores("sin_permiso"), /reconecta Google/);
  assert.match(avisoDistribuidores("google_500"), /lo último/);
});
