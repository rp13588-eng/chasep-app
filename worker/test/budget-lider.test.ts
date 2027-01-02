import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/index";
import { conToken, sesionDePrueba } from "./ayudas";

const pedirB = (ruta: string, init?: RequestInit) => Promise.resolve(app.request(`https://worker.prueba${ruta}`, init ?? {}, env));
const con = (clave: string) => ({ Authorization: `Bearer ${clave}`, "Content-Type": "application/json" });
const json = (metodo: string, cuerpo: unknown, clave: string): RequestInit => ({ method: metodo, headers: con(clave), body: JSON.stringify(cuerpo) });

async function liga(id = "damaro"): Promise<string> {
  const s = await sesionDePrueba();
  const r = await pedirB(`/budget-lider/admin/liga/${id}`, { method: "POST", headers: { Authorization: `Bearer ${s}` } });
  expect(r.status).toBe(201);
  const b = await r.json<{ clave: string; liga: string }>();
  expect(b.liga).toBe(`https://chasep-budget.pages.dev/?b=${b.clave}`);
  return b.clave;
}

let consecutivo = 10000;
async function altaDist(clave: string, nombre = "Distribuidor Uno", compania = "ALFA"): Promise<number> {
  const r = await pedirB("/budget-lider/distribuidores", json("POST", { numero: String(++consecutivo), nombre, compania }, clave));
  expect(r.status).toBe(201);
  return (await r.json<{ id: number }>()).id;
}

type Estado = {
  budget: { id: string; nombre: string; logo: string | null };
  mes: string;
  hoy: string;
  distribuidores: { id: number; numero: string; nombre: string; compania: string; emp: number; rp: number; activo: number }[];
  compromisos: Record<string, { ini_vol: number | null; ini_comp: number | null; cie_vol: number | null; cie_comp: number | null }>;
  cortes: { dia: string; guardado: string; valores: Record<string, { vol_flujo: number; vol_arch: number; comp_flujo: number; comp_arch: number; prem: number }> }[];
};
const estado = async (clave: string, mes?: string) => (await pedirB(`/budget-lider/estado${mes ? `?mes=${mes}` : ""}`, { headers: con(clave) })).json<Estado>();

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM budget_valores"),
    env.DB.prepare("DELETE FROM budget_cortes"),
    env.DB.prepare("DELETE FROM budget_compromisos"),
    env.DB.prepare("DELETE FROM budget_dist"),
    env.DB.prepare("UPDATE budget_lideres SET clave_hash = NULL, clave_creada = NULL"),
  ]);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-08T01:30:00Z")); // jueves 7-ene 19:30 CDMX
});
afterEach(() => vi.useRealTimers());

describe("acceso con la liga del líder", () => {
  it("sin clave o con una clave que no existe responde 401", async () => {
    expect((await pedirB("/budget-lider/estado")).status).toBe(401);
    expect((await pedirB("/budget-lider/estado", { headers: con("no-existe") })).status).toBe(401);
  });

  it("la liga la crea Alejandro con su sesión; sin sesión 401 y un budget que no existe 404", async () => {
    expect((await pedirB("/budget-lider/admin/liga/damaro", { method: "POST" })).status).toBe(401);
    const s = await sesionDePrueba();
    expect((await pedirB("/budget-lider/admin/liga/mejab", { method: "POST", headers: { Authorization: `Bearer ${s}` } })).status).toBe(404);
  });

  it("crear otra liga deja sin efecto la anterior y solo se guarda el hash", async () => {
    const vieja = await liga();
    const nueva = await liga();
    expect((await pedirB("/budget-lider/estado", { headers: con(vieja) })).status).toBe(401);
    expect((await pedirB("/budget-lider/estado", { headers: con(nueva) })).status).toBe(200);
    const fila = await env.DB.prepare("SELECT clave_hash FROM budget_lideres WHERE id = 'damaro'").first<{ clave_hash: string }>();
    expect(fila!.clave_hash).not.toContain(nueva);
  });

  it("la liga también sale con el token de ingesta (el script de la Mac) y reemplaza la anterior", async () => {
    const vieja = await liga();
    expect((await pedirB("/ingest/budget-liga/damaro", { method: "POST" })).status).toBe(401);
    const r = await pedirB("/ingest/budget-liga/damaro", { method: "POST", headers: conToken() });
    expect(r.status).toBe(201);
    const { clave } = await r.json<{ clave: string }>();
    expect((await pedirB("/budget-lider/estado", { headers: con(vieja) })).status).toBe(401);
    expect((await pedirB("/budget-lider/estado", { headers: con(clave) })).status).toBe(200);
    expect((await pedirB("/ingest/budget-liga/mejab", { method: "POST", headers: conToken() })).status).toBe(404);
  });

  it("la clave del líder no abre las rutas de Alejandro", async () => {
    const clave = await liga();
    expect((await pedirB("/cards", { headers: con(clave) })).status).toBe(401);
  });

  it("CORS de /budget-lider/ es solo la página del budget", async () => {
    const r = await pedirB("/budget-lider/estado", { method: "OPTIONS", headers: { Origin: "https://chasep-budget.pages.dev", "Access-Control-Request-Method": "GET" } });
    expect(r.headers.get("Access-Control-Allow-Origin")).toBe("https://chasep-budget.pages.dev");
    const otra = await pedirB("/cards", { method: "OPTIONS", headers: { Origin: "https://chasep-budget.pages.dev", "Access-Control-Request-Method": "GET" } });
    expect(otra.headers.get("Access-Control-Allow-Origin")).not.toBe("https://chasep-budget.pages.dev");
  });
});

describe("estado", () => {
  it("trae el budget, el mes de hoy en CDMX y sus distribuidores activos", async () => {
    const clave = await liga();
    const otro = await liga("henkem");
    await altaDist(clave, "Uno");
    await altaDist(otro, "De Henkem");
    const e = await estado(clave);
    expect(e.budget).toEqual({ id: "damaro", nombre: "DAMARO", logo: "damaro" });
    expect(e.mes).toBe("2027-01");
    expect(e.hoy).toBe("2027-01-07");
    expect(e.distribuidores.map((d) => d.nombre)).toEqual(["Uno"]);
    expect(e.cortes).toEqual([]);
  });

  it("un mes que no es AAAA-MM responde 400", async () => {
    const clave = await liga();
    expect((await pedirB("/budget-lider/estado?mes=2027-1", { headers: con(clave) })).status).toBe(400);
  });
});

describe("distribuidores y personas", () => {
  it("valida el alta: nombre obligatorio y corto", async () => {
    const clave = await liga();
    expect((await pedirB("/budget-lider/distribuidores", json("POST", { nombre: "" }, clave))).status).toBe(400);
    expect((await pedirB("/budget-lider/distribuidores", json("POST", { nombre: "x".repeat(81) }, clave))).status).toBe(400);
    expect((await pedirB("/budget-lider/distribuidores", json("POST", { nombre: "Ok", numero: "abc" }, clave))).status).toBe(400);
  });

  it("dar de baja lo saca del estado; uno de otro budget da 404", async () => {
    const clave = await liga();
    const otro = await liga("henkem");
    const id = await altaDist(clave);
    const ajeno = await altaDist(otro);
    expect((await pedirB(`/budget-lider/distribuidores/${ajeno}`, { method: "DELETE", headers: con(clave) })).status).toBe(404);
    expect((await pedirB(`/budget-lider/distribuidores/${id}`, { method: "DELETE", headers: con(clave) })).status).toBe(200);
    expect((await estado(clave)).distribuidores).toEqual([]);
  });

  it("EMP y RP: enteros de 0 a 999", async () => {
    const clave = await liga();
    const id = await altaDist(clave);
    expect((await pedirB("/budget-lider/personas", json("PUT", { dist: id, emp: 3, rp: -1 }, clave))).status).toBe(400);
    expect((await pedirB("/budget-lider/personas", json("PUT", { dist: id, emp: 3, rp: 4 }, clave))).status).toBe(200);
    expect((await estado(clave)).distribuidores[0]).toMatchObject({ emp: 3, rp: 4 });
  });
});

describe("compromisos", () => {
  it("se guardan en el mes en curso, en pesos con centavos; null deja vacío", async () => {
    const clave = await liga();
    const id = await altaDist(clave);
    const r = await pedirB("/budget-lider/compromisos", json("PUT", { dist: id, ini_vol: 10500, ini_comp: 3500.5, cie_vol: null, cie_comp: null }, clave));
    expect(r.status).toBe(200);
    expect((await estado(clave)).compromisos[String(id)]).toEqual({ ini_vol: 10500, ini_comp: 3500.5, cie_vol: null, cie_comp: null });
    expect((await estado(clave, "2026-12")).compromisos).toEqual({});
  });

  it("rechaza negativos y cifras absurdas", async () => {
    const clave = await liga();
    const id = await altaDist(clave);
    expect((await pedirB("/budget-lider/compromisos", json("PUT", { dist: id, ini_vol: -1 }, clave))).status).toBe(400);
    expect((await pedirB("/budget-lider/compromisos", json("PUT", { dist: id, ini_vol: 20_000_000 }, clave))).status).toBe(400);
  });
});

describe("cortes", () => {
  const v = (dist: number, comp_flujo: number, comp_arch: number) => ({ dist, vol_flujo: comp_flujo * 2, vol_arch: comp_arch * 2, comp_flujo, comp_arch, prem: 10 });

  it("guarda un corte del día con la foto de sus distribuidores", async () => {
    const clave = await liga();
    const a = await altaDist(clave, "A");
    const r = await pedirB("/budget-lider/corte", json("POST", { valores: [v(a, 1200, 697.25)] }, clave));
    expect(r.status).toBe(201);
    const e = await estado(clave);
    expect(e.cortes).toHaveLength(1);
    expect(e.cortes[0].dia).toBe("2027-01-07");
    expect(e.cortes[0].valores[String(a)]).toEqual({ vol_flujo: 2400, vol_arch: 1394.5, comp_flujo: 1200, comp_arch: 697.25, prem: 10 });
  });

  it("guardar otra vez el mismo día reemplaza ese corte", async () => {
    const clave = await liga();
    const a = await altaDist(clave);
    await pedirB("/budget-lider/corte", json("POST", { valores: [v(a, 100, 0)] }, clave));
    await pedirB("/budget-lider/corte", json("POST", { valores: [v(a, 300, 0)] }, clave));
    const e = await estado(clave);
    expect(e.cortes).toHaveLength(1);
    expect(e.cortes[0].valores[String(a)].comp_flujo).toBe(300);
  });

  it("un distribuidor que no viene conserva lo del corte anterior del mes", async () => {
    const clave = await liga();
    const a = await altaDist(clave, "A");
    const b = await altaDist(clave, "B");
    vi.setSystemTime(new Date("2027-01-05T20:00:00Z"));
    await pedirB("/budget-lider/corte", json("POST", { valores: [v(a, 100, 0), v(b, 50, 5)] }, clave));
    vi.setSystemTime(new Date("2027-01-08T01:30:00Z"));
    await pedirB("/budget-lider/corte", json("POST", { valores: [v(a, 20, 80)] }, clave));
    const e = await estado(clave);
    expect(e.cortes.map((c) => c.dia)).toEqual(["2027-01-05", "2027-01-07"]);
    expect(e.cortes[1].valores[String(b)]).toEqual(e.cortes[0].valores[String(b)]);
  });

  it("un mes nuevo empieza sin cortes y el anterior queda", async () => {
    const clave = await liga();
    const a = await altaDist(clave);
    vi.setSystemTime(new Date("2026-12-30T20:00:00Z"));
    await pedirB("/budget-lider/corte", json("POST", { valores: [v(a, 100, 0)] }, clave));
    vi.setSystemTime(new Date("2027-01-08T01:30:00Z"));
    expect((await estado(clave)).cortes).toEqual([]);
    expect((await estado(clave, "2026-12")).cortes).toHaveLength(1);
  });

  it("rechaza negativos, un distribuidor de otro budget y un cuerpo sin valores", async () => {
    const clave = await liga();
    const otro = await liga("henkem");
    const a = await altaDist(clave);
    const ajeno = await altaDist(otro);
    expect((await pedirB("/budget-lider/corte", json("POST", { valores: [{ ...v(a, 1, 1), prem: -5 }] }, clave))).status).toBe(400);
    expect((await pedirB("/budget-lider/corte", json("POST", { valores: [v(ajeno, 1, 1)] }, clave))).status).toBe(400);
    expect((await pedirB("/budget-lider/corte", json("POST", { valores: [] }, clave))).status).toBe(400);
    expect((await estado(clave)).cortes).toEqual([]);
  });
});

describe("arreglos de la revisión", () => {
  const v = (dist: number, comp_flujo: number) => ({ dist, vol_flujo: 0, vol_arch: 0, comp_flujo, comp_arch: 0, prem: 0 });
  const corte = (clave: string, cuerpo: unknown) => pedirB("/budget-lider/corte", json("POST", cuerpo, clave));

  it("una página que cargó otro día no guarda: 409 dia", async () => {
    const clave = await liga();
    const a = await altaDist(clave);
    const r = await corte(clave, { dia: "2027-01-06", base: null, valores: [v(a, 1)] });
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: "dia" });
    expect((await corte(clave, { dia: "2027-01-07", base: null, valores: [v(a, 1)] })).status).toBe(201);
  });

  it("si otra persona ya guardó hoy, 409 cambio; con su versión sí guarda", async () => {
    const clave = await liga();
    const a = await altaDist(clave);
    expect((await corte(clave, { dia: "2027-01-07", base: null, valores: [v(a, 1)] })).status).toBe(201);
    const r = await corte(clave, { dia: "2027-01-07", base: null, valores: [v(a, 2)] });
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: "cambio" });
    const base = (await estado(clave)).cortes[0].guardado;
    expect((await corte(clave, { dia: "2027-01-07", base, valores: [v(a, 3)] })).status).toBe(201);
    expect((await estado(clave)).cortes[0].valores[String(a)].comp_flujo).toBe(3);
  });

  it("lo que no viene se completa primero con lo guardado hoy", async () => {
    const clave = await liga();
    const a = await altaDist(clave, "A");
    const b = await altaDist(clave, "B");
    await corte(clave, { dia: "2027-01-07", base: null, valores: [v(a, 10), v(b, 20)] });
    const base = (await estado(clave)).cortes[0].guardado;
    await corte(clave, { dia: "2027-01-07", base, valores: [v(a, 11)] });
    const e = await estado(clave);
    expect(e.cortes[0].valores[String(b)].comp_flujo).toBe(20);
    expect(e.cortes[0].valores[String(a)].comp_flujo).toBe(11);
  });

  it("un distribuidor dado de baja en el camino se ignora, no traba el corte", async () => {
    const clave = await liga();
    const a = await altaDist(clave, "A");
    const b = await altaDist(clave, "B");
    await pedirB(`/budget-lider/distribuidores/${b}`, { method: "DELETE", headers: con(clave) });
    const r = await corte(clave, { valores: [v(a, 1), v(b, 2)] });
    expect(r.status).toBe(201);
    expect(await r.json()).toMatchObject({ ignorados: 1 });
  });

  it("un mes trae a los dados de baja que tuvieron cifras ese mes y no a los creados después", async () => {
    const clave = await liga();
    vi.setSystemTime(new Date("2026-12-20T20:00:00Z"));
    const viejo = await altaDist(clave, "Viejo");
    await corte(clave, { valores: [v(viejo, 500)] });
    vi.setSystemTime(new Date("2027-01-08T01:30:00Z"));
    const nuevo = await altaDist(clave, "Nuevo");
    await pedirB(`/budget-lider/distribuidores/${viejo}`, { method: "DELETE", headers: con(clave) });
    const dic = await estado(clave, "2026-12");
    expect(dic.distribuidores.map((d) => [d.nombre, d.activo])).toEqual([["Viejo", 0]]);
    const ene = await estado(clave);
    expect(ene.distribuidores.map((d) => d.id)).toEqual([nuevo]);
  });

  it("un id que no es número da 404 y un número repetido da 409", async () => {
    const clave = await liga();
    await altaDist(clave, "Uno");
    expect((await pedirB("/budget-lider/distribuidores/abc", { method: "DELETE", headers: con(clave) })).status).toBe(404);
    expect((await pedirB("/budget-lider/distribuidores", json("POST", { numero: String(consecutivo), nombre: "Otro" }, clave))).status).toBe(409);
  });
});

describe("modo ensayo (simular el día)", () => {
  const conDia = (clave: string, dia: string) => ({ ...con(clave), "X-Dia-Ensayo": dia });
  const val = (comp_flujo: number, comp_arch: number) => ({ vol_flujo: 0, vol_arch: 0, comp_flujo, comp_arch, prem: 0 });

  beforeEach(async () => {
    await env.DB.prepare("INSERT OR REPLACE INTO budget_lideres (id, nombre, logo, orden, ensayo) VALUES ('ensayo', 'Ensayo', 'damaro', 9, 1)").run();
  });
  afterEach(async () => {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM budget_valores"),
      env.DB.prepare("DELETE FROM budget_cortes"),
      env.DB.prepare("DELETE FROM budget_compromisos"),
      env.DB.prepare("DELETE FROM budget_dist"),
      env.DB.prepare("DELETE FROM budget_lideres WHERE id = 'ensayo'"),
    ]);
  });

  it("un budget de ensayo guarda el corte en el día simulado: lunes y luego jueves", async () => {
    const clave = await liga("ensayo");
    const d = await altaDist(clave);
    const lunes = await pedirB("/budget-lider/corte", { method: "POST", headers: conDia(clave, "2027-01-04"), body: JSON.stringify({ dia: "2027-01-04", base: null, valores: [{ dist: d, ...val(5000, 0) }] }) });
    expect(lunes.status).toBe(201);
    const jueves = await pedirB("/budget-lider/corte", { method: "POST", headers: conDia(clave, "2027-01-07"), body: JSON.stringify({ dia: "2027-01-07", base: null, valores: [{ dist: d, ...val(2000, 3000) }] }) });
    expect(jueves.status).toBe(201);
    const e = await (await pedirB("/budget-lider/estado", { headers: conDia(clave, "2027-01-07") })).json<Estado & { ensayo: boolean }>();
    expect(e.ensayo).toBe(true);
    expect(e.hoy).toBe("2027-01-07");
    expect(e.cortes.map((k) => k.dia)).toEqual(["2027-01-04", "2027-01-07"]);
  });

  it("un budget real no acepta el día simulado", async () => {
    const clave = await liga("damaro");
    const e = await (await pedirB("/budget-lider/estado", { headers: conDia(clave, "2027-01-04") })).json<Estado & { ensayo: boolean }>();
    expect(e.hoy).toBe("2027-01-07");
    expect(e.ensayo).toBe(false);
  });

  it("un día simulado que no es fecha se ignora", async () => {
    const clave = await liga("ensayo");
    const e = await (await pedirB("/budget-lider/estado", { headers: conDia(clave, "2027-02-30") })).json<Estado>();
    expect(e.hoy).toBe("2027-01-07");
  });

  it("borrar el ensayo deja el budget de ensayo en cero; en uno real da 404", async () => {
    const clave = await liga("ensayo");
    const d = await altaDist(clave);
    await pedirB("/budget-lider/corte", json("POST", { valores: [{ dist: d, ...val(100, 0) }] }, clave));
    await pedirB("/budget-lider/compromisos", json("PUT", { dist: d, ini_comp: 1000 }, clave));
    expect((await pedirB("/budget-lider/ensayo", { method: "DELETE", headers: con(clave) })).status).toBe(200);
    const e = await estado(clave);
    expect(e.cortes).toEqual([]);
    expect(e.compromisos).toEqual({});
    expect(e.distribuidores).toHaveLength(1); // los distribuidores se quedan
    const real = await liga("damaro");
    expect((await pedirB("/budget-lider/ensayo", { method: "DELETE", headers: con(real) })).status).toBe(404);
  });
});

describe("grupos que arma el líder", () => {
  it("acomoda distribuidores en grupos con nombre y orden; el estado sale en ese orden", async () => {
    const clave = await liga();
    const a = await altaDist(clave, "Ana", "ALFA");
    const b = await altaDist(clave, "Beto", "ALFA");
    const c = await altaDist(clave, "Caro", "BETA");
    const r = await pedirB("/budget-lider/grupos", json("PUT", { grupos: [{ nombre: "Zeta nueva", dist: [c, a] }, { nombre: "alfa", dist: [b] }] }, clave));
    expect(r.status).toBe(200);
    const e = await estado(clave);
    expect(e.distribuidores.map((d) => [d.nombre, d.compania])).toEqual([["Caro", "ZETA NUEVA"], ["Ana", "ZETA NUEVA"], ["Beto", "ALFA"]]);
  });

  it("un alta nueva cae al final de su grupo", async () => {
    const clave = await liga();
    const a = await altaDist(clave, "Ana", "ALFA");
    const b = await altaDist(clave, "Beto", "BETA");
    await pedirB("/budget-lider/grupos", json("PUT", { grupos: [{ nombre: "BETA", dist: [b] }, { nombre: "ALFA", dist: [a] }] }, clave));
    await altaDist(clave, "Dani", "BETA");
    const e = await estado(clave);
    expect(e.distribuidores.map((d) => d.nombre)).toEqual(["Beto", "Ana", "Dani"]); // la página junta a Dani con BETA
  });

  it("rechaza distribuidores ajenos, repetidos o nombres vacíos", async () => {
    const clave = await liga();
    const a = await altaDist(clave, "Ana");
    const otra = await liga("henkem");
    const ajeno = await altaDist(otra, "Ajeno");
    for (const grupos of [[{ nombre: "X", dist: [a, ajeno] }], [{ nombre: "X", dist: [a] }, { nombre: "Y", dist: [a] }], [{ nombre: " ", dist: [a] }], "no"]) {
      expect((await pedirB("/budget-lider/grupos", json("PUT", { grupos }, clave))).status).toBe(400);
    }
  });
});
