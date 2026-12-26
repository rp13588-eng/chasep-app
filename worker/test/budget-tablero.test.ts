// Dashboard del Budget (26-dic-2026): cortes de hist_budget y distribuidores del Sheet. Datos inventados.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/index";
import { distribuidores, distribuidoresDeHoja, leerSheet, num, nivel } from "../src/budget-tablero";
import { sesionDePrueba } from "./ayudas";

let auth: Record<string, string>;
const pedir = (ruta: string, init?: RequestInit) => Promise.resolve(app.request(`https://worker.prueba${ruta}`, init ?? {}, env));
const fila = (corte: string, fecha: string, sub: string, compras: number | null, meta: number, archivado: number | null = null) =>
  env.DB.prepare("INSERT INTO hist_budget (corte, fecha, sub, compras, meta, archivado) VALUES (?, ?, ?, ?, ?, ?)").bind(corte, fecha, sub, compras, meta, archivado);
const ponerConfig = (clave: string, valor: string) =>
  env.DB.prepare("INSERT INTO config (clave, valor, actualizado) VALUES (?, ?, ?) ON CONFLICT (clave) DO UPDATE SET valor = excluded.valor").bind(clave, valor, "2026-12-26T00:00:00Z").run();

// Una pestaña como la del Sheet: encabezados arriba, la fila DIST y distribuidores; FORZA trae subtotales de compañía.
const CAB = [
  ["BUDGET"],
  ["ALFA", "", "RELACIÓN VOLUMEN A COMPRAS", "VOLUMEN", "", "TOTAL", "COMPRAS", "", "TOTAL", "PREM", "%", "COMPROMISO INICIO", "", "COMPROMISO CIERRE"],
  ["", "DIST", "", "FLUJO", "ARCHIVADO", "", "FLUJO", "ARCHIVADO", "", "", "", "VOLUMEN", "COMPRAS", "VOLUMEN", "COMPRAS"],
];
const dist = (n: unknown, d: string, flujo: unknown, archivado: unknown, meta: unknown) => [n, d, "", 0, 0, 0, flujo, archivado, 0, 0, "", 0, meta];
const HOJA = [
  ...CAB,
  dist(1, "11111 Ana Prueba Uno", 0, 1200, 8000),
  dist("DJ", "22222 Beto  Prueba Dos", "$782.00", "$0.00", "$2,000"),
  dist(3, "Sin Numero", 100, 50, 0),
  ["COMPANY", "", "", 0, 0, 0, 782, 1200],
  dist("", "33333 Caro Prueba Tres", 500, 500, 4000),
  dist("", "SUBTOTAL REPETIDO", 9999, 9999, 9999),
  ["", "", ""],
  ["OTRA COMPANIA", "", ""],
];

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM hist_budget").run();
  await env.DB.prepare("DELETE FROM config WHERE clave IN ('budget_archivo', 'budget_dist')").run();
  auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
});

describe("distribuidoresDeHoja", () => {
  it("lee meta (primer COMPRAS) y compras (flujo + archivado de compras), nivel, compañía y salta lo excluido", () => {
    const filas = distribuidoresDeHoja(HOJA, "VENTURES").filter((f) => f.nombre !== "SUBTOTAL REPETIDO");
    expect(filas.map((f) => [f.id, f.nombre, f.nivel, f.compania, f.meta, f.compras, f.pct])).toEqual([
      ["11111", "Ana Prueba Uno", "N1", "COMPANY", 8000, 1200, 15],
      ["22222", "Beto Prueba Dos", "DJ", "COMPANY", 2000, 782, 39.1],
      [null, "Sin Numero", "N3", "COMPANY", 0, 150, null],
      ["33333", "Caro Prueba Tres", "", "OTRA COMPANIA", 4000, 1000, 25],
    ]);
  });

  it("no cuenta los subtotales configurados (HLV PEDREGAL y HLV SANTA FE en VENTURES)", () => {
    const hoja = [...CAB, dist("", "HLV PEDREGAL", 1, 1, 1), dist("", "HLV  Santa Fe", 1, 1, 1), dist(1, "44444 Uno", 10, 0, 100)];
    expect(distribuidoresDeHoja(hoja, "VENTURES").map((f) => f.nombre)).toEqual(["Uno"]);
    expect(distribuidoresDeHoja(hoja, "ALFA").length).toBe(3);
  });

  it("sin la fila DIST o sin sus columnas, no inventa nada", () => {
    expect(distribuidoresDeHoja([["hola"], ["x", "y"]], "ALFA")).toEqual([]);
    expect(distribuidoresDeHoja([["", "DIST", "FLUJO", "ARCHIVADO", "COMPRAS"]], "ALFA")).toEqual([]);
  });

  it("num y nivel siguen las reglas del corte", () => {
    expect([num(5), num("$1,226.50"), num(""), num(null), num("abc")]).toEqual([5, 1226.5, 0, 0, 0]);
    expect([nivel(1), nivel("2"), nivel("DJ"), nivel(4), nivel("COMPANY"), nivel("")]).toEqual(["N1", "N2", "DJ", "4", "", ""]);
  });
});

describe("leerSheet y distribuidores", () => {
  const google = (llamadas: string[], hojas: Record<string, unknown[][]>) => async (_e: Cloudflare.Env, url: string) => {
    llamadas.push(url);
    if (url.includes("fields=sheets.properties.title")) {
      return Response.json({ sheets: Object.keys(hojas).map((title) => ({ properties: { title } })) });
    }
    const rangos = new URL(url).searchParams.getAll("ranges").map((r) => /^'(.+)'!/.exec(r)?.[1] ?? "");
    return Response.json({ valueRanges: rangos.map((t) => ({ values: hojas[t] ?? [] })) });
  };

  it("lee solo las pestañas que existen, con números sin formato", async () => {
    const llamadas: string[] = [];
    const filas = await leerSheet(env, "archivo-x", google(llamadas, { ARLISSA: HOJA, IMPACT: HOJA, OTRA: HOJA }));
    expect(new Set(filas.map((f) => f.sub))).toEqual(new Set(["ARLISSA", "H IMPACT"]));
    expect(llamadas[1]).toContain("valueRenderOption=UNFORMATTED_VALUE");
  });

  it("guarda 10 minutos; sin archivo dice sin_archivo y con error se queda lo último bueno", async () => {
    const ahora = new Date("2026-12-26T12:00:00Z");
    expect((await distribuidores(env, ahora, google([], {}))).error).toBe("sin_archivo");
    await env.DB.prepare("DELETE FROM config WHERE clave = 'budget_dist'").run();
    await ponerConfig("budget_archivo", "archivo-x");
    const llamadas: string[] = [];
    const bien = await distribuidores(env, ahora, google(llamadas, { ARLISSA: HOJA }));
    expect(bien.error).toBeNull();
    expect(bien.filas.length).toBe(5);
    expect(llamadas.length).toBe(2);
    await distribuidores(env, new Date("2026-12-26T12:09:00Z"), google(llamadas, { ARLISSA: HOJA }));
    expect(llamadas.length).toBe(2); // guardado
    const falla = await distribuidores(env, new Date("2026-12-26T12:11:00Z"), async () => new Response("", { status: 500 }));
    expect(falla.error).toBe("google_500");
    expect(falla.filas.length).toBe(5);
    expect(falla.leido).toBe("2026-12-26T12:00:00.000Z");
  });
});

describe("GET /budget/tablero", () => {
  it("pide sesión", async () => {
    expect((await pedir("/budget/tablero")).status).toBe(401);
  });

  it("da los cortes del más viejo al más nuevo, con grupo, % y lo esperado, y los distribuidores guardados", async () => {
    await env.DB.batch([
      fila("X16", "2026-12-16", "CHASEP GLOBAL", 150000, 300000),
      fila("X16", "2026-12-16", "ALFA", 52000, 50000, 30000),
      fila("X16", "2026-12-16", "MEJAB", 10000, 0),
      fila("D13", "2026-12-13", "ALFA", 30000, 50000),
    ]);
    await ponerConfig("budget_dist", JSON.stringify({ leido: new Date().toISOString(), intento: new Date().toISOString(), error: null, filas: [{ sub: "ALFA", nombre: "Uno" }] }));
    const r = (await (await pedir("/budget/tablero", { headers: auth })).json()) as any;
    expect(r.cortes.map((c: any) => c.corte)).toEqual(["D13", "X16"]);
    expect(r.cortes[1].esperado).toBe(51.6);
    const porSub = Object.fromEntries(r.cortes[1].filas.map((f: any) => [f.sub, f]));
    expect(porSub["CHASEP GLOBAL"]).toMatchObject({ grupo: "total", pct: 50 });
    expect(porSub.ALFA).toMatchObject({ grupo: "chasep", nombre: "Alfa", pct: 104, archivado: 30000 });
    expect(porSub.MEJAB).toMatchObject({ grupo: "mejab", pct: null });
    expect(typeof r.hoy_esperado).toBe("number");
    expect(r.distribuidores.filas).toEqual([{ sub: "ALFA", nombre: "Uno" }]);
  });
});
