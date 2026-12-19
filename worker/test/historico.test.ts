import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { reiniciarClaudeSimulado } from "../src/claude-simulado";
import { indiceHistorico, numero, porcentajeSheet } from "../src/historico";
import { app } from "../src/index";
import { conToken } from "./ayudas";

const E = { ...env, CLAUDE_SIMULADO: "1" } as Cloudflare.Env;
const subir = (cuerpo: unknown, headers: Record<string, string> = conToken({ "Content-Type": "application/json" })) =>
  Promise.resolve(app.request("https://worker.prueba/ingest/historico", { method: "PUT", headers, body: JSON.stringify(cuerpo) }, E));

// Estructura de prueba: ALFA y BETA en CHASEP, GAMA en MEJAB. Compañía "Los Robles" en ALFA.
const HYCITE = {
  fuente: "hycite",
  fecha_corte: "2026-12-07",
  subs: [{ sub: "ALFA", red: "CHASEP", lider: "Ana" }, { sub: "BETA", red: "CHASEP" }, { sub: "Gama", red: "MEJAB" }],
  companias: [{ id: "100", nombre: "Los Robles", sub: "ALFA", lider: "Ana" }],
  dists: [
    { dist: "100", nombre: "Ana Uno", sub: "ALFA", compania: "100" },
    { dist: "101", nombre: "Beto Dos", sub: "ALFA", compania: "100" },
    { dist: "200", nombre: "Ceci Tres", sub: "BETA" },
    { dist: "300", nombre: "Dani Cuatro", sub: "GAMA" },
  ],
  meses: [
    // [dist, M, P, X, pM, pP, pX]
    { mes: "202610", al: "2026-10-31", compras: [["100", 1000, 0, 5, 800, 0, 0], ["200", 500, 0, 0, 500, 0, 0], ["300", 300, 0, 0, 0, 0, 0]], ventas: [["100", 2000, 1000]] },
    { mes: "202611", al: "2026-11-30", compras: [["100", 1100, 100, 0, 1000, 0, 0], ["101", 400, 0, 0, 0, 0, 0], ["200", 450, 0, 0, 500, 0, 0], ["300", 600, 0, 0, 300, 0, 0]], ventas: [] },
    { mes: "202612", al: "2026-12-07", parcial: true, compras: [["100", 200, 0, 0, 100, 0, 0]], ventas: [] },
  ],
};

// Como el Sheet: [corte, fecha, mes, tri, sub, banda, lider, meta, archivado, avance, compras, pronóstico, delta, volumen, conversión, semáforo]
const fila = (corte: string, fecha: string, sub: string, compras: string, avance: string, pron: string) =>
  [corte, fecha, fecha.slice(0, 7), "2026-Q4", sub, "A", "Líder", "$10,000", "", avance, compras, pron, "", "$1,000", "1.5", "verde"];
const BUDGET = {
  fuente: "budget",
  reemplazar: true,
  filas: [
    fila("D06", "2026-12-06", "ALFA", "$2,000", "20.0%", "61.5%"),
    fila("D06", "2026-12-06", "BETA", "$1,000", "10.0%", "40%"),
    fila("D13", "2026-12-13", "ALFA", "$4,000", "40.0%", "80.2%"),
    fila("D13", "2026-12-13", "BETA", "$1,500", "15.0%", "45.0%"),
    fila("D13", "2026-12-13", "CHASEP DIRECTO", "$5,500", "27.5%", "70.0%"),
  ],
};

beforeEach(async () => {
  await env.DB.batch(["hist_hycite", "hist_mes", "hist_sub", "hist_compania", "hist_dist", "hist_budget", "hist_carga"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  reiniciarClaudeSimulado();
});

describe("carga del histórico", () => {
  it("pide el token de ingesta y valida la fuente", async () => {
    expect((await subir(HYCITE, { "Content-Type": "application/json" })).status).toBe(401);
    expect((await subir({ fuente: "otra" })).status).toBe(400);
    expect((await subir({ fuente: "hycite", fecha_corte: "x", meses: [] })).status).toBe(400);
  });

  it("carga Hycite y la reemplaza entera al volver a subirla (sin duplicar)", async () => {
    const r = await subir(HYCITE);
    expect(r.status).toBe(200);
    expect(((await r.json()) as { resumen: string }).resumen).toContain("3 meses (oct 2026 a dic 2026), 4 distribuidores");
    await subir(HYCITE);
    const t = await env.DB.prepare("SELECT count(*) AS n, sum(m) AS m FROM hist_hycite").first<{ n: number; m: number }>();
    expect(t).toEqual({ n: 8, m: 4550 });
    expect(await env.DB.prepare("SELECT v, pv FROM hist_hycite WHERE mes = '202610' AND dist = '100'").first()).toEqual({ v: 2000, pv: 1000 });
    expect(await env.DB.prepare("SELECT sub, red FROM hist_sub WHERE sub = 'GAMA'").first()).toEqual({ sub: "GAMA", red: "MEJAB" });
  });

  it("carga el budget con números del Sheet ($, comas y %), y guarda Icebreakers tal cual en R2", async () => {
    expect((await subir(BUDGET)).status).toBe(200);
    expect(await env.DB.prepare("SELECT compras, avance, pronostico, meta FROM hist_budget WHERE corte = 'D13' AND sub = 'ALFA'").first()).toEqual({ compras: 4000, avance: 40, pronostico: 80.2, meta: 10000 });
    // Un corte nuevo sin reemplazar se suma a lo que había.
    expect((await subir({ fuente: "budget", filas: [fila("X16", "2026-12-16", "ALFA", "$5,000", "50%", "90%")] })).status).toBe(200);
    // Cortes viejos: el porcentaje como fracción y la conversión con coma decimal.
    expect(porcentajeSheet("0.876")).toBe(87.6);
    expect(porcentajeSheet("104")).toBe(104);
    expect(porcentajeSheet("626")).toBeNull();
    expect(porcentajeSheet("92.5%")).toBe(92.5);
    expect(numero("2,35")).toBe(2.35);
    expect(numero("12,500")).toBe(12500);
    expect((await env.DB.prepare("SELECT count(DISTINCT corte) AS n FROM hist_budget").first<{ n: number }>())?.n).toBe(3);
    expect((await subir({ fuente: "icebreakers", datos: { reports: [1, 2] } })).status).toBe(200);
    expect(await (await env.ARCHIVOS.get("historico/icebreakers.json"))?.json()).toEqual({ reports: [1, 2] });
    expect(numero("—")).toBeNull();
    expect(numero("-12.5%")).toBe(-12.5);
  });
});

describe("índice del histórico", () => {
  beforeEach(async () => {
    await subir(HYCITE);
    await subir(BUDGET);
  });

  it("el índice para Claude dice qué hay, sin cifras", async () => {
    const i = await indiceHistorico(E);
    expect(i).toContain("202610, 202611, 202612. El mes 202612 es parcial (al 2026-12-07).");
    expect(i).toContain("ALFA (CHASEP, líder Ana)");
    expect(i).toContain("Los Robles (ALFA)");
    expect(i).toContain("D06 2026-12-06, D13 2026-12-13");
    expect(i).not.toMatch(/\$/);
  });
});
