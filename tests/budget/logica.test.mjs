import { test } from "node:test";
import assert from "node:assert/strict";
import { movimiento, esperadoAl, semaforo, compromisoVigente, resumen, leerPesos, pesos } from "../../budget/js/logica.js";

const val = (comp_flujo, comp_arch, vol_flujo = 0, vol_arch = 0, prem = 0) => ({ comp_flujo, comp_arch, vol_flujo, vol_arch, prem });

test("lo que sale de flujo y entra a archivado se archivó; lo que sube el flujo es venta nueva", () => {
  // Ejemplo de Alejandro: flujo 5,000 → 2,000 y archivado 3,000 → 7,000: se archivaron 4,000 y entraron 1,000 nuevos a flujo.
  const m = movimiento(val(5000, 3000), val(2000, 7000));
  assert.deepEqual(m.comp, { nuevo: 1000, archivado: 4000 });
  assert.deepEqual(m.avisos, []);
});

test("sin corte anterior todo lo capturado cuenta como nuevo y lo archivado como archivado", () => {
  const m = movimiento(null, val(369, 1897, 0, 2754, 300));
  assert.deepEqual(m.comp, { nuevo: 2266, archivado: 1897 });
  assert.deepEqual(m.vol, { nuevo: 2754, archivado: 2754 });
  assert.equal(m.prem, 300);
});

test("avisa si se archivó más de lo que había en flujo", () => {
  const m = movimiento(val(1200, 0), val(0, 2000));
  assert.deepEqual(m.avisos, [{ tipo: "sin_flujo", concepto: "comp", monto: 800 }]);
});

test("avisa si el flujo bajó y no apareció en archivado", () => {
  const m = movimiento(val(1000, 500), val(300, 700));
  assert.deepEqual(m.comp, { nuevo: -500, archivado: 200 });
  assert.deepEqual(m.avisos, [{ tipo: "no_archivado", concepto: "comp", monto: 500 }]);
});

test("avisa si el archivado bajó", () => {
  const m = movimiento(val(0, 900), val(0, 600));
  assert.deepEqual(m.avisos, [{ tipo: "bajo_archivado", concepto: "comp", monto: 300 }]);
});

test("el esperado es el día del mes entre los días del mes", () => {
  assert.equal(esperadoAl("2027-01-08"), 8 / 31);
  assert.equal(esperadoAl("2027-02-14"), 14 / 28);
});

test("semáforo: al ritmo, cerca (80 % del esperado) o atrasado; sin compromiso, nada", () => {
  assert.equal(semaforo(0.52, 0.26), "ritmo");
  assert.equal(semaforo(0.21, 0.26), "cerca");
  assert.equal(semaforo(0.2, 0.26), "atrasado");
  assert.equal(semaforo(null, 0.26), null);
});

test("el compromiso vigente es el de cierre cuando ya existe; si no, el de inicio", () => {
  assert.deepEqual(compromisoVigente({ ini_vol: 10500, ini_comp: 3500, cie_vol: null, cie_comp: null }), { vol: 10500, comp: 3500, cual: "inicio" });
  assert.deepEqual(compromisoVigente({ ini_vol: 10500, ini_comp: 3500, cie_vol: 8939, cie_comp: 2585 }), { vol: 8939, comp: 2585, cual: "cierre" });
  // "cual" habla de compras: con cierre solo en volumen, las compras siguen contra el de inicio
  assert.deepEqual(compromisoVigente({ ini_vol: 10500, ini_comp: 3500, cie_vol: 8939, cie_comp: null }), { vol: 8939, comp: 3500, cual: "inicio" });
  assert.deepEqual(compromisoVigente(undefined), { vol: null, comp: null, cual: null });
});

const estado = {
  budget: { id: "damaro", nombre: "DAMARO", logo: "damaro" },
  mes: "2027-01",
  hoy: "2027-01-08",
  distribuidores: [
    { id: 1, numero: "1", nombre: "Uno", compania: "ALFA", emp: 3, rp: 4 },
    { id: 2, numero: "2", nombre: "Dos", compania: "ALFA", emp: 0, rp: 2 },
    { id: 3, numero: "3", nombre: "Tres", compania: "BETA", emp: 1, rp: 0 },
  ],
  compromisos: { 1: { ini_vol: 10000, ini_comp: 4000, cie_vol: null, cie_comp: null }, 3: { ini_vol: 6000, ini_comp: 2000, cie_vol: null, cie_comp: 1000 } },
  cortes: [
    { dia: "2027-01-05", guardado: "", valores: { 1: val(1000, 0, 2000, 0), 2: val(0, 0), 3: val(200, 100, 500, 300) } },
    { dia: "2027-01-08", guardado: "", valores: { 1: val(500, 1500, 1000, 3000, 50), 2: val(300, 0, 600, 0), 3: val(0, 300, 0, 800) } },
  ],
};

test("resumen: totales, lo que sumó el último corte y avance por compañía", () => {
  const r = resumen(estado);
  assert.equal(r.dia, "2027-01-08");
  assert.equal(r.anterior, "2027-01-05");
  assert.deepEqual(r.total.comp, 2600);
  assert.deepEqual(r.total.vol, 5400);
  assert.equal(r.total.prem, 50);
  assert.deepEqual(r.total.mov.comp, { nuevo: 1300, archivado: 1700 });
  assert.equal(r.total.compromiso.comp, 5000);
  // el avance solo cuenta las compras de los que tienen compromiso (el 2 no tiene): (2000 + 300) / 5000
  assert.equal(r.total.avance.comp, 2300 / 5000);
  assert.equal(r.total.relacion, 5400 / 2600);
  assert.deepEqual(r.total.personas, { dist: 3, emp: 4, rp: 6 });
  assert.deepEqual(r.total.promedios, { comp: 2600 / 3, vol: 5400 / 3, personas: 10 / 3, compPersona: 260 });
  assert.deepEqual(r.companias.map((c) => [c.nombre, c.comp, c.dist.length]), [["ALFA", 2300, 2], ["BETA", 300, 1]]);
  assert.equal(r.companias[1].avance.comp, 0.3);
  assert.equal(r.esperado, 8 / 31);
});

test("resumen con valores que el líder está capturando: cuenta contra el último corte guardado de otro día", () => {
  const r = resumen(estado, { hoy: "2027-01-11", valores: { 2: val(0, 300, 0, 600) } });
  assert.equal(r.anterior, "2027-01-08");
  assert.deepEqual(r.dist.find((d) => d.id === 2).mov.comp, { nuevo: 0, archivado: 300 });
  // los que no se tocaron quedan como en el último corte: sin movimiento
  assert.deepEqual(r.dist.find((d) => d.id === 1).mov.comp, { nuevo: 0, archivado: 0 });
});

test("resumen recapturando el mismo día compara contra el corte anterior, no contra sí mismo", () => {
  const r = resumen(estado, { hoy: "2027-01-08", valores: {} });
  assert.equal(r.anterior, "2027-01-05");
  assert.deepEqual(r.total.mov.comp, { nuevo: 1300, archivado: 1700 });
});

test("resumen sin cortes: todo en cero y sin anterior", () => {
  const r = resumen({ ...estado, cortes: [] });
  assert.equal(r.dia, null);
  assert.equal(r.anterior, null);
  assert.equal(r.total.comp, 0);
  assert.equal(r.total.relacion, null);
});

test("leer pesos: acepta $ y comas, vacío es 0, lo demás NaN", () => {
  assert.equal(leerPesos("$1,234.50"), 1234.5);
  assert.equal(leerPesos(" "), 0);
  assert.ok(Number.isNaN(leerPesos("12a")));
  assert.ok(Number.isNaN(leerPesos("-5")));
});

test("pesos: sin centavos y con signo cuando se pide", () => {
  assert.equal(pesos(21715.4), "$21,715");
  assert.equal(pesos(2300, true), "+$2,300");
  assert.equal(pesos(-500, true), "−$500");
});

test("avance: un distribuidor sin compromiso no infla el porcentaje", () => {
  const e = { ...estado, distribuidores: estado.distribuidores.slice(0, 2), compromisos: { 1: { ini_comp: 10000 } },
    cortes: [{ dia: "2027-01-08", guardado: "", valores: { 1: val(1000, 0), 2: val(50000, 0) } }] };
  const r = resumen(e);
  assert.equal(r.total.comp, 51000);
  assert.equal(r.total.avance.comp, 0.1);
});

test("un mes pasado sin cortes mide el esperado a fin de ese mes", () => {
  const r = resumen({ ...estado, mes: "2026-12", cortes: [] });
  assert.equal(r.esperado, 1);
});

test("leer pesos: la coma con uno o dos decimales al final es punto decimal", () => {
  assert.equal(leerPesos("1234,50"), 1234.5);
  assert.equal(leerPesos("1,234"), 1234);
});

test("semáforo de volumen, aparte del de compras, por distribuidor, compañía y total", () => {
  const r = resumen(estado); // esperado al 8-ene: 8/31 ≈ 26 %
  assert.deepEqual(r.dist.map((d) => d.semaforoVol), ["ritmo", null, "atrasado"]); // 40 %, sin compromiso, 13 %
  assert.deepEqual(r.companias.map((c) => c.semaforoVol), ["ritmo", "atrasado"]);
  assert.equal(r.total.semaforoVol, "ritmo"); // (4000 + 800) / 16000 = 30 %
});
