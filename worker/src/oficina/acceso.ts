/**
 * CHASEP Oficina · acceso. La administradora da de alta su equipo con un código de un solo uso que genera Alejandro
 * (15 min); el equipo guarda un secreto de 32 bytes y ella entra con un PIN de 6 dígitos. Sin el secreto el PIN no sirve ni
 * cuenta intentos; al 5º PIN fallido el equipo queda bloqueado hasta que Alejandro lo desbloquea. Las sesiones de oficina
 * (12 h) viven en su propia tabla: un token de oficina nunca abre una ruta de Alejandro, ni al revés.
 */
import { llaveValida, servicioDePush } from "../avisos";
import { Hono } from "hono";
import type { MiddlewareHandler } from "hono";
import { aISO, exigirSesion, generarCodigo } from "../auth";
import { aBase64Url, deBase64Url, igualesSeguro, sha256Hex, tokenAleatorio } from "../util";

export type AmbienteOficina = { Bindings: Cloudflare.Env; Variables: { equipoOficina: string; sucursal: number } };

const MS_CODIGO = 15 * 60_000;
const MS_SESION = 12 * 3_600_000;
const MAX_INTENTOS = 5;
// El secreto del equipo (256 bits) es el factor fuerte; el PIN solo evita que cualquiera con el teléfono entre.
// Con eso, 2 000 vueltas bastan y caben en el límite de CPU del plan gratis.
const VUELTAS_PIN = 2000;
const PIN = /^\d{6}$/;

const hashCodigo = (codigo: string) => sha256Hex(`oficina|${codigo.replace(/[\s-]/g, "").toUpperCase()}`);

async function hashPin(pin: string, sal: Uint8Array<ArrayBuffer>): Promise<string> {
  const clave = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: sal, iterations: VUELTAS_PIN }, clave, 256);
  return aBase64Url(new Uint8Array(bits));
}

/** Genera y guarda un código de alta (formato XXXX-XXXX, como el de los equipos de Alejandro). */
export async function crearCodigoOficina(db: D1Database, sucursal = 1): Promise<string> {
  const codigo = generarCodigo();
  await db.batch([
    db.prepare("DELETE FROM oficina_codigos WHERE vence <= ?").bind(aISO(Date.now())),
    db.prepare("INSERT INTO oficina_codigos (hash, vence, sucursal) VALUES (?, ?, ?)").bind(await hashCodigo(codigo), aISO(Date.now() + MS_CODIGO), sucursal),
  ]);
  return codigo;
}

async function nuevaSesion(db: D1Database, equipo: string): Promise<string> {
  const token = tokenAleatorio();
  const ahora = Date.now();
  await db.batch([
    db.prepare("DELETE FROM oficina_sesiones WHERE expira <= ?").bind(aISO(ahora)),
    db.prepare("INSERT INTO oficina_sesiones (token_hash, equipo_id, expira) VALUES (?, ?, ?)").bind(await sha256Hex(token), equipo, aISO(ahora + MS_SESION)),
    db.prepare("UPDATE oficina_equipos SET ultimo_uso = ? WHERE id = ?").bind(aISO(ahora), equipo),
  ]);
  return token;
}

export const exigirOficina: MiddlewareHandler<AmbienteOficina> = async (c, next) => {
  const m = /^Bearer (.+)$/.exec(c.req.header("Authorization") ?? "");
  if (m) {
    const fila = await c.env.DB
      .prepare("SELECT s.equipo_id FROM oficina_sesiones s JOIN oficina_equipos e ON e.id = s.equipo_id WHERE s.token_hash = ? AND s.expira > ? AND e.revocado = 0")
      .bind(await sha256Hex(m[1]), aISO(Date.now()))
      .first<{ equipo_id: string }>();
    if (fila) {
      // La sucursal la dice X-Sucursal; sin él, la primera del equipo. Una que el equipo no tiene: 403.
      const { results } = await c.env.DB.prepare("SELECT sucursal FROM oficina_equipo_sucursales WHERE equipo_id = ? ORDER BY sucursal").bind(fila.equipo_id).all<{ sucursal: number }>();
      const pedida = c.req.header("X-Sucursal");
      const s = pedida === undefined ? results[0]?.sucursal : /^\d{1,6}$/.test(pedida) ? Number(pedida) : NaN;
      if (s === undefined || !results.some((r) => r.sucursal === s)) return c.json({ error: "sucursal" }, 403);
      c.set("equipoOficina", fila.equipo_id);
      c.set("sucursal", s);
      return next();
    }
  }
  return c.json({ error: "sesion" }, 401);
};

/** La sucursal de una ruta de Alejandro (`?s=`, 1 si no viene); null si no existe. */
export async function sucursalAdmin(db: D1Database, valor: string | undefined): Promise<number | null> {
  const s = valor === undefined || valor === "" ? 1 : /^\d{1,6}$/.test(valor) ? Number(valor) : null;
  if (s === null) return null;
  return (await db.prepare("SELECT id FROM oficina_ajustes WHERE id = ?").bind(s).first()) ? s : null;
}

const leer = async (req: Request): Promise<Record<string, unknown> | null> => {
  try {
    const v = await req.json();
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

export const acceso = new Hono<AmbienteOficina>();

acceso.post("/oficina/alta", async (c) => {
  const b = await leer(c.req.raw);
  const codigo = typeof b?.codigo === "string" ? b.codigo : "";
  const nombre = typeof b?.nombre === "string" ? b.nombre.trim() : "";
  const pin = typeof b?.pin === "string" ? b.pin : "";
  // Un equipo ya dado de alta que agrega otra sucursal manda su equipo y secreto: se queda con su PIN y no pide nombre.
  const yaEquipo = typeof b?.equipo === "string" ? b.equipo : "";
  const yaSecreto = typeof b?.secreto === "string" ? b.secreto : "";
  if (!codigo || (yaEquipo ? !yaSecreto : !nombre || nombre.length > 40 || !PIN.test(pin))) return c.json({ error: "datos" }, 400);
  if (yaEquipo) {
    const e = await c.env.DB.prepare("SELECT secreto_hash FROM oficina_equipos WHERE id = ? AND revocado = 0").bind(yaEquipo).first<{ secreto_hash: string }>();
    if (!e || !(await igualesSeguro(await sha256Hex(yaSecreto), e.secreto_hash))) return c.json({ error: "equipo" }, 401);
  }
  // DELETE … RETURNING es atómico: de dos altas simultáneas con el mismo código, solo una recibe la fila.
  const usado = await c.env.DB
    .prepare("DELETE FROM oficina_codigos WHERE hash = ? AND vence > ? RETURNING sucursal")
    .bind(await hashCodigo(codigo), aISO(Date.now()))
    .first<{ sucursal: number }>();
  if (!usado) return c.json({ error: "codigo" }, 401);
  if (yaEquipo) {
    await c.env.DB.prepare("INSERT OR IGNORE INTO oficina_equipo_sucursales (equipo_id, sucursal) VALUES (?, ?)").bind(yaEquipo, usado.sucursal).run();
    return c.json({ equipo: yaEquipo, sucursal: usado.sucursal }, 201);
  }
  const equipo = crypto.randomUUID();
  const secreto = tokenAleatorio(32);
  const sal = crypto.getRandomValues(new Uint8Array(16));
  await c.env.DB.batch([
    c.env.DB
      .prepare("INSERT INTO oficina_equipos (id, nombre, secreto_hash, pin_hash, pin_sal, creado) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(equipo, nombre, await sha256Hex(secreto), await hashPin(pin, sal), aBase64Url(sal), aISO(Date.now())),
    c.env.DB.prepare("INSERT INTO oficina_equipo_sucursales (equipo_id, sucursal) VALUES (?, ?)").bind(equipo, usado.sucursal),
  ]);
  return c.json({ equipo, secreto, sucursal: usado.sucursal, token: await nuevaSesion(c.env.DB, equipo) }, 201);
});

acceso.post("/oficina/entrar", async (c) => {
  const b = await leer(c.req.raw);
  const equipo = typeof b?.equipo === "string" ? b.equipo : "";
  const secreto = typeof b?.secreto === "string" ? b.secreto : "";
  const pin = typeof b?.pin === "string" ? b.pin : "";
  if (!equipo || !secreto || !PIN.test(pin)) return c.json({ error: "datos" }, 400);
  const e = await c.env.DB
    .prepare("SELECT secreto_hash, pin_hash, pin_sal, intentos, bloqueado FROM oficina_equipos WHERE id = ? AND revocado = 0")
    .bind(equipo)
    .first<{ secreto_hash: string; pin_hash: string; pin_sal: string; intentos: number; bloqueado: number }>();
  if (!e || !(await igualesSeguro(await sha256Hex(secreto), e.secreto_hash))) return c.json({ error: "equipo" }, 401);
  if (e.bloqueado) return c.json({ error: "bloqueado" }, 423);
  if (!(await igualesSeguro(await hashPin(pin, deBase64Url(e.pin_sal)), e.pin_hash))) {
    // El contador sube en la base (no con lo leído) para que dos intentos simultáneos cuenten los dos.
    const f = await c.env.DB
      .prepare("UPDATE oficina_equipos SET intentos = intentos + 1, bloqueado = CASE WHEN intentos + 1 >= ? THEN 1 ELSE 0 END WHERE id = ? RETURNING intentos, bloqueado")
      .bind(MAX_INTENTOS, equipo)
      .first<{ intentos: number; bloqueado: number }>();
    if (f?.bloqueado) return c.json({ error: "bloqueado" }, 423);
    return c.json({ error: "pin", quedan: MAX_INTENTOS - (f?.intentos ?? 0) }, 401);
  }
  await c.env.DB.prepare("UPDATE oficina_equipos SET intentos = 0 WHERE id = ?").bind(equipo).run();
  return c.json({ token: await nuevaSesion(c.env.DB, equipo) });
});

/** Las sucursales de este equipo (para el selector de su app). */
acceso.get("/oficina/sucursales", exigirOficina, async (c) => {
  const { results } = await c.env.DB
    .prepare("SELECT a.id, a.nombre FROM oficina_equipo_sucursales e JOIN oficina_ajustes a ON a.id = e.sucursal WHERE e.equipo_id = ? ORDER BY a.id")
    .bind(c.get("equipoOficina"))
    .all<{ id: number; nombre: string }>();
  return c.json({ sucursales: results, actual: c.get("sucursal") });
});

acceso.post("/oficina/salir", exigirOficina, async (c) => {
  const m = /^Bearer (.+)$/.exec(c.req.header("Authorization") ?? "");
  if (m) await c.env.DB.prepare("DELETE FROM oficina_sesiones WHERE token_hash = ?").bind(await sha256Hex(m[1])).run();
  return c.body(null, 204);
});

// --- Lo de Alejandro (su sesión) ---

export type AmbienteAdmin = { Bindings: Cloudflare.Env; Variables: { sesionHash: string } };
export const accesoAdmin = new Hono<AmbienteAdmin>();

accesoAdmin.post("/oficina/admin/codigo", exigirSesion, async (c) => {
  const s = await sucursalAdmin(c.env.DB, c.req.query("s"));
  if (s === null) return c.json({ error: "sucursal" }, 404);
  return c.json({ codigo: await crearCodigoOficina(c.env.DB, s), vence_min: MS_CODIGO / 60_000, sucursal: s });
});

accesoAdmin.get("/oficina/admin/equipos", exigirSesion, async (c) => {
  const [eq, su] = await c.env.DB.batch([
    c.env.DB.prepare("SELECT id, nombre, intentos, bloqueado, creado, ultimo_uso FROM oficina_equipos WHERE revocado = 0 ORDER BY creado"),
    c.env.DB.prepare("SELECT equipo_id, sucursal FROM oficina_equipo_sucursales ORDER BY sucursal"),
  ]);
  const suyas = su.results as { equipo_id: string; sucursal: number }[];
  return c.json({
    equipos: (eq.results as { id: string; nombre: string; intentos: number; bloqueado: number; creado: string; ultimo_uso: string | null }[]).map((e) => ({
      ...e,
      bloqueado: Boolean(e.bloqueado),
      sucursales: suyas.filter((x) => x.equipo_id === e.id).map((x) => x.sucursal),
    })),
  });
});

accesoAdmin.post("/oficina/admin/equipos/:id/desbloquear", exigirSesion, async (c) => {
  const r = await c.env.DB.prepare("UPDATE oficina_equipos SET intentos = 0, bloqueado = 0 WHERE id = ? AND revocado = 0").bind(c.req.param("id")).run();
  return r.meta.changes ? c.json({ ok: true }) : c.json({ error: "no existe" }, 404);
});

accesoAdmin.delete("/oficina/admin/equipos/:id", exigirSesion, async (c) => {
  const id = c.req.param("id");
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE oficina_equipos SET revocado = 1 WHERE id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM oficina_sesiones WHERE equipo_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM oficina_suscripciones WHERE equipo_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM oficina_equipo_sucursales WHERE equipo_id = ?").bind(id),
  ]);
  return c.body(null, 204);
});

// Push de los equipos de oficina: la llave pública (sin sesión) y suscribir o quitar el equipo (con la sesión de oficina).
// Mismas reglas que /subscribe: solo servicios de push conocidos y llaves con su largo.
acceso.get("/oficina/vapid", (c) => c.json({ publica: c.env.VAPID_PUBLICA }));

acceso.post("/oficina/suscribir", exigirOficina, async (c) => {
  const b = (await c.req.json().catch(() => null)) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null;
  let url: URL | null = null;
  try {
    url = typeof b?.endpoint === "string" && b.endpoint.length <= 1024 ? new URL(b.endpoint) : null;
  } catch {
    url = null;
  }
  if (!url || url.protocol !== "https:" || !servicioDePush(url.hostname)) return c.json({ error: "endpoint" }, 400);
  if (!llaveValida(b?.keys?.p256dh, 65, 4) || !llaveValida(b?.keys?.auth, 16)) return c.json({ error: "llaves" }, 400);
  await c.env.DB
    .prepare(
      "INSERT INTO oficina_suscripciones (endpoint, p256dh, auth, equipo_id) VALUES (?, ?, ?, ?) ON CONFLICT (endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, equipo_id = excluded.equipo_id",
    )
    .bind(b!.endpoint, b!.keys!.p256dh, b!.keys!.auth, c.get("equipoOficina"))
    .run();
  return c.json({ ok: true }, 201);
});

acceso.delete("/oficina/suscribir", exigirOficina, async (c) => {
  const b = (await c.req.json().catch(() => null)) as { endpoint?: unknown } | null;
  if (typeof b?.endpoint !== "string") return c.json({ error: "endpoint" }, 400);
  await c.env.DB.prepare("DELETE FROM oficina_suscripciones WHERE endpoint = ? AND equipo_id = ?").bind(b.endpoint, c.get("equipoOficina")).run();
  return c.json({ ok: true });
});
