import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { conToken, insertarPasskey, pedir, sesionDePrueba } from "./ayudas";
import { consumirRetoEntrada, consumirRetoRegistro, nombreEquipo, SIN_VENCIMIENTO, verificadores } from "../src/auth";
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
// Estado de las falsas: se limpia en afterEach para que un fallo no arrastre a la prueba siguiente.
let falla: string | null = null; // si está, la verificación lanza este error
let gastarCodigo: string | null = null; // hash del código que se gasta a media verificación de registro
let nuevoContador: number | null = null; // contador que devuelve la falsa de entrada
afterEach(() => {
  credEsperada = null;
  falla = null;
  gastarCodigo = null;
  nuevoContador = null;
  vi.restoreAllMocks();
});
beforeAll(() => {
  verificadores.registro = (async (o: any) => {
    opcionesComunes(o);
    if (falla) throw new Error(falla);
    if (!(await o.expectedChallenge(reto(o.response)))) throw new Error("reto");
    if (gastarCodigo) {
      await env.DB.prepare("UPDATE alta_codigos SET usado_en = ? WHERE codigo_hash = ?").bind(new Date().toISOString(), gastarCodigo).run();
    }
    return {
      verified: true,
      registrationInfo: {
        credential: { id: o.response.id, publicKey: new Uint8Array([1, 2, 3, 250]), counter: 0, transports: ["internal"] },
      },
    };
  }) as any;
  verificadores.entrada = (async (o: any) => {
    opcionesComunes(o);
    if (falla) throw new Error(falla);
    expect(o.credential.id).toBe(o.response.id);
    expect(o.credential.publicKey).toBeInstanceOf(Uint8Array);
    if (credEsperada) {
      expect(o.credential.id).toBe(credEsperada.id);
      expect([...o.credential.publicKey]).toEqual(credEsperada.publicKey);
      expect(o.credential.counter).toBe(credEsperada.counter);
      expect(o.credential.transports).toEqual(credEsperada.transports);
    }
    if (!(await o.expectedChallenge(reto(o.response)))) throw new Error("reto");
    return { verified: true, authenticationInfo: { newCounter: nuevoContador ?? o.credential.counter + 5 } };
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

async function retosDe(codigo: string): Promise<number> {
  const hash = await sha256Hex(codigo.replace("-", ""));
  const f = await env.DB.prepare("SELECT COUNT(*) AS n FROM retos WHERE codigo_hash = ?").bind(hash).first<{ n: number }>();
  return f!.n;
}

const pasado = (min: number) => new Date(Date.now() - min * 60000).toISOString();

describe("auth", () => {
  it("alta-codigo exige el token de ingesta", async () => {
    expect((await pedir("/auth/alta-codigo", { method: "POST" })).status).toBe(401);
    expect((await pedir("/auth/alta-codigo", { method: "POST", headers: { Authorization: "Bearer token-equivocado" } })).status).toBe(401);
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
    expect((op as any).rp).toEqual({ id: env.RP_ID, name: env.RP_NAME });
    expect((op as any).user.id).toBe(btoa("chasep-alejandro").replace(/=+$/, ""));
    const filaReto = await env.DB.prepare("SELECT expira FROM retos WHERE reto = ?").bind(op.challenge).first<{ expira: string }>();
    const minReto = (Date.parse(filaReto!.expira) - Date.now()) / 60000;
    expect(minReto).toBeGreaterThan(4.9);
    expect(minReto).toBeLessThan(5.1);
    expect(op.authenticatorSelection).toMatchObject({ residentKey: "required", userVerification: "required" });

    const id = `cred-${crypto.randomUUID()}`;
    const r = await post("/auth/registro/verificar", { codigo: codigo.toLowerCase(), equipo: "iPhone de prueba", respuesta: respuestaDe(id, op.challenge) });
    expect(r.status).toBe(200);
    const { token, expira } = (await r.json()) as { token: string; expira: string };
    // Equipo recordado: la sesión no vence sola y lleva el nombre que se le dio al equipo.
    expect(expira).toBe(SIN_VENCIMIENTO);
    expect(await env.DB.prepare("SELECT expira, equipo, ultimo_uso IS NOT NULL AS usada FROM sesiones WHERE token_hash = ?").bind(await sha256Hex(token)).first())
      .toEqual({ expira: SIN_VENCIMIENTO, equipo: "iPhone de prueba", usada: 1 });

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
    expect(await retosDe(c2)).toBe(0);
  });

  it("la carrera del código la decide el UPDATE ... WHERE usado_en IS NULL", async () => {
    // La falsa gasta el código a media verificación: la comprobación previa ya pasó en las dos
    // peticiones, así que solo el UPDATE condicionado puede detenerlas.
    const codigo = await codigoNuevo();
    const a = await opcionesRegistro(codigo);
    const b = await opcionesRegistro(codigo);
    gastarCodigo = await sha256Hex(codigo.replace("-", ""));
    const rs = await Promise.all([
      post("/auth/registro/verificar", { codigo, equipo: "A-carrera", respuesta: respuestaDe(`cred-${crypto.randomUUID()}`, a.challenge) }),
      post("/auth/registro/verificar", { codigo, equipo: "B-carrera", respuesta: respuestaDe(`cred-${crypto.randomUUID()}`, b.challenge) }),
    ]);
    expect(rs.map((r) => r.status)).toEqual([400, 400]);
    expect(await retosDe(codigo)).toBe(0);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM passkeys WHERE equipo IN ('A-carrera','B-carrera')").first<{ n: number }>()).toEqual({ n: 0 });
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
    const { token, expira } = (await r.json()) as { token: string; expira: string };
    expect(expira).toBe(SIN_VENCIMIENTO);
    expect((await pedir("/salud-sesion", { headers: { Authorization: `Bearer ${token}` } })).status).toBe(200);
    const pk = await env.DB.prepare("SELECT contador, ultimo_uso FROM passkeys WHERE id = ?").bind(id).first<any>();
    expect(pk.contador).toBe(12);
    expect(pk.ultimo_uso).not.toBeNull();
  });

  it("entrada con credencial desconocida responde 401", async () => {
    const op = (await (await post("/auth/entrada/opciones", {})).json()) as { challenge: string };
    const r = await post("/auth/entrada/verificar", { respuesta: respuestaDe("no-existe", op.challenge) });
    expect(r.status).toBe(401);
    expect(await r.json()).toEqual({ error: "entrada no verificada" });
  });

  it("un reto no se puede usar dos veces", async () => {
    const id = await insertarPasskey();
    const op = (await (await post("/auth/entrada/opciones", {})).json()) as { challenge: string };
    const cuerpo = { respuesta: respuestaDe(id, op.challenge) };
    const rs = await Promise.all([post("/auth/entrada/verificar", cuerpo), post("/auth/entrada/verificar", cuerpo)]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 401]);
    const tercero = await post("/auth/entrada/verificar", cuerpo);
    expect(tercero.status).toBe(401);
    expect(await tercero.json()).toEqual({ error: "entrada no verificada" });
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

  // ---------- Equipo recordado (7-dic-2026) ----------
  const UA_IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 Version/26.1 Mobile/15E148 Safari/604.1";
  const UA_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/26.1 Safari/605.1.15";
  const filaSesion = async (token: string) =>
    env.DB.prepare("SELECT expira, equipo, ultimo_uso FROM sesiones WHERE token_hash = ?").bind(await sha256Hex(token)).first<{ expira: string; equipo: string | null; ultimo_uso: string | null }>();

  it("nombreEquipo: el equipo sale del navegador", () => {
    expect(nombreEquipo(UA_IPHONE)).toBe("iPhone");
    expect(nombreEquipo(UA_MAC)).toBe("Mac");
    expect(nombreEquipo("Mozilla/5.0 (iPad; CPU OS 26_1 like Mac OS X)")).toBe("iPad");
    expect(nombreEquipo(undefined)).toBe("Equipo");
  });

  it("entrar deja una sesión que no vence, con su equipo", async () => {
    const id = await insertarPasskey();
    const op = (await (await post("/auth/entrada/opciones", {})).json()) as { challenge: string };
    const r = await pedir("/auth/entrada/verificar", {
      method: "POST", headers: { "Content-Type": "application/json", "User-Agent": UA_IPHONE },
      body: JSON.stringify({ respuesta: respuestaDe(id, op.challenge) }),
    });
    const { token } = (await r.json()) as { token: string };
    const fila = await filaSesion(token);
    expect(fila).toMatchObject({ expira: SIN_VENCIMIENTO, equipo: "iPhone" });
    expect(fila!.ultimo_uso).not.toBeNull();
  });

  it("usar una sesión anota su equipo y su último uso, como mucho cada 15 min", async () => {
    const token = await sesionDePrueba(); // como las anteriores al cambio: sin equipo ni último uso
    const h = { Authorization: `Bearer ${token}`, "User-Agent": UA_MAC };
    expect(await filaSesion(token)).toMatchObject({ equipo: null, ultimo_uso: null });
    expect((await pedir("/salud-sesion", { headers: h })).status).toBe(200);
    const primera = await filaSesion(token);
    expect(primera!.equipo).toBe("Mac");
    expect(Date.now() - Date.parse(primera!.ultimo_uso!)).toBeLessThan(5000);

    // Reciente: no se vuelve a escribir. El equipo ya anotado tampoco cambia con otro navegador.
    const hace5 = new Date(Date.now() - 5 * 60_000).toISOString();
    const hash = await sha256Hex(token);
    await env.DB.prepare("UPDATE sesiones SET ultimo_uso = ? WHERE token_hash = ?").bind(hace5, hash).run();
    await pedir("/salud-sesion", { headers: { ...h, "User-Agent": UA_IPHONE } });
    expect(await filaSesion(token)).toMatchObject({ equipo: "Mac", ultimo_uso: hace5 });
    // Con 16 min, sí.
    await env.DB.prepare("UPDATE sesiones SET ultimo_uso = ? WHERE token_hash = ?").bind(new Date(Date.now() - 16 * 60_000).toISOString(), hash).run();
    await pedir("/salud-sesion", { headers: h });
    expect(Date.now() - Date.parse((await filaSesion(token))!.ultimo_uso!)).toBeLessThan(5000);
  });

  it("una sesión de 12 h anterior al cambio pasa a no vencer al usarse; la que nadie usa vence sola", async () => {
    const usada = await sesionDePrueba();
    const sinUso = await sesionDePrueba();
    expect((await filaSesion(usada))!.expira).not.toBe(SIN_VENCIMIENTO);
    expect((await pedir("/salud-sesion", { headers: { Authorization: `Bearer ${usada}`, "User-Agent": UA_IPHONE } })).status).toBe(200);
    expect(await filaSesion(usada)).toMatchObject({ expira: SIN_VENCIMIENTO, equipo: "iPhone" });
    expect((await filaSesion(sinUso))!.expira).not.toBe(SIN_VENCIMIENTO);
    // Pasadas sus 12 h, la que no se usó se borra; la otra sigue.
    await env.DB.prepare("UPDATE sesiones SET expira = ? WHERE token_hash = ?").bind(new Date(Date.now() - 1000).toISOString(), await sha256Hex(sinUso)).run();
    await post("/auth/entrada/opciones", {});
    expect(await filaSesion(sinUso)).toBeNull();
    expect((await pedir("/salud-sesion", { headers: { Authorization: `Bearer ${usada}` } })).status).toBe(200);
  });

  it("GET /auth/sesiones lista las sesiones abiertas: primero ésta, sin tokens ni hashes completos", async () => {
    await env.DB.prepare("DELETE FROM sesiones").run();
    const pk = await insertarPasskey();
    const mia = await sesionDePrueba(pk);
    const otra = await sesionDePrueba(pk);
    const hashOtra = await sha256Hex(otra);
    await env.DB.prepare("UPDATE sesiones SET equipo = 'Mac', ultimo_uso = ? WHERE token_hash = ?").bind(new Date().toISOString(), hashOtra).run();
    await env.DB.prepare("INSERT INTO sesiones (token_hash, passkey_id, creado, expira) VALUES (?, ?, ?, ?)")
      .bind(`vencida-${crypto.randomUUID()}`, pk, new Date().toISOString(), new Date(Date.now() - 1000).toISOString()).run();

    expect((await pedir("/auth/sesiones")).status).toBe(401);
    const r = await pedir("/auth/sesiones", { headers: { Authorization: `Bearer ${mia}`, "User-Agent": UA_IPHONE } });
    expect(r.status).toBe(200);
    const texto = await r.text();
    expect(texto).not.toContain(await sha256Hex(mia));
    expect(texto).not.toContain(hashOtra);
    const { sesiones } = JSON.parse(texto) as { sesiones: { id: string; equipo: string; creado: string; ultimo_uso: string | null; esta: boolean }[] };
    expect(sesiones.map((s) => [s.equipo, s.esta])).toEqual([["iPhone", true], ["Mac", false]]);
    expect(sesiones[0].id).toBe((await sha256Hex(mia)).slice(0, 16));
    expect(Object.keys(sesiones[0]).sort()).toEqual(["creado", "equipo", "esta", "id", "ultimo_uso"]);
  });

  it("DELETE /auth/sesiones/:id cierra la sesión de otro equipo, o la propia", async () => {
    const pk = await insertarPasskey();
    const mia = await sesionDePrueba(pk);
    const otra = await sesionDePrueba(pk);
    const h = { Authorization: `Bearer ${mia}` };
    const id = async (t: string) => (await sha256Hex(t)).slice(0, 16);
    expect((await pedir(`/auth/sesiones/${await id(otra)}`, { method: "DELETE" })).status).toBe(401);
    expect((await pedir("/auth/sesiones/no-es-un-id", { method: "DELETE", headers: h })).status).toBe(400);
    expect((await pedir("/auth/sesiones/0123456789abcdef", { method: "DELETE", headers: h })).status).toBe(404);

    expect((await pedir(`/auth/sesiones/${await id(otra)}`, { method: "DELETE", headers: h })).status).toBe(204);
    expect((await pedir("/salud-sesion", { headers: { Authorization: `Bearer ${otra}` } })).status).toBe(401);
    expect((await pedir("/salud-sesion", { headers: h })).status).toBe(200);
    // La propia: después ya no entra.
    expect((await pedir(`/auth/sesiones/${await id(mia)}`, { method: "DELETE", headers: h })).status).toBe(204);
    expect((await pedir("/salud-sesion", { headers: h })).status).toBe(401);
  });

  it("salir invalida la sesión", async () => {
    const token = await sesionDePrueba();
    const h = { Authorization: `Bearer ${token}` };
    expect((await pedir("/salud-sesion", { headers: h })).status).toBe(200);
    expect((await pedir("/auth/salir", { method: "POST", headers: h })).status).toBe(204);
    expect((await pedir("/salud-sesion", { headers: h })).status).toBe(401);
    expect((await pedir("/auth/salir", { method: "POST" })).status).toBe(401);
  });
  it("un reto de registro no sirve para entrar, ni uno de entrada para registrar", async () => {
    // registro -> entrada
    const id = await insertarPasskey();
    const codigo = await codigoNuevo();
    const reg = await opcionesRegistro(codigo);
    const r1 = await post("/auth/entrada/verificar", { respuesta: respuestaDe(id, reg.challenge) });
    expect(r1.status).toBe(401);
    // entrada -> registro (con la fila de un reto de entrada que, además, lleva el hash del código)
    const hash = await sha256Hex(codigo.replace("-", ""));
    const retoE = `entrada-${crypto.randomUUID()}`;
    await env.DB.prepare("INSERT INTO retos (reto, tipo, codigo_hash, expira) VALUES (?, 'entrada', ?, ?)").bind(retoE, hash, pasado(-5)).run();
    const r2 = await post("/auth/registro/verificar", { codigo, equipo: "Mac", respuesta: respuestaDe(`cred-${crypto.randomUUID()}`, retoE) });
    expect(r2.status).toBe(400);
    // y un reto de entrada sin código tampoco registra
    const op = (await (await post("/auth/entrada/opciones", {})).json()) as { challenge: string };
    const r3 = await post("/auth/registro/verificar", { codigo, equipo: "Mac", respuesta: respuestaDe(`cred-${crypto.randomUUID()}`, op.challenge) });
    expect(r3.status).toBe(400);
    // consultas directas: el tipo es parte de la condición
    const a = `reg-${crypto.randomUUID()}`;
    await env.DB.prepare("INSERT INTO retos (reto, tipo, codigo_hash, expira) VALUES (?, 'registro', ?, ?)").bind(a, hash, pasado(-5)).run();
    expect(await consumirRetoEntrada(env.DB, a)).toBe(false);
    const b = `ent-${crypto.randomUUID()}`;
    await env.DB.prepare("INSERT INTO retos (reto, tipo, codigo_hash, expira) VALUES (?, 'entrada', ?, ?)").bind(b, hash, pasado(-5)).run();
    expect(await consumirRetoRegistro(env.DB, b, hash)).toBe(false);
    // el código sigue sin gastarse
    expect((await post("/auth/registro/opciones", { codigo, equipo: "Mac" })).status).toBe(200);
  });

  it("el reto del código A no sirve con el código B", async () => {
    const A = await codigoNuevo();
    const B = await codigoNuevo();
    const reg = await opcionesRegistro(A);
    const r = await post("/auth/registro/verificar", { codigo: B, equipo: "Mac", respuesta: respuestaDe(`cred-${crypto.randomUUID()}`, reg.challenge) });
    expect(r.status).toBe(400);
    const hashA = await sha256Hex(A.replace("-", ""));
    const hashB = await sha256Hex(B.replace("-", ""));
    expect(await consumirRetoRegistro(env.DB, reg.challenge, hashB)).toBe(false);
    expect(await consumirRetoRegistro(env.DB, reg.challenge, hashA)).toBe(true);
    expect((await post("/auth/registro/opciones", { codigo: B, equipo: "Mac" })).status).toBe(200);
  });

  it("un reto vencido se rechaza", async () => {
    // El middleware de /auth/* borra los vencidos antes de que se consuman, así que la condición
    // `expira` de la consulta se prueba directo sobre ella.
    const hash = await sha256Hex("ABCD2345");
    for (const [tipo, usar] of [
      ["registro", (r: string) => consumirRetoRegistro(env.DB, r, hash)],
      ["entrada", (r: string) => consumirRetoEntrada(env.DB, r)],
    ] as const) {
      const vencido = `v-${crypto.randomUUID()}`;
      const vigente = `n-${crypto.randomUUID()}`;
      const ins = env.DB.prepare("INSERT INTO retos (reto, tipo, codigo_hash, expira) VALUES (?, ?, ?, ?)");
      await env.DB.batch([ins.bind(vencido, tipo, hash, pasado(1)), ins.bind(vigente, tipo, hash, pasado(-1))]);
      expect(await usar(vencido)).toBe(false);
      expect(await usar(vigente)).toBe(true);
    }
    // y por HTTP: un reto vencido no abre sesión
    const id = await insertarPasskey();
    const retoV = `v-${crypto.randomUUID()}`;
    await env.DB.prepare("INSERT INTO retos (reto, tipo, expira) VALUES (?, 'entrada', ?)").bind(retoV, pasado(1)).run();
    expect((await post("/auth/entrada/verificar", { respuesta: respuestaDe(id, retoV) })).status).toBe(401);
  });

  it("cada /auth/* borra retos y sesiones vencidos", async () => {
    const rutas: [string, RequestInit][] = [
      ["/auth/alta-codigo", { method: "POST" }],
      ["/auth/registro/opciones", { method: "POST", body: "{}" }],
      ["/auth/registro/verificar", { method: "POST", body: "{}" }],
      ["/auth/entrada/opciones", { method: "POST" }],
      ["/auth/entrada/verificar", { method: "POST", body: "{}" }],
      ["/auth/salir", { method: "POST" }],
    ];
    const pk = await insertarPasskey();
    for (const [ruta, init] of rutas) {
      const retoV = `v-${crypto.randomUUID()}`;
      const retoN = `n-${crypto.randomUUID()}`;
      const hashV = `sv-${crypto.randomUUID()}`;
      const hashN = `sn-${crypto.randomUUID()}`;
      await env.DB.batch([
        env.DB.prepare("INSERT INTO retos (reto, tipo, expira) VALUES (?, 'entrada', ?)").bind(retoV, pasado(1)),
        env.DB.prepare("INSERT INTO retos (reto, tipo, expira) VALUES (?, 'entrada', ?)").bind(retoN, pasado(-5)),
        env.DB.prepare("INSERT INTO sesiones (token_hash, passkey_id, creado, expira) VALUES (?, ?, ?, ?)").bind(hashV, pk, pasado(60), pasado(1)),
        env.DB.prepare("INSERT INTO sesiones (token_hash, passkey_id, creado, expira) VALUES (?, ?, ?, ?)").bind(hashN, pk, pasado(60), pasado(-60)),
      ]);
      await pedir(ruta, init);
      const hay = async (t: string, col: string, v: string) =>
        (await env.DB.prepare(`SELECT 1 AS x FROM ${t} WHERE ${col} = ?`).bind(v).first()) !== null;
      expect(await hay("retos", "reto", retoV), ruta).toBe(false);
      expect(await hay("sesiones", "token_hash", hashV), ruta).toBe(false);
      expect(await hay("retos", "reto", retoN), ruta).toBe(true);
      expect(await hay("sesiones", "token_hash", hashN), ruta).toBe(true);
    }
  });

  it("la librería rechaza una respuesta: se registra con console.warn y sin secretos", async () => {
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    const codigo = await codigoNuevo();
    const op = await opcionesRegistro(codigo);
    falla = "firma inválida";
    const r1 = await post("/auth/registro/verificar", { codigo, equipo: "Mac", respuesta: respuestaDe(`cred-${crypto.randomUUID()}`, op.challenge) });
    expect(r1.status).toBe(400);
    expect(aviso).toHaveBeenCalledWith("auth: registro rechazada:", "firma inválida");

    const id = await insertarPasskey();
    const oe = (await (await post("/auth/entrada/opciones", {})).json()) as { challenge: string };
    const r2 = await post("/auth/entrada/verificar", { respuesta: respuestaDe(id, oe.challenge) });
    expect(r2.status).toBe(401);
    expect(await r2.json()).toEqual({ error: "entrada no verificada" });
    expect(aviso).toHaveBeenCalledWith("auth: entrada rechazada:", "firma inválida");
    for (const llamada of aviso.mock.calls) expect(JSON.stringify(llamada)).not.toContain(codigo);
  });

  it("si el batch del registro falla tras gastar el código, responde 500 en español", async () => {
    const existente = await insertarPasskey(); // el id repetido rompe la PRIMARY KEY de passkeys
    const codigo = await codigoNuevo();
    const op = await opcionesRegistro(codigo);
    const r = await post("/auth/registro/verificar", { codigo, equipo: "Mac", respuesta: respuestaDe(existente, op.challenge) });
    expect(r.status).toBe(500);
    expect(await r.json()).toEqual({ error: "no se pudo guardar la passkey; pide otro código" });
    // el código quedó gastado
    expect((await post("/auth/registro/opciones", { codigo, equipo: "Mac" })).status).toBe(400);
  });

  it("el contador nunca retrocede: se guarda MAX(contador, nuevo)", async () => {
    const id = await insertarPasskey();
    await env.DB.prepare("UPDATE passkeys SET contador = 7 WHERE id = ?").bind(id).run();
    nuevoContador = 3;
    const op = (await (await post("/auth/entrada/opciones", {})).json()) as { challenge: string };
    expect((await post("/auth/entrada/verificar", { respuesta: respuestaDe(id, op.challenge) })).status).toBe(200);
    expect((await env.DB.prepare("SELECT contador FROM passkeys WHERE id = ?").bind(id).first<any>()).contador).toBe(7);
  });
});
