import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/index";
import { sesionDePrueba } from "./ayudas";

let auth: Record<string, string>;
const pedir = (ruta: string, init?: RequestInit) => Promise.resolve(app.request(`https://worker.prueba${ruta}`, init ?? {}, env));
const ventas = async () => (await (await pedir("/inicio/ventas", { headers: auth })).json()) as any;

const budget = (corte: string, fecha: string, sub: string, compras: number, meta: number) =>
  env.DB.prepare("INSERT INTO hist_budget (corte, fecha, sub, compras, meta) VALUES (?, ?, ?, ?, ?)").bind(corte, fecha, sub, compras, meta);
const hyc = (mes: string, dist: string, m: number, p: number, pm: number, pp: number) =>
  env.DB.prepare("INSERT INTO hist_hycite (mes, dist, m, p, pm, pp) VALUES (?, ?, ?, ?, ?, ?)").bind(mes, dist, m, p, pm, pp);

async function sembrarPortal() {
  await env.DB.batch([
    env.DB.prepare("INSERT INTO hist_sub (sub, red) VALUES ('SUB A', 'CHASEP'), ('SUB B', 'MEJAB')"),
    env.DB.prepare("INSERT INTO hist_dist (dist, nombre, sub) VALUES ('d1', 'Dist A', 'SUB A'), ('d2', 'Dist B', 'SUB B')"),
    env.DB.prepare("INSERT INTO hist_mes (mes, al, parcial) VALUES ('202612', '2026-12-07', 1), ('202611', '2026-11-30', 0)"),
    hyc("202612", "d1", 30, 10, 20, 5),
    hyc("202612", "d2", 100, 0, 90, 10),
    hyc("202611", "d1", 200, 0, 150, 0),
    hyc("202611", "d2", 50, 50, 40, 10),
  ]);
}

const mes = (v: number) => Array.from({ length: 12 }, () => v);
const crecimiento = (extra: object = {}) =>
  JSON.stringify({ current: 2026, years: { "2026": { cur: 10, cutDate: "2026-12-01", T: [
    { id: "13588", a: [...mes(100).slice(0, 10), 50, 0], b: [...mes(110).slice(0, 10), 60, 0] },
    { id: "29365", a: [...mes(10).slice(0, 10), 5, 0], b: [...mes(20).slice(0, 10), 8, 0] },
    ...(extra as any).T ?? [],
  ] } } });

beforeEach(async () => {
  await env.DB.batch(["hist_hycite", "hist_mes", "hist_sub", "hist_dist", "hist_budget"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  await env.ARCHIVOS.delete("historico/crecimiento.json");
  auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
});

describe("GET /inicio/ventas", () => {
  it("devuelve los tres bloques con datos sembrados", async () => {
    await env.DB.batch([
      budget("D12", "2026-12-12", "CHASEP DIRECTO", 1, 10),
      budget("D13", "2026-12-13", "CHASEP DIRECTO", 91000, 300000),
      budget("D13", "2026-12-13", " chasep  global ", 150000, 450000),
      budget("D13", "2026-12-13", "OTRO", 5, 5),
      budget("D13", "2026-12-13", "MEJAB GLOBAL", 59000, 150000),
    ]);
    await sembrarPortal();
    await env.ARCHIVOS.put("historico/crecimiento.json", crecimiento());
    const r = await pedir("/inicio/ventas", { headers: auth });
    expect(r.status).toBe(200);
    const v = (await r.json()) as any;
    expect(v.budget).toEqual({
      corte: "D13", fecha: "2026-12-13",
      directo: { compras: 91000, meta: 300000, avance: 30.3 },
      global: { compras: 150000, meta: 450000, avance: 33.3 },
      mejab: { compras: 59000, meta: 150000, avance: 39.3 },
      esperado: 41.9, // día 13 de 31
    });
    // mes 202612: CHASEP = d1 (30+10=40 vs 20+5=25); global suma d2 (100 vs 100)
    expect(v.portal.al).toBe("2026-12-07");
    expect(v.portal.mes).toBe("202612");
    expect(v.portal.mes_cifras).toEqual({
      chasep: { actual: 40, anterior: 25, pct: 60 },
      mejab: { actual: 100, anterior: 100, pct: 0 },
      global: { actual: 140, anterior: 125, pct: 12 },
    });
    // año: dic + nov. chasep 40+200=240 vs 25+150=175; global 140+300=440 vs 125+200=325
    expect(v.portal.anio).toEqual({
      chasep: { actual: 240, anterior: 175, pct: 37.1 },
      mejab: { actual: 200, anterior: 150, pct: 33.3 },
      global: { actual: 440, anterior: 325, pct: 35.4 },
    });
    // hycite: cur=10 (noviembre); mes y año hasta cur
    expect(v.hycite.fecha).toBe("2026-12-01");
    expect(v.hycite.mes).toBe(10);
    expect(v.hycite.anio_num).toBe(2026);
    expect(v.hycite.mes_cifras).toEqual({
      chasep: { actual: 60, anterior: 50, pct: 20 },
      mejab: { actual: 8, anterior: 5, pct: 60 },
      global: { actual: 68, anterior: 55, pct: 23.6 },
    });
    expect(v.hycite.anio).toEqual({
      chasep: { actual: 1160, anterior: 1050, pct: 10.5 },
      mejab: { actual: 208, anterior: 105, pct: 98.1 },
      global: { actual: 1368, anterior: 1155, pct: 18.4 },
    });
  });

  it("bloques sin datos salen null", async () => {
    const v = await ventas();
    expect(v).toEqual({ budget: null, portal: null, hycite: null });
    await env.DB.prepare("INSERT INTO hist_budget (corte, fecha, sub, compras, meta) VALUES ('D1','2026-12-01','CHASEP DIRECTO',1,2)").run();
    expect((await ventas()).budget).toBeNull(); // falta GLOBAL
    await env.ARCHIVOS.put("historico/crecimiento.json", JSON.stringify({ current: 2026, years: {} }));
    expect((await ventas()).hycite).toBeNull();
    await env.ARCHIVOS.put("historico/crecimiento.json", JSON.stringify({ current: 2026, years: { "2026": { cur: 12, T: [{ id: "13588", a: [], b: [] }] } } }));
    expect((await ventas()).hycite).toBeNull();
  });

  it("anterior 0 da pct null", async () => {
    await env.DB.batch([budget("D1", "2026-12-01", "CHASEP DIRECTO", 5, 0), budget("D1", "2026-12-01", "CHASEP GLOBAL", 5, 0)]);
    await env.DB.batch([
      env.DB.prepare("INSERT INTO hist_sub (sub, red) VALUES ('SUB A', 'CHASEP')"),
      env.DB.prepare("INSERT INTO hist_dist (dist, sub) VALUES ('d1', 'SUB A')"),
      env.DB.prepare("INSERT INTO hist_mes (mes, al, parcial) VALUES ('202612', '2026-12-07', 1)"),
      hyc("202612", "d1", 10, 0, 0, 0),
    ]);
    const v = await ventas();
    expect(v.budget.directo.avance).toBeNull();
    expect(v.portal.mes_cifras.chasep).toEqual({ actual: 10, anterior: 0, pct: null });
    expect(v.portal.anio.global.pct).toBeNull();
  });

  it("crecimiento roto da hycite null y los demás bien", async () => {
    await env.DB.batch([budget("D1", "2026-12-01", "CHASEP DIRECTO", 5, 10), budget("D1", "2026-12-01", "CHASEP GLOBAL", 5, 10)]);
    await sembrarPortal();
    await env.ARCHIVOS.put("historico/crecimiento.json", "{no es json");
    const r = await pedir("/inicio/ventas", { headers: auth });
    expect(r.status).toBe(200);
    const v = (await r.json()) as any;
    expect(v.hycite).toBeNull();
    expect(v.budget).not.toBeNull();
    expect(v.portal).not.toBeNull();
  });

  it("sin el 29365 el mejab va en cero y el global es solo CHASEP", async () => {
    await env.ARCHIVOS.put("historico/crecimiento.json", JSON.stringify({ current: 2026, years: { "2026": { cur: 1, cutDate: "2026-02-01", T: [{ id: "13588", a: [10, 20], b: [15, 30] }] } } }));
    const h = (await ventas()).hycite;
    expect(h.mes_cifras.mejab).toEqual({ actual: 0, anterior: 0, pct: null });
    expect(h.mes_cifras.global).toEqual({ actual: 30, anterior: 20, pct: 50 });
    expect(h.anio.global).toEqual({ actual: 45, anterior: 30, pct: 50 });
  });

  it("sin sesión 401", async () => {
    expect((await pedir("/inicio/ventas")).status).toBe(401);
  });
});

describe("GET /inicio/ventas · HyCite de todo México", () => {
  it("trae el total de México y los destacados: los tres primeros más CHASEP y MEJAB, marcados", async () => {
    const T = ["a", "b", "c", "d"].map((id, i) => ({ id, n: `T${id}`, a: mes(1), b: mes(1000 - i * 10) }));
    await env.ARCHIVOS.put("historico/crecimiento.json", crecimiento({ T }));
    const h = (await ventas()).hycite;
    expect(h.total.mes.actual).toBe(60 + 8 + 1000 + 990 + 980 + 970);
    expect(h.destacados.map((x: any) => [x.id, x.lugar, x.propio])).toEqual([
      ["a", 1, false], ["b", 2, false], ["c", 3, false], ["13588", 5, true], ["29365", 6, true],
    ]);
  });
});
