import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { consultarFinanciamiento, HERR_FINANCIAMIENTO, type EntradaFinanciamiento } from "../src/consultas/financiamiento";
import { consultarOficina, HERR_OFICINA, type EntradaOficina } from "../src/consultas/oficina";
import { conPresupuesto, SinMargen } from "../src/consultas/tabla";
import { contarConsultas } from "./ayudas";
import { limpiarOficina, nuevaSucursal } from "./oficina-ayudas";

// Datos inventados: ALFA (distribuidores 1 y 2) y BETA (3) en CHASEP; GAMMA (4) en MEJAB.
async function sembrarFin() {
  await env.DB.batch(["fin_territorio", "fin_dist", "fin_riesgo", "hist_dist"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  const lotes = [
    env.DB.prepare("INSERT INTO hist_dist (dist, nombre, sub, compania) VALUES ('1','Ana Uno','ALFA',NULL),('2','Beto Dos','ALFA',NULL),('3','Cris Tres','BETA',NULL),('4','Dani Cuatro','GAMMA',NULL)"),
  ];
  for (let m = 1; m <= 8; m++) {
    const per = `2026-${String(m).padStart(2, "0")}`;
    lotes.push(
      env.DB.prepare("INSERT INTO fin_territorio (red, periodo, financiamiento, reserva, mor030, mor31, ord_fin, ord_tot, fuente, dist_dudoso) VALUES ('mejab', ?, ?, 20.5, 3.2, 1.1, ?, 100, 'excel', ?)")
        .bind(per, 30 + m, 30 + m, m === 3 ? 1 : 0),
      env.DB.prepare("INSERT INTO fin_territorio (red, periodo, financiamiento, reserva, mor030, mor31, ord_fin, ord_tot, fuente) VALUES ('chasep', ?, 40, 18, 4, 2, 80, 200, 'excel')").bind(per),
    );
  }
  lotes.push(
    env.DB.prepare("INSERT INTO fin_dist (red, periodo, dist, ord_fin, ord_tot) VALUES ('chasep','2026-08','1',3,4),('chasep','2026-08','2',1,4),('chasep','2026-08','3',2,5),('mejab','2026-08','4',5,10),('mejab','2026-03','4',9,10)"),
    env.DB.prepare("INSERT INTO fin_riesgo (fecha, dist, rank, en_riesgo, calculado, cxc, reserva_pct, cb6) VALUES ('2026-07-01','1','3',1,0,1000,10,0),('2026-08-01','1','5',1,0,12345,12.5,0),('2026-08-01','2','9',0,0,500,40,0),('2026-08-01','3','7',1,1,2500,8,0)"),
  );
  await env.DB.batch(lotes);
}
const pf = () => conPresupuesto(env);
const baseF: EntradaFinanciamiento = { red: "mejab", periodos: [], por: "red", riesgo: false };
const fin = (e: Partial<EntradaFinanciamiento>, pr = pf()) => consultarFinanciamiento(pr, { ...baseF, ...e });

describe("financiamiento", () => {
  beforeEach(sembrarFin);

  it("herramienta estricta con todas las propiedades requeridas", () => {
    expect(HERR_FINANCIAMIENTO.name).toBe("financiamiento");
    expect(HERR_FINANCIAMIENTO.strict).toBe(true);
    expect(HERR_FINANCIAMIENTO.input_schema.required).toEqual(Object.keys(HERR_FINANCIAMIENTO.input_schema.properties));
  });

  it("MEJAB, últimos 6 meses, con sus columnas", async () => {
    const t = await fin({});
    expect(t.columnas).toEqual(["Periodo", "Financiamiento %", "Dif. vs anterior", "Reserva", "Mora 0–30", "Mora 31+", "Órdenes financiadas", "Órdenes totales"]);
    expect(t.filas.map((f) => f.grupo)).toEqual(["mar 2026", "abr 2026", "may 2026", "jun 2026", "jul 2026", "ago 2026"]);
    expect(t.filas.at(-1)!.celdas).toEqual(["38.0%", "+1.0 pts", "20.5%", "3.2%", "1.1%", "38", "100"]);
    expect(t.filas[0].celdas[1]).toBe("—");
    expect(t.fuente).toBe("Parámetros financieros");
    expect(t.ruta).toBe("#/financiero");
    expect(t.corte).toBe("2026-08");
    expect(t.id).toBe("");
  });

  it("un periodo fuera de lo cargado dice desde cuándo hay datos", async () => {
    const t = await fin({ periodos: ["202501"] });
    expect(t.filas).toEqual([]);
    expect(t.faltan.join(" ")).toContain("Hay datos de ene 2026 a ago 2026");
  });

  it("ambas redes: una fila por red y mes", async () => {
    const t = await fin({ red: "ambas", periodos: ["202608"] });
    expect(t.filas.map((f) => f.grupo)).toEqual(["CHASEP", "MEJAB"]);
    expect(t.columnas).not.toContain("Dif. vs anterior");
  });

  it("varios periodos: Dif. vs anterior en puntos, por red y por subterritorio", async () => {
    const t = await fin({ red: "ambas", periodos: ["202607", "202608"] });
    expect(t.filas.map((f) => f.grupo)).toEqual(["CHASEP · jul 2026", "MEJAB · jul 2026", "CHASEP · ago 2026", "MEJAB · ago 2026"]);
    expect(t.filas.map((f) => f.celdas[1])).toEqual(["—", "—", "0.0 pts", "+1.0 pts"]);
    await env.DB.prepare("INSERT INTO fin_dist (red, periodo, dist, ord_fin, ord_tot) VALUES ('chasep','2026-07','1',1,4),('chasep','2026-07','2',1,4)").run();
    const s = await fin({ red: "chasep", por: "subterritorio", periodos: ["202607", "202608"] });
    expect(s.columnas.slice(0, 3)).toEqual(["Subterritorio · periodo", "Financiamiento %", "Dif. vs anterior"]);
    const alfa = s.filas.filter((f) => f.grupo.startsWith("ALFA"));
    expect(alfa.map((f) => [f.grupo, f.celdas[0], f.celdas[1]])).toEqual([["ALFA · jul 2026", "25.0%", "—"], ["ALFA · ago 2026", "50.0%", "+25.0 pts"]]);
    expect(s.filas.find((f) => f.grupo === "BETA · ago 2026")!.celdas[1]).toBe("—");
  });

  it("por subterritorio suma financiadas y totales de los distribuidores", async () => {
    const t = await fin({ red: "chasep", por: "subterritorio", periodos: ["202608"] });
    expect(t.columnas[0]).toBe("Subterritorio");
    const alfa = t.filas.find((f) => f.grupo === "ALFA")!;
    expect(alfa.celdas).toEqual(["50.0%", "—", "—", "—", "4", "8"]);
    expect(t.filas.find((f) => f.grupo === "BETA")!.celdas[0]).toBe("40.0%");
    expect(t.filas.some((f) => f.grupo === "GAMMA")).toBe(false);
    // Renglón Total: Σ financiadas ÷ Σ totales de los subterritorios de la tabla.
    const subs = t.filas.filter((f) => f.grupo !== "Total");
    const tot = t.filas.at(-1)!;
    expect(tot.grupo).toBe("Total");
    const suma = (k: number) => subs.reduce((n, f) => n + Number(f.celdas[k]), 0);
    expect(tot.celdas.slice(4)).toEqual([String(suma(4)), String(suma(5))]);
    expect(tot.celdas[0]).toBe(`${((suma(4) / suma(5)) * 100).toFixed(1)}%`);
  });

  it("un mes con dist_dudoso no da detalle por subterritorio y lo dice en la nota", async () => {
    const t = await fin({ por: "subterritorio", periodos: ["202603"] });
    expect(t.filas).toEqual([]);
    expect(t.faltan.join(" ")).toContain("mar 2026");
    const m = await fin({ por: "subterritorio", periodos: ["202603", "202608"] });
    expect(m.filas.length).toBeGreaterThan(0);
    expect(m.nota).toContain("mar 2026");
    expect(m.nota).toContain("dudoso");
  });

  it("riesgo lista solo en_riesgo = 1 de la última fecha, con nombre y subterritorio de la estructura", async () => {
    await env.DB.prepare("INSERT OR REPLACE INTO hist_dist (dist, nombre, sub, compania) VALUES ('1', 'DIST UNO', 'ALFA', NULL)").run();
    const t = await fin({ riesgo: true });
    await env.DB.prepare("DELETE FROM hist_dist WHERE dist = '1' AND nombre = 'DIST UNO'").run();
    expect(t.columnas).toEqual(["Distribuidor", "Nombre", "Subterritorio", "Rank", "CxC", "Reserva %"]);
    expect(t.filas.map((f) => f.grupo)).toEqual(["1", "3"]);
    expect(t.filas[0].celdas).toEqual(["DIST UNO", "ALFA", "5", "$12,345", "12.5%"]);
    expect(t.corte).toBe("2026-08-01");
    expect(t.nota).toContain("calculado");
  });

  it("riesgo sin datos dice que no hay", async () => {
    await env.DB.prepare("DELETE FROM fin_riesgo").run();
    const t = await fin({ riesgo: true });
    expect(t.filas).toEqual([]);
    expect(t.faltan.length).toBe(1);
  });

  it("usa a lo más 3 consultas y respeta el presupuesto", async () => {
    const c = contarConsultas(env.DB);
    await consultarFinanciamiento({ env: { ...env, DB: c.db } as Cloudflare.Env, usadas: () => 0 }, { ...baseF, por: "subterritorio", red: "ambas" });
    expect(c.n()).toBeLessThanOrEqual(3);
    await expect(consultarFinanciamiento(conPresupuesto(env, 0), baseF)).rejects.toBeInstanceOf(SinMargen);
  });
});

// Oficina: dinero en centavos. Boulevares (1) y Zentrika en ensayo se crean aquí.
const Q = (id: string, ens: number, tot: Record<string, number>, cargada = 0, suc = 1) =>
  env.DB.prepare("INSERT INTO oficina_quincenas (sucursal, id, inicio, fin, pago, limite, aviso, estado, ensayo, cargada, totales_json) VALUES (?, ?, '2026-11-01', '2026-11-15', '2026-11-15', '2026-11-12', '2026-11-10', 'aprobada', ?, ?, ?)")
    .bind(suc, id, ens, cargada, JSON.stringify(tot));
const T = (total: number) => ({ sueldos: 100000, fijos: 20000, variables: 5000, caja: 1000, imss: 2000, impuestos: 3000, honorarios: 4000, total });
let norte = 0;
async function sembrarOf() {
  await limpiarOficina();
  await env.DB.batch(["oficina_quincenas", "oficina_gastos", "oficina_conceptos"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  await env.DB.prepare("UPDATE oficina_ajustes SET nombre = 'Norte' WHERE id = 1").run();
  const ens = (await nuevaSucursal("Sur Ensayo")) ;
  await env.DB.prepare("UPDATE oficina_ajustes SET ensayo = 1 WHERE id = ?").bind(ens).run();
  norte = 1;
  await env.DB.batch([
    Q("2026-10-1", 0, T(500000), 1), Q("2026-10-2", 0, T(600000), 1), Q("2026-11-1", 0, T(700000)), Q("2026-11-2", 1, T(999999)),
    Q("2026-11-1", 0, T(888888), 0, ens),
    env.DB.prepare("INSERT INTO oficina_conceptos (id, sucursal, nombre, bloque, alta) VALUES (1,1,'Luz','variable','2026-01-01'),(2,1,'Agua','variable','2026-01-01')"),
    env.DB.prepare("INSERT INTO oficina_gastos (sucursal, quincena_id, concepto_id, monto) VALUES (1,'2026-10-1',1,10000),(1,'2026-10-2',1,20000),(1,'2026-11-1',1,30000),(1,'2026-10-1',2,5000),(1,'2026-11-1',2,5000),(1,'2026-11-2',1,77777)"),
  ]);
}
const baseO: EntradaOficina = { sucursal: "", quincenas: 3, detalle: "totales" };
const of = (e: Partial<EntradaOficina>, pr = pf()) => consultarOficina(pr, { ...baseO, ...e });

describe("oficina", () => {
  beforeEach(sembrarOf);

  it("herramienta estricta", () => {
    expect(HERR_OFICINA.name).toBe("oficina");
    expect(HERR_OFICINA.strict).toBe(true);
    expect(HERR_OFICINA.input_schema.required).toEqual(Object.keys(HERR_OFICINA.input_schema.properties));
  });

  it("totales: una fila por quincena, con las del histórico y sin ensayo (sucursal ni quincena)", async () => {
    const t = await of({});
    expect(t.columnas).toEqual(["Quincena", "Sueldos", "Fijos", "Variables", "Caja chica", "IMSS", "Impuestos", "Honorarios", "Total"]);
    expect(t.filas.map((f) => f.grupo)).toEqual(["2026-11-1", "2026-10-2", "2026-10-1"]);
    expect(t.filas[0].celdas).toEqual(["$1,000", "$200", "$50", "$10", "$20", "$30", "$40", "$7,000"]);
    expect(JSON.stringify(t)).not.toContain("999");
    expect(JSON.stringify(t)).not.toContain("Sur Ensayo");
    expect(t.fuente).toBe("CHASEP Oficina · Norte");
    expect(t.ruta).toBe("#/oficina/1");
  });

  it("solo cuenta quincenas enviadas o aprobadas: una regresada a ajustes o a borrador no es dato firme", async () => {
    const otra = (id: string, estado: string, total: number) =>
      env.DB.prepare("INSERT INTO oficina_quincenas (sucursal, id, inicio, fin, pago, limite, aviso, estado, ensayo, cargada, totales_json) VALUES (1, ?, '2026-12-01', '2026-12-15', '2026-12-15', '2026-12-12', '2026-12-10', ?, 0, 0, ?)")
        .bind(id, estado, JSON.stringify(T(total)));
    await env.DB.batch([otra("2026-12-1", "ajustes", 444400), otra("2026-12-2", "borrador", 333300), otra("2026-09-2", "enviada", 800000)]);
    const t = await of({ quincenas: 4 });
    expect(t.filas.map((f) => f.grupo)).toEqual(["2026-11-1", "2026-10-2", "2026-10-1", "2026-09-2"]);
    expect(JSON.stringify(t)).not.toContain("4,444");
    expect(JSON.stringify(t)).not.toContain("3,333");
  });

  it("respeta el número de quincenas", async () => {
    expect((await of({ quincenas: 1 })).filas.length).toBe(1);
  });

  it("de una sucursal en ensayo nunca sale lo capturado en ensayo; pedida sin histórico, lo dice", async () => {
    const t = await of({ sucursal: "sur ensayo" });
    expect(t.filas).toEqual([]);
    expect(t.faltan[0]).toContain("Sur Ensayo está en ensayo");
    expect(JSON.stringify(t)).not.toContain("8,888");
    // Sin pedirla, ni se menciona.
    expect(JSON.stringify(await of({}))).not.toContain("Sur Ensayo");
  });

  it("de una sucursal en ensayo sí cuentan sus quincenas del histórico, con nota", async () => {
    const sur = (await env.DB.prepare("SELECT id FROM oficina_ajustes WHERE nombre = 'Sur Ensayo'").first<{ id: number }>())!.id;
    await Q("2026-10-2", 0, T(123400), 1, sur).run();
    const t = await of({ sucursal: "Sur Ensayo" });
    expect(t.filas.map((f) => f.grupo)).toEqual(["2026-10-2"]);
    expect(t.filas[0].celdas.at(-1)).toBe("$1,234");
    expect(t.nota).toContain("Sur Ensayo está en ensayo");
    expect(JSON.stringify(t)).not.toContain("8,888");
    const todas = await of({});
    expect(todas.columnas[0]).toBe("Sucursal · quincena");
    expect(todas.filas.map((f) => f.grupo)).toContain("Sur Ensayo · 2026-10-2");
    // Con dos sucursales en la misma quincena, su total; una quincena de una sola no lleva total.
    expect(todas.filas.find((f) => f.grupo === "Total · 2026-10-2")!.celdas.at(-1)).toBe("$7,234");
    expect(todas.filas.some((f) => f.grupo === "Total · 2026-11-1")).toBe(false);
  });

  it("encuentra la sucursal dictada con otra ortografía", async () => {
    await env.DB.prepare("UPDATE oficina_ajustes SET nombre = 'Boulevares' WHERE id = 1").run();
    expect((await of({ sucursal: "Bulevares" })).filas.length).toBe(3);
  });

  it("sucursal inexistente → faltan con las que hay", async () => {
    const t = await of({ sucursal: "Oeste" });
    expect(t.filas).toEqual([]);
    expect(t.faltan.join(" ")).toContain("No encontré la sucursal Oeste");
    expect(t.faltan.join(" ")).toContain("Norte");
  });

  it("encuentra la sucursal con otro uso de mayúsculas", async () => {
    expect((await of({ sucursal: " NORTE " })).filas.length).toBe(3);
  });

  it("gastos: la última quincena contra el promedio de las anteriores, con Dif. y %", async () => {
    const t = await of({ detalle: "gastos" });
    expect(t.columnas).toEqual(["Concepto", "2026-11-1", "Promedio anteriores", "Dif.", "%"]);
    const luz = t.filas.find((f) => f.grupo === "Luz")!;
    expect(luz.celdas).toEqual(["$300", "$150", "$150", "+100.0%"]);
    const agua = t.filas.find((f) => f.grupo === "Agua")!;
    expect(agua.celdas).toEqual(["$50", "$50", "$0", "0.0%"]);
    expect(JSON.stringify(t)).not.toContain("777");
  });

  it("gastos con quincenas 1 igual compara contra las anteriores", async () => {
    const t = await of({ detalle: "gastos", quincenas: 1 });
    expect(t.faltan).toEqual([]);
    expect(t.filas.find((f) => f.grupo === "Luz")!.celdas).toEqual(["$300", "$150", "$150", "+100.0%"]);
  });

  it("gastos de una sucursal con una sola quincena dice que falta para comparar", async () => {
    const sur = (await env.DB.prepare("SELECT id FROM oficina_ajustes WHERE nombre = 'Sur Ensayo'").first<{ id: number }>())!.id;
    await Q("2026-10-2", 0, T(123400), 1, sur).run();
    const t = await of({ sucursal: "Sur Ensayo", detalle: "gastos", quincenas: 1 });
    expect(t.faltan.join(" ")).toContain("solo tiene una quincena");
  });

  it("usa a lo más 3 consultas y respeta el presupuesto", async () => {
    const c = contarConsultas(env.DB);
    await consultarOficina({ env: { ...env, DB: c.db } as Cloudflare.Env, usadas: () => 0 }, { ...baseO, detalle: "gastos" });
    expect(c.n()).toBeLessThanOrEqual(3);
    await expect(consultarOficina(conPresupuesto(env, 0), baseO)).rejects.toBeInstanceOf(SinMargen);
  });
});
