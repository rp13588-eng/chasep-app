import { env } from "cloudflare:workers";
import app from "../src/index";
import { sha256Hex } from "../src/util";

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
