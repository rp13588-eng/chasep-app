import { describe, expect, it } from "vitest";
import { aBase64Url as b64url, deBase64Url as deB64url } from "../src/util";
import { armarPayload, cabeceraVapid, cifrar } from "../src/webpush";

// RFC 8291, sección 5 y apéndice A.
const RFC = {
  texto: "When I grow up, I want to be a watermelon",
  asPublica: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  asPrivada: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  uaPublica: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  sal: "DGv6ra1nlYgDCS1FRnbzlw",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
  // Cuerpo final de la sección 5 (cabecera de 86 bytes + texto cifrado, en un solo base64url).
  resultado:
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml" +
    "mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT" +
    "pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

function jwkDe(publica: string, privada?: string): JsonWebKey {
  const p = deB64url(publica);
  const jwk: JsonWebKey = { kty: "EC", crv: "P-256", x: b64url(p.slice(1, 33)), y: b64url(p.slice(33, 65)), ext: true };
  if (privada) jwk.d = privada;
  return jwk;
}

async function parDelRfc(): Promise<CryptoKeyPair> {
  const alg = { name: "ECDH", namedCurve: "P-256" };
  return {
    privateKey: await crypto.subtle.importKey("jwk", jwkDe(RFC.asPublica, RFC.asPrivada), alg, true, ["deriveBits"]),
    publicKey: await crypto.subtle.importKey("jwk", jwkDe(RFC.asPublica), alg, true, []),
  };
}

describe("cifrar (RFC 8291)", () => {
  it("reproduce byte por byte el ejemplo del apéndice A", async () => {
    const cuerpo = await cifrar(new TextEncoder().encode(RFC.texto), RFC.uaPublica, RFC.auth, deB64url(RFC.sal), await parDelRfc());
    expect(b64url(cuerpo)).toBe(RFC.resultado);
  });

  it("sin sal ni llaves fijas usa unas nuevas cada vez", async () => {
    const datos = new TextEncoder().encode("hola");
    const a = await cifrar(datos, RFC.uaPublica, RFC.auth);
    const b = await cifrar(datos, RFC.uaPublica, RFC.auth);
    expect(a.length).toBe(86 + 4 + 1 + 16);
    expect(b64url(a.slice(0, 16))).not.toBe(b64url(b.slice(0, 16)));
  });
});

describe("armarPayload", () => {
  it("recorta un título de 300 caracteres con emojis y el cuerpo cifrado mide menos de 4 KB", async () => {
    const titulo = "📊🔥".repeat(150);
    const bytes = armarPayload({ titulo, cuerpo: "x".repeat(5000), url: "#/tarjeta/a", badge: 3, tag: "a" });
    const json = JSON.parse(new TextDecoder().decode(bytes));
    expect([...json.titulo].length).toBeLessThanOrEqual(120);
    expect(json.titulo.endsWith("…")).toBe(true);
    expect(json.titulo).not.toMatch(/[\uD800-\uDBFF]…$/); // no parte un emoji a la mitad
    expect(bytes.length).toBeLessThan(3000);
    const cifrado = await cifrar(bytes, RFC.uaPublica, RFC.auth);
    expect(cifrado.length).toBeLessThan(4096);
  });

  it("no parte un emoji compuesto (familia con ZWJ) al recortar", () => {
    const familia = "👨‍👩‍👧";
    const json = JSON.parse(new TextDecoder().decode(armarPayload({ titulo: familia.repeat(200), cuerpo: "", url: "#/", badge: 0, tag: "f" })));
    const sinPuntos = json.titulo.slice(0, -1);
    expect(json.titulo.endsWith("…")).toBe(true);
    expect(sinPuntos.length % familia.length).toBe(0);
    expect(sinPuntos.split(familia).every((p: string) => p === "")).toBe(true);
  });

  it("deja igual un título corto", () => {
    const json = JSON.parse(new TextDecoder().decode(armarPayload({ titulo: "Budget D", cuerpo: "92%", url: "#/", badge: 1, tag: "b" })));
    expect(json).toEqual({ titulo: "Budget D", cuerpo: "92%", url: "#/", badge: 1, tag: "b" });
  });
});

describe("cabeceraVapid", () => {
  it("firma un JWT ES256 que se verifica con la llave pública y trae aud, exp y sub", async () => {
    const par = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const publica = b64url(new Uint8Array((await crypto.subtle.exportKey("raw", par.publicKey)) as ArrayBuffer));
    const privadaJwk = JSON.stringify(await crypto.subtle.exportKey("jwk", par.privateKey));
    const ahora = 1_800_000_000_000;

    const cab = await cabeceraVapid("https://web.push.apple.com/abc/def", publica, privadaJwk, "https://chasep-app.pages.dev", ahora);
    const m = /^vapid t=([^,]+), k=(.+)$/.exec(cab);
    expect(m).not.toBeNull();
    expect(m![2]).toBe(publica);

    const [h, p, s] = m![1].split(".");
    expect(JSON.parse(new TextDecoder().decode(deB64url(h)))).toEqual({ typ: "JWT", alg: "ES256" });
    expect(JSON.parse(new TextDecoder().decode(deB64url(p)))).toEqual({
      aud: "https://web.push.apple.com",
      exp: Math.floor(ahora / 1000) + 12 * 3600,
      sub: "https://chasep-app.pages.dev",
    });
    const ok = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      par.publicKey,
      deB64url(s),
      new TextEncoder().encode(`${h}.${p}`),
    );
    expect(ok).toBe(true);
  });
});
