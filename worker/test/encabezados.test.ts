import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/index";
import { calcularHycite, calcularIcebreakers, URL_ICEBREAKERS } from "../src/encabezados";
import { sesionDePrueba } from "./ayudas";

let auth: Record<string, string>;
const pedir = (ruta: string, init?: RequestInit) => Promise.resolve(app.request(`https://worker.prueba${ruta}`, init ?? {}, env));
const enc = async (tipo: string) => (await (await pedir(`/reporte/encabezado/${tipo}`, { headers: auth })).json()) as any;

const budget = (corte: string, fecha: string, sub: string, banda: string | null, meta: number | null, archivado: number | null, compras: number | null) =>
  env.DB.prepare("INSERT INTO hist_budget (corte, fecha, sub, banda, meta, archivado, compras) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(corte, fecha, sub, banda, meta, archivado, compras);

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM hist_budget").run();
  await env.ARCHIVOS.delete("historico/crecimiento.json");
  auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
});
afterEach(() => vi.restoreAllMocks());

describe("GET /reporte/encabezado/:tipo", () => {
  it("pide sesión y solo conoce budget, icebreakers y hycite", async () => {
    expect((await pedir("/reporte/encabezado/budget")).status).toBe(401);
    expect((await pedir("/reporte/encabezado/compras", { headers: auth })).status).toBe(404);
  });

  it("budget: el último corte, compromiso contra archivado por subterritorio, sin las filas TOTAL", async () => {
    await env.DB.batch([
      budget("D12", "2026-12-12", "FORZA", "BLUE", 100, 99, 99),
      budget("D13", "2026-12-13", "CHASEP DIRECTO", "TOTAL", 1000, 120, 300),
      budget("D13", "2026-12-13", "CHASEP GLOBAL", "TOTAL", 2000, null, 500),
      budget("D13", "2026-12-13", "MEJAB GLOBAL", null, 300, null, 90),
      budget("D13", "2026-12-13", "forza", "BLUE", 400, 60, 100),
      budget("D13", "2026-12-13", "DAMARO", "ROYAL", 300, 90, 120),
      budget("D13", "2026-12-13", "MEJAB", "BLUE", 600, null, 120),
      budget("D13", "2026-12-13", "SIN META", "BLUE", 0, 5, 5),
    ]);
    const { datos } = await enc("budget");
    expect(datos.corte).toBe("D13");
    expect(datos.fecha).toBe("2026-12-13");
    expect(datos.total).toEqual({ sub: "CHASEP DIRECTO", meta: 1000, archivado: 120, compras: 300, pct: 12 });
    expect(datos.subs.map((s: any) => [s.sub, s.pct])).toEqual([["DAMARO", 30], ["FORZA", 15], ["MEJAB", null]]);
    expect(datos.subs[2]).toEqual({ sub: "MEJAB", meta: 600, archivado: null, compras: 120, pct: null });
  });

  it("budget sin datos: datos null", async () => {
    expect(await enc("budget")).toEqual({ tipo: "budget", datos: null });
  });

  it("icebreakers: lee el data.json del dashboard; si falla, datos null", async () => {
    const llamadas: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (entrada) => {
      llamadas.push(String(entrada instanceof Request ? entrada.url : entrada));
      return new Response(JSON.stringify(ICE));
    });
    const { datos } = await enc("icebreakers");
    expect(llamadas).toEqual([URL_ICEBREAKERS]);
    expect(datos.total.mes).toEqual({ actual: 4, anterior: 6, pct: -33.3 });
    vi.restoreAllMocks();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("no", { status: 500 }));
    expect((await enc("icebreakers")).datos).toBeNull();
  });

  it("hycite: lee crecimiento.json de R2", async () => {
    await env.ARCHIVOS.put("historico/crecimiento.json", JSON.stringify(CREC));
    const { datos } = await enc("hycite");
    expect(datos.territorios.map((t: any) => [t.id, t.lugar])).toEqual([["2", 1], ["13588", 2], ["29365", 3], ["10358", 4], ["OTROS", null]]);
  });
});

// Meses 2025-01..2026-12; corte en diciembre 2026 (mes abierto): el mes se compara con prev_same.
const m24 = (vals: Record<string, number>) => {
  const meses = Array.from({ length: 24 }, (_, i) => `${2025 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`);
  return meses.map((k) => vals[k] ?? 0);
};
const MESES = Array.from({ length: 24 }, (_, i) => `${2025 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`);
const ICE = {
  corte: "2026-12-06", mes_actual: "2026-12", mes_cerrado: false, meses: MESES,
  prev_same: { a1: 5, b1: 1 },
  dist: [
    { id: "a1", sub: "FORZA", m: m24({ "2026-12": 3, "2026-11": 10, "2025-11": 8, "2025-12": 40 }) },
    { id: "a2", sub: "forza ", m: m24({ "2026-01": 2, "2025-01": 1 }) },
    { id: "b1", sub: "", m: m24({ "2026-12": 1, "2025-12": 9 }) },
    { id: "c1", sub: "VACIO", m: m24({}) },
  ],
};

describe("calcularIcebreakers", () => {
  it("mes contra prev_same (mes abierto) y año ene–mes contra el mismo periodo, por subterritorio", () => {
    const r = calcularIcebreakers(ICE)!;
    expect(r.corte).toBe("2026-12-06");
    expect(r.cerrado).toBe(false);
    // FORZA: mes 3 vs prev_same 5; año 3+10+2=15 vs 5+8+1=14
    expect(r.subs[0]).toEqual({ sub: "FORZA", mes: { actual: 3, anterior: 5, pct: -40 }, anio: { actual: 15, anterior: 14, pct: 7.1 } });
    // Sin subterritorio va al final como SIN CLASIFICAR; uno sin nada no sale.
    expect(r.subs.map((s) => s.sub)).toEqual(["FORZA", "SIN CLASIFICAR"]);
    expect(r.total.anio).toEqual({ actual: 16, anterior: 15, pct: 6.7 });
  });

  it("mes cerrado: compara con el mismo mes del año anterior", () => {
    const r = calcularIcebreakers({ ...ICE, mes_cerrado: true })!;
    expect(r.subs[0].mes).toEqual({ actual: 3, anterior: 40, pct: -92.5 });
  });

  it("datos raros: null", () => {
    expect(calcularIcebreakers(null)).toBeNull();
    expect(calcularIcebreakers({ ...ICE, mes_actual: "2030-01" })).toBeNull();
    expect(calcularIcebreakers({ ...ICE, dist: "x" })).toBeNull();
  });
});

const doce = (vals: number[]) => Array.from({ length: 12 }, (_, i) => vals[i] ?? 0);
const CREC = {
  current: 2026,
  years: { "2026": { cur: 1, cutDate: "2026-03-01", T: [
    { id: "OTROS", n: "Otros (sin director asignado en el reporte)", a: doce([500, 500]), b: doce([900, 900]) },
    { id: "10358", n: "CORPORATIVO EN CRECIMIENTO", a: doce([1, 1]), b: doce([1, 1]) },
    { id: "13588", n: "  CHASEP   DIRECTOR ", a: doce([100, 100]), b: doce([110, 130]) },
    { id: "29365", n: "MEJAB", a: doce([50, 50]), b: doce([40, 60]) },
    { id: "2", n: "OTRO", a: doce([0, 0]), b: doce([300, 10]) },
  ] } },
};

describe("calcularHycite", () => {
  it("total de México con todos (Otros incluido) y lugar por el año, sin Otros; el corporativo es un director y sí lleva lugar", () => {
    const r = calcularHycite(CREC)!;
    expect(r.fecha).toBe("2026-03-01");
    expect(r.mes).toBe(1);
    expect(r.total.mes).toEqual({ actual: 1101, anterior: 651, pct: 69.1 });
    expect(r.total.anio).toEqual({ actual: 2452, anterior: 1302, pct: 88.3 });
    expect(r.territorios[1]).toEqual({ id: "13588", nombre: "CHASEP DIRECTOR", lugar: 2, mes: { actual: 130, anterior: 100, pct: 30 }, anio: { actual: 240, anterior: 200, pct: 20 } });
    // Año anterior en 0: pct null.
    expect(r.territorios[0].anio.pct).toBeNull();
    expect(r.territorios[3]).toMatchObject({ id: "10358", lugar: 4 });
    expect(r.territorios[4]).toMatchObject({ id: "OTROS", lugar: null });
  });

  it("datos raros: null", () => {
    expect(calcularHycite({ current: 2026, years: { "2026": { cur: 12, T: [] } } })).toBeNull();
    expect(calcularHycite({})).toBeNull();
  });
});
