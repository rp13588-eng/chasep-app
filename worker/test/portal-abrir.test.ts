import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { conToken, pedir, sesionDePrueba } from "./ayudas";

type Orden = { pedido: string | null; hace_s: number | null; corte: boolean };

let auth: Record<string, string>;

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM config WHERE clave IN ('portal_abrir', 'portal_corte')").run();
  auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
});

const orden = async () => (await pedir("/ingest/portal", { headers: conToken() })).json<Orden>();

describe("orden de abrir el portal en la Mac mini", () => {
  it("pedirla exige sesión y leerla exige el token de ingesta", async () => {
    expect((await pedir("/portal/abrir", { method: "POST" })).status).toBe(401);
    expect((await pedir("/portal/abrir", { method: "POST", headers: conToken() })).status).toBe(401);
    expect((await pedir("/ingest/portal")).status).toBe(401);
    expect((await pedir("/ingest/portal", { headers: auth })).status).toBe(401);
  });

  it("sin ninguna orden, no hay nada que abrir", async () => {
    expect(await orden()).toEqual({ pedido: null, hace_s: null, corte: false });
  });

  it("la app la pide y el watcher la lee con su edad en segundos", async () => {
    const r = await pedir("/portal/abrir", { method: "POST", headers: auth });
    expect(r.status).toBe(200);
    const { pedido } = await r.json<{ ok: boolean; pedido: string }>();
    expect(Date.parse(pedido)).toBeGreaterThan(Date.now() - 5000);
    const o = await orden();
    expect(o.pedido).toBe(pedido);
    expect(o.hace_s).toBeGreaterThanOrEqual(0);
    expect(o.hace_s).toBeLessThan(5);
    expect(o.corte).toBe(false);
  });

  it("con { corte: true } la orden pide también el corte; la siguiente orden sin él ya no lo pide", async () => {
    const json = { ...auth, "Content-Type": "application/json" };
    const r = await pedir("/portal/abrir", { method: "POST", headers: json, body: JSON.stringify({ corte: true }) });
    expect((await r.json<{ corte: boolean }>()).corte).toBe(true);
    expect((await orden()).corte).toBe(true);
    await new Promise((x) => setTimeout(x, 5));
    await pedir("/portal/abrir", { method: "POST", headers: auth });
    expect((await orden()).corte).toBe(false);
    // Solo un true de verdad cuenta.
    await pedir("/portal/abrir", { method: "POST", headers: json, body: JSON.stringify({ corte: "sí" }) });
    expect((await orden()).corte).toBe(false);
  });

  it("una orden vieja dice cuánto lleva: el watcher no la corre", async () => {
    const hace10min = new Date(Date.now() - 600_000).toISOString();
    await env.DB
      .prepare("INSERT INTO config (clave, valor, actualizado) VALUES ('portal_abrir', ?1, ?1)")
      .bind(hace10min)
      .run();
    const o = await orden();
    expect(o.pedido).toBe(hace10min);
    expect(o.hace_s).toBeGreaterThanOrEqual(600);
  });

  it("no lleva datos: un cuerpo cualquiera no cambia nada, y la config de la app sigue igual", async () => {
    const antes = await (await pedir("/config", { headers: auth })).text();
    const r = await pedir("/portal/abrir", {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ url: "https://otro.sitio/", comando: "rm -rf" }),
    });
    expect(r.status).toBe(200);
    expect(Object.keys(await orden()).sort()).toEqual(["corte", "hace_s", "pedido"]);
    expect((await orden()).corte).toBe(false);
    expect(await (await pedir("/config", { headers: auth })).text()).toBe(antes);
  });
});
