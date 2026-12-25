import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/index";
import { enviadosSimulados, reiniciarSimulado } from "../src/gmail-simulado";
import { crearRecordatorio } from "../src/recordatorios";
import { enviarAviso, mimeAviso, textoAviso } from "../src/oficina/correo-aviso";
import { conToken, sesionDePrueba } from "./ayudas";

const SIM = { ...env, CORREO_SIMULADO: "1" } as Cloudflare.Env;
const pedirCon = (e: Cloudflare.Env, ruta: string, init: RequestInit = {}) => Promise.resolve(app.request(`https://worker.prueba${ruta}`, init, e));
const decodificar = (raw: string) => new TextDecoder().decode(Uint8Array.from(atob(raw.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)));

async function conectarGmail() {
  const auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
  const r = await pedirCon(SIM, "/correo/conectar", { method: "POST", headers: auth });
  const state = new URL(((await r.json()) as { url: string }).url).searchParams.get("state") as string;
  await pedirCon(SIM, `/correo/oauth/callback?state=${encodeURIComponent(state)}&code=simulado`);
}

beforeEach(async () => {
  await env.DB.batch([env.DB.prepare("DELETE FROM correo_cuenta"), env.DB.prepare("DELETE FROM correo_oauth"), env.DB.prepare("DELETE FROM recordatorios_orden")]);
  reiniciarSimulado();
});

describe("el correo de aviso", () => {
  it("un solo destinatario, asunto en UTF-8, texto plano", () => {
    const raw = mimeAviso({ de: "yo@ejemplo.test", para: "admin@ejemplo.test", asunto: "Quincena 2ª de diciembre", texto: "Hola" });
    const t = decodificar(raw);
    expect(t).toMatch(/^From: yo@ejemplo\.test\r\nTo: admin@ejemplo\.test\r\n/);
    expect(t).toMatch(/Subject: =\?UTF-8\?B\?/);
    expect(t).toMatch(/Content-Type: text\/plain; charset=UTF-8/);
    expect(t).not.toMatch(/Cc:/);
  });
  it("rechaza destinatarios con coma o salto de línea", () => {
    for (const para of ["a@b.test, c@d.test", "a@b.test\r\nBcc: x@y.test", "sin-arroba", ""]) {
      expect(() => mimeAviso({ de: "yo@ejemplo.test", para, asunto: "x", texto: "x" })).toThrow();
    }
  });
  it("el texto no lleva dinero ni nombres de personas, solo fechas y el link", () => {
    const t = textoAviso({ admin_nombre: "Admin", quincena: "2026-12-2", pago: "2026-12-31", limite: "2026-12-28" });
    expect(t.asunto).toBe("Quincena 2ª de diciembre · se paga el jueves 31");
    expect(t.texto).toBe("Hola, Admin. La quincena se paga el jueves 31 de diciembre. Mándala en CHASEP Oficina antes del lunes 28 de diciembre: https://chasep-oficina.pages.dev");
    expect(t.texto).not.toMatch(/\$/);
  });
  it("se manda por Gmail (simulado) desde la cuenta conectada", async () => {
    await conectarGmail();
    await enviarAviso(SIM, { para: "admin@ejemplo.test", asunto: "Prueba", texto: "Hola" });
    expect(enviadosSimulados()).toHaveLength(1);
    expect(decodificar(enviadosSimulados()[0].raw)).toMatch(/To: admin@ejemplo\.test/);
  });
});

describe("recordatorios de iCloud (orden para la Mac mini)", () => {
  it("el mismo uid una sola vez; el watcher los lee y los marca hechos", async () => {
    await crearRecordatorio(env, { uid: "oficina-2026-12-2", titulo: "⚠️ No llegó la quincena", nota: "Revisa con la administradora", vence: "2026-12-29" });
    await crearRecordatorio(env, { uid: "oficina-2026-12-2", titulo: "otra", nota: "otra", vence: "2026-12-30" });
    const r = await pedirCon(env, "/ingest/recordatorios", { headers: conToken() });
    expect(r.status).toBe(200);
    const { recordatorios } = (await r.json()) as { recordatorios: any[] };
    expect(recordatorios).toEqual([{ uid: "oficina-2026-12-2", titulo: "⚠️ No llegó la quincena", nota: "Revisa con la administradora", vence: "2026-12-29", prioridad: null, hora: null }]);
    expect((await pedirCon(env, "/ingest/recordatorios/oficina-2026-12-2/hecho", { method: "POST", headers: conToken() })).status).toBe(200);
    expect(((await (await pedirCon(env, "/ingest/recordatorios", { headers: conToken() })).json()) as any).recordatorios).toEqual([]);
    expect((await pedirCon(env, "/ingest/recordatorios")).status).toBe(401);
  });
});
