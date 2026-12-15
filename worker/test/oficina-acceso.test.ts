import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/index";
import { sesionDePrueba } from "./ayudas";
import { altaOficina, limpiarOficina, pedirO } from "./oficina-ayudas";

const OFICINA = "https://chasep-oficina.pages.dev";
let alex: Record<string, string>;

beforeEach(async () => {
  await limpiarOficina();
  alex = { Authorization: `Bearer ${await sesionDePrueba()}`, "Content-Type": "application/json" };
});

const entrar = (cuerpo: unknown) => pedirO("/oficina/entrar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo) });

describe("alta de equipo", () => {
  it("un código vale una vez y da equipo, secreto y token", async () => {
    const r = await pedirO("/oficina/admin/codigo", { method: "POST", headers: alex });
    expect(r.status).toBe(200);
    const { codigo } = (await r.json()) as { codigo: string };
    const alta = await pedirO("/oficina/alta", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ codigo, nombre: "iPhone de oficina", pin: "482913" }) });
    expect(alta.status).toBe(201);
    const a = (await alta.json()) as { equipo: string; secreto: string; token: string };
    expect(a.secreto).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a.token.length).toBeGreaterThan(20);
    const otra = await pedirO("/oficina/alta", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ codigo, nombre: "Otro", pin: "111111" }) });
    expect(otra.status).toBe(401);
  });
  it("un código vencido no sirve y el PIN debe ser de 6 dígitos", async () => {
    const { codigo } = (await (await pedirO("/oficina/admin/codigo", { method: "POST", headers: alex })).json()) as { codigo: string };
    const malPin = await pedirO("/oficina/alta", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ codigo, nombre: "X", pin: "12ab" }) });
    expect(malPin.status).toBe(400);
    await env.DB.prepare("UPDATE oficina_codigos SET vence = '2000-01-01T00:00:00.000Z'").run();
    const r = await pedirO("/oficina/alta", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ codigo, nombre: "X", pin: "123456" }) });
    expect(r.status).toBe(401);
  });
});

describe("entrada con PIN", () => {
  it("PIN correcto da token; 5 fallos bloquean aunque luego sea correcto; Alejandro desbloquea", async () => {
    const a = await altaOficina("482913");
    expect((await entrar({ equipo: a.equipo, secreto: a.secreto, pin: "482913" })).status).toBe(200);
    const f1 = await entrar({ equipo: a.equipo, secreto: a.secreto, pin: "000000" });
    expect(f1.status).toBe(401);
    expect(((await f1.json()) as { quedan: number }).quedan).toBe(4);
    for (let i = 0; i < 3; i++) await entrar({ equipo: a.equipo, secreto: a.secreto, pin: "000000" });
    expect((await entrar({ equipo: a.equipo, secreto: a.secreto, pin: "000000" })).status).toBe(423);
    expect((await entrar({ equipo: a.equipo, secreto: a.secreto, pin: "482913" })).status).toBe(423);
    const lista = (await (await pedirO("/oficina/admin/equipos", { headers: alex })).json()) as { equipos: any[] };
    expect(lista.equipos[0]).toMatchObject({ id: a.equipo, bloqueado: true });
    expect(JSON.stringify(lista)).not.toMatch(/hash|pin_sal|secreto/);
    expect((await pedirO(`/oficina/admin/equipos/${a.equipo}/desbloquear`, { method: "POST", headers: alex })).status).toBe(200);
    expect((await entrar({ equipo: a.equipo, secreto: a.secreto, pin: "482913" })).status).toBe(200);
  });
  it("sin el secreto del equipo el PIN no sirve ni cuenta intentos", async () => {
    const a = await altaOficina("482913");
    for (let i = 0; i < 6; i++) expect((await entrar({ equipo: a.equipo, secreto: "x".repeat(43), pin: "482913" })).status).toBe(401);
    expect((await entrar({ equipo: a.equipo, secreto: a.secreto, pin: "482913" })).status).toBe(200);
  });
  it("cerrar el equipo invalida su sesión", async () => {
    const a = await altaOficina("482913");
    expect((await pedirO("/oficina/inicio", { headers: { Authorization: `Bearer ${a.token}` } })).status).toBe(200);
    expect((await pedirO(`/oficina/admin/equipos/${a.equipo}`, { method: "DELETE", headers: alex })).status).toBe(204);
    expect((await pedirO("/oficina/inicio", { headers: { Authorization: `Bearer ${a.token}` } })).status).toBe(401);
    expect((await entrar({ equipo: a.equipo, secreto: a.secreto, pin: "482913" })).status).toBe(401);
  });
});

describe("las dos sesiones no se cruzan", () => {
  it("token de oficina no abre rutas de Alejandro y al revés", async () => {
    const a = await altaOficina("482913");
    expect((await pedirO("/cards", { headers: { Authorization: `Bearer ${a.token}` } })).status).toBe(401);
    expect((await pedirO("/oficina/admin/equipos", { headers: { Authorization: `Bearer ${a.token}` } })).status).toBe(401);
    expect((await pedirO("/oficina/inicio", { headers: alex })).status).toBe(401);
  });
  it("la sesión de oficina vence a las 12 h", async () => {
    const a = await altaOficina("482913");
    await env.DB.prepare("UPDATE oficina_sesiones SET expira = '2000-01-01T00:00:00.000Z'").run();
    expect((await pedirO("/oficina/inicio", { headers: { Authorization: `Bearer ${a.token}` } })).status).toBe(401);
  });
});

describe("CORS", () => {
  const origen = async (ruta: string) =>
    (await Promise.resolve(app.request(`https://worker.prueba${ruta}`, { method: "OPTIONS", headers: { Origin: OFICINA, "Access-Control-Request-Method": "GET" } }, env))).headers.get("Access-Control-Allow-Origin");
  it("la app de oficina solo puede llamar a /oficina/* (menos admin)", async () => {
    expect(await origen("/oficina/inicio")).toBe(OFICINA);
    expect(await origen("/oficina/admin/equipos")).not.toBe(OFICINA);
    expect(await origen("/cards")).not.toBe(OFICINA);
  });
});

describe("push de los equipos de oficina", () => {
  it("suscribe con la sesión de oficina, valida el servicio de push y se puede quitar", async () => {
    const { suscripcionDePrueba } = await import("./ayudas");
    const { altaOficina, conOficina, limpiarOficina, pedirO } = await import("./oficina-ayudas");
    await limpiarOficina();
    const h = conOficina((await altaOficina()).token);
    expect(((await (await pedirO("/oficina/vapid")).json()) as any).publica).toBeTruthy();
    const s = await suscripcionDePrueba("https://web.push.apple.com/ella");
    expect((await pedirO("/oficina/suscribir", { method: "POST", body: JSON.stringify(s) })).status).toBe(401);
    expect((await pedirO("/oficina/suscribir", { method: "POST", headers: h, body: JSON.stringify({ ...s, endpoint: "https://malo.ejemplo/x" }) })).status).toBe(400);
    expect((await pedirO("/oficina/suscribir", { method: "POST", headers: h, body: JSON.stringify(s) })).status).toBe(201);
    expect((await pedirO("/oficina/suscribir", { method: "POST", headers: h, body: JSON.stringify(s) })).status).toBe(201);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM oficina_suscripciones").first("n")).toBe(1);
    expect((await pedirO("/oficina/suscribir", { method: "DELETE", headers: h, body: JSON.stringify({ endpoint: s.endpoint }) })).status).toBe(200);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM oficina_suscripciones").first("n")).toBe(0);
  });
});
