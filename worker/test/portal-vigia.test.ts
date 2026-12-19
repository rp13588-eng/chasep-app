import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { alCronAvisos } from "../src/index";
import {
  CORTE_LLEGA_MS, cargarResultado, fallas, lineas, resultadoNuevo, vigilarPortal, type ResultadoPortal,
} from "../src/portal-vigia";
import { conToken, contarConsultas, pedir, sesionDePrueba, suscripcionDePrueba } from "./ayudas";

type Estado = { pedido: string | null; corte_pedido: boolean; lineas: { texto: string; nivel: string }[]; pendiente: boolean };

let auth: Record<string, string>;
let pushes: string[];

const json = (extra: Record<string, string>) => ({ ...extra, "Content-Type": "application/json" });
const ordenar = async (corte = true) =>
  (await (await pedir("/portal/abrir", { method: "POST", headers: json(auth), body: JSON.stringify({ corte }) })).json<{ pedido: string }>()).pedido;
const contestar = (cuerpo: Record<string, unknown>) =>
  pedir("/ingest/portal/resultado", { method: "POST", headers: json(conToken()), body: JSON.stringify(cuerpo) });
const estado = async () => (await pedir("/portal/estado", { headers: auth })).json<Estado>();
/** Una orden de hace `ms` milisegundos, con lo que ya haya contestado la Mac. */
async function ordenDeHace(ms: number, extra: Partial<ResultadoPortal> = {}): Promise<string> {
  const pedido = new Date(Date.now() - ms).toISOString();
  const r = { ...resultadoNuevo(pedido, true), ...extra };
  await env.DB.prepare(
    "INSERT INTO config (clave, valor, actualizado) VALUES ('portal_resultado', ?1, ?2) ON CONFLICT (clave) DO UPDATE SET valor = excluded.valor",
  ).bind(JSON.stringify(r), pedido).run();
  await env.DB.prepare(
    "INSERT INTO config (clave, valor, actualizado) VALUES ('portal_abrir', ?1, ?1) ON CONFLICT (clave) DO UPDATE SET valor = excluded.valor",
  ).bind(pedido).run();
  return pedido;
}
const esperarAvisos = () => new Promise((x) => setTimeout(x, 50));

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM config WHERE clave IN ('portal_abrir', 'portal_corte', 'portal_resultado')"),
    env.DB.prepare("DELETE FROM llegadas"),
    env.DB.prepare("DELETE FROM suscripciones"),
    env.DB.prepare("UPDATE config SET valor = '{\"activo\":false,\"inicio\":\"22:00\",\"fin\":\"07:00\"}' WHERE clave = 'silencio'"),
  ]);
  auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
  pushes = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
    pushes.push(String(url));
    return new Response(null, { status: 201 });
  });
  const r = await pedir("/subscribe", {
    method: "POST",
    headers: json(auth),
    body: JSON.stringify(await suscripcionDePrueba("https://web.push.apple.com/iphone")),
  });
  expect(r.status).toBe(201);
});
afterEach(() => vi.restoreAllMocks());

describe("lo que contesta la Mac a cada orden del portal", () => {
  it("las rutas piden sesión (estado) o el token de ingesta (respuesta)", async () => {
    expect((await pedir("/portal/estado")).status).toBe(401);
    expect((await pedir("/portal/estado", { headers: conToken() })).status).toBe(401);
    expect((await pedir("/ingest/portal/resultado", { method: "POST", headers: auth })).status).toBe(401);
  });

  it("sin ninguna orden no hay nada que mostrar", async () => {
    expect(await estado()).toEqual({ pedido: null, corte_pedido: false, lineas: [], pendiente: false });
  });

  it("recién pedida: esperando a la Mac; luego portal al frente y corte arrancado, sin push", async () => {
    const pedido = await ordenar();
    let e = await estado();
    expect(e.pedido).toBe(pedido);
    expect(e.pendiente).toBe(true);
    expect(e.lineas).toEqual([{ texto: "Esperando a la Mac mini…", nivel: "espera" }]);

    expect((await contestar({ pedido, portal: "al_frente", corte: "pedido" })).status).toBe(200);
    e = await estado();
    expect(e.lineas.map((l) => l.nivel)).toEqual(["ok", "espera"]);
    expect(e.lineas[0].texto).toBe("Chrome quedó al frente en el portal");

    await contestar({ pedido, corte: "arrancada" });
    e = await estado();
    expect(e.pendiente).toBe(false);
    expect(e.lineas[1]).toEqual({ texto: "Corte arrancado: sale en cuanto inicies sesión", nivel: "ok" });
    await esperarAvisos();
    expect(pushes).toEqual([]);
  });

  it("un \"pedido\" que llega tarde no tapa lo que ya contestó la tarea", async () => {
    const pedido = await ordenar();
    await contestar({ pedido, portal: "al_frente", corte: "ya_corre" });
    await contestar({ pedido, corte: "pedido" });
    expect((await cargarResultado(env.DB))?.corte).toBe("ya_corre");
  });

  it("si la Mac contesta una falla, el push sale en seguida y una sola vez", async () => {
    const pedido = await ordenar();
    await contestar({ pedido, portal: "nueva", portal_detalle: "sin permiso para controlar Chrome", corte: "error", corte_detalle: "no encontré Claude Code en la Mac" });
    await esperarAvisos();
    expect(pushes).toHaveLength(1);
    const e = await estado();
    expect(e.lineas).toEqual([
      { texto: "Se abrió una pestaña nueva del portal: sin permiso para controlar Chrome", nivel: "ok" },
      { texto: "No se pudo pedir el corte: no encontré Claude Code en la Mac", nivel: "falla" },
    ]);
    // Repetir la misma respuesta no vuelve a avisar.
    await contestar({ pedido, corte: "error", corte_detalle: "no encontré Claude Code en la Mac" });
    await esperarAvisos();
    expect(pushes).toHaveLength(1);
    expect((await cargarResultado(env.DB))?.avisos).toEqual(["corte"]);
  });

  it("la respuesta de una orden vieja se ignora; un código desconocido es 400", async () => {
    const vieja = await ordenar();
    await new Promise((x) => setTimeout(x, 5));
    await ordenar();
    const r = await contestar({ pedido: vieja, portal: "error" });
    expect(await r.json()).toEqual({ ok: true, guardado: false });
    expect((await cargarResultado(env.DB))?.portal).toBeNull();
    const actual = (await cargarResultado(env.DB))!.pedido;
    expect((await contestar({ pedido: actual, portal: "abrir-otra-cosa" })).status).toBe(400);
    expect((await contestar({ pedido: actual })).status).toBe(400);
  });

  it("solo abrir el portal: no hay renglón del corte", async () => {
    const pedido = await ordenar(false);
    await contestar({ pedido, portal: "al_frente" });
    expect((await estado()).lineas).toEqual([{ texto: "Chrome quedó al frente en el portal", nivel: "ok" }]);
  });

  it("una orden que le llegó vencida a la Mac es falla y no habla del corte", async () => {
    const pedido = await ordenar();
    await contestar({ pedido, portal: "vencida" });
    const e = await estado();
    expect(e.lineas).toHaveLength(1);
    expect(e.lineas[0].nivel).toBe("falla");
    await esperarAvisos();
    expect(pushes).toHaveLength(1);
  });
});

describe("el cron vigila la última orden", () => {
  it("3 min sin respuesta de la Mac: push una vez", async () => {
    await ordenDeHace(4 * 60_000);
    expect(await vigilarPortal(env, Date.now())).toEqual(["sin_respuesta"]);
    expect(pushes).toHaveLength(1);
    expect(await vigilarPortal(env, Date.now())).toEqual([]);
    expect(pushes).toHaveLength(1);
    expect((await estado()).lineas[0]).toEqual({ texto: "La Mac mini no contestó: ¿está apagada o sin internet?", nivel: "falla" });
  });

  it("antes de 3 min no avisa nada", async () => {
    await ordenDeHace(60_000);
    expect(await vigilarPortal(env, Date.now())).toEqual([]);
    expect(pushes).toEqual([]);
  });

  it("la tarea no contestó en 10 min: push", async () => {
    await ordenDeHace(11 * 60_000, { portal: "al_frente", corte: "pedido" });
    expect(await vigilarPortal(env, Date.now())).toEqual(["corte_sin_respuesta"]);
  });

  it("2 h después de arrancar el corte sin CHASEP interno: push; si llegó, nada", async () => {
    const pedido = await ordenDeHace(CORTE_LLEGA_MS + 60_000, { portal: "al_frente", corte: "arrancada" });
    expect(await vigilarPortal(env, Date.now())).toEqual(["no_llego"]);
    expect(pushes).toHaveLength(1);

    await ordenDeHace(CORTE_LLEGA_MS + 60_000, { portal: "al_frente", corte: "arrancada" });
    const llego = new Date(Date.parse(pedido) + 30 * 60_000).toISOString();
    await env.DB.prepare("INSERT INTO llegadas (card_id, tipo, en) VALUES ('chasep_interno-x', 'chasep_interno', ?)").bind(llego).run();
    expect(await vigilarPortal(env, Date.now())).toEqual([]);
    expect(pushes).toHaveLength(1);
    expect((await estado()).lineas.at(-1)).toEqual({ texto: "El corte de CHASEP interno ya llegó", nivel: "ok" });
  });

  it("en silencio anota la falla y no manda push (no se repite después)", async () => {
    await env.DB.prepare("UPDATE config SET valor = '{\"activo\":true,\"inicio\":\"00:00\",\"fin\":\"23:59\"}' WHERE clave = 'silencio'").run();
    await ordenDeHace(5 * 60_000);
    expect(await vigilarPortal(env, Date.now())).toEqual([]);
    expect(pushes).toEqual([]);
    expect((await cargarResultado(env.DB))?.avisos).toEqual(["sin_respuesta"]);
  });

  it("sin orden, o vieja de más de 6 h, es una sola consulta y nada más", async () => {
    const c = contarConsultas(env.DB);
    expect(await vigilarPortal({ ...env, DB: c.db }, Date.now())).toEqual([]);
    expect(c.n()).toBe(1);
    await ordenDeHace(7 * 3_600_000);
    const c2 = contarConsultas(env.DB);
    expect(await vigilarPortal({ ...env, DB: c2.db }, Date.now())).toEqual([]);
    expect(c2.n()).toBe(1);
  });

  it("el segundo cron corre la vigilancia aunque no haya avisos libres", async () => {
    await ordenDeHace(4 * 60_000);
    await alCronAvisos(env, Date.now());
    expect(pushes).toHaveLength(1);
  });
});

describe("fallas y renglones (lógica pura)", () => {
  const base = resultadoNuevo("2026-12-19T16:00:00.000Z", true);
  const t0 = Date.parse(base.pedido);
  it("orden sin corte: el corte nunca falla", () => {
    const r = { ...base, corte_pedido: false, portal: "al_frente" as const };
    expect(fallas(r, t0 + CORTE_LLEGA_MS * 2, false)).toEqual([]);
    expect(lineas(r, t0, null)).toHaveLength(1);
  });
  it("corte \"reciente\" también espera que llegue el reporte", () => {
    const r = { ...base, portal: "al_frente" as const, corte: "reciente" as const };
    expect(fallas(r, t0 + CORTE_LLEGA_MS, false)).toEqual(["no_llego"]);
    expect(fallas(r, t0 + CORTE_LLEGA_MS - 1, false)).toEqual([]);
  });
});
