import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { Hono } from "hono";
import type { MiddlewareHandler } from "hono";
import { exigirIngest } from "./ingest";
import { sha256Hex, tokenAleatorio } from "./util";

type Ambiente = { Bindings: Cloudflare.Env };

const ALFABETO = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const MIN_CODIGO = 15 * 60_000;
const MIN_RETO = 5 * 60_000;
const MS_SESION = 12 * 3_600_000;
const USUARIO = "alejandro";

const aISO = (ms: number) => new Date(ms).toISOString();

function aBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const x of bytes) bin += String.fromCharCode(x);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function deBase64Url(s: string): Uint8Array<ArrayBuffer> {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

/** Código sin guion y en mayúsculas; su SHA-256 es lo único que se guarda. */
async function hashCodigo(codigo: string): Promise<string> {
  return sha256Hex(codigo.replace(/[\s-]/g, "").toUpperCase());
}

function generarCodigo(): string {
  // Muestreo con rechazo: 248 = 31 × 8, así cada letra del alfabeto es equiprobable.
  let s = "";
  while (s.length < 8) {
    for (const b of crypto.getRandomValues(new Uint8Array(16))) {
      if (b < 248 && s.length < 8) s += ALFABETO[b % ALFABETO.length];
    }
  }
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

async function guardarReto(
  db: D1Database,
  reto: string,
  tipo: "registro" | "entrada",
  codigoHash: string | null,
): Promise<void> {
  await db
    .prepare("INSERT INTO retos (reto, tipo, codigo_hash, expira) VALUES (?, ?, ?, ?)")
    .bind(reto, tipo, codigoHash, aISO(Date.now() + MIN_RETO))
    .run();
}

/**
 * Consume un reto: el DELETE ... RETURNING es atómico, así que de dos peticiones simultáneas
 * con el mismo reto solo una recibe la fila.
 */
async function consumirReto(db: D1Database, reto: string, tipo: "registro" | "entrada", codigoHash?: string): Promise<boolean> {
  const fila =
    tipo === "registro"
      ? await db
          .prepare("DELETE FROM retos WHERE reto = ? AND tipo = 'registro' AND codigo_hash = ? AND expira > ? RETURNING reto")
          .bind(reto, codigoHash, new Date().toISOString())
          .first()
      : await db
          .prepare("DELETE FROM retos WHERE reto = ? AND tipo = 'entrada' AND expira > ? RETURNING reto")
          .bind(reto, new Date().toISOString())
          .first();
  return fila !== null;
}

async function codigoVigente(db: D1Database, codigoHash: string): Promise<boolean> {
  const f = await db
    .prepare("SELECT 1 AS x FROM alta_codigos WHERE codigo_hash = ? AND usado_en IS NULL AND expira > ?")
    .bind(codigoHash, new Date().toISOString())
    .first();
  return f !== null;
}

function sentenciaSesion(db: D1Database, passkeyId: string, tokenHash: string, ahora: number): D1PreparedStatement {
  return db
    .prepare("INSERT INTO sesiones (token_hash, passkey_id, creado, expira) VALUES (?, ?, ?, ?)")
    .bind(tokenHash, passkeyId, aISO(ahora), aISO(ahora + MS_SESION));
}

/**
 * Las verificaciones de @simplewebauthn pasan por aquí. Existe porque en @cloudflare/vitest-pool-workers
 * 0.23 `vi.mock` no alcanza a los módulos de src (corren desde la entrada del Worker, ya cargada);
 * las pruebas reemplazan estos dos campos por verificaciones falsas.
 */
export const verificadores = {
  registro: verifyRegistrationResponse,
  entrada: verifyAuthenticationResponse,
};

export const exigirSesion: MiddlewareHandler<Ambiente> = async (c, next) => {
  const m = /^Bearer (.+)$/.exec(c.req.header("Authorization") ?? "");
  if (m) {
    const hash = await sha256Hex(m[1]);
    const fila = await c.env.DB
      .prepare("SELECT 1 AS x FROM sesiones WHERE token_hash = ? AND expira > ?")
      .bind(hash, new Date().toISOString())
      .first();
    if (fila) return next();
  }
  return c.json({ error: "sesion" }, 401);
};

export const auth = new Hono<Ambiente>();

// En cada /auth/* se limpian los retos y las sesiones vencidos (una sola subpetición).
auth.use("/auth/*", async (c, next) => {
  const ahora = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM retos WHERE expira <= ?").bind(ahora),
    c.env.DB.prepare("DELETE FROM sesiones WHERE expira <= ?").bind(ahora),
  ]);
  await next();
});

auth.get("/salud-sesion", exigirSesion, (c) => c.json({ ok: true }));

auth.post("/auth/alta-codigo", exigirIngest, async (c) => {
  const codigo = generarCodigo();
  const ahora = Date.now();
  const expira = aISO(ahora + MIN_CODIGO);
  await c.env.DB
    .prepare("INSERT INTO alta_codigos (codigo_hash, creado, expira) VALUES (?, ?, ?)")
    .bind(await hashCodigo(codigo), aISO(ahora), expira)
    .run();
  return c.json({ codigo, expira });
});

type CuerpoRegistro = { codigo: string; equipo: string; respuesta?: unknown };

async function leerRegistro(req: Request): Promise<CuerpoRegistro | null> {
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!b || typeof b.codigo !== "string" || typeof b.equipo !== "string") return null;
  const equipo = b.equipo.trim();
  if (equipo.length < 1 || equipo.length > 80 || b.codigo.length > 32) return null;
  return { codigo: b.codigo, equipo, respuesta: b.respuesta };
}

auth.post("/auth/registro/opciones", async (c) => {
  const b = await leerRegistro(c.req.raw);
  if (!b) return c.json({ error: "solicitud inválida" }, 400);
  const hash = await hashCodigo(b.codigo);
  if (!(await codigoVigente(c.env.DB, hash))) return c.json({ error: "código inválido o vencido" }, 400);

  const { results } = await c.env.DB
    .prepare("SELECT id, transportes FROM passkeys")
    .all<{ id: string; transportes: string | null }>();
  const opciones = await generateRegistrationOptions({
    rpName: c.env.RP_NAME,
    rpID: c.env.RP_ID,
    userName: USUARIO,
    userID: Uint8Array.from(new TextEncoder().encode("chasep-alejandro")),
    attestationType: "none",
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
    excludeCredentials: results.map((p) => ({
      id: p.id,
      ...(p.transportes ? { transports: JSON.parse(p.transportes) as string[] } : {}),
    })),
  });
  await guardarReto(c.env.DB, opciones.challenge, "registro", hash);
  return c.json(opciones);
});

auth.post("/auth/registro/verificar", async (c) => {
  const b = await leerRegistro(c.req.raw);
  if (!b || typeof b.respuesta !== "object" || b.respuesta === null) return c.json({ error: "solicitud inválida" }, 400);
  const hash = await hashCodigo(b.codigo);
  if (!(await codigoVigente(c.env.DB, hash))) return c.json({ error: "código inválido o vencido" }, 400);

  let verificacion;
  try {
    verificacion = await verificadores.registro({
      response: b.respuesta as RegistrationResponseJSON,
      expectedChallenge: (reto) => consumirReto(c.env.DB, reto, "registro", hash),
      expectedOrigin: c.env.APP_ORIGIN,
      expectedRPID: c.env.RP_ID,
      requireUserVerification: true,
    });
  } catch {
    return c.json({ error: "registro no verificado" }, 400);
  }
  if (!verificacion.verified) return c.json({ error: "registro no verificado" }, 400);

  // Una sola vez: el UPDATE condicionado deja pasar a una sola de dos peticiones simultáneas.
  const ahora = Date.now();
  const gastado = await c.env.DB
    .prepare("UPDATE alta_codigos SET usado_en = ? WHERE codigo_hash = ? AND usado_en IS NULL AND expira > ?")
    .bind(aISO(ahora), hash, aISO(ahora))
    .run();
  if (gastado.meta.changes !== 1) return c.json({ error: "código inválido o vencido" }, 400);

  const cred = verificacion.registrationInfo.credential;
  const token = tokenAleatorio();
  await c.env.DB.batch([
    c.env.DB
      .prepare(
        "INSERT INTO passkeys (id, clave_publica, contador, transportes, equipo, creado, ultimo_uso) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .bind(cred.id, aBase64Url(cred.publicKey), cred.counter, cred.transports ? JSON.stringify(cred.transports) : null, b.equipo, aISO(ahora), aISO(ahora)),
    sentenciaSesion(c.env.DB, cred.id, await sha256Hex(token), ahora),
  ]);
  return c.json({ token, expira: aISO(ahora + MS_SESION) });
});

auth.post("/auth/entrada/opciones", async (c) => {
  const opciones = await generateAuthenticationOptions({
    rpID: c.env.RP_ID,
    allowCredentials: [],
    userVerification: "required",
  });
  await guardarReto(c.env.DB, opciones.challenge, "entrada", null);
  return c.json(opciones);
});

auth.post("/auth/entrada/verificar", async (c) => {
  const b = (await c.req.json().catch(() => null)) as { respuesta?: AuthenticationResponseJSON } | null;
  const respuesta = b?.respuesta;
  if (!respuesta || typeof respuesta.id !== "string") return c.json({ error: "solicitud inválida" }, 400);

  const pk = await c.env.DB
    .prepare("SELECT id, clave_publica, contador, transportes FROM passkeys WHERE id = ?")
    .bind(respuesta.id)
    .first<{ id: string; clave_publica: string; contador: number; transportes: string | null }>();
  if (!pk) return c.json({ error: "passkey desconocida" }, 401);

  let verificacion;
  try {
    verificacion = await verificadores.entrada({
      response: respuesta,
      expectedChallenge: (reto) => consumirReto(c.env.DB, reto, "entrada"),
      expectedOrigin: c.env.APP_ORIGIN,
      expectedRPID: c.env.RP_ID,
      requireUserVerification: true,
      credential: {
        id: pk.id,
        publicKey: deBase64Url(pk.clave_publica),
        counter: pk.contador,
        ...(pk.transportes ? { transports: JSON.parse(pk.transportes) as string[] } : {}),
      },
    });
  } catch {
    return c.json({ error: "entrada no verificada" }, 401);
  }
  if (!verificacion.verified) return c.json({ error: "entrada no verificada" }, 401);

  const ahora = Date.now();
  const token = tokenAleatorio();
  await c.env.DB.batch([
    c.env.DB
      .prepare("UPDATE passkeys SET contador = ?, ultimo_uso = ? WHERE id = ?")
      .bind(verificacion.authenticationInfo.newCounter, aISO(ahora), pk.id),
    sentenciaSesion(c.env.DB, pk.id, await sha256Hex(token), ahora),
  ]);
  return c.json({ token, expira: aISO(ahora + MS_SESION) });
});

auth.post("/auth/salir", exigirSesion, async (c) => {
  const m = /^Bearer (.+)$/.exec(c.req.header("Authorization") ?? "");
  await c.env.DB.prepare("DELETE FROM sesiones WHERE token_hash = ?").bind(await sha256Hex(m![1])).run();
  return c.body(null, 204);
});
