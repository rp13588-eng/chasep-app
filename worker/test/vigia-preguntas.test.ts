import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { conToken, pedir, sesionDePrueba, suscripcionDePrueba } from "./ayudas";

const json = (h: Record<string, string>) => ({ ...h, "Content-Type": "application/json" });
const PREGUNTA = { id: "abc123", titulo: "¿Agendo esto? Persona Uno: Comida · 29-12 14:00", cuerpo: "Chat Persona Uno\n25-12 18:00 · Persona Uno: ¿comemos el lunes a las 2?" };
const preguntar = (b: unknown, h = conToken()) => pedir("/ingest/vigia/pregunta", { method: "POST", headers: json(h), body: JSON.stringify(b) });
let pushes: string[];
let sesion: Record<string, string>;

const silencio = (activo: boolean) =>
  env.DB.prepare("UPDATE config SET valor = ? WHERE clave = 'silencio'").bind(JSON.stringify({ activo, inicio: "00:00", fin: "23:59" })).run();
const contestar = (id: string, respuesta: unknown) =>
  pedir(`/vigia/respuesta/${id}`, { method: "POST", headers: json(sesion), body: JSON.stringify({ respuesta }) });
const respuestas = async () => (await (await pedir("/ingest/vigia/respuestas", { headers: conToken() })).json<any>()).respuestas;

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM suscripciones"),
    env.DB.prepare("DELETE FROM vigia_preguntas"),
    env.DB.prepare("DELETE FROM avisos_pendientes"),
    env.DB.prepare("DELETE FROM cards WHERE id LIKE 'vigia-%'"),
  ]);
  await silencio(false);
  pushes = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
    pushes.push(String(url));
    return new Response(null, { status: 201 });
  });
  sesion = { Authorization: `Bearer ${await sesionDePrueba()}` };
  expect((await pedir("/subscribe", { method: "POST", headers: json(sesion), body: JSON.stringify(await suscripcionDePrueba("https://web.push.apple.com/iphone")) })).status).toBe(201);
});
afterEach(() => vi.restoreAllMocks());

describe("vigía: ¿Agendo esto?", () => {
  it("deja la tarjeta en Avisos con la pregunta abierta y manda un push", async () => {
    const r = await preguntar(PREGUNTA);
    expect(r.status).toBe(201);
    expect(await r.json()).toEqual({ id: "vigia-q-abc123", creada: true });
    const card = await env.DB.prepare("SELECT tipo, estado, pie FROM cards WHERE id = 'vigia-q-abc123'").first<any>();
    expect(card).toMatchObject({ tipo: "avisos", estado: "aviso" });
    expect(card.pie).toContain("comemos el lunes");
    expect(pushes).toEqual(["https://web.push.apple.com/iphone"]);
    const d = await (await pedir("/cards/vigia-q-abc123", { headers: sesion })).json<any>();
    expect(d.vigia).toEqual({ respuesta: null, aplicado: false });
  });

  it("en el silencio no suena: queda para el resumen", async () => {
    await silencio(true);
    expect((await preguntar(PREGUNTA)).status).toBe(201);
    expect(pushes).toHaveLength(0);
    expect((await env.DB.prepare("SELECT count(*) n FROM avisos_pendientes WHERE card_id = 'vigia-q-abc123'").first<any>()).n).toBe(1);
  });

  it("el mismo id pregunta una sola vez", async () => {
    expect((await preguntar(PREGUNTA)).status).toBe(201);
    const r = await preguntar({ ...PREGUNTA, titulo: "otra" });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ id: "vigia-q-abc123", creada: false });
    expect(pushes).toHaveLength(1);
  });

  it("Sí llega al vigía; tras aplicarla ya no se puede cambiar", async () => {
    await preguntar(PREGUNTA);
    expect(await respuestas()).toEqual([]);
    const r = await contestar("vigia-q-abc123", "si");
    expect(r.status).toBe(200);
    expect(await respuestas()).toEqual([{ id: "abc123", respuesta: "si" }]);
    expect((await env.DB.prepare("SELECT visto_en FROM cards WHERE id = 'vigia-q-abc123'").first<any>()).visto_en).toBeTruthy();
    const ok = await pedir("/ingest/vigia/aplicadas", { method: "POST", headers: json(conToken()), body: JSON.stringify({ ids: ["abc123"] }) });
    expect(ok.status).toBe(200);
    expect(await respuestas()).toEqual([]);
    expect((await contestar("vigia-q-abc123", "no")).status).toBe(409);
    const d = await (await pedir("/cards/vigia-q-abc123", { headers: sesion })).json<any>();
    expect(d.vigia).toEqual({ respuesta: "si", aplicado: true });
  });

  it("deshacer antes de que la aplique: vuelve a quedar abierta", async () => {
    await preguntar(PREGUNTA);
    await contestar("vigia-q-abc123", "no");
    expect(await respuestas()).toEqual([{ id: "abc123", respuesta: "no" }]);
    expect((await contestar("vigia-q-abc123", null)).status).toBe(200);
    expect(await respuestas()).toEqual([]);
  });

  it("las demás tarjetas no traen vigia; validaciones", async () => {
    expect((await contestar("no-existe", "si")).status).toBe(404);
    expect((await contestar("vigia-q-abc123", "tal vez")).status).toBe(400);
    expect((await preguntar(PREGUNTA, {})).status).toBe(401);
    expect((await preguntar({ ...PREGUNTA, id: "Con Mayúsculas" })).status).toBe(400);
    expect((await preguntar({ ...PREGUNTA, cuerpo: "" })).status).toBe(400);
    expect((await pedir("/vigia/respuesta/vigia-q-abc123", { method: "POST", headers: json({}), body: "{}" })).status).toBe(401);
    expect((await pedir("/ingest/vigia/aplicadas", { method: "POST", headers: json(conToken()), body: JSON.stringify({ ids: ["X Y"] }) })).status).toBe(400);
  });
});
