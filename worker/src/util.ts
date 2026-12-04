export function ahoraISO(): string {
  return new Date().toISOString();
}

/** Bytes en base64url, sin relleno. */
export function aBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const x of bytes) bin += String.fromCharCode(x);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function deBase64Url(s: string): Uint8Array<ArrayBuffer> {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

/** Token aleatorio en base64url (sin relleno). */
export function tokenAleatorio(bytes = 32): string {
  return aBase64Url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function sha256Hex(datos: ArrayBuffer | string): Promise<string> {
  const buf = typeof datos === "string" ? new TextEncoder().encode(datos) : datos;
  const d = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

/** Comparación en tiempo constante: compara los digests, que siempre miden lo mismo. */
export async function igualesSeguro(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [da, db] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  return crypto.subtle.timingSafeEqual(da, db);
}

export function nfc(s: string): string {
  return s.normalize("NFC");
}

/** Para búsquedas: NFD, sin diacríticos y en minúsculas. */
export function plegar(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

/** Content-Disposition con fallback ASCII (filename) y nombre real en UTF-8 (filename*). */
export function disposicion(nombre: string, modo: "inline" | "attachment"): string {
  const ascii = nombre
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7e]/g, "_")
    .replace(/["\\]/g, "_");
  const utf8 = encodeURIComponent(nombre).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
  return `${modo}; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}
