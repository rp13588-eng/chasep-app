import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { conToken, insertarPasskey, pedir, sesionDePrueba } from "./ayudas";
import { verificadores } from "../src/auth";
import { sha256Hex } from "../src/util";

// vi.mock("@simplewebauthn/server", …) no alcanza a src/ en este pool (ver `verificadores` en
// src/auth.ts), así que las verify* falsas se inyectan ahí. Imitan el contrato: leen el reto del
// clientDataJSON y llaman a expectedChallenge como la librería real. Las generate* son las reales.
const reto = (r: { response: { clientDataJSON: string } }) =>
  (JSON.parse(atob(r.response.clientDataJSON)) as { challenge: string }).challenge;
const originales = { ...verificadores };
// Las falsas fijan las opciones que src/ le pasa a la librería: un valor equivocado hace fallar la prueba.
function opcionesComunes(o: any) {
  expect(o.expectedOrigin).toBe(env.APP_ORIGIN);
  expect(o.expectedRPID).toBe(env.RP_ID);
  expect(o.requireUserVerification).toBe(true);
  expect(typeof o.expectedChallenge).toBe("function");
}
let credEsperada: { id: string; publicKey: number[]; counter: number; transports: string[] } | null = null;
beforeAll(() => {
  verificadores.registro = (async (o: any) => {
    opcionesComunes(o);
    if (!(await o.expectedChallenge(reto(o.response)))) throw new Error("reto");
    return {
      verified: true,
      registrationInfo: {
        credential: { id: o.response.id, publicKey: new Uint8Array([1, 2, 3, 250]), counter: 0, transports: ["internal"] },
      },
    };
  }) as any;
  verificadores.entrada = (async (o: any) => {
    opcionesComunes(o);
    expect(o.credential.id).toBe(o.response.id);
    expect(o.credential.publicKey).toBeInstanceOf(Uint8Array);
    if (credEsperada) {
      expect(o.credential.id).toBe(credEsperada.id);
      expect([...o.credential.publicKey]).toEqual(credEsperada.publicKey);
      expect(o.credential.counter).toBe(credEsperada.counter);
      expect(o.credential.transports).toEqual(credEsperada.transports);
    }
    if (!(await o.expectedChallenge(reto(o.response)))) throw new Error("reto");
    return { verified: true, authenticationInfo: { newCounter: o.credential.counter + 5 } };
  }) as any;
});
afterAll(() => Object.assign(verificadores, originales));

const JSONH = { "Content-Type": "application/json" };
const post = (ruta: string, cuerpo: unknown, h: Record<string, string> = {}) =>
  pedir(ruta, { method: "POST", headers: { ...JSONH, ...h }, body: JSON.stringify(cuerpo) });
const respuestaDe = (id: string, challenge: string) => ({
  id,
  rawId: id,
  type: "public-key",
  response: { clientDataJSON: btoa(JSON.stringify({ challenge })) },
});

async function codigoNuevo(): Promise<string> {
  const r = await pedir("/auth/alta-codigo", { method: "POST", headers: conToken() });
  expect(r.status).toBe(200);
  return ((await r.json()) as { codigo: string }).codigo;
}

async function opcionesRegistro(codigo: string) {
  const r = await post("/auth/registro/opciones", { codigo, equipo: "iPhone de prueba" });
  expect(r.status).toBe(200);
  return (await r.json()) as { challenge: string; user: { name: string }; authenticatorSelection: any; attestation: string };
}

describe("auth", () => {
  it("alta-codigo exige el token de ingesta", async () => {
    expect((await pedir("/auth/alta-codigo", { method: "POST" })).status).toBe(401);
    const r = await pedir("/auth/alta-codigo", { method: "POST", headers: conToken() });
    expect(r.status).toBe(200);
    const { codigo, expira } = (await r.json()) as { codigo: string; expira: string };
    expect(codigo).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$/);
    const min = (Date.parse(expira) - Date.now()) / 60000;
    expect(min).toBeGreaterThan(14);
    expect(min).toBeLessThanOrEqual(15);
    const hash = await sha256Hex(codigo.replace("-", ""));
    expect(await env.DB.prepare("SELECT 1 AS x FROM alta_codigos WHERE codigo_hash = ?").bind(hash).first()).not.toBeNull();
  });

  it("registro con código válido crea la passkey y la sesión abre GET /salud-sesion", async () => {
    const codigo = await codigoNuevo();
    const op = await opcionesRegistro(codigo);
    expect(op.user.name).toBe("alejandro");
    expect(op.attestation).toBe("none");
    expect(op.authenticatorSelection).toMatchObject({ residentKey: "required", userVerification: "required" });

    const id = `cred-${crypto.randomUUID()}`;
    const r = await post("/auth/registro/verificar", { codigo: codigo.toLowerCase(), equipo: "iPhone de prueba", respuesta: respuestaDe(id, op.challenge) });
    expect(r.status).toBe(200);
    const { token, expira } = (await r.json()) as { token: string; expira: string };
    const horas = (Date.parse(expira) - Date.now()) / 3_600_000;
    expect(horas).toBeGreaterThan(11.9);

    const pk = await env.DB.prepare("SELECT * FROM passkeys WHERE id = ?").bind(id).first<any>();
    expect(pk).toMatchObject({ equipo: "iPhone de prueba", contador: 0, clave_publica: "AQID-g", transportes: '["internal"]' });
    const s = await pedir("/salud-sesion", { headers: { Authorization: `Bearer ${token}` } });
    expect(s.status).toBe(200);
    expect(await s.json()).toEqual({ ok: true });

    // La passkey guardada se excluye en el siguiente registro.
    const op2 = await opcionesRegistro(await codigoNuevo());
    expect((op2 as any).excludeCredentials.map((c: any) => c.id)).toContain(id);
  });

  it("el código de alta sirve una sola vez", async () => {
    const codigo = await codigoNuevo();
    const op = await opcionesRegistro(codigo);
    const cuerpo = { codigo, equipo: "Mac", respuesta: respuestaDe(`cred-${crypto.randomUUID()}`, op.challenge) };
    expect((await post("/auth/registro/verificar", cuerpo)).status).toBe(200);
    expect((await post("/auth/registro/verificar", cuerpo)).status).toBe(400);
    // Con un reto fresco emitido antes de gastar el código tampoco pasa.
    const c2 = await codigoNuevo();
    const a = await opcionesRegistro(c2);
    const b = await opcionesRegistro(c2);
    const rs = await Promise.all([
      post("/auth/registro/verificar", { codigo: c2, equipo: "A", respuesta: respuestaDe(`cred-${crypto.randomUUID()}`, a.challenge) }),
      post("/auth/registro/verificar", { codigo: c2, equipo: "B", respuesta: respuestaDe(`cred-${crypto.randomUUID()}`, b.challenge) }),
    ]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 400]);
    expect((await post("/auth/registro/opciones", { codigo: c2, equipo: "C" })).status).toBe(400);
  });

  it("código vencido se rechaza", async () => {
    const codigo = "ABCD-2345";
    const hash = await sha256Hex("ABCD2345");
    await env.DB
      .prepare("INSERT INTO alta_codigos (codigo_hash, creado, expira) VALUES (?, ?, ?)")
      .bind(hash, new Date(Date.now() - 20 * 60000).toISOString(), new Date(Date.now() - 5 * 60000).toISOString())
      .run();
    expect((await post("/auth/registro/opciones", { codigo, equipo: "Mac" })).status).toBe(400);
    expect((await post("/auth/registro/verificar", { codigo, equipo: "Mac", respuesta: respuestaDe("x", "y") })).status).toBe(400);
  });

  it("entrada con passkey conocida da sesión nueva y actualiza contador y ultimo_uso", async () => {
    const id = await insertarPasskey();
    await env.DB
      .prepare("UPDATE passkeys SET clave_publica = 'AQID-g', contador = 7, transportes = '[\"internal\",\"hybrid\"]' WHERE id = ?")
      .bind(id)
      .run();
    credEsperada = { id, publicKey: [1, 2, 3, 250], counter: 7, transports: ["internal", "hybrid"] };
    const o = await post("/auth/entrada/opciones", {});
    expect(o.status).toBe(200);
    const op = (await o.json()) as { challenge: string; allowCredentials?: unknown[]; userVerification: string };
    expect(op.allowCredentials ?? []).toEqual([]);
    expect(op.userVerification).toBe("required");

    const r = await post("/auth/entrada/verificar", { respuesta: respuestaDe(id, op.challenge) });
    expect(r.status).toBe(200);
    const { token } = (await r.json()) as { token: string };
    expect((await pedir("/salud-sesion", { headers: { Authorization: `Bearer ${token}` } })).status).toBe(200);
    const pk = await env.DB.prepare("SELECT contador, ultimo_uso FROM passkeys WHERE id = ?").bind(id).first<any>();
    credEsperada = null;
    expect(pk.contador).toBe(12);
    expect(pk.ultimo_uso).not.toBeNull();
  });

  it("entrada con credencial desconocida responde 401", async () => {
    const op = (await (await post("/auth/entrada/opciones", {})).json()) as { challenge: string };
    const r = await post("/auth/entrada/verificar", { respuesta: respuestaDe("no-existe", op.challenge) });
    expect(r.status).toBe(401);
  });

  it("un reto no se puede usar dos veces", async () => {
    const id = await insertarPasskey();
    const op = (await (await post("/auth/entrada/opciones", {})).json()) as { challenge: string };
    const cuerpo = { respuesta: respuestaDe(id, op.challenge) };
    const rs = await Promise.all([post("/auth/entrada/verificar", cuerpo), post("/auth/entrada/verificar", cuerpo)]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 401]);
    expect((await post("/auth/entrada/verificar", cuerpo)).status).toBe(401);
  });

  it("sesión vencida o inexistente responde 401", async () => {
    const sin = await pedir("/salud-sesion");
    expect(sin.status).toBe(401);
    expect(await sin.json()).toEqual({ error: "sesion" });
    expect((await pedir("/salud-sesion", { headers: { Authorization: "Bearer inventado" } })).status).toBe(401);

    const token = await sesionDePrueba();
    const hash = await sha256Hex(token);
    await env.DB.prepare("UPDATE sesiones SET expira = ? WHERE token_hash = ?").bind(new Date(Date.now() - 1000).toISOString(), hash).run();
    expect((await pedir("/salud-sesion", { headers: { Authorization: `Bearer ${token}` } })).status).toBe(401);
    // Y cualquier /auth/* limpia las vencidas.
    await post("/auth/entrada/opciones", {});
    expect(await env.DB.prepare("SELECT 1 AS x FROM sesiones WHERE token_hash = ?").bind(hash).first()).toBeNull();
  });

  it("salir invalida la sesión", async () => {
    const token = await sesionDePrueba();
    const h = { Authorization: `Bearer ${token}` };
    expect((await pedir("/salud-sesion", { headers: h })).status).toBe(200);
    expect((await pedir("/auth/salir", { method: "POST", headers: h })).status).toBe(204);
    expect((await pedir("/salud-sesion", { headers: h })).status).toBe(401);
    expect((await pedir("/auth/salir", { method: "POST" })).status).toBe(401);
  });
});
