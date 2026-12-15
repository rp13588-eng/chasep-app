import { env } from "cloudflare:workers";
import { app } from "../src/index";
import type { EntradaIngest } from "../src/tipos";
import { aBase64Url, sha256Hex, tokenAleatorio } from "../src/util";

export const TOKEN = "token-de-prueba";

/** Llama al Worker en pruebas. */
export function pedir(ruta: string, init?: RequestInit): Promise<Response> {
  return Promise.resolve(app.request(ruta, init ?? {}, env));
}

export function conToken(extra: Record<string, string> = {}): Record<string, string> {
  return { Authorization: `Bearer ${TOKEN}`, ...extra };
}

/** Sube un archivo por PUT /ingest/archivos/:sha y devuelve su SHA-256. */
export async function subirArchivo(datos: Uint8Array | string, mime: string): Promise<string> {
  const bytes = typeof datos === "string" ? new TextEncoder().encode(datos) : datos;
  const sha = await sha256Hex(bytes.slice().buffer);
  const r = await pedir(`/ingest/archivos/${sha}`, {
    method: "PUT",
    headers: conToken({ "Content-Type": mime, "Content-Length": String(bytes.byteLength) }),
    body: bytes,
  });
  if (r.status !== 200 && r.status !== 201) throw new Error(`subirArchivo: ${r.status}`);
  return sha;
}

/**
 * POST /ingest con el token de prueba. Rellena lo que falte: id único, tipo `otros`, título,
 * fecha, generado (= fecha) y archivos vacíos. Los archivos se suben antes con `subirArchivo`.
 */
export function ingestar(e: Partial<EntradaIngest>): Promise<Response> {
  const fecha = e.fecha ?? "2026-12-02T17:05:00-06:00";
  const cuerpo: EntradaIngest = {
    id: `prueba-${crypto.randomUUID()}`,
    tipo: "otros",
    titulo: "Tarjeta de prueba",
    fecha,
    generado: fecha,
    archivos: [],
    ...e,
  };
  return pedir("/ingest", {
    method: "POST",
    headers: conToken({ "Content-Type": "application/json" }),
    body: JSON.stringify(cuerpo),
  });
}

/** Inserta una passkey de prueba directamente en D1. */
export async function insertarPasskey(id = `pk-${crypto.randomUUID()}`): Promise<string> {
  const ahora = new Date().toISOString();
  await env.DB
    .prepare("INSERT INTO passkeys (id, clave_publica, contador, transportes, equipo, creado) VALUES (?, ?, 0, NULL, 'Equipo de prueba', ?)")
    .bind(id, "AAAA", ahora)
    .run();
  return id;
}

/** Passkey y sesión de 12 h insertadas directo en D1; devuelve el token Bearer. */
export async function sesionDePrueba(pk?: string): Promise<string> {
  pk ??= await insertarPasskey();
  const token = tokenAleatorio();
  const ahora = Date.now();
  await env.DB
    .prepare("INSERT INTO sesiones (token_hash, passkey_id, creado, expira) VALUES (?, ?, ?, ?)")
    .bind(await sha256Hex(token), pk, new Date(ahora).toISOString(), new Date(ahora + 12 * 3_600_000).toISOString())
    .run();
  return token;
}

/** Suscripción de Web Push con llaves de verdad (el Worker puede cifrarle), sin guardar en D1. */
export async function suscripcionDePrueba(endpoint = `https://web.push.apple.com/${crypto.randomUUID()}`) {
  const par = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const p256dh = aBase64Url(new Uint8Array((await crypto.subtle.exportKey("raw", par.publicKey)) as ArrayBuffer));
  return { endpoint, keys: { p256dh, auth: aBase64Url(crypto.getRandomValues(new Uint8Array(16))) } };
}

/** Un D1 que cuenta consultas como el límite de 50 por invocación: cada first/all/run/raw es una, y un batch entero, una. */
export function contarConsultas(real: D1Database): { db: D1Database; n: () => number } {
  let n = 0;
  const originales = new WeakMap<object, D1PreparedStatement>();
  const envolver = (s: D1PreparedStatement): D1PreparedStatement => {
    const cuenta = (m: "first" | "all" | "run" | "raw") => (...a: unknown[]) => (n++, (s[m] as (...x: unknown[]) => unknown)(...a));
    const w = { bind: (...v: unknown[]) => envolver(s.bind(...v)), first: cuenta("first"), all: cuenta("all"), run: cuenta("run"), raw: cuenta("raw") } as unknown as D1PreparedStatement;
    originales.set(w, s);
    return w;
  };
  const db = {
    prepare: (sql: string) => envolver(real.prepare(sql)),
    batch: (l: D1PreparedStatement[]) => (n++, real.batch(l.map((s) => originales.get(s)!))),
  } as unknown as D1Database;
  return { db, n: () => n };
}
