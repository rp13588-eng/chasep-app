import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DetalleCard } from "../src/tipos";
import { ingestar, pedir, sesionDePrueba, subirArchivo, suscripcionDePrueba } from "./ayudas";

let sesion: string;
let pushes: string[];
beforeAll(async () => {
  sesion = await sesionDePrueba();
});
beforeEach(async () => {
  pushes = [];
  await env.DB.prepare("DELETE FROM suscripciones").run();
  const s = await suscripcionDePrueba("https://web.push.apple.com/mac");
  await pedir("/subscribe", {
    method: "POST",
    headers: { Authorization: `Bearer ${sesion}`, "Content-Type": "application/json" },
    body: JSON.stringify(s),
  });
  vi.spyOn(globalThis, "fetch").mockImplementation(async (entrada) => {
    pushes.push(new Request(entrada as RequestInfo).url);
    return new Response(null, { status: 201 });
  });
});
afterEach(() => vi.restoreAllMocks());

const png = (nombre: string, sha: string) => ({ nombre, sha256: sha, mime: "image/png", bytes: 10 });

async function quincena(id = `quincena-${crypto.randomUUID()}`, contenido = "v1") {
  const nomina = await subirArchivo(`nomina ${id} ${contenido}`, "image/png");
  const gastos = await subirArchivo(`gastos ${id} ${contenido}`, "image/png");
  const r = await ingestar({
    id,
    tipo: "quincena",
    titulo: "💵 Quincena · 15-dic",
    destinos: ["Vane Oficina"],
    archivos: [png("Nomina_2026-12-15_CHASEP.png", nomina), png("Gastos_2026-12-15_CHASEP.png", gastos)],
    pie: "Vane, te comparto nómina y gastos. ¿Me confirmas si está correcto? Gracias 🙏",
    kpi: "Total a depositar: $1,234.00",
    confirmacion: true,
  });
  expect([200, 201]).toContain(r.status);
  return id;
}

const tokens = async (id: string) =>
  (await env.DB.prepare("SELECT token FROM confirmaciones WHERE card_id = ? ORDER BY version_archivos").bind(id).all<{ token: string }>())
    .results.map((f) => f.token);

const responder = (token: string, campos: Record<string, string>) =>
  pedir(`/q/${token}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(campos).toString(),
  });

const detalle = async (id: string) =>
  (await (await pedir(`/cards/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${sesion}` } })).json()) as DetalleCard;

describe("token de confirmación", () => {
  it("se crea solo con confirmacion: true", async () => {
    const id = await quincena();
    expect(await tokens(id)).toHaveLength(1);
    const otra = `budget-${crypto.randomUUID()}`;
    await ingestar({ id: otra, tipo: "budget" });
    expect(await tokens(otra)).toHaveLength(0);
  });

  it("reingestar sin archivos nuevos no crea otro", async () => {
    const id = await quincena();
    await quincena(id);
    expect(await tokens(id)).toHaveLength(1);
  });

  it("el pie del detalle trae el link al final", async () => {
    const id = await quincena();
    const [token] = await tokens(id);
    const d = await detalle(id);
    expect(d.pie.endsWith(`\n\nConfírmame aquí: http://localhost/q/${token}`)).toBe(true);
    expect(d.link_confirmacion).toBe(`http://localhost/q/${token}`);
  });
});

describe("GET /q/:token", () => {
  it("muestra título, KPI, las imágenes y los dos botones, sin sesión y con CSP estricta", async () => {
    const id = await quincena();
    const [token] = await tokens(id);
    const r = await pedir(`/q/${token}`);
    expect(r.status).toBe(200);
    expect(r.headers.get("Content-Type")).toMatch(/^text\/html/);
    expect(r.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
    expect(r.headers.get("Cache-Control")).toBe("no-store");
    const html = await r.text();
    expect(html).toContain("Total a depositar: $1,234.00");
    expect(html.match(/<img [^>]*src="\/f\/[A-Za-z0-9_-]+"/g)).toHaveLength(2);
    expect(html).toContain("Está correcto");
    expect(html).toContain("Hay que corregir");
    expect(html).not.toContain("<script");
  });

  it("escapa el HTML del título", async () => {
    const id = `quincena-${crypto.randomUUID()}`;
    await ingestar({ id, tipo: "quincena", titulo: "<b>x</b>", confirmacion: true });
    const [token] = await tokens(id);
    const html = await (await pedir(`/q/${token}`)).text();
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
  });

  it("un token que no existe dice que el link ya no es válido", async () => {
    const r = await pedir("/q/no-existe");
    expect(r.status).toBe(404);
    expect(await r.text()).toContain("Este link ya no es válido");
  });
});

describe("POST /q/:token", () => {
  it("«Está correcto» marca la tarjeta y avisa a Alejandro", async () => {
    const id = await quincena();
    pushes = []; // el aviso de tarjeta nueva no cuenta
    const [token] = await tokens(id);
    const r = await responder(token, { accion: "ok" });
    expect(r.status).toBe(200);
    expect(await r.text()).toContain("¡Gracias!");
    const d = await detalle(id);
    expect(d.confirmacion_estado).toMatchObject({ resultado: "ok", comentario: null });
    expect(pushes).toEqual(["https://web.push.apple.com/mac"]);
  });

  it("avisa aunque sea de noche (no respeta el silencio)", async () => {
    const config = await (await pedir("/config", { headers: { Authorization: `Bearer ${sesion}` } })).json<Record<string, unknown>>();
    await pedir("/config", {
      method: "PUT",
      headers: { Authorization: `Bearer ${sesion}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ...config, silencio: { activo: true, inicio: "00:00", fin: "23:59" } }),
    });
    const id = await quincena();
    pushes = [];
    const [token] = await tokens(id);
    await responder(token, { accion: "ok" });
    expect(pushes).toHaveLength(1);
  });

  it("el segundo envío responde que ya se había confirmado", async () => {
    const id = await quincena();
    const [token] = await tokens(id);
    await responder(token, { accion: "ok" });
    pushes = [];
    const r = await responder(token, { accion: "corregir", comentario: "otra vez" });
    expect(r.status).toBe(409);
    expect(await r.text()).toContain("Ya se había confirmado");
    expect(pushes).toHaveLength(0);
    expect((await detalle(id)).confirmacion_estado?.resultado).toBe("ok");
  });

  it("«Hay que corregir» exige comentario", async () => {
    const id = await quincena();
    const [token] = await tokens(id);
    const r = await responder(token, { accion: "corregir", comentario: "   " });
    expect(r.status).toBe(400);
    expect(await r.text()).toContain("Escribe qué hay que corregir");
    expect((await detalle(id)).confirmacion_estado).toBeNull();
  });

  it("«Hay que corregir» con comentario guarda el comentario", async () => {
    const id = await quincena();
    pushes = [];
    const [token] = await tokens(id);
    expect((await responder(token, { accion: "corregir", comentario: "Falta el bono de Ana" })).status).toBe(200);
    expect((await detalle(id)).confirmacion_estado).toMatchObject({ resultado: "corregir", comentario: "Falta el bono de Ana" });
    expect(pushes).toHaveLength(1);
  });

  it("un token vencido (+7 días) se rechaza", async () => {
    const id = await quincena();
    const [token] = await tokens(id);
    await env.DB.prepare("UPDATE confirmaciones SET vence = ? WHERE token = ?").bind(new Date(Date.now() - 1000).toISOString(), token).run();
    expect((await pedir(`/q/${token}`)).status).toBe(410);
    const r = await responder(token, { accion: "ok" });
    expect(r.status).toBe(410);
    expect(await r.text()).toContain("Este link ya no es válido");
  });

  it("vence a los 7 días de creado", async () => {
    const id = await quincena();
    const f = await env.DB.prepare("SELECT creado, vence FROM confirmaciones WHERE card_id = ?").bind(id).first<{ creado: string; vence: string }>();
    expect(Date.parse(f!.vence) - Date.parse(f!.creado)).toBe(7 * 86_400_000);
  });

  it("una corrección crea un token nuevo, el viejo se rechaza y la confirmación se reinicia", async () => {
    const id = await quincena();
    const [viejo] = await tokens(id);
    await responder(viejo, { accion: "corregir", comentario: "Falta el bono" });
    await quincena(id, "v2");
    const lista = await tokens(id);
    expect(lista).toHaveLength(2);
    expect((await pedir(`/q/${viejo}`)).status).toBe(410);
    expect((await pedir(`/q/${lista[1]}`)).status).toBe(200);
    const d = await detalle(id);
    expect(d.confirmacion_estado).toBeNull();
    expect(d.pie).toContain(`/q/${lista[1]}`);
  });

  it("un pie editado que trae el link viejo recibe el link nuevo tras una corrección", async () => {
    const id = await quincena();
    const [viejo] = await tokens(id);
    const conLink = (await detalle(id)).pie.replace("Vane,", "Vane querida,");
    expect(conLink).toContain(`/q/${viejo}`);
    const r = await pedir(`/cards/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${sesion}`, "Content-Type": "application/json" },
      body: JSON.stringify({ pie: conLink }),
    });
    expect(r.status).toBe(200);
    await quincena(id, "v2");
    const [, nuevo] = await tokens(id);
    const d = await detalle(id);
    expect(d.pie_editado).toBe(true);
    expect(d.pie).toContain("Vane querida,");
    expect(d.pie).toContain(`/q/${nuevo}`);
    expect(d.pie).not.toContain(`/q/${viejo}`);
  });

  it("una respuesta para una versión que ya cambió no marca la versión nueva", async () => {
    const id = await quincena();
    const [viejo] = await tokens(id);
    // La corrección sube la versión sin crear token todavía (como si llegara entre la lectura y la escritura).
    await env.DB.prepare("UPDATE cards SET version_archivos = version_archivos + 1 WHERE id = ?").bind(id).run();
    const r = await responder(viejo, { accion: "ok" });
    expect(r.status).toBe(410);
    expect((await detalle(id)).confirmacion_estado).toBeNull();
  });
});

describe("POST /cards/:id/vanessa (nuevo link)", () => {
  const nuevoLink = (id: string, t: string | null = sesion) =>
    pedir(`/cards/${encodeURIComponent(id)}/vanessa`, { method: "POST", headers: t ? { Authorization: `Bearer ${t}` } : {} });

  it("sin sesión responde 401", async () => {
    const id = await quincena();
    expect((await nuevoLink(id, null)).status).toBe(401);
  });

  it("una tarjeta que no pide confirmación responde 400 y una que no existe 404", async () => {
    const otra = `budget-${crypto.randomUUID()}`;
    await ingestar({ id: otra, tipo: "budget" });
    expect((await nuevoLink(otra)).status).toBe(400);
    expect((await nuevoLink("no-existe")).status).toBe(404);
  });

  it("invalida el link anterior, crea uno nuevo de 7 días y el pie trae el nuevo", async () => {
    const id = await quincena();
    const [viejo] = await tokens(id);
    const r = await nuevoLink(id);
    expect(r.status).toBe(200);
    const d = (await r.json()) as DetalleCard;
    const lista = await tokens(id);
    expect(lista).toHaveLength(1);
    expect(lista[0]).not.toBe(viejo);
    expect(d.link_confirmacion).toBe(`http://localhost/q/${lista[0]}`);
    expect(d.pie).toContain(`/q/${lista[0]}`);
    expect(d.pie).not.toContain(`/q/${viejo}`);
    expect((await pedir(`/q/${viejo}`)).status).toBe(404);
    expect((await pedir(`/q/${lista[0]}`)).status).toBe(200);
    const f = await env.DB.prepare("SELECT creado, vence FROM confirmaciones WHERE token = ?").bind(lista[0]).first<{ creado: string; vence: string }>();
    expect(Date.parse(f!.vence) - Date.parse(f!.creado)).toBe(7 * 86_400_000);
  });

  it("sirve con un link vencido o ya usado, y reinicia la respuesta de Vanessa", async () => {
    const id = await quincena();
    const [viejo] = await tokens(id);
    await responder(viejo, { accion: "corregir", comentario: "Falta algo" });
    await env.DB.prepare("UPDATE confirmaciones SET vence = ? WHERE token = ?").bind(new Date(Date.now() - 1000).toISOString(), viejo).run();
    const d = (await (await nuevoLink(id)).json()) as DetalleCard;
    expect(d.confirmacion_estado).toBeNull();
    const [nuevo] = await tokens(id);
    expect((await responder(nuevo, { accion: "ok" })).status).toBe(200);
  });
});

