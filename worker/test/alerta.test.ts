import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cuandoCdmx } from "../src/recordatorios";
import { conToken, pedir, sesionDePrueba, suscripcionDePrueba } from "./ayudas";

const json = (h: Record<string, string>) => ({ ...h, "Content-Type": "application/json" });
const alertar = (b: unknown, h = conToken()) => pedir("/ingest/alerta", { method: "POST", headers: json(h), body: JSON.stringify(b) });
const ALERTA = { id: "apple-w0000000001-90001", titulo: "⚠️ Apple: verifica tu pago", cuerpo: "Pedido W0000000001\nVerifica tu pago antes del 31-dic.", link: "https://secure.store.apple.com/mx/shop/order/list/", recordatorio: true };
let pushes: string[];

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM recordatorios_orden"),
    env.DB.prepare("DELETE FROM suscripciones"),
    env.DB.prepare("DELETE FROM cards WHERE id LIKE 'vigia-%'"),
  ]);
  // Silencio todo el día: la alerta suena igual.
  await env.DB.prepare("UPDATE config SET valor = ? WHERE clave = 'silencio'").bind(JSON.stringify({ activo: true, inicio: "00:00", fin: "23:59" })).run();
  pushes = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
    pushes.push(String(url));
    return new Response(null, { status: 201 });
  });
  const auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
  expect((await pedir("/subscribe", { method: "POST", headers: json(auth), body: JSON.stringify(await suscripcionDePrueba("https://web.push.apple.com/iphone")) })).status).toBe(201);
});
afterEach(() => vi.restoreAllMocks());

describe("POST /ingest/alerta", () => {
  it("deja la tarjeta en Avisos, manda el push aun en el silencio y pide el recordatorio con prioridad alta", async () => {
    const antes = Date.now();
    const r = await alertar(ALERTA);
    expect(r.status).toBe(201);
    expect(await r.json()).toEqual({ id: "vigia-apple-w0000000001-90001", creada: true });
    const card = await env.DB.prepare("SELECT tipo, titulo, estado, pie, link FROM cards WHERE id = ?").bind("vigia-apple-w0000000001-90001").first<any>();
    expect(card).toMatchObject({ tipo: "avisos", titulo: "⚠️ Apple: verifica tu pago", estado: "aviso", link: ALERTA.link });
    expect(card.pie).toContain("31-dic");
    expect(pushes).toEqual(["https://web.push.apple.com/iphone"]);
    const o = await env.DB.prepare("SELECT uid, vence, hora, prioridad FROM recordatorios_orden").all<any>();
    const c = cuandoCdmx(antes);
    expect(o.results).toHaveLength(1);
    expect(o.results[0]).toMatchObject({ uid: "vigia-apple-w0000000001-90001", prioridad: 1, vence: c.dia });
    expect(o.results[0].hora).toMatch(/^\d{2}:\d{2}$/);
  });

  it("el mismo id avisa una sola vez", async () => {
    expect((await alertar(ALERTA)).status).toBe(201);
    const r = await alertar({ ...ALERTA, titulo: "otra vez" });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ id: "vigia-apple-w0000000001-90001", creada: false });
    expect(pushes).toHaveLength(1);
    expect((await env.DB.prepare("SELECT count(*) n FROM recordatorios_orden").first<any>()).n).toBe(1);
  });

  it("sin recordatorio solo tarjeta y push", async () => {
    expect((await alertar({ id: "x-1", titulo: "Hola", cuerpo: "" })).status).toBe(201);
    expect(pushes).toHaveLength(1);
    expect((await env.DB.prepare("SELECT count(*) n FROM recordatorios_orden").first<any>()).n).toBe(0);
  });

  it("pide el token de ingesta y valida los campos", async () => {
    expect((await alertar(ALERTA, {})).status).toBe(401);
    expect((await alertar({ ...ALERTA, id: "Con Mayúsculas" })).status).toBe(400);
    expect((await alertar({ ...ALERTA, titulo: "" })).status).toBe(400);
    expect((await alertar({ ...ALERTA, link: "javascript:alert(1)" })).status).toBe(400);
    expect((await alertar({ ...ALERTA, recordatorio: "sí" })).status).toBe(400);
    expect(pushes).toHaveLength(0);
  });
});
