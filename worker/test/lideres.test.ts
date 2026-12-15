import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/index";
import { esperadoAl, estadoDe, nombreVisible } from "../src/lideres";
import { sesionDePrueba } from "./ayudas";

let auth: Record<string, string>;
const pedir = (ruta: string, init?: RequestInit) => Promise.resolve(app.request(`https://worker.prueba${ruta}`, init ?? {}, env));
const lideres = async () => (await (await pedir("/lideres", { headers: auth })).json()) as any;
const budget = (corte: string, fecha: string, sub: string, compras: number, meta: number, archivado: number | null = null, banda = "BLUE") =>
  env.DB.prepare("INSERT INTO hist_budget (corte, fecha, sub, banda, compras, meta, archivado) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(corte, fecha, sub, banda, compras, meta, archivado);
const hyc = (mes: string, dist: string, m: number, p: number, pm: number, pp: number) =>
  env.DB.prepare("INSERT INTO hist_hycite (mes, dist, m, p, pm, pp) VALUES (?, ?, ?, ?, ?, ?)").bind(mes, dist, m, p, pm, pp);

beforeEach(async () => {
  await env.DB.batch(["hist_hycite", "hist_mes", "hist_sub", "hist_dist", "hist_budget"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  await env.DB.prepare("DELETE FROM config WHERE clave = 'lideres_nombres'").run();
  auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
});

describe("cálculos", () => {
  it("esperado: el % del mes al día del corte", () => {
    expect(esperadoAl("2026-12-13")).toBe(41.9);
    expect(esperadoAl("2026-02-14")).toBe(50);
    expect(esperadoAl("raro")).toBeNull();
  });
  it("estado: ritmo, cerca (80 % de lo esperado) o atrasado", () => {
    expect(estadoDe(45, 41.9)).toBe("ritmo");
    expect(estadoDe(41.9, 41.9)).toBe("ritmo");
    expect(estadoDe(35, 41.9)).toBe("cerca");
    expect(estadoDe(32, 41.9)).toBe("atrasado");
    expect(estadoDe(null, 41.9)).toBeNull();
  });
  it("nombre visible: el del portal, en tipo título", () => {
    expect(nombreVisible("AVANTRA")).toBe("HL Avantra");
    expect(nombreVisible("JOHN PHILIP")).toBe("JonPhilip");
    expect(nombreVisible("MEJAB")).toBe("MEJAB");
    expect(nombreVisible("HLC")).toBe("HLC");
    expect(nombreVisible("SUB UNO")).toBe("Sub Uno");
  });
});

describe("GET /lideres", () => {
  it("pide sesión", async () => {
    expect((await pedir("/lideres")).status).toBe(401);
  });

  it("sin corte: filas vacías", async () => {
    expect(await lideres()).toEqual({ corte: null, fecha: null, esperado: null, filas: [] });
  });

  it("último corte, sin filas TOTAL, del más avanzado al más atrasado, con su portal del año", async () => {
    await env.DB.batch([
      budget("X09", "2026-12-09", "SUB UNO", 90, 100),
      budget("D13", "2026-12-13", "SUB UNO", 20, 100, 5),
      budget("D13", "2026-12-13", "AVANTRA", 60, 100),
      budget("D13", "2026-12-13", "CHASEP DIRECTO", 80, 200, null, "TOTAL"),
      budget("D13", "2026-12-13", "MEJAB GLOBAL", 80, 200, null, "TOTAL"),
      budget("D13", "2026-12-13", "SIN META", 10, 0),
      env.DB.prepare("INSERT INTO hist_sub (sub, red) VALUES ('HL AVANTRA', 'CHASEP'), ('SUB UNO', 'CHASEP')"),
      env.DB.prepare("INSERT INTO hist_dist (dist, nombre, sub) VALUES ('d1', 'Dist 1', 'HL AVANTRA'), ('d2', 'Dist 2', 'SUB UNO')"),
      env.DB.prepare("INSERT INTO hist_mes (mes, al, parcial) VALUES ('202612', '2026-12-13', 1), ('202611', '2026-11-30', 0)"),
      hyc("202612", "d1", 30, 10, 20, 0),
      hyc("202611", "d1", 100, 0, 80, 20),
      hyc("202512", "d1", 999, 0, 0, 0),
    ]);
    const r = await lideres();
    expect(r.corte).toBe("D13");
    expect(r.esperado).toBe(41.9);
    expect(r.filas.map((f: any) => f.sub)).toEqual(["AVANTRA", "SUB UNO"]);
    const [av, uno] = r.filas;
    expect(av).toMatchObject({ nombre: "HL Avantra", pct: 60, estado: "ritmo", falta: 40, archivado: null, lideres: "" });
    expect(av.portal).toEqual({
      mes: "202612",
      mes_cifra: { actual: 40, anterior: 20, pct: 100 },
      anio: { actual: 140, anterior: 120, pct: 16.7 },
    });
    expect(uno).toMatchObject({ pct: 20, estado: "atrasado", archivado: 5, portal: null });
  });

  it("los nombres de los líderes salen de config y se guardan con PUT", async () => {
    await budget("D13", "2026-12-13", "SUB UNO", 50, 100).run();
    const put = await pedir("/lideres/nombres", { method: "PUT", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ nombres: { "sub  uno": "  Persona A ·  Persona B ", OTRO: "" } }) });
    expect(put.status).toBe(200);
    expect(await put.json()).toEqual({ nombres: { "SUB UNO": "Persona A · Persona B" } });
    expect((await lideres()).filas[0].lideres).toBe("Persona A · Persona B");
    const malo = await pedir("/lideres/nombres", { method: "PUT", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ nombres: { X: 3 } }) });
    expect(malo.status).toBe(400);
  });
});
