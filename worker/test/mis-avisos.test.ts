import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { cumple, equiposDe, leerValor } from "../src/mis-avisos-datos";

const budget = (corte: string, fecha: string, sub: string, compras: number, meta: number) =>
  env.DB.prepare("INSERT INTO hist_budget (corte, fecha, sub, compras, meta) VALUES (?, ?, ?, ?, ?)").bind(corte, fecha, sub, compras, meta);
const hyc = (mes: string, dist: string, m: number, p: number, pm: number, pp: number) =>
  env.DB.prepare("INSERT INTO hist_hycite (mes, dist, m, p, pm, pp) VALUES (?, ?, ?, ?, ?, ?)").bind(mes, dist, m, p, pm, pp);

export async function limpiar() {
  await env.DB.batch(
    ["hist_hycite", "hist_mes", "hist_sub", "hist_dist", "hist_compania", "hist_budget", "fin_territorio", "fin_dist", "mis_avisos", "suscripciones"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
  );
}

beforeEach(limpiar);

describe("valores", () => {
  it("budget: el corte más reciente, compras ÷ meta", async () => {
    await env.DB.batch([budget("X", "2026-12-10", "ALFA", 64, 100), budget("D", "2026-12-06", "ALFA", 50, 100)]);
    expect(await leerValor(env, "budget", "subterritorio", "alfa")).toEqual({ dato: "2026-12-10 X", etiqueta: "corte X10", valor: 64, existe: true });
  });
  it("budget: dos cortes el mismo día, gana el último en orden", async () => {
    await env.DB.batch([budget("D", "2026-12-13", "ALFA", 50, 100), budget("X", "2026-12-13", "ALFA", 70, 100)]);
    expect((await leerValor(env, "budget", "subterritorio", "ALFA")).dato).toBe("2026-12-13 X");
  });
  it("budget: meta 0 da null; equipo que no existe", async () => {
    await env.DB.batch([budget("X", "2026-12-10", "ALFA", 64, 0)]);
    expect(await leerValor(env, "budget", "subterritorio", "ALFA")).toMatchObject({ valor: null, existe: true });
    expect((await leerValor(env, "budget", "subterritorio", "ZETA")).existe).toBe(false);
  });
  it("compras: red global, subterritorio y anterior en cero", async () => {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO hist_sub (sub, red) VALUES ('ALFA', 'CHASEP'), ('BETA', 'MEJAB')"),
      env.DB.prepare("INSERT INTO hist_dist (dist, sub) VALUES ('1', 'ALFA'), ('2', 'BETA')"),
      env.DB.prepare("INSERT INTO hist_mes (mes, al) VALUES ('202610', '2026-10-31'), ('202611', '2026-11-30')"),
      hyc("202610", "1", 1, 1, 1, 1),
      hyc("202611", "1", 80, 20, 90, 10),
      hyc("202611", "2", 50, 0, 0, 0),
    ]);
    expect(await leerValor(env, "compras", "red", "CHASEP")).toEqual({ dato: "202611", etiqueta: "nov 2026", valor: 0, existe: true });
    expect((await leerValor(env, "compras", "red", "CHASEP GLOBAL")).valor).toBe(50);
    expect((await leerValor(env, "compras", "subterritorio", "BETA")).valor).toBeNull();
  });
  it("financiamiento: red y subterritorio (Σ financiadas ÷ Σ totales)", async () => {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO hist_dist (dist, sub) VALUES ('1', 'ALFA'), ('2', 'ALFA')"),
      env.DB.prepare("INSERT INTO hist_sub (sub, red) VALUES ('ALFA', 'CHASEP')"),
      env.DB.prepare("INSERT INTO fin_territorio (red, periodo, financiamiento, fuente) VALUES ('chasep', '2026-09', 40, 'excel'), ('chasep', '2026-10', 41.5, 'excel')"),
      env.DB.prepare("INSERT INTO fin_dist (red, periodo, dist, ord_fin, ord_tot) VALUES ('chasep', '2026-10', '1', 3, 4), ('chasep', '2026-10', '2', 1, 4)"),
    ]);
    expect(await leerValor(env, "financiamiento", "red", "CHASEP")).toEqual({ dato: "2026-10", etiqueta: "oct 2026", valor: 41.5, existe: true });
    expect((await leerValor(env, "financiamiento", "subterritorio", "ALFA")).valor).toBe(50);
  });
  it("cumple: abajo y arriba estrictos; null nunca", () => {
    expect(cumple(64, "abajo", 70)).toBe(true);
    expect(cumple(70, "abajo", 70)).toBe(false);
    expect(cumple(71, "arriba", 70)).toBe(true);
    expect(cumple(null, "abajo", 70)).toBe(false);
  });
  it("equipos de compras: redes, subterritorios y compañías", async () => {
    await env.DB.batch([env.DB.prepare("INSERT INTO hist_sub (sub, red) VALUES ('ALFA', 'CHASEP')"), env.DB.prepare("INSERT INTO hist_compania (id, nombre) VALUES ('9', 'GAMA')")]);
    const e = await equiposDe(env, "compras");
    expect(e).toContainEqual({ por: "red", equipo: "CHASEP GLOBAL" });
    expect(e).toContainEqual({ por: "subterritorio", equipo: "ALFA" });
    expect(e).toContainEqual({ por: "compania", equipo: "GAMA" });
  });
});
