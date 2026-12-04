export function ahoraISO(): string {
  return new Date().toISOString();
}

/** Token aleatorio en base64url (sin relleno). */
export function tokenAleatorio(bytes = 32): string {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  let bin = "";
  for (const x of b) bin += String.fromCharCode(x);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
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
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}
