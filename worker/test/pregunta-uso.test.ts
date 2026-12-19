import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { apartarPregunta, costoDe, leerUso, sumarTokens, TOPE_DIA } from "../src/pregunta-uso";
import { pedir, sesionDePrueba } from "./ayudas";

// 2026-12-15 12:00 CDMX (UTC-6) = 18:00 UTC
const MEDIODIA = Date.parse("2026-12-15T18:00:00Z");
const T = { entrada: 0, cache_lectura: 0, cache_escritura: 0, salida: 0 };

beforeEach(async () => {
  await env.DB.exec("DELETE FROM pregunta_uso");
});

describe("tope del día", () => {
  it("aparta hasta 60 y la 61 da false sin sumar", async () => {
    expect(TOPE_DIA).toBe(60);
    for (let i = 0; i < 60; i++) expect(await apartarPregunta(env, MEDIODIA)).toBe(true);
    expect(await apartarPregunta(env, MEDIODIA)).toBe(false);
    const fila = await env.DB.prepare("SELECT preguntas FROM pregunta_uso WHERE dia='2026-12-15'").first<{ preguntas: number }>();
    expect(fila?.preguntas).toBe(60);
  });

  it("el día cambia a medianoche de CDMX", async () => {
    const a2359 = Date.parse("2026-12-16T05:59:00Z"); // 23:59 del 15
    const a0001 = Date.parse("2026-12-16T06:01:00Z"); // 00:01 del 16
    for (let i = 0; i < 60; i++) await apartarPregunta(env, a2359);
    expect(await apartarPregunta(env, a2359)).toBe(false);
    expect(await apartarPregunta(env, a0001)).toBe(true);
    const f = await env.DB.prepare("SELECT dia, preguntas FROM pregunta_uso ORDER BY dia").all<{ dia: string; preguntas: number }>();
    expect(f.results).toEqual([
      { dia: "2026-12-15", preguntas: 60 },
      { dia: "2026-12-16", preguntas: 1 },
    ]);
  });
});

describe("costo", () => {
  it("usa las tarifas de Opus 5.5", () => {
    expect(costoDe({ ...T, entrada: 1_000_000 })).toBe(4);
    expect(costoDe({ ...T, salida: 1_000_000 })).toBe(20);
    expect(costoDe({ ...T, cache_lectura: 1_000_000 })).toBeCloseTo(0.2, 10);
    expect(costoDe({ ...T, cache_escritura: 1_000_000 })).toBe(5);
  });

  it("sumarTokens acumula tokens y costo del día", async () => {
    await sumarTokens(env, MEDIODIA, { ...T, entrada: 500_000, salida: 100_000 });
    await sumarTokens(env, MEDIODIA, { ...T, entrada: 500_000 });
    const f = await env.DB.prepare("SELECT preguntas, entrada, salida, costo FROM pregunta_uso WHERE dia='2026-12-15'").first<Record<string, number>>();
    expect(f?.preguntas).toBe(0);
    expect(f?.entrada).toBe(1_000_000);
    expect(f?.salida).toBe(100_000);
    expect(f?.costo).toBeCloseTo(6, 8);
  });
});

describe("leerUso", () => {
  it("suma hoy y el mes", async () => {
    await apartarPregunta(env, MEDIODIA);
    await apartarPregunta(env, MEDIODIA);
    await sumarTokens(env, MEDIODIA, { ...T, entrada: 1_000_000 });
    const ayer = Date.parse("2026-12-03T18:00:00Z");
    await apartarPregunta(env, ayer);
    await sumarTokens(env, ayer, { ...T, salida: 100_000 });
    const noviembre = Date.parse("2026-11-30T18:00:00Z");
    await apartarPregunta(env, noviembre);
    const u = await leerUso(env, MEDIODIA);
    expect(u.tope).toBe(60);
    expect(u.hoy.preguntas).toBe(2);
    expect(u.hoy.costo).toBeCloseTo(4, 8);
    expect(u.mes.preguntas).toBe(3);
    expect(u.mes.costo).toBeCloseTo(6, 8);
  });

  it("sin filas devuelve ceros", async () => {
    expect(await leerUso(env, MEDIODIA)).toEqual({ hoy: { preguntas: 0, costo: 0 }, mes: { preguntas: 0, costo: 0 }, tope: 60 });
  });
});

describe("GET /pregunta/uso", () => {
  it("exige sesión", async () => {
    expect((await pedir("/pregunta/uso")).status).toBe(401);
  });
  it("con sesión responde el uso", async () => {
    const r = await pedir("/pregunta/uso", { headers: { Authorization: `Bearer ${await sesionDePrueba()}` } });
    expect(r.status).toBe(200);
    const j = (await r.json()) as { tope: number };
    expect(j.tope).toBe(60);
  });
});
