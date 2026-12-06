// Web Push sin librerías: cifrado aes128gcm (RFC 8291) y firma VAPID (RFC 8292) con WebCrypto.
import { aBase64Url, deBase64Url } from "./util";

const enc = new TextEncoder();
/** Texto en UTF-8 con el tipo que pide WebCrypto (`Uint8Array<ArrayBuffer>`). */
const utf8 = (s: string) => new Uint8Array(enc.encode(s));
const TAM_REGISTRO = 4096;
const MAX_PAYLOAD = 3000;

export type Suscripcion = { endpoint: string; p256dh: string; auth: string };
export type DatosAviso = { titulo: string; cuerpo: string; url: string; badge: number; tag: string };

function unir(...partes: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = partes.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let i = 0;
  for (const p of partes) {
    out.set(p, i);
    i += p.length;
  }
  return out;
}

async function hkdf(sal: Uint8Array<ArrayBuffer>, ikm: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, bytes: number) {
  const llave = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: sal, info }, llave, bytes * 8));
}

/**
 * Cuerpo `aes128gcm` de un solo registro (RFC 8291). `sal` y `servidor` solo se pasan en pruebas;
 * en producción cada aviso usa una sal y un par ECDH nuevos.
 */
export async function cifrar(
  payload: Uint8Array,
  p256dh: string,
  auth: string,
  sal: Uint8Array<ArrayBuffer> = crypto.getRandomValues(new Uint8Array(16)),
  servidor?: CryptoKeyPair,
): Promise<Uint8Array<ArrayBuffer>> {
  const uaPublica = deBase64Url(p256dh);
  const secretoAuth = deBase64Url(auth);
  const par =
    servidor ?? ((await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair);
  const asPublica = new Uint8Array((await crypto.subtle.exportKey("raw", par.publicKey)) as ArrayBuffer);
  const llaveUa = await crypto.subtle.importKey("raw", uaPublica, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdh = new Uint8Array(
    await crypto.subtle.deriveBits(
    // Los tipos de Workers lo llaman `$public`; el runtime pide `public`, como el estándar.
    { name: "ECDH", public: llaveUa } as unknown as SubtleCryptoDeriveKeyAlgorithm, par.privateKey, 256),
  );

  const ikm = await hkdf(secretoAuth, ecdh, unir(enc.encode("WebPush: info\0"), uaPublica, asPublica), 32);
  const cek = await hkdf(sal, ikm, utf8("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(sal, ikm, utf8("Content-Encoding: nonce\0"), 12);

  const llave = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const cifrado = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, llave, unir(payload, new Uint8Array([2]))),
  );

  const cabecera = new Uint8Array(21);
  cabecera.set(sal, 0);
  new DataView(cabecera.buffer).setUint32(16, TAM_REGISTRO);
  cabecera[20] = asPublica.length;
  return unir(cabecera, asPublica, cifrado);
}

const grafemas = new Intl.Segmenter("es", { granularity: "grapheme" });

/** Recorta a `max` caracteres visibles (grafemas): no parte un emoji compuesto ni una bandera. */
function recortar(s: string, max: number): string {
  const partes = Array.from(grafemas.segment(s), (g) => g.segment);
  return partes.length <= max ? s : `${partes.slice(0, max - 1).join("")}…`;
}

/** JSON del aviso, con título y cuerpo recortados para que el cifrado quepa en un registro. */
export function armarPayload(datos: DatosAviso): Uint8Array<ArrayBuffer> {
  let max = 1000;
  for (;;) {
    const bytes = utf8(JSON.stringify({ ...datos, titulo: recortar(datos.titulo, 120), cuerpo: recortar(datos.cuerpo, max) }));
    if (bytes.length < MAX_PAYLOAD || max <= 1) return bytes;
    max = Math.floor(max / 2);
  }
}

/** `Authorization` VAPID: JWT ES256 con `aud` = origen del endpoint y vigencia de 12 h. */
export async function cabeceraVapid(endpoint: string, publica: string, privadaJwk: string, sujeto: string, ahora: number): Promise<string> {
  const cabeza = aBase64Url(utf8(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const cuerpo = aBase64Url(
    enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(ahora / 1000) + 12 * 3600, sub: sujeto })),
  );
  const llave = await crypto.subtle.importKey("jwk", JSON.parse(privadaJwk), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const firma = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, llave, utf8(`${cabeza}.${cuerpo}`)));
  return `vapid t=${cabeza}.${cuerpo}.${aBase64Url(firma)}, k=${publica}`;
}

/** Manda un aviso a una suscripción y devuelve el status del servicio de push. */
export async function enviarPush(sub: Suscripcion, datos: DatosAviso, env: Cloudflare.Env): Promise<number> {
  const cuerpo = await cifrar(armarPayload(datos), sub.p256dh, sub.auth);
  const r = await fetch(sub.endpoint, {
    method: "POST",
    headers: {
      Authorization: await cabeceraVapid(sub.endpoint, env.VAPID_PUBLICA, env.VAPID_PRIVADA, env.VAPID_SUJETO, Date.now()),
      TTL: "86400",
      Urgency: "high",
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
    },
    body: cuerpo,
  });
  return r.status;
}
