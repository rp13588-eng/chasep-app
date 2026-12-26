// Hoja del Budget (26-dic-2026): resumen de CHASEP y cambio contra el corte anterior. Datos inventados.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/index";
import { sesionDePrueba } from "./ayudas";

let auth: Record<string, string>;
const pedir = (ruta: string, init?: RequestInit) => Promise.resolve(app.request(`https://worker.prueba${ruta}`, init ?? {}, env));
const corte = async (fecha: string) => (await (await pedir(`/budget/corte?fecha=${fecha}`, { headers: auth })).json()) as any;
const fila = (corte: string, fecha: string, sub: string, compras: number | null, meta: number, banda = "BLUE") =>
  env.DB.prepare("INSERT INTO hist_budget (corte, fecha, sub, banda, compras, meta) VALUES (?, ?, ?, ?, ?, ?)").bind(corte, fecha, sub, banda, compras, meta);

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM hist_budget").run();
  auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
});

const sembrar = () => env.DB.batch([
  fila("D13", "2026-12-13", "CHASEP DIRECTO", 80000, 200000, "TOTAL"),
  fila("D13", "2026-12-13", "ALFA", 30000, 50000),
  fila("D13", "2026-12-13", "BETA", 12000, 40000),
  fila("D13", "2026-12-13", "GAMA", 0, 30000),
  fila("X16", "2026-12-16", "CHASEP DIRECTO", 104000, 200000, "TOTAL"),
  fila("X16", "2026-12-16", "CHASEP GLOBAL", 150000, 300000, "TOTAL"),
  fila("X16", "2026-12-16", "ALFA", 52000, 50000),
  fila("X16", "2026-12-16", "BETA", 11000, 40000),
  fila("X16", "2026-12-16", "GAMA", 0, 30000),
  fila("X16", "2026-12-16", "HL DELTA", 9000, 20000),
]);

describe("GET /budget/corte", () => {
  it("resume CHASEP, quién cumplió, cayó o sigue en cero, y el cambio contra el corte anterior", async () => {
    await sembrar();
    const r = await corte("2026-12-16");
    expect(r.corte).toBe("X16");
    expect(r.fecha).toBe("2026-12-16");
    expect(r.esperado).toBe(51.6); // día 16 de 31
    expect(r.chasep).toEqual({ compras: 104000, meta: 200000, pct: 52, ritmo: 101 });
    expect(r.cumplieron).toEqual(["Alfa"]);
    expect(r.cayeron).toEqual(["Beta"]);
    expect(r.en_cero).toEqual(["Gama"]);
    expect(r.anterior).toEqual({ corte: "D13", fecha: "2026-12-13" });
    // Sin GAMA (sin cambio) ni HL DELTA (no estaba en el corte anterior); de mayor a menor.
    expect(r.cambios).toEqual([{ sub: "Alfa", delta: 22000 }, { sub: "Beta", delta: -1000 }]);
  });

  it("el primer corte va sin anterior ni cambios", async () => {
    await sembrar();
    const r = await corte("2026-12-13");
    expect(r.corte).toBe("D13");
    expect(r.anterior).toBeNull();
    expect(r.cambios).toEqual([]);
    expect(r.cayeron).toEqual([]);
  });

  it("toma el corte del día o del anterior; más atrás, null", async () => {
    await sembrar();
    expect((await corte("2026-12-17")).corte).toBe("X16");
    expect(await corte("2026-12-20")).toBeNull();
    expect(await corte("2026-12-01")).toBeNull();
  });

  it("valida la fecha y pide sesión", async () => {
    expect((await pedir("/budget/corte?fecha=ayer", { headers: auth })).status).toBe(400);
    expect((await pedir("/budget/corte?fecha=2026-12-16")).status).toBe(401);
  });
});
