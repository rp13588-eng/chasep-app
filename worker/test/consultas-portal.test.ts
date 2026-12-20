import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { consultarBudget, HERR_BUDGET } from "../src/consultas/budget";
import { consultarComprasVentas, HERR_COMPRAS_VENTAS, type EntradaComprasVentas } from "../src/consultas/compras-ventas";
import { conPresupuesto, SinMargen, type Presupuesto } from "../src/consultas/tabla";
import { contarConsultas } from "./ayudas";

// Datos inventados: ALFA y BETA en CHASEP, GAMMA en MEJAB. Meses 2025-11 a 2026-12 (diciembre parcial, al 7).
const MESES: string[] = [];
for (let a = 2025, m = 11; a < 2026 || m <= 12; m++) {
  if (m > 12) { m = 1; a++; }
  MESES.push(`${a}${String(m).padStart(2, "0")}`);
  if (a === 2026 && m === 12) break;
}

async function sembrar() {
  const t = ["hist_hycite", "hist_mes", "hist_sub", "hist_compania", "hist_dist", "hist_budget"];
  await env.DB.batch(t.map((x) => env.DB.prepare(`DELETE FROM ${x}`)));
  const lotes: D1PreparedStatement[] = [
    env.DB.prepare("INSERT INTO hist_sub (sub, red) VALUES ('ALFA','CHASEP'),('BETA','CHASEP'),('GAMMA','MEJAB')"),
    env.DB.prepare("INSERT INTO hist_compania (id, nombre, sub) VALUES ('c1','Los Robles','ALFA')"),
    env.DB.prepare("INSERT INTO hist_dist (dist, nombre, sub, compania) VALUES ('100','Ana Uno','ALFA','c1'),('200','Beto Dos','BETA',NULL),('300','Gama Tres','GAMMA',NULL)"),
  ];
  for (const mes of MESES) {
    const parcial = mes === "202612";
    lotes.push(env.DB.prepare("INSERT INTO hist_mes (mes, al, parcial) VALUES (?,?,?)").bind(mes, parcial ? "2026-12-07" : `${mes.slice(0, 4)}-${mes.slice(4)}-28`, parcial ? 1 : 0));
    const mm = Number(mes.slice(4));
    // ALFA: sube 100 por mes del año; en 202611 sus cifras son fijas para las pruebas.
    const alfa = mes === "202611" ? [1100, 100, 1000, 0, 500, 400] : [1000 + mm * 100, 0, 800, 0, 300, 200];
    const beta = mes === "202611" ? [450, 0, 500, 0, 0, 0] : [500, 0, 500, 0, 0, 0];
    const gamma = mes === "202611" ? [600, 0, 300, 0, 0, 0] : [300, 0, 0, 0, 0, 0];
    for (const [dist, f] of [["100", alfa], ["200", beta], ["300", gamma]] as [string, number[]][]) {
      lotes.push(env.DB.prepare("INSERT INTO hist_hycite (mes, dist, m, p, pm, pp, v, pv) VALUES (?,?,?,?,?,?,?,?)").bind(mes, dist, f[0], f[1], f[2], f[3], f[4], f[5]));
    }
  }
  const b = (corte: string, fecha: string, sub: string, meta: number, compras: number) =>
    env.DB.prepare("INSERT INTO hist_budget (corte, fecha, sub, banda, meta, compras, avance) VALUES (?,?,?,?,?,?,?)").bind(corte, fecha, sub, "A", meta, compras, (compras / meta) * 100);
  lotes.push(
    b("D06", "2026-12-06", "ALFA", 10000, 2000), b("D06", "2026-12-06", "BETA", 10000, 1000),
    b("D13", "2026-12-13", "ALFA", 10000, 4000), b("D13", "2026-12-13", "BETA", 10000, 1500), b("D13", "2026-12-13", "GAMMA", 0, 500),
  );
  // D1 admite lotes grandes; se parten para no pasar de 100 sentencias por batch.
  for (let i = 0; i < lotes.length; i += 50) await env.DB.batch(lotes.slice(i, i + 50));
}

const p = (): Presupuesto => conPresupuesto(env);
const base: EntradaComprasVentas = { fuente: "compras", por: "subterritorio", grupos: [], periodos: [], vista: "total", orden: "ninguno", limite: 0 };
const cv = (e: Partial<EntradaComprasVentas>, pr = p()) => consultarComprasVentas(pr, { ...base, ...e });

beforeEach(sembrar);

describe("compras y ventas", () => {
  it("encuentra el grupo aunque el nombre venga distinto, y avisa del que no existe", async () => {
    const t = await cv({ grupos: ["alfa "], periodos: ["202611"] });
    expect(t.filas.map((f) => f.grupo)).toEqual(["ALFA"]);
    const z = await cv({ grupos: ["ALFA", "ZETA"], periodos: ["202611"] });
    expect(z.filas.map((f) => f.grupo)).toEqual(["ALFA"]);
    expect(z.faltan.join(" ")).toContain("No encontré ZETA");
    const solo = await cv({ grupos: ["ZETA"], periodos: ["202611"] });
    expect(solo.filas).toEqual([]);
    expect(solo.faltan[0]).toContain("No encontré ZETA en subterritorios");
  });

  it("compara contra el año anterior con Dif. y %", async () => {
    const t = await cv({ grupos: ["ALFA"], periodos: ["202611"] });
    expect(t.columnas).toEqual(["Grupo", "nov 2026", "Año anterior", "Dif.", "%"]);
    expect(t.filas[0].celdas).toEqual(["$1,200", "$1,000", "$200", "+20.0%"]);
    expect(t.fuente).toBe("Portal Hycite · compras");
    expect(t.corte).toBe("2026-11-28");
    expect(t.ruta).toBe("#/reporte/chasep_interno");
    expect(t.id).toBe("");
  });

  it("ventas usa v y pv; el % es '—' si el anterior es 0", async () => {
    const v = await cv({ fuente: "ventas", grupos: ["ALFA"], periodos: ["202611"] });
    expect(v.fuente).toBe("Portal Hycite · ventas");
    expect(v.filas[0].celdas).toEqual(["$500", "$400", "$100", "+25.0%"]);
    const cero = await cv({ fuente: "ventas", grupos: ["BETA"], periodos: ["202611"] });
    expect(cero.filas[0].celdas).toEqual(["$0", "$0", "$0", "—"]);
  });

  it("un periodo fuera de lo cargado dice desde cuándo hay datos", async () => {
    const t = await cv({ periodos: ["2024"] });
    expect(t.filas).toEqual([]);
    expect(t.faltan.join(" ")).toContain("Hay datos de nov 2025 a dic 2026");
    const m = await cv({ periodos: ["202401"] });
    expect(m.faltan.join(" ")).toContain("Hay datos de");
  });

  it("el mes en curso lleva nota de parcial", async () => {
    const t = await cv({ grupos: ["ALFA"], periodos: ["202612"] });
    expect(t.nota).toContain("es parcial");
    expect(t.nota).toContain("7 de diciembre");
    expect(t.corte).toBe("2026-12-07");
    expect((await cv({ grupos: ["ALFA"], periodos: ["202611"] })).nota).toBeNull();
  });

  it("sin periodo usa el último mes cargado", async () => {
    const t = await cv({ grupos: ["ALFA"] });
    expect(t.columnas[1]).toBe("dic 2026");
  });

  it("mes a mes de un grupo da una fila por mes, en orden", async () => {
    const t = await cv({ grupos: ["ALFA"], periodos: ["202601-202606"], vista: "mes_a_mes" });
    expect(t.filas.map((f) => f.grupo)).toEqual(["ene 2026", "feb 2026", "mar 2026", "abr 2026", "may 2026", "jun 2026"]);
    expect(t.filas[0].celdas[0]).toBe("$1,100");
  });

  it("el año acumula los meses cargados y un rango suma", async () => {
    const a = await cv({ grupos: ["BETA"], periodos: ["2026"] });
    expect(a.columnas[1]).toBe("ene–dic 2026");
    expect(a.filas[0].celdas[0]).toBe("$5,950");
    const r = await cv({ grupos: ["BETA"], periodos: ["202601-202603"] });
    expect(r.filas[0].celdas[0]).toBe("$1,500");
  });

  it("ordena por mayor o menor y respeta el límite", async () => {
    const mayor = await cv({ periodos: ["202611"], orden: "mayor", limite: 2 });
    expect(mayor.filas.map((f) => f.grupo)).toEqual(["ALFA", "GAMMA", "Total (2 subterritorios)"]);
    expect(mayor.nota).toContain("2 de 3");
    expect(mayor.nota).toContain("solo los mostrados");
    const menor = await cv({ periodos: ["202611"], orden: "menor", limite: 1 });
    expect(menor.filas.map((f) => f.grupo)).toEqual(["BETA"]);
  });

  it("por red usa CHASEP GLOBAL, CHASEP y MEJAB; por distribuidor lleva el número", async () => {
    const r = await cv({ por: "red", grupos: ["global", "mejab"], periodos: ["202611"] });
    expect(r.filas.map((f) => f.grupo)).toEqual(["CHASEP GLOBAL", "MEJAB"]);
    const dos = await cv({ por: "red", grupos: ["chasep", "mejab"], periodos: ["202611"] });
    expect(dos.filas.map((f) => f.grupo)).toEqual(["CHASEP", "MEJAB", "Total (CHASEP + MEJAB)"]);
    const g = await cv({ por: "red", grupos: ["global"], periodos: ["202611"] });
    expect(dos.filas.at(-1)!.celdas[0]).toBe(g.filas[0].celdas[0]);
    const d = await cv({ por: "distribuidor", grupos: ["ana uno (100)"], periodos: ["202611"] });
    expect(d.filas[0].grupo).toBe("Ana Uno (100)");
  });

  it("varios grupos llevan renglón Total, también mes a mes, sin barra", async () => {
    const t = await cv({ grupos: ["ALFA", "BETA"], periodos: ["202611"] });
    const tot = t.filas.at(-1)!;
    expect(tot.grupo).toBe("Total (2 subterritorios)");
    expect(tot.barra).toBeNull();
    expect(t.resumen.startsWith("Total (2 subterritorios)")).toBe(true);
    const m = await cv({ grupos: ["ALFA", "BETA"], periodos: ["202610-202611"], vista: "mes_a_mes" });
    expect(m.filas.filter((f) => f.grupo.startsWith("Total (2 subterritorios) · ")).length).toBe(2);
    expect((await cv({ grupos: ["ALFA"], periodos: ["202611"] })).filas.some((f) => f.grupo.startsWith("Total"))).toBe(false);
  });

  it("usa como máximo 3 consultas a D1", async () => {
    for (const por of ["subterritorio", "compania", "distribuidor", "red"] as const) {
      const { db, n } = contarConsultas(env.DB);
      await consultarComprasVentas({ env: { ...env, DB: db }, usadas: () => n() }, { ...base, por, periodos: ["2026"], vista: "mes_a_mes" });
      expect(n()).toBeLessThanOrEqual(3);
    }
  });

  it("deja pasar SinMargen", async () => {
    const pr = conPresupuesto(env, 1);
    await expect(cv({ periodos: ["202611"] }, pr)).rejects.toBeInstanceOf(SinMargen);
  });

  it("la herramienta es estricta", () => {
    expect(HERR_COMPRAS_VENTAS.name).toBe("compras_ventas");
    expect(HERR_COMPRAS_VENTAS.strict).toBe(true);
    expect(HERR_COMPRAS_VENTAS.input_schema.required).toEqual(["fuente", "por", "grupos", "periodos", "vista", "orden", "limite"]);
  });
});

describe("budget", () => {
  const bud = (e: Partial<{ grupos: string[]; cortes: string[]; desde: string; hasta: string }>, pr = p()) =>
    consultarBudget(pr, { grupos: [], cortes: [], desde: "", hasta: "", ...e });

  it("el último corte de BETA trae Meta, Compras, Falta, % y Ritmo", async () => {
    const t = await bud({ grupos: ["beta"] });
    expect(t.columnas).toEqual(["Subterritorio", "Meta", "Compras", "Falta", "%", "Ritmo"]);
    expect(t.filas.map((f) => f.grupo)).toEqual(["BETA"]);
    expect(t.filas[0].celdas).toEqual(["$10,000", "$1,500", "$8,500", "15.0%", "35.8%"]);
    expect(t.resumen).toContain("faltan $8,500");
    expect(t.fuente).toBe("Corte de budget");
    expect(t.corte).toBe("2026-12-13");
    expect(t.ruta).toBe("#/reporte/budget");
  });

  it("meta 0 deja Falta, % y Ritmo en —", async () => {
    const t = await bud({ grupos: ["GAMMA"] });
    expect(t.filas[0].celdas).toEqual(["$0", "$500", "—", "—", "—"]);
  });

  it("desde/hasta da una fila por corte; por fecha o código", async () => {
    const s = await bud({ grupos: ["BETA"], desde: "2026-12-01", hasta: "2026-12-31" });
    expect(s.filas.map((f) => f.grupo)).toEqual(["D06 (2026-12-06)", "D13 (2026-12-13)"]);
    expect(s.columnas).toEqual(["Corte", "Meta", "Compras", "Falta", "%", "Dif. vs anterior", "Ritmo"]);
    expect(s.filas[0].celdas[1]).toBe("$1,000");
    // Toda serie trae Dif.: puntos del % contra el corte anterior; el primero va en —.
    expect(s.filas.map((f) => f.celdas[4])).toEqual(["—", "+5.0 pts"]);
    const c = await bud({ grupos: ["BETA"], cortes: ["D06", "2026-12-13"] });
    expect(c.filas).toHaveLength(2);
    const u = await bud({ grupos: ["BETA"], cortes: ["último"] });
    expect(u.filas).toHaveLength(1);
  });

  it("varios grupos y cortes: una fila por grupo y corte", async () => {
    const t = await bud({ grupos: ["ALFA", "BETA"], cortes: ["D06", "D13"] });
    expect(t.filas.map((f) => f.grupo)).toEqual([
      "ALFA · D06 (2026-12-06)", "ALFA · D13 (2026-12-13)", "BETA · D06 (2026-12-06)", "BETA · D13 (2026-12-13)",
      "Total (2 subterritorios) · D06 (2026-12-06)", "Total (2 subterritorios) · D13 (2026-12-13)",
    ]);
    expect(t.filas.map((f) => f.celdas[4])).toEqual(["—", "+20.0 pts", "—", "+5.0 pts", "—", "+12.5 pts"]);
    // El total suma meta y compras y saca Falta y % de la suma.
    expect(t.filas.at(-1)!.celdas.slice(0, 4)).toEqual(["$20,000", "$5,500", "$14,500", "27.5%"]);
    expect(t.resumen.startsWith("Total (2 subterritorios)")).toBe(true);
    expect(t.resumen).toContain("ritmo");
    expect(t.resumen).not.toContain("ritmo +");
  });

  it("un solo grupo, todos o un grupo que ya es total no llevan renglón Total", async () => {
    expect((await bud({ grupos: ["BETA"] })).filas.map((f) => f.grupo)).toEqual(["BETA"]);
    expect((await bud({})).filas.some((f) => f.grupo.startsWith("Total ("))).toBe(false);
  });

  it("un corte que no existe dice cuáles hay", async () => {
    const t = await bud({ cortes: ["2026-06-30"] });
    expect(t.filas).toEqual([]);
    expect(t.faltan.join(" ")).toContain("Hay cortes de D06 (2026-12-06) a D13 (2026-12-13)");
    const z = await bud({ grupos: ["ZETA"] });
    expect(z.faltan.join(" ")).toContain("No encontré ZETA");
  });

  it("sin cortes cargados lo dice", async () => {
    await env.DB.prepare("DELETE FROM hist_budget").run();
    expect((await bud({})).faltan[0]).toContain("Todavía no hay cortes");
  });

  it("usa como máximo 3 consultas a D1 y es estricta", async () => {
    const { db, n } = contarConsultas(env.DB);
    await consultarBudget({ env: { ...env, DB: db }, usadas: () => n() }, { grupos: [], cortes: [], desde: "2026-12-01", hasta: "2026-12-31" });
    expect(n()).toBeLessThanOrEqual(3);
    expect(HERR_BUDGET.name).toBe("budget");
    expect(HERR_BUDGET.strict).toBe(true);
    await expect(bud({}, conPresupuesto(env, 1))).rejects.toBeInstanceOf(SinMargen);
  });
});
