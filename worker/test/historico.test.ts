import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { reiniciarClaudeSimulado } from "../src/claude-simulado";
import { comparar, indiceHistorico, numero, porcentajeSheet } from "../src/historico";
import { app } from "../src/index";
import { conToken, sesionDePrueba } from "./ayudas";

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

describe("comparativos (las cuentas las hace el sistema)", () => {
  beforeEach(async () => {
    await subir(HYCITE);
    await subir(BUDGET);
  });

  it("subterritorio contra subterritorio en un mes, con crecimiento contra el año anterior", async () => {
    const t = await comparar(E, { fuente: "compras", por: "subterritorio", grupos: ["alfa", "Beta"], periodos: ["202611"] });
    expect(t.columnas).toEqual(["Grupo", "nov 2026", "vs nov 2025"]);
    expect(t.filas).toEqual([
      { grupo: "ALFA", celdas: ["$1,600", "+60.0%"], barra: 1600 },
      { grupo: "BETA", celdas: ["$450", "-10.0%"], barra: 450 },
    ]);
    expect(t.resumen).toBe("ALFA: $1,600 en nov 2026 (+60.0% vs año anterior); BETA: $450 en nov 2026 (-10.0% vs año anterior).");
    expect(t.faltan).toEqual([]);
  });

  it("mes contra mes por red: CHASEP Global, CHASEP directo y MEJAB", async () => {
    const t = await comparar(E, { fuente: "compras", por: "red", grupos: ["CHASEP Global", "CHASEP directo", "MEJAB"], periodos: ["202610", "202611"] });
    expect(t.filas.map((f) => [f.grupo, ...f.celdas])).toEqual([
      ["CHASEP GLOBAL", "$1,800", "+38.5%", "$2,650", "+47.2%"],
      ["CHASEP", "$1,500", "+15.4%", "$2,050", "+36.7%"],
      ["MEJAB", "$300", "—", "$600", "+100.0%"],
    ]);
  });

  it("una compañía sola en el acumulado del año, con nota del mes parcial", async () => {
    const t = await comparar(E, { fuente: "compras", por: "compania", grupos: ["los robles"], periodos: ["2026"] });
    expect(t.columnas).toEqual(["Grupo", "ene–dic 2026", "vs 2025"]);
    expect(t.filas).toEqual([{ grupo: "Los Robles", celdas: ["$2,800", "+47.4%"], barra: 2800 }]);
    expect(t.nota).toBe("dic 2026 llega al 2026-12-07 (mes en curso).");
  });

  it("dice qué falta en vez de inventar: mes sin datos y grupo que no existe", async () => {
    const t = await comparar(E, { fuente: "compras", por: "subterritorio", grupos: ["ALFA", "ZETA"], periodos: ["202509", "202611"] });
    expect(t.faltan).toEqual(["No hay datos de sep 2025.", 'No encontré "ZETA" como subterritorio.']);
    expect(t.filas.map((f) => f.grupo)).toEqual(["ALFA"]);
    const nada = await comparar(E, { fuente: "ventas", por: "subterritorio", grupos: [], periodos: ["202501"] });
    expect(nada.filas).toEqual([]);
    expect(nada.resumen).toBe("No hay datos de ene 2025.");
  });

  it("budget de dos cortes por subterritorio; 'CHASEP directo' es su total", async () => {
    const t = await comparar(E, { fuente: "budget", por: "subterritorio", grupos: ["ALFA", "CHASEP directo"], periodos: ["D06 2026-12-06", "D13"] });
    expect(t.columnas).toEqual(["Subterritorio", "Compras D06 (06/12)", "Avance D06", "Pronóstico D06", "Compras D13 (13/12)", "Avance D13", "Pronóstico D13"]);
    expect(t.filas).toEqual([
      { grupo: "ALFA", celdas: ["$2,000", "20.0%", "61.5%", "$4,000", "40.0%", "80.2%"], barra: 80.2 },
      { grupo: "CHASEP DIRECTO", celdas: ["—", "—", "—", "$5,500", "27.5%", "70.0%"], barra: 70 },
    ]);
  });

  it("el índice para Claude dice qué hay, sin cifras", async () => {
    const i = await indiceHistorico(E);
    expect(i).toContain("202610, 202611, 202612. El mes 202612 es parcial (al 2026-12-07).");
    expect(i).toContain("ALFA (CHASEP, líder Ana)");
    expect(i).toContain("Los Robles (ALFA)");
    expect(i).toContain("D06 2026-12-06, D13 2026-12-13");
    expect(i).not.toMatch(/\$/);
  });

  it("Pregúntale: 'Alfa contra Beta' trae la tabla calculada y la respuesta con esas cifras", async () => {
    const r = await Promise.resolve(
      app.request(
        "https://worker.prueba/pregunta",
        { method: "POST", headers: { Authorization: `Bearer ${await sesionDePrueba()}`, "Content-Type": "application/json" }, body: JSON.stringify({ texto: "¿Cómo va ALFA contra BETA?" }) },
        E,
      ),
    );
    expect(r.status).toBe(200);
    const d = (await r.json()) as { respuesta: string; comparativo: { titulo: string; filas: { grupo: string }[] } | null };
    expect(d.comparativo?.titulo).toBe("Compras Hycite por subterritorio");
    expect(d.comparativo?.filas.map((f) => f.grupo)).toEqual(["ALFA", "BETA"]);
    expect(d.respuesta).toContain("ALFA: $200 en dic 2026");
  });
});
