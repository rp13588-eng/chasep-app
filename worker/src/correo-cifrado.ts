// Cifrado del permiso de Gmail en D1 (Correo, 12-dic-2026). AES-GCM de 256 bits con la llave del secreto CORREO_CLAVE
// (32 bytes en base64). Cada valor lleva su propio IV y un "para qué" como datos adicionales, así un valor cifrado
// para una columna no se puede usar en otra. Formato: `v1.<iv>.<cifrado>`, en base64url.
import { aBase64Url, deBase64Url } from "./util";

const enc = new TextEncoder();

async function llave(claveB64: string): Promise<CryptoKey> {
  const bytes = Uint8Array.from(atob(claveB64.trim()), (c) => c.charCodeAt(0));
  if (bytes.byteLength !== 32) throw new Error("CORREO_CLAVE debe medir 32 bytes");
  return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function cifrar(claveB64: string, para: string, texto: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const datos = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: enc.encode(para) },
    await llave(claveB64),
    enc.encode(texto),
  );
  return `v1.${aBase64Url(iv)}.${aBase64Url(new Uint8Array(datos))}`;
}

export async function descifrar(claveB64: string, para: string, valor: string): Promise<string> {
  const [v, iv, datos] = valor.split(".");
  if (v !== "v1" || !iv || !datos) throw new Error("valor cifrado desconocido");
  const claro = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: deBase64Url(iv), additionalData: enc.encode(para) },
    await llave(claveB64),
    deBase64Url(datos),
  );
  return new TextDecoder().decode(claro);
}
