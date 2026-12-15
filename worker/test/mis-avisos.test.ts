import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/index";
import { cumple, equiposDe, leerValor } from "../src/mis-avisos-datos";
import { sesionDePrueba } from "./ayudas";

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

describe("rutas", () => {
  let auth: Record<string, string>;
  const pedir = (ruta: string, init?: RequestInit) => Promise.resolve(app.request(`https://worker.prueba${ruta}`, init ?? {}, env));
  const json = (metodo: string, cuerpo: unknown) => ({ method: metodo, headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify(cuerpo) });
  const nuevo = { concepto: "budget", por: "subterritorio", equipo: "alfa", condicion: "abajo", cifra: 70 };
  beforeEach(async () => {
    auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
    await budget("X", "2026-12-10", "ALFA", 64, 100).run();
  });

  it("sin sesión, 401", async () => {
    expect((await pedir("/mis-avisos")).status).toBe(401);
  });
  it("crea con el nombre canónico y lo lista con su valor actual", async () => {
    const r = await pedir("/mis-avisos", json("POST", nuevo));
    expect(r.status).toBe(201);
    expect(((await r.json()) as any).aviso).toMatchObject({ equipo: "ALFA", activo: true, cifra: 70 });
    const l = (await (await pedir("/mis-avisos", { headers: auth })).json()) as any;
    expect(l.avisos).toHaveLength(1);
    expect(l.avisos[0].actual).toMatchObject({ valor: 64, etiqueta: "corte X10" });
  });
  it("equipo que no existe: 404; datos malos: 400", async () => {
    expect((await pedir("/mis-avisos", json("POST", { ...nuevo, equipo: "ZETA" }))).status).toBe(404);
    expect((await pedir("/mis-avisos", json("POST", { ...nuevo, cifra: "setenta" }))).status).toBe(400);
    expect((await pedir("/mis-avisos", json("POST", { ...nuevo, concepto: "ventas" }))).status).toBe(400);
  });
  it("máximo 30", async () => {
    for (let i = 0; i < 30; i++) expect((await pedir("/mis-avisos", json("POST", { ...nuevo, cifra: i }))).status).toBe(201);
    expect((await pedir("/mis-avisos", json("POST", nuevo))).status).toBe(409);
  });
  it("cambiar la cifra deja avisar otra vez; pausar no; quitar", async () => {
    const { aviso } = (await (await pedir("/mis-avisos", json("POST", nuevo))).json()) as any;
    await env.DB.prepare("UPDATE mis_avisos SET ultimo_dato = '2026-12-10 X' WHERE id = ?").bind(aviso.id).run();
    expect(((await (await pedir(`/mis-avisos/${aviso.id}`, json("PATCH", { activo: false }))).json()) as any).aviso).toMatchObject({ activo: false, ultimo_dato: "2026-12-10 X" });
    expect(((await (await pedir(`/mis-avisos/${aviso.id}`, json("PATCH", { cifra: 60 }))).json()) as any).aviso).toMatchObject({ cifra: 60, ultimo_dato: null });
    expect((await pedir(`/mis-avisos/${aviso.id}`, json("PATCH", { equipo: "ZETA" }))).status).toBe(404);
    expect((await pedir(`/mis-avisos/${aviso.id}`, { method: "DELETE", headers: auth })).status).toBe(200);
    expect((await pedir(`/mis-avisos/${aviso.id}`, json("PATCH", { cifra: 1 }))).status).toBe(404);
    expect(((await (await pedir("/mis-avisos", { headers: auth })).json()) as any).avisos).toHaveLength(0);
  });
  it("equipos para el formulario", async () => {
    expect(((await (await pedir("/mis-avisos/equipos?concepto=budget", { headers: auth })).json()) as any).equipos).toEqual([{ por: "subterritorio", equipo: "ALFA" }]);
    expect((await pedir("/mis-avisos/equipos?concepto=otro", { headers: auth })).status).toBe(400);
  });
});
