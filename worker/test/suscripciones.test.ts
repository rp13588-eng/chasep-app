import { env } from "cloudflare:workers";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { insertarPasskey, pedir, sesionDePrueba, suscripcionDePrueba } from "./ayudas";

let pk: string;
let token: string;
beforeAll(async () => {
  pk = await insertarPasskey();
  await env.DB.prepare("UPDATE passkeys SET equipo = 'iPhone de prueba' WHERE id = ?").bind(pk).run();
  token = await sesionDePrueba(pk);
});
afterEach(() => vi.restoreAllMocks());

const con = (t: string | null, extra: Record<string, string> = {}) => ({ ...(t ? { Authorization: `Bearer ${t}` } : {}), ...extra });
const suscribir = (cuerpo: unknown, t: string | null = token) =>
  pedir("/subscribe", { method: "POST", headers: con(t, { "Content-Type": "application/json" }), body: JSON.stringify(cuerpo) });
type Lista = { equipos: { endpoint_hash: string; equipo: string; creado: string; ultimo_ok: string | null }[] };
const listar = async (t = token) => (await (await pedir("/subscribe", { headers: con(t) })).json()) as Lista;
const cuantas = async () => ((await env.DB.prepare("SELECT COUNT(*) AS n FROM suscripciones").first<{ n: number }>())!).n;

describe("GET /vapid", () => {
  it("da la llave pública sin sesión", async () => {
    const r = await pedir("/vapid");
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ publica: env.VAPID_PUBLICA });
  });
});

describe("/subscribe", () => {
  it("sin sesión responde 401 en POST, GET, DELETE y prueba", async () => {
    expect((await suscribir(await suscripcionDePrueba(), null)).status).toBe(401);
    expect((await pedir("/subscribe")).status).toBe(401);
    expect((await pedir("/subscribe/abc", { method: "DELETE" })).status).toBe(401);
    expect((await pedir("/subscribe/prueba", { method: "POST" })).status).toBe(401);
  });

  it("rechaza un endpoint que no es https o llaves mal formadas", async () => {
    const buena = await suscripcionDePrueba();
    expect((await suscribir({ ...buena, endpoint: "http://web.push.apple.com/x" })).status).toBe(400);
    // Solo servicios de push conocidos: el Worker no le manda peticiones firmadas a cualquier sitio.
    expect((await suscribir({ ...buena, endpoint: "https://push.ejemplo.test/x" })).status).toBe(400);
    expect((await suscribir({ ...buena, endpoint: "https://web.push.apple.com.ejemplo.test/x" })).status).toBe(400);
    for (const ok of ["https://fcm.googleapis.com/fcm/send/a", "https://updates.push.services.mozilla.com/wpush/v2/a", "https://wns2-par02p.notify.windows.com/w/?token=a"]) {
      expect((await suscribir(await suscripcionDePrueba(ok))).status).toBe(201);
    }
    expect((await suscribir({ ...buena, keys: { ...buena.keys, p256dh: "corta" } })).status).toBe(400);
    expect((await suscribir({ ...buena, keys: { ...buena.keys, auth: "" } })).status).toBe(400);
    expect((await suscribir({ endpoint: buena.endpoint })).status).toBe(400);
  });

  it("el upsert por endpoint no duplica y toma el equipo de la passkey", async () => {
    const antes = await cuantas();
    const s = await suscripcionDePrueba();
    expect((await suscribir(s)).status).toBe(201);
    const nuevas = await suscripcionDePrueba(s.endpoint);
    expect((await suscribir(nuevas)).status).toBe(201);
    expect(await cuantas()).toBe(antes + 1);
    const fila = await env.DB.prepare("SELECT p256dh, equipo, passkey_id FROM suscripciones WHERE endpoint = ?").bind(s.endpoint).first();
    expect(fila).toEqual({ p256dh: nuevas.keys.p256dh, equipo: "iPhone de prueba", passkey_id: pk });
  });

  it("el equipo lo nombra la app si lo manda (una passkey sincronizada no sirve para nombrarlo)", async () => {
    const s = await suscripcionDePrueba();
    expect((await suscribir({ ...s, equipo: "Mac" })).status).toBe(201);
    const fila = await env.DB.prepare("SELECT equipo FROM suscripciones WHERE endpoint = ?").bind(s.endpoint).first();
    expect(fila).toEqual({ equipo: "Mac" });
    expect((await suscribir({ ...s, equipo: "x".repeat(61) })).status).toBe(400);
  });

  it("la lista trae el endpoint_hash (SHA-256 hex del endpoint) para que la app reconozca su equipo", async () => {
    const s = await suscripcionDePrueba();
    await suscribir(s);
    const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s.endpoint)))]
      .map((x) => x.toString(16).padStart(2, "0")).join("");
    expect((await listar()).equipos.some((e) => e.endpoint_hash === hash)).toBe(true);
  });

  it("la lista no expone el endpoint ni las llaves", async () => {
    const s = await suscripcionDePrueba();
    await suscribir(s);
    const otro = await sesionDePrueba(await insertarPasskey());
    await suscribir(await suscripcionDePrueba(), otro);
    const texto = JSON.stringify(await listar());
    expect(texto).not.toContain(s.endpoint);
    expect(texto).not.toContain(s.keys.p256dh);
    expect(texto).not.toContain(s.keys.auth);
  });

  it("DELETE quita un equipo por su endpoint_hash", async () => {
    const s = await suscripcionDePrueba();
    await suscribir(s);
    const antes = await cuantas();
    const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s.endpoint)))]
      .map((x) => x.toString(16).padStart(2, "0")).join("");
    expect((await pedir(`/subscribe/${hash}`, { method: "DELETE", headers: con(token) })).status).toBe(204);
    expect(await cuantas()).toBe(antes - 1);
    expect((await pedir(`/subscribe/${hash}`, { method: "DELETE", headers: con(token) })).status).toBe(404);
  });

  it("el aviso de prueba llama a fetch una vez por equipo, cifrado y con VAPID", async () => {
    await env.DB.prepare("DELETE FROM suscripciones").run();
    const a = await suscripcionDePrueba("https://web.push.apple.com/uno");
    const b = await suscripcionDePrueba("https://fcm.googleapis.com/fcm/send/dos");
    await suscribir(a);
    await suscribir(b);
    const llamadas: Request[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (entrada, init) => {
      llamadas.push(new Request(entrada as RequestInfo, init));
      return new Response(null, { status: 201 });
    });

    const r = await pedir("/subscribe/prueba", { method: "POST", headers: con(token) });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ enviados: 2, fallidos: 0 });
    expect(llamadas.map((q) => q.url).sort()).toEqual([a.endpoint, b.endpoint].sort());
    for (const q of llamadas) {
      expect(q.headers.get("Content-Encoding")).toBe("aes128gcm");
      expect(q.headers.get("Authorization")).toMatch(new RegExp(`^vapid t=.+, k=${env.VAPID_PUBLICA}$`));
      expect(q.headers.get("TTL")).toBe("86400");
    }
    const ok = await env.DB.prepare("SELECT COUNT(*) AS n FROM suscripciones WHERE ultimo_ok IS NOT NULL").first<{ n: number }>();
    expect(ok!.n).toBe(2);
  });
});
