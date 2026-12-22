// Contraseña de Mis bonos (21-dic-2026). Alejandro: "En mi sección de bonos necesito que la app me pida una contraseña
// de 4 dígitos". La pide el Worker, no solo la pantalla: sin una llave vigente no salen las cifras de los reportes
// privados (`TIPOS_PRIVADOS`): ni /bonos/ultimo, ni el detalle de su tarjeta, ni su KPI en las listas.
// - La contraseña se guarda solo como PBKDF2-SHA256 (100 000 vueltas, el máximo de Workers) con sal, en `config.bonos_pin`.
// - Abrir da una llave de 15 min (la app la tiene solo en memoria) que viaja en `X-Bonos-Llave`; se guarda su SHA-256.
// - 5 intentos fallidos seguidos bloquean 15 min; 10, un día. Si la olvida: `scripts/bonos-pin-borrar.sh` en la Mac.
import { Hono } from "hono";
import { exigirSesion } from "./auth";
import { esObjeto } from "./validar-ingest";

export const bonosPin = new Hono<{ Bindings: Cloudflare.Env }>();
bonosPin.use("/bonos/pin", exigirSesion);
bonosPin.use("/bonos/abrir", exigirSesion);
bonosPin.use("/bonos/cerrar", exigirSesion);

const CLAVE = "bonos_pin";
const VUELTAS = 100_000;
export const LLAVE_MS = 15 * 60_000;
const MAX_LLAVES = 5;
const BLOQUEOS: [number, number][] = [[10, 24 * 3_600_000], [5, 15 * 60_000]]; // [fallos seguidos, cuánto bloquea]
export const CABECERA = "X-Bonos-Llave";
const PIN = /^\d{4}$/;

type Llave = { h: string; vence: number };
export type EstadoPin = { sal: string; hash: string; vueltas: number; fallos: number; bloqueado_hasta: number; llaves: Llave[] };

const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");

async function derivar(pin: string, sal: string, vueltas: number): Promise<string> {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(sal), iterations: vueltas }, base, 256);
  return hex(bits);
}

const sha = async (t: string) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)));

/** Compara sin cortar en la primera diferencia. */
function iguales(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export async function leerPin(db: D1Database): Promise<EstadoPin | null> {
  const f = await db.prepare("SELECT valor FROM config WHERE clave = ?").bind(CLAVE).first<{ valor: string }>();
  if (!f) return null;
  try {
    const v = JSON.parse(f.valor) as EstadoPin;
    return typeof v.hash === "string" && typeof v.sal === "string" ? { ...v, llaves: Array.isArray(v.llaves) ? v.llaves : [] } : null;
  } catch {
    return null;
  }
}

async function guardarPin(db: D1Database, e: EstadoPin, ahoraMs: number): Promise<void> {
  await db
    .prepare("INSERT INTO config (clave, valor, actualizado) VALUES (?1, ?2, ?3) ON CONFLICT (clave) DO UPDATE SET valor = excluded.valor, actualizado = excluded.actualizado")
    .bind(CLAVE, JSON.stringify(e), new Date(ahoraMs).toISOString())
    .run();
}

/** ¿Trae la petición una llave vigente? Sin contraseña creada no hay llave posible: lo privado sigue cerrado. */
export async function llaveVigente(db: D1Database, llave: string | undefined | null, ahoraMs = Date.now()): Promise<boolean> {
  if (!llave || !/^[0-9a-f]{64}$/.test(llave)) return false;
  const e = await leerPin(db);
  if (!e) return false;
  const h = await sha(llave);
  return e.llaves.some((l) => l.vence > ahoraMs && iguales(l.h, h));
}

/** Revisa el PIN y lleva la cuenta de fallos. Devuelve "ok", "mal" o "bloqueado". Guarda el estado (sin llaves nuevas). */
async function revisar(db: D1Database, e: EstadoPin, pin: string, ahoraMs: number): Promise<"ok" | "mal" | "bloqueado"> {
  if (e.bloqueado_hasta > ahoraMs) return "bloqueado";
  if (iguales(await derivar(pin, e.sal, e.vueltas), e.hash)) {
    e.fallos = 0;
    e.bloqueado_hasta = 0;
    return "ok";
  }
  e.fallos += 1;
  const b = BLOQUEOS.find(([n]) => e.fallos === n || (n === 10 && e.fallos > 10));
  if (b) e.bloqueado_hasta = ahoraMs + b[1];
  await guardarPin(db, e, ahoraMs);
  return e.bloqueado_hasta > ahoraMs ? "bloqueado" : "mal";
}

const bloqueado = (e: EstadoPin) => ({ error: "bloqueado", bloqueado_hasta: new Date(e.bloqueado_hasta).toISOString() });

// ¿Ya hay contraseña? (la app decide si pide crearla o teclearla).
bonosPin.get("/bonos/pin", async (c) => {
  const e = await leerPin(c.env.DB);
  const ahora = Date.now();
  return c.json({ configurado: !!e, bloqueado_hasta: e && e.bloqueado_hasta > ahora ? new Date(e.bloqueado_hasta).toISOString() : null });
});

// Crear (si no hay) o cambiar (con la actual): { pin, actual? }.
bonosPin.post("/bonos/pin", async (c) => {
  const b = await c.req.json().catch(() => null);
  if (!esObjeto(b) || typeof b.pin !== "string" || !PIN.test(b.pin)) return c.json({ error: "La contraseña son 4 dígitos", campo: "pin" }, 400);
  const ahora = Date.now();
  const e = await leerPin(c.env.DB);
  if (e) {
    if (typeof b.actual !== "string" || !PIN.test(b.actual)) return c.json({ error: "Falta la contraseña actual", campo: "actual" }, 400);
    const r = await revisar(c.env.DB, e, b.actual, ahora);
    if (r === "bloqueado") return c.json(bloqueado(e), 429);
    if (r === "mal") return c.json({ error: "La contraseña actual no es esa", campo: "actual" }, 403);
  }
  const sal = hex(crypto.getRandomValues(new Uint8Array(16)));
  await guardarPin(c.env.DB, { sal, hash: await derivar(b.pin, sal, VUELTAS), vueltas: VUELTAS, fallos: 0, bloqueado_hasta: 0, llaves: [] }, ahora);
  return c.json({ ok: true });
});

// Abrir Mis bonos: { pin } → { llave, vence }.
bonosPin.post("/bonos/abrir", async (c) => {
  const b = await c.req.json().catch(() => null);
  if (!esObjeto(b) || typeof b.pin !== "string" || !PIN.test(b.pin)) return c.json({ error: "La contraseña son 4 dígitos", campo: "pin" }, 400);
  const e = await leerPin(c.env.DB);
  if (!e) return c.json({ error: "sin_pin" }, 409);
  const ahora = Date.now();
  const r = await revisar(c.env.DB, e, b.pin, ahora);
  if (r === "bloqueado") return c.json(bloqueado(e), 429);
  if (r === "mal") return c.json({ error: "Contraseña incorrecta", quedan: 5 - (e.fallos % 5) }, 403);
  const llave = hex(crypto.getRandomValues(new Uint8Array(32)));
  const vence = ahora + LLAVE_MS;
  e.llaves = [...e.llaves.filter((l) => l.vence > ahora), { h: await sha(llave), vence }].slice(-MAX_LLAVES);
  await guardarPin(c.env.DB, e, ahora);
  return c.json({ llave, vence: new Date(vence).toISOString() });
});

// Cerrar ya (al salir de Mis bonos o al irse la app al fondo): la llave deja de servir.
bonosPin.post("/bonos/cerrar", async (c) => {
  const llave = c.req.header(CABECERA);
  const e = await leerPin(c.env.DB);
  if (!e || !llave) return c.json({ ok: true });
  const h = await sha(llave);
  const ahora = Date.now();
  e.llaves = e.llaves.filter((l) => l.vence > ahora && !iguales(l.h, h));
  await guardarPin(c.env.DB, e, ahora);
  return c.json({ ok: true });
});

/** La respuesta cuando falta la llave: la app la reconoce y pide la contraseña. */
export const SIN_LLAVE = { error: "bonos_pin" } as const;
