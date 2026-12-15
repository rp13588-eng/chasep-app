import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { forzarRespuestaClaude, peticionesClaude, reiniciarClaudeSimulado } from "../src/claude-simulado";
import { app } from "../src/index";
import { validarPropuesta } from "../src/mis-avisos-entender";
import { sesionDePrueba } from "./ayudas";

const E = { ...env, CLAUDE_SIMULADO: "1" } as Cloudflare.Env;
let auth: Record<string, string>;
const entender = (texto: unknown, entorno = E) =>
  Promise.resolve(
    app.request("https://worker.prueba/mis-avisos/entender", { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ texto }) }, entorno),
  );
const cuantos = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM mis_avisos").first<{ n: number }>())!.n;

beforeEach(async () => {
  await env.DB.batch(["hist_budget", "hist_sub", "hist_dist", "mis_avisos"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  await env.DB.prepare("INSERT INTO hist_budget (corte, fecha, sub, compras, meta) VALUES ('X', '2026-12-10', 'ALFA', 64, 100)").run();
  auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
  reiniciarClaudeSimulado();
});

describe("POST /mis-avisos/entender", () => {
  it("regla con equipo real", async () => {
    const r = await entender("avísame si ALFA va abajo de 70 % del budget");
    expect(r.status).toBe(200);
    expect((await r.json<any>()).propuesta).toEqual({ clase: "regla", concepto: "budget", por: "subterritorio", equipo: "ALFA", condicion: "abajo", cifra: 70 });
  });
  it("regla con equipo inexistente → no", async () => {
    const r = await entender("avísame si ZETA va abajo de 70 % del budget");
    expect((await r.json<any>()).propuesta).toEqual({ clase: "no", razon: "No encontré a ZETA." });
  });
  it("libre", async () => {
    const p = (await (await entender("avísame si ALFA baja de lugar")).json<any>()).propuesta;
    expect(p.clase).toBe("libre");
    expect(p.texto).toBe("avísame si ALFA baja de lugar");
    expect(p.entendido).toContain("ALFA");
  });
  it("no", async () => {
    expect((await (await entender("avísame del clima")).json<any>()).propuesta.clase).toBe("no");
  });
  it("manda el texto entre etiquetas y el sistema empieza con Entiendes avisos", async () => {
    await entender("avísame si ALFA baja de lugar");
    const p = peticionesClaude()[0] as any;
    expect(p.system.startsWith("Entiendes avisos")).toBe(true);
    expect(p.messages[0].content).toContain("<aviso>\navísame si ALFA baja de lugar\n</aviso>");
  });
  it("el sistema no lista los reportes privados y dice que Mis bonos no se vigila", async () => {
    await entender("avísame si ALFA baja de lugar");
    const sistema = (peticionesClaude()[0] as any).system as string;
    const lista = /los reportes \(([^)]*)\)/.exec(sistema)![1];
    expect(lista).not.toContain("Mis bonos");
    expect(sistema).toContain("Mis bonos");
    expect(sistema).toMatch(/Mis bonos[^.]*no se puede vigilar[^.]*"no"/);
  });
  it("regla con equipo vacío: razón clara", async () => {
    const base = { clase: "regla", concepto: "budget", por: "subterritorio", equipo: "  ", condicion: "abajo", cifra: 70, texto: "", entendido: "", razon: "" } as const;
    expect(await validarPropuesta(E, base, "x")).toEqual({ clase: "no", razon: "No entendí de qué equipo hablas." });
  });
  it("validarPropuesta no acepta cifra 5000 en una regla", async () => {
    const base = { clase: "regla", concepto: "budget", por: "subterritorio", equipo: "ALFA", condicion: "abajo", cifra: 5000, texto: "", entendido: "", razon: "" } as const;
    expect(await validarPropuesta(E, base, "x")).toEqual({ clase: "no", razon: "No entendí la cifra." });
  });
  it("400 con texto de 2", async () => {
    expect((await entender("ab")).status).toBe(400);
    expect((await entender(123)).status).toBe(400);
  });
  it("503 sin Claude", async () => {
    const r = await entender("avísame si ALFA baja", { ...env, CLAUDE_SIMULADO: "0", ANTHROPIC_API_KEY: "" } as Cloudflare.Env);
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ error: "sin_claude" });
  });
  it("502 si Claude falla", async () => {
    forzarRespuestaClaude(new Response(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "x" } }), { status: 400 }));
    const r = await entender("avísame si ALFA baja");
    expect(r.status).toBe(502);
    expect(await r.json()).toEqual({ error: "claude" });
  });
  it("no crea nada", async () => {
    await entender("avísame si ALFA va abajo de 70 % del budget");
    await entender("avísame si ALFA baja de lugar");
    expect(await cuantos()).toBe(0);
  });
  it("sin sesión, 401", async () => {
    auth = {};
    expect((await entender("avísame si ALFA baja")).status).toBe(401);
  });
});
