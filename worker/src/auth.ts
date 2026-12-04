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
import { aBase64Url, deBase64Url, sha256Hex, tokenAleatorio } from "./util";

type Ambiente = { Bindings: Cloudflare.Env; Variables: { sesionHash: string } };

const ALFABETO = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const MS_CODIGO = 15 * 60_000;
const MS_RETO = 5 * 60_000;
const MS_SESION = 12 * 3_600_000;
const USUARIO = "alejandro";
const ENTRADA_NO_VERIFICADA = "entrada no verificada";

const mensaje = (e: unknown) => (e instanceof Error ? e.message : String(e));

const aISO = (ms: number) => new Date(ms).toISOString();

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
    .bind(reto, tipo, codigoHash, aISO(Date.now() + MS_RETO))
    .run();
}

/**
 * Consumen un reto: el DELETE ... RETURNING es atómico, así que de dos peticiones simultáneas
 * con el mismo reto solo una recibe la fila. El tipo, el código (en registro) y el vencimiento
 * son parte de la condición.
 */
export async function consumirRetoRegistro(db: D1Database, reto: string, codigoHash: string): Promise<boolean> {
  const fila = await db
    .prepare("DELETE FROM retos WHERE reto = ? AND tipo = 'registro' AND codigo_hash = ? AND expira > ? RETURNING reto")
    .bind(reto, codigoHash, new Date().toISOString())
    .first();
  return fila !== null;
}

export async function consumirRetoEntrada(db: D1Database, reto: string): Promise<boolean> {
  const fila = await db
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
    if (fila) {
      c.set("sesionHash", hash);
      return next();
    }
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
  const expira = aISO(ahora + MS_CODIGO);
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
      expectedChallenge: (reto) => consumirRetoRegistro(c.env.DB, reto, hash),
      expectedOrigin: c.env.APP_ORIGIN,
      expectedRPID: c.env.RP_ID,
      requireUserVerification: true,
    });
  } catch (e) {
    console.warn("auth: registro rechazada:", mensaje(e));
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
  try {
    await c.env.DB.batch([
      c.env.DB
        .prepare(
          "INSERT INTO passkeys (id, clave_publica, contador, transportes, equipo, creado, ultimo_uso) VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(cred.id, aBase64Url(cred.publicKey), cred.counter, cred.transports ? JSON.stringify(cred.transports) : null, b.equipo, aISO(ahora), aISO(ahora)),
      sentenciaSesion(c.env.DB, cred.id, await sha256Hex(token), ahora),
    ]);
  } catch (e) {
    // El código ya está gastado: hay que pedir otro.
    console.warn("auth: registro no guardado:", mensaje(e));
    return c.json({ error: "no se pudo guardar la passkey; pide otro código" }, 500);
  }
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
  if (!pk) return c.json({ error: ENTRADA_NO_VERIFICADA }, 401);

  let verificacion;
  try {
    verificacion = await verificadores.entrada({
      response: respuesta,
      expectedChallenge: (reto) => consumirRetoEntrada(c.env.DB, reto),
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
  } catch (e) {
    console.warn("auth: entrada rechazada:", mensaje(e));
    return c.json({ error: ENTRADA_NO_VERIFICADA }, 401);
  }
  if (!verificacion.verified) return c.json({ error: ENTRADA_NO_VERIFICADA }, 401);

  const ahora = Date.now();
  const token = tokenAleatorio();
  await c.env.DB.batch([
    c.env.DB
      .prepare("UPDATE passkeys SET contador = MAX(contador, ?), ultimo_uso = ? WHERE id = ?")
      .bind(verificacion.authenticationInfo.newCounter, aISO(ahora), pk.id),
    sentenciaSesion(c.env.DB, pk.id, await sha256Hex(token), ahora),
  ]);
  return c.json({ token, expira: aISO(ahora + MS_SESION) });
});

auth.post("/auth/salir", exigirSesion, async (c) => {
  await c.env.DB.prepare("DELETE FROM sesiones WHERE token_hash = ?").bind(c.get("sesionHash")).run();
  return c.body(null, 204);
});
