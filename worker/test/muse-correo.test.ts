// Corte desde el correo de Muse (21-dic-2026): el cron revisa que el correo traiga los Excel del corte, avisa y, solo
// con `activo`, pide el corte a la Mac. Gmail simulado y datos inventados.
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/index";
import { agregarSimulado, reiniciarSimulado } from "../src/gmail-simulado";
import { cargar, CLAVE, leerAsunto, OBLIGATORIOS, revisarAdjuntos, revisarMuseCorreo, textoAviso } from "../src/muse-correo";
import { sesionDePrueba, suscripcionDePrueba } from "./ayudas";

const E = { ...env, CORREO_SIMULADO: "1" } as Cloudflare.Env;
const pedir = (ruta: string, init: RequestInit = {}, e: Cloudflare.Env = env) => Promise.resolve(app.request(`https://worker.prueba${ruta}`, init, e));
const A_LAS_10 = Date.UTC(2026, 11, 22, 3, 10); // 21:10 CDMX, minuto 10
const COMPLETO = [...OBLIGATORIOS, "compras_total_MTD.xls", "compras_total_YTD.xls", "estado_cuenta.pdf"];

describe("lectura del correo", () => {
  it("el asunto dice el día y el tipo; otro asunto no cuenta", () => {
    expect(leerAsunto("CHASEP interno – 2026-12-21 – semanal")).toEqual({ fecha: "2026-12-21", tipo: "semanal" });
    expect(leerAsunto("CHASEP interno - 2027-01-01 - Cierre")).toEqual({ fecha: "2027-01-01", tipo: "cierre" });
    expect(leerAsunto("Re: CHASEP interno")).toBeNull();
  });

  it("dice qué Excel faltan y si viene el del total", () => {
    expect(revisarAdjuntos(COMPLETO)).toEqual({ faltan: [], sin_total: false });
    const r = revisarAdjuntos(OBLIGATORIOS.filter((n) => n !== "ventas_territorio_YTD.xls"));
    expect(r).toEqual({ faltan: ["ventas_territorio_YTD.xls"], sin_total: true });
    expect(revisarAdjuntos(OBLIGATORIOS.map((n) => n.toUpperCase())).faltan).toEqual([]);
  });

  it("el aviso dice lo que falta, o que llegó y si ya pidió el corte", () => {
    const base = { id: "m", fecha: "2026-12-21", tipo: "semanal" as const, en: "" };
    expect(textoAviso({ ...base, faltan: ["compras_merch_MTD.xls"], sin_total: true }, false).cuerpo).toContain("no trae compras_merch_MTD.xls");
    const ok = textoAviso({ ...base, faltan: [], sin_total: true }, true);
    expect(ok.titulo).toBe("📧 Llegó el correo de Muse");
    expect(ok.cuerpo).toContain("Ya le pedí el corte");
    expect(ok.cuerpo).toContain("misceláneos van en 0");
  });
});

describe("cron", () => {
  let pushes: string[];
  let auth: Record<string, string>;
  const correo = (id: string, asunto: string, adjuntos: string[], horas = 1) =>
    agregarSimulado({ id, de: "yo@ejemplo.com", asunto, extracto: "Rutina CHASEP interno.", horas, cat: "principal", no_leido: false, estrella: false, adjuntos });
  const silencio = (activo: boolean) =>
    env.DB.prepare("UPDATE config SET valor = ? WHERE clave = 'silencio'").bind(JSON.stringify({ activo, inicio: "00:00", fin: "23:59" })).run();
  const activar = () =>
    env.DB.prepare("INSERT OR REPLACE INTO config (clave, valor, actualizado) VALUES (?, ?, '')").bind(CLAVE, JSON.stringify({ activo: true, vistos: [] })).run();
  const pidioCorte = async () => Boolean(await env.DB.prepare("SELECT valor FROM config WHERE clave = 'portal_corte'").first("valor"));

  beforeEach(async () => {
    await env.DB.batch(["correo_cuenta", "suscripciones"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
    await env.DB.prepare("DELETE FROM config WHERE clave IN (?, 'portal_corte', 'portal_abrir', 'portal_resultado')").bind(CLAVE).run();
    await silencio(false);
    reiniciarSimulado();
    auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
    const r = await pedir("/correo/conectar", { method: "POST", headers: auth }, E);
    const state = new URL(((await r.json()) as { url: string }).url).searchParams.get("state") as string;
    expect((await pedir(`/correo/oauth/callback?state=${encodeURIComponent(state)}&code=simulado`, { headers: auth }, E)).status).toBe(200);
    const s = await pedir("/subscribe", { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify(await suscripcionDePrueba()) });
    expect(s.status).toBe(201);
    pushes = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      pushes.push(String(url));
      return new Response(null, { status: 201 });
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it("completo: avisa una sola vez y, sin activar, no pide el corte", async () => {
    correo("m1", "CHASEP interno – 2026-12-21 – semanal", COMPLETO);
    expect(await revisarMuseCorreo(E, A_LAS_10 - 5 * 60_000)).toBeNull(); // minuto 5: no le toca
    const r = await revisarMuseCorreo(E, A_LAS_10);
    expect(r).toMatchObject({ id: "m1", fecha: "2026-12-21", tipo: "semanal", faltan: [], sin_total: false });
    expect(pushes).toHaveLength(1);
    expect(await pidioCorte()).toBe(false);
    expect(await revisarMuseCorreo(E, A_LAS_10 + 30 * 60_000)).toBeNull();
    expect(pushes).toHaveLength(1);
  });

  it("activo: con el correo completo pide el corte a la Mac", async () => {
    await activar();
    correo("m2", "CHASEP interno – 2026-12-21 – semanal", COMPLETO);
    await revisarMuseCorreo(E, A_LAS_10);
    expect(await pidioCorte()).toBe(true);
    expect((await cargar(env.DB)).ultimo?.id).toBe("m2");
  });

  it("incompleto: avisa qué falta y no pide el corte aunque esté activo", async () => {
    await activar();
    correo("m3", "CHASEP interno – 2026-12-21 – semanal", OBLIGATORIOS.slice(1));
    const r = await revisarMuseCorreo(E, A_LAS_10);
    expect(r?.faltan).toEqual([OBLIGATORIOS[0]]);
    expect(pushes).toHaveLength(1);
    expect(await pidioCorte()).toBe(false);
  });

  it("solo el más nuevo: uno viejo que no se revisó ya no avisa", async () => {
    correo("viejo", "CHASEP interno – 2026-12-14 – semanal", COMPLETO, 30);
    correo("nuevo", "CHASEP interno – 2026-12-21 – semanal", COMPLETO, 1);
    expect((await revisarMuseCorreo(E, A_LAS_10))?.id).toBe("nuevo");
    expect(await revisarMuseCorreo(E, A_LAS_10 + 30 * 60_000)).toBeNull();
    expect(pushes).toHaveLength(1);
  });

  it("en el silencio espera y avisa al terminar", async () => {
    correo("m4", "CHASEP interno – 2026-12-21 – semanal", COMPLETO);
    await silencio(true);
    expect(await revisarMuseCorreo(E, A_LAS_10)).toBeNull();
    expect(pushes).toHaveLength(0);
    await silencio(false);
    expect((await revisarMuseCorreo(E, A_LAS_10 + 30 * 60_000))?.id).toBe("m4");
  });

  it("dos correos del mismo día (el segundo, complemento): junta sus adjuntos y no avisa de más", async () => {
    // Lo que pasó el 21-dic: primero los seis Excel y, horas después, otro correo con solo los del total.
    correo("c1", "CHASEP interno – 2026-12-21 – semanal", OBLIGATORIOS, 3);
    correo("c2", "CHASEP interno – 2026-12-21 – semanal", ["compras_total_MTD.xls", "compras_total_YTD.xls"], 1);
    const r = await revisarMuseCorreo(E, A_LAS_10);
    expect(r).toMatchObject({ id: "c2", fecha: "2026-12-21", faltan: [], sin_total: false });
    expect(pushes).toHaveLength(1);
  });

  it("el complemento que completa un correo incompleto avisa otra vez y pide el corte si está activo", async () => {
    await activar();
    correo("d1", "CHASEP interno – 2026-12-21 – semanal", OBLIGATORIOS.slice(1), 3);
    expect((await revisarMuseCorreo(E, A_LAS_10))?.faltan).toEqual([OBLIGATORIOS[0]]);
    expect(await pidioCorte()).toBe(false);
    correo("d2", "CHASEP interno – 2026-12-21 – semanal", [OBLIGATORIOS[0]], 0);
    expect((await revisarMuseCorreo(E, A_LAS_10 + 30 * 60_000))?.faltan).toEqual([]);
    expect(pushes).toHaveLength(2);
    expect(await pidioCorte()).toBe(true);
  });

  it("un complemento que no cambia nada no vuelve a avisar ni a pedir el corte", async () => {
    correo("e1", "CHASEP interno – 2026-12-21 – semanal", COMPLETO, 3);
    await revisarMuseCorreo(E, A_LAS_10);
    correo("e2", "CHASEP interno – 2026-12-21 – semanal", ["estado_cuenta.pdf"], 0);
    expect(await revisarMuseCorreo(E, A_LAS_10 + 30 * 60_000)).toBeNull();
    expect(pushes).toHaveLength(1);
    expect((await cargar(env.DB)).vistos).toContain("e2");
  });

  it("sin Gmail conectado no hace nada", async () => {
    await env.DB.prepare("DELETE FROM correo_cuenta").run();
    correo("m5", "CHASEP interno – 2026-12-21 – semanal", COMPLETO);
    expect(await revisarMuseCorreo(E, A_LAS_10)).toBeNull();
    expect(pushes).toHaveLength(0);
  });
});
