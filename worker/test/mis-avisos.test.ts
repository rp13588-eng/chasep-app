import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/index";
import { revisarMisAvisos } from "../src/mis-avisos";
import * as notificar from "../src/notificar";
import { cumple, equiposDe, leerValor } from "../src/mis-avisos-datos";
import type { DatosAviso } from "../src/webpush";
import { contarConsultas, sesionDePrueba, suscripcionDePrueba } from "./ayudas";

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
  it("máximo 50", async () => {
    for (let i = 0; i < 50; i++) expect((await pedir("/mis-avisos", json("POST", { ...nuevo, cifra: i }))).status).toBe(201);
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

describe("cron", () => {
  const cdmx = (dia: string, hhmm: string) => Date.parse(`${dia}T${hhmm}:00-06:00`);
  const dia = cdmx("2026-12-15", "10:00");
  let pushes: number;
  const aviso = (extra = "") =>
    env.DB.prepare(`INSERT INTO mis_avisos (concepto, por, equipo, condicion, cifra, creado${extra ? ", activo" : ""}) VALUES ('budget', 'subterritorio', 'ALFA', 'abajo', 70, '2026-12-01'${extra ? ", 0" : ""})`).run();
  const fila = () => env.DB.prepare("SELECT ultimo_dato, ultimo_valor, ultimo_aviso, nota FROM mis_avisos").first<Record<string, unknown>>();
  async function suscribir() {
    const s = await suscripcionDePrueba("https://web.push.apple.com/iphone");
    const r = await app.request("https://worker.prueba/subscribe", {
      method: "POST",
      headers: { Authorization: `Bearer ${await sesionDePrueba()}`, "Content-Type": "application/json" },
      body: JSON.stringify(s),
    }, env);
    expect(r.status).toBe(201);
  }
  beforeEach(async () => {
    pushes = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      pushes++;
      return new Response(null, { status: 201 });
    });
    await budget("X", "2026-12-10", "ALFA", 64, 100).run();
  });
  afterEach(() => vi.restoreAllMocks());

  it("cumple: avisa una vez por corte", async () => {
    await suscribir();
    await aviso();
    expect(await revisarMisAvisos(env, dia)).toBe(1);
    expect(pushes).toBe(1);
    expect(await fila()).toMatchObject({ ultimo_dato: "2026-12-10 X", ultimo_valor: 64, nota: null });
    expect(await revisarMisAvisos(env, dia + 600_000)).toBe(0);
    await budget("D", "2026-12-13", "ALFA", 60, 100).run();
    expect(await revisarMisAvisos(env, dia + 1_200_000)).toBe(1);
    expect(pushes).toBe(2);
  });
  it("no cumple, pausado o en silencio: nada", async () => {
    await env.DB.prepare("UPDATE hist_budget SET compras = 80").run();
    await aviso();
    expect(await revisarMisAvisos(env, dia)).toBe(0);
    expect((await fila())!.ultimo_dato).toBeNull();
    await env.DB.prepare("UPDATE hist_budget SET compras = 64").run();
    expect(await revisarMisAvisos(env, cdmx("2026-12-15", "23:00"))).toBe(0);
    expect((await fila())!.ultimo_dato).toBeNull();
    await env.DB.prepare("UPDATE mis_avisos SET activo = 0").run();
    expect(await revisarMisAvisos(env, dia)).toBe(0);
  });
  it("sin equipos suscritos igual queda marcado (no reintenta cada 10 min)", async () => {
    await aviso();
    expect(await revisarMisAvisos(env, dia)).toBe(1);
    expect((await fila())!.ultimo_dato).toBe("2026-12-10 X");
    expect(await revisarMisAvisos(env, dia)).toBe(0);
  });
  it("equipo que ya no está: nota y sin aviso", async () => {
    await aviso();
    await env.DB.prepare("UPDATE hist_budget SET sub = 'BETA'").run();
    expect(await revisarMisAvisos(env, dia)).toBe(0);
    expect((await fila())!.nota).toBe("No encuentro a ALFA en budget");
  });
});

describe("cron: varias reglas a la vez", () => {
  const dia = Date.parse("2026-12-15T10:00:00-06:00");
  const letras = ["A", "B", "C", "D", "E", "F", "G"];
  let avisos: DatosAviso[];
  beforeEach(() => {
    avisos = [];
    vi.spyOn(notificar, "enviarATodos").mockImplementation(async (_e, d) => {
      avisos.push(d);
      return { enviados: 1, fallidos: 0 };
    });
  });
  afterEach(() => vi.restoreAllMocks());

  /** `n` subterritorios en 61 %, 62 %…, cada uno con su regla "abajo de 70 %". */
  const reglas = (n: number) =>
    env.DB.batch(letras.slice(0, n).flatMap((l, i) => [
      budget("X", "2026-12-10", l, 61 + i, 100),
      env.DB.prepare("INSERT INTO mis_avisos (concepto, por, equipo, condicion, cifra, creado) VALUES ('budget', 'subterritorio', ?, 'abajo', 70, '2026-12-01')").bind(l),
    ]));
  const marcados = async () => (await env.DB.prepare("SELECT equipo, ultimo_dato, ultimo_valor, ultimo_aviso FROM mis_avisos WHERE ultimo_dato IS NOT NULL ORDER BY id").all<Record<string, unknown>>()).results;

  it("una sola: su push de siempre", async () => {
    await reglas(1);
    expect(await revisarMisAvisos(env, dia)).toBe(1);
    expect(avisos).toEqual([expect.objectContaining({ titulo: "🔔 A · budget 61 %", cuerpo: "Abajo de tu 70 % · corte X10", tag: expect.stringMatching(/^mis-avisos-\d+$/) })]);
  });

  it.each([
    [2, "• A · budget 61 % (abajo de tu 70 %)\n• B · budget 62 % (abajo de tu 70 %)"],
    [7, [1, 2, 3, 4, 5].map((i) => `• ${letras[i - 1]} · budget ${60 + i} % (abajo de tu 70 %)`).join("\n") + "\n• y 2 más"],
  ])("%i a la vez: un solo push, cada una marcada con su valor", async (n, cuerpo) => {
    await reglas(n);
    expect(await revisarMisAvisos(env, dia)).toBe(n);
    expect(avisos).toEqual([expect.objectContaining({ titulo: `🔔 ${n} avisos`, cuerpo, url: "#/mis-avisos", tag: "mis-avisos-reglas" })]);
    expect(await marcados()).toEqual(letras.slice(0, n).map((l, i) => ({ equipo: l, ultimo_dato: "2026-12-10 X", ultimo_valor: 61 + i, ultimo_aviso: new Date(dia).toISOString() })));
    expect(await revisarMisAvisos(env, dia + 600_000)).toBe(0);
    expect(avisos).toHaveLength(1);
  });

  it("las consultas no crecen con cuántas suenan", async () => {
    const medir = async (n: number) => {
      await limpiar();
      await reglas(n);
      const c = contarConsultas(env.DB);
      expect(await revisarMisAvisos({ ...env, DB: c.db }, dia)).toBe(n);
      return c.n();
    };
    const una = await medir(1);
    expect(await medir(7)).toBe(una);
  });

  it("si un concepto no se puede leer, las demás reglas sí avisan", async () => {
    await reglas(2);
    await env.DB.prepare("INSERT INTO mis_avisos (concepto, por, equipo, condicion, cifra, creado) VALUES ('financiamiento', 'red', 'CHASEP', 'abajo', 70, '2026-12-01')").run();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const DB = { prepare: (sql: string) => { if (sql.includes("fin_")) throw new Error("D1"); return env.DB.prepare(sql); }, batch: (l: D1PreparedStatement[]) => env.DB.batch(l) } as unknown as D1Database;
    expect(await revisarMisAvisos({ ...env, DB }, dia)).toBe(2);
    expect(avisos).toHaveLength(1);
  });
});

describe("revisión final", () => {
  let auth: Record<string, string>;
  const pedir = (ruta: string, init?: RequestInit) => Promise.resolve(app.request(`https://worker.prueba${ruta}`, init ?? {}, env));
  beforeEach(async () => {
    auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
    await budget("X", "2026-12-10", "ALFA", 64, 100).run();
  });
  afterEach(() => vi.restoreAllMocks());

  it("pocas consultas aunque haya muchos avisos (límite de D1 por invocación)", async () => {
    for (let i = 0; i < 30; i++)
      await env.DB.prepare("INSERT INTO mis_avisos (concepto, por, equipo, condicion, cifra, creado) VALUES ('budget', 'subterritorio', 'ALFA', 'abajo', ?, '2026-12-01')").bind(i).run();
    const espia = vi.spyOn(env.DB, "prepare");
    const r = await pedir("/mis-avisos", { headers: auth });
    expect(r.status).toBe(200);
    expect(espia.mock.calls.length).toBeLessThan(20);
    espia.mockClear();
    await revisarMisAvisos(env, Date.parse("2026-12-15T10:00:00-06:00"));
    expect(espia.mock.calls.length).toBeLessThan(20);
  });
  it("50 reglas distintas de los cuatro conceptos: las lecturas no crecen con cada regla", async () => {
    const subs = Array.from({ length: 12 }, (_, i) => `SUB${i}`);
    const reglas: [string, string, string][] = [
      ...subs.flatMap((s) => [["budget", "subterritorio", s], ["ritmo", "subterritorio", s], ["financiamiento", "subterritorio", s]] as [string, string, string][]),
      ...subs.slice(0, 6).map((s) => ["compras", "subterritorio", s] as [string, string, string]),
      ...["CHASEP GLOBAL", "CHASEP", "MEJAB"].map((r) => ["compras", "red", r] as [string, string, string]),
      ...["UNO", "DOS", "TRES"].map((c) => ["compras", "compania", c] as [string, string, string]),
      ["financiamiento", "red", "CHASEP"], ["financiamiento", "red", "MEJAB"],
    ];
    expect(reglas).toHaveLength(50);
    await env.DB.batch([
      ...["UNO", "DOS", "TRES"].map((c) => env.DB.prepare("INSERT INTO hist_compania (id, nombre) VALUES (?1, ?1)").bind(c)),
      ...subs.flatMap((s, i) => [
        budget("X", "2026-12-15", s, 40 + i, 100),
        env.DB.prepare("INSERT INTO hist_sub (sub, red) VALUES (?, ?)").bind(s, i % 2 ? "MEJAB" : "CHASEP"),
        env.DB.prepare("INSERT INTO hist_dist (dist, sub, compania) VALUES (?, ?, ?)").bind(String(i), s, ["UNO", "DOS", "TRES"][i % 3]),
        hyc("202611", String(i), 100 + i, 0, 100, 0),
        env.DB.prepare("INSERT INTO fin_dist (red, periodo, dist, ord_fin, ord_tot) VALUES ('chasep', '2026-10', ?, ?, 100)").bind(String(i), 50 + i),
      ]),
      env.DB.prepare("INSERT INTO fin_territorio (red, periodo, financiamiento, fuente) VALUES ('chasep', '2026-09', 9, 'excel'), ('chasep', '2026-10', 41, 'excel'), ('mejab', '2026-10', 42, 'excel')"),
      // "Abajo de -1000": ninguna se cumple, así se miden solo las lecturas.
      ...reglas.map((r) => env.DB.prepare("INSERT INTO mis_avisos (concepto, por, equipo, condicion, cifra, creado) VALUES (?, ?, ?, 'abajo', -1000, '2026-12-01')").bind(...r)),
    ]);
    const c = contarConsultas(env.DB);
    const r = await app.request("https://worker.prueba/mis-avisos", { headers: auth }, { ...env, DB: c.db });
    const { avisos } = (await r.json()) as any;
    const valor = (concepto: string, equipo: string) => avisos.find((a: any) => a.concepto === concepto && a.equipo === equipo).actual.valor;
    expect(avisos.every((a: any) => a.actual.valor !== null)).toBe(true);
    expect([valor("budget", "SUB3"), valor("ritmo", "SUB0"), valor("compras", "SUB5"), valor("compras", "CHASEP GLOBAL"), valor("compras", "CHASEP"), valor("compras", "UNO"), valor("financiamiento", "SUB2"), valor("financiamiento", "CHASEP")])
      .toEqual([43, 82.6, 5, 5.5, 5, 4.5, 52, 41]);
    const lista = c.n();
    const cron = contarConsultas(env.DB);
    expect(await revisarMisAvisos({ ...env, DB: cron.db }, Date.parse("2026-12-15T10:00:00-06:00"))).toBe(0);
    const notas = contarConsultas(env.DB);
    await env.DB.prepare("UPDATE mis_avisos SET equipo = equipo || ' YA NO'").run();
    await revisarMisAvisos({ ...env, DB: notas.db }, Date.parse("2026-12-15T10:00:00-06:00"));
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM mis_avisos WHERE nota LIKE 'No encuentro%'").first<{ n: number }>())!.n).toBe(50);
    expect(lista).toBeLessThanOrEqual(15);
    expect(cron.n()).toBeLessThanOrEqual(15);
    expect(notas.n()).toBeLessThanOrEqual(15);
  });
  it("cambiar la regla borra también el último aviso", async () => {
    await env.DB.prepare("INSERT INTO mis_avisos (concepto, por, equipo, condicion, cifra, creado, ultimo_dato, ultimo_aviso) VALUES ('budget', 'subterritorio', 'ALFA', 'abajo', 70, '2026-12-01', '2026-12-10 X', '2026-12-10T18:00:00Z')").run();
    const id = (await env.DB.prepare("SELECT id FROM mis_avisos").first<{ id: number }>())!.id;
    const r = await pedir(`/mis-avisos/${id}`, { method: "PATCH", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ cifra: 60 }) });
    expect(((await r.json()) as any).aviso).toMatchObject({ ultimo_dato: null, ultimo_aviso: null });
  });
});

describe("budget vs ritmo (15-dic-2026: «las dos»)", () => {
  it("% de lo que debería llevar al día del corte, como Líderes", async () => {
    await budget("X", "2026-12-15", "ALFA", 40, 100).run();
    // 15 de 31 días = 48.4 % esperado; 40 / 48.4 = 82.6 % de su ritmo
    expect(await leerValor(env, "ritmo", "subterritorio", "alfa")).toEqual({ dato: "2026-12-15 X", etiqueta: "corte X15", valor: 82.6, existe: true });
    expect(await equiposDe(env, "ritmo")).toEqual([{ por: "subterritorio", equipo: "ALFA" }]);
  });
  it("se crea por la ruta", async () => {
    await budget("X", "2026-12-15", "ALFA", 40, 100).run();
    const r = await app.request("https://worker.prueba/mis-avisos", { method: "POST", headers: { Authorization: `Bearer ${await sesionDePrueba()}`, "Content-Type": "application/json" }, body: JSON.stringify({ concepto: "ritmo", por: "subterritorio", equipo: "ALFA", condicion: "abajo", cifra: 90 }) }, env);
    expect(r.status).toBe(201);
  });
});

describe("avisos libres", () => {
  let auth: Record<string, string>;
  const pedir = (ruta: string, init?: RequestInit) => Promise.resolve(app.request(`https://worker.prueba${ruta}`, init ?? {}, env));
  const json = (metodo: string, cuerpo: unknown) => ({ method: metodo, headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify(cuerpo) });
  const libre = { clase: "libre", texto: "Avísame si ALFA baja de lugar", entendido: "Te aviso cuando ALFA baje de lugar" };
  const regla = { concepto: "budget", por: "subterritorio", equipo: "ALFA", condicion: "abajo", cifra: 70 };
  const lista = async () => ((await (await pedir("/mis-avisos", { headers: auth })).json()) as any).avisos;
  const fila = (id: number) => env.DB.prepare("SELECT * FROM mis_avisos WHERE id = ?").bind(id).first<Record<string, any>>();
  const crearLibre = async (extra = "") => {
    const r = await env.DB.prepare(`INSERT INTO mis_avisos (clase, texto, entendido, concepto, por, equipo, condicion, cifra, creado${extra ? ", " + extra.split("=")[0] : ""}) VALUES ('libre', 'T', 'E', 'libre', '', '', '', 0, '2026-12-01'${extra ? ", " + extra.split("=")[1] : ""}) RETURNING id`).first<{ id: number }>();
    return r!.id;
  };
  beforeEach(async () => {
    auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
    await budget("X", "2026-12-10", "ALFA", 64, 100).run();
  });

  it("crea un libre y lo lista", async () => {
    const r = await pedir("/mis-avisos", json("POST", libre));
    expect(r.status).toBe(201);
    const l = await lista();
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ clase: "libre", texto: libre.texto, entendido: libre.entendido, cumple: false, actual: null, motivo: null });
    expect(await fila(l[0].id)).toMatchObject({ concepto: "libre", por: "", equipo: "", condicion: "", cifra: 0 });
  });
  it("libre: texto de 2 caracteres o entendido de 161 → 400", async () => {
    expect((await pedir("/mis-avisos", json("POST", { ...libre, texto: "ab" }))).status).toBe(400);
    expect((await pedir("/mis-avisos", json("POST", { ...libre, entendido: "x".repeat(161) }))).status).toBe(400);
    expect((await pedir("/mis-avisos", json("POST", { ...libre, entendido: "x".repeat(160) }))).status).toBe(201);
  });
  it("límite de 50 con mezcla", async () => {
    for (let i = 0; i < 25; i++) await env.DB.prepare("INSERT INTO mis_avisos (concepto, por, equipo, condicion, cifra, creado) VALUES ('budget', 'subterritorio', 'ALFA', 'abajo', ?, '2026-12-01')").bind(i).run();
    for (let i = 0; i < 25; i++) await crearLibre();
    const r = await pedir("/mis-avisos", json("POST", libre));
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: "limite" });
    expect((await pedir("/mis-avisos", json("POST", { ...regla, clase: "regla" }))).status).toBe(409);
  });
  it("la regla acepta clase opcional", async () => {
    expect((await pedir("/mis-avisos", json("POST", { ...regla, clase: "regla" }))).status).toBe(201);
    expect((await lista())[0]).toMatchObject({ clase: "regla", actual: { valor: 64 } });
  });
  it("reemplazo regla → libre borra el estado", async () => {
    await env.DB.prepare("INSERT INTO mis_avisos (concepto, por, equipo, condicion, cifra, creado, ultimo_dato, ultimo_aviso, nota) VALUES ('budget', 'subterritorio', 'ALFA', 'abajo', 70, '2026-12-01', '2026-12-10 X', '2026-12-10T18:00:00Z', 'n')").run();
    const id = (await lista())[0].id;
    const r = await pedir(`/mis-avisos/${id}`, json("PATCH", libre));
    expect(r.status).toBe(200);
    expect(((await r.json()) as any).aviso).toMatchObject({ clase: "libre", ultimo_aviso: null, ultimo_dato: null, nota: null, cumple: false });
    expect(await fila(id)).toMatchObject({ concepto: "libre", equipo: "", cifra: 0 });
  });
  it("reemplazo libre → regla", async () => {
    const id = await crearLibre("cumple=1");
    const r = await pedir(`/mis-avisos/${id}`, json("PATCH", { ...regla, clase: "regla" }));
    expect(((await r.json()) as any).aviso).toMatchObject({ clase: "regla", equipo: "ALFA", cumple: false, texto: null });
  });
  it("apagar conserva cumple y motivo", async () => {
    const id = await crearLibre("cumple=1");
    await env.DB.prepare("UPDATE mis_avisos SET motivo = 'M1', motivo_aviso = 'M0', ultimo_aviso = 'ya' WHERE id = ?").bind(id).run();
    const r = await pedir(`/mis-avisos/${id}`, json("PATCH", { activo: false }));
    expect(((await r.json()) as any).aviso).toMatchObject({ activo: false, cumple: true, motivo: "M1", motivo_aviso: "M0", opinable: true, ultimo_aviso: "ya", clase: "libre" });
  });
  it("No era esto: guarda el motivo del push (máx. 5) y calla si se sigue cumpliendo", async () => {
    const id = await crearLibre("cumple=1");
    for (let i = 1; i <= 6; i++) {
      await env.DB.prepare("UPDATE mis_avisos SET motivo = 'otro', motivo_aviso = ?, callado = 0 WHERE id = ?").bind(`M${i}`, id).run();
      expect((await lista())[0]).toMatchObject({ motivo_aviso: `M${i}`, opinable: true });
      expect((await pedir(`/mis-avisos/${id}`, json("PATCH", { opinion: "no" }))).status).toBe(200);
    }
    const f = await fila(id);
    expect(JSON.parse(f!.rechazos)).toEqual(["M2", "M3", "M4", "M5", "M6"]);
    expect(f).toMatchObject({ callado: 1, motivo_aviso: null, motivo: "otro" });
    expect((await lista())[0].opinable).toBe(false);
    // Ya opinó de ese push: otra vez no hay de qué.
    expect((await pedir(`/mis-avisos/${id}`, json("PATCH", { opinion: "no" }))).status).toBe(400);
  });
  it("No era esto cuando ya no se cumple: guarda el motivo sin callar", async () => {
    const id = await crearLibre("motivo_aviso='M1'");
    expect((await pedir(`/mis-avisos/${id}`, json("PATCH", { opinion: "no" }))).status).toBe(200);
    expect(await fila(id)).toMatchObject({ callado: 0, motivo_aviso: null, rechazos: '["M1"]' });
  });
  it("No era esto en una regla o un libre sin push por opinar → 400", async () => {
    await env.DB.prepare("INSERT INTO mis_avisos (concepto, por, equipo, condicion, cifra, creado, ultimo_aviso) VALUES ('budget', 'subterritorio', 'ALFA', 'abajo', 70, '2026-12-01', 'ya')").run();
    const idRegla = (await lista())[0].id;
    expect((await pedir(`/mis-avisos/${idRegla}`, json("PATCH", { opinion: "no" }))).status).toBe(400);
    const idLibre = await crearLibre("ultimo_aviso='ya'");
    expect((await pedir(`/mis-avisos/${idLibre}`, json("PATCH", { opinion: "no" }))).status).toBe(400);
  });
  it("reemplazar un libre borra motivo_aviso y evento", async () => {
    const id = await crearLibre("motivo_aviso='M1'");
    await env.DB.prepare("UPDATE mis_avisos SET evento = 1").run();
    expect((await pedir(`/mis-avisos/${id}`, json("PATCH", libre))).status).toBe(200);
    expect(await fila(id)).toMatchObject({ motivo_aviso: null, evento: 0 });
  });
  it("revisarMisAvisos ignora libres", async () => {
    const pushes = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 201 }));
    await crearLibre();
    expect(await revisarMisAvisos(env, Date.parse("2026-12-15T10:00:00-06:00"))).toBe(0);
    expect(pushes).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});
