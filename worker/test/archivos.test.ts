import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { conToken, ingestar, pedir, subirArchivo } from "./ayudas";
import { sha256Hex } from "../src/util";

const NOMBRE_ACENTOS = "Radiografía (dashboard, contraste).pdf";

async function shaDe(texto: string): Promise<string> {
  return sha256Hex(texto);
}

function put(sha: string, cuerpo: string | Uint8Array, mime = "text/plain", headers: Record<string, string> = conToken()) {
  const largo = typeof cuerpo === "string" ? new TextEncoder().encode(cuerpo).byteLength : cuerpo.byteLength;
  return pedir(`/ingest/archivos/${sha}`, {
    method: "PUT",
    headers: { ...headers, "Content-Type": mime, "Content-Length": String(largo) },
    body: cuerpo,
  });
}

/** Inserta una tarjeta con un archivo y devuelve el token de su URL. */
async function tarjetaConArchivo(id: string, nombre: string, sha: string, mime: string, bytes: number): Promise<string> {
  const token = `tok-${id}`;
  const ahora = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO cards (id, tipo, titulo, fecha, generado, estado, creado, actualizado) VALUES (?, 'otros', 't', ?, ?, 'por_reenviar', ?, ?)",
    ).bind(id, ahora, ahora, ahora, ahora),
    env.DB.prepare(
      "INSERT INTO card_archivos (card_id, nombre, sha256, mime, bytes, r2_key, token_url, orden) VALUES (?, ?, ?, ?, ?, ?, ?, 0)",
    ).bind(id, nombre, sha, mime, bytes, `archivos/${sha}`, token),
  ]);
  return token;
}

describe("archivos", () => {
  it("PUT con sha correcto guarda y HEAD responde 200", async () => {
    const sha = await shaDe("hola uno");
    const r = await put(sha, "hola uno");
    expect(r.status).toBe(201);
    const h = await pedir(`/ingest/archivos/${sha}`, { method: "HEAD", headers: conToken() });
    expect(h.status).toBe(200);
  });

  it("PUT repetido responde 200 con existe:true", async () => {
    const sha = await shaDe("hola dos");
    expect((await put(sha, "hola dos")).status).toBe(201);
    const r = await put(sha, "hola dos");
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ existe: true });
  });

  it("PUT con sha que no coincide responde 422 y no guarda", async () => {
    const sha = await shaDe("lo que dice ser");
    const r = await put(sha, "otra cosa distinta");
    expect(r.status).toBe(422);
    const h = await pedir(`/ingest/archivos/${sha}`, { method: "HEAD", headers: conToken() });
    expect(h.status).toBe(404);
    expect(await env.ARCHIVOS.head(`archivos/${sha}`)).toBeNull();
  });

  it("PUT sin Content-Length responde 411", async () => {
    const sha = await shaDe("sin largo");
    const r = await pedir(`/ingest/archivos/${sha}`, {
      method: "PUT",
      headers: conToken({ "Content-Type": "text/plain" }),
      body: "sin largo",
    });
    expect(r.status).toBe(411);
  });

  it("PUT con Content-Length de más de 50 MB responde 413 (solo el header, sin cuerpo)", async () => {
    const sha = await shaDe("demasiado grande");
    const r = await pedir(`/ingest/archivos/${sha}`, {
      method: "PUT",
      headers: conToken({ "Content-Type": "application/pdf", "Content-Length": String(50 * 1024 * 1024 + 1) }),
    });
    expect(r.status).toBe(413);
    expect(await env.ARCHIVOS.head(`archivos/${sha}`)).toBeNull();
  });

  it("sha mal formado responde 400 en PUT y en HEAD", async () => {
    for (const sha of ["abc", "A".repeat(64), "g".repeat(64)]) {
      expect((await put(sha, "x")).status, sha).toBe(400);
      expect((await pedir(`/ingest/archivos/${sha}`, { method: "HEAD", headers: conToken() })).status, sha).toBe(400);
    }
  });

  it("sin token y con sha mal formado responde 401: el token va primero", async () => {
    expect((await put("abc", "x", "text/plain", {})).status).toBe(401);
    expect((await pedir("/ingest/archivos/abc", { method: "HEAD" })).status).toBe(401);
  });

  it("sha ya guardado con un cuerpo que no coincide responde 200 {existe:true} sin leer el cuerpo", async () => {
    const sha = await subirArchivo("contenido original", "text/plain");
    const r = await put(sha, "otro contenido que no coincide");
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ existe: true });
    expect(await (await env.ARCHIVOS.get(`archivos/${sha}`))!.text()).toBe("contenido original");
  });

  it("bytes en objetos sale del tamaño real del objeto en R2, no del Content-Length", async () => {
    const contenido = "veinte bytes exactos";
    const sha = await shaDe(contenido);
    const r = await pedir(`/ingest/archivos/${sha}`, {
      method: "PUT",
      headers: conToken({ "Content-Type": "text/plain", "Content-Length": "999" }),
      body: contenido,
    });
    expect(r.status).toBe(201);
    const fila = await env.DB.prepare("SELECT bytes FROM objetos WHERE sha256 = ?").bind(sha).first<{ bytes: number }>();
    expect(fila!.bytes).toBe(20);
  });

  it("PUT y HEAD sin token responden 401", async () => {
    const sha = await shaDe("sin token");
    expect((await put(sha, "sin token", "text/plain", {})).status).toBe(401);
    expect((await pedir(`/ingest/archivos/${sha}`, { method: "HEAD" })).status).toBe(401);
    const mal = { Authorization: "Bearer otro" };
    expect((await put(sha, "sin token", "text/plain", mal)).status).toBe(401);
  });

  it("PUT de 9 MB funciona", async () => {
    const datos = new Uint8Array(9 * 1024 * 1024);
    for (let i = 0; i < datos.length; i += 4096) datos[i] = (i / 4096) % 251;
    const sha = await sha256Hex(datos.slice().buffer);
    const r = await put(sha, datos, "application/pdf");
    expect(r.status).toBe(201);
    const h = await pedir(`/ingest/archivos/${sha}`, { method: "HEAD", headers: conToken() });
    expect(h.status).toBe(200);
  });

  it("GET /f/:token sirve el archivo con su Content-Type (el texto en UTF-8) y CORS", async () => {
    const sha = await subirArchivo("contenido de prueba", "text/plain");
    const token = await tarjetaConArchivo("c-sirve", "nota.txt", sha, "text/plain", 19);
    const r = await pedir(`/f/${token}`, { headers: { Origin: "https://rp13588-eng.github.io" } });
    expect(r.status).toBe(200);
    expect(await r.text()).toBe("contenido de prueba");
    // Sin charset, un .txt con acentos saldría roto; lo guardado no cambia.
    expect(r.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    const guardado = await env.DB.prepare("SELECT mime FROM card_archivos WHERE token_url = ?").bind(token).first<{
      mime: string;
    }>();
    expect(guardado!.mime).toBe("text/plain");
    expect(r.headers.get("Access-Control-Allow-Origin")).toBe("https://rp13588-eng.github.io");
    expect(r.headers.get("Cache-Control")).toBe("private, max-age=31536000, immutable");
    expect(r.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("Content-Disposition con acentos y paréntesis", async () => {
    const sha = await subirArchivo("pdf falso", "application/pdf");
    const token = await tarjetaConArchivo("c-acentos", NOMBRE_ACENTOS, sha, "application/pdf", 9);
    const r = await pedir(`/f/${token}`);
    expect(r.headers.get("Content-Type")).toBe("application/pdf"); // el charset es solo para el texto
    expect(r.headers.get("Content-Disposition")).toBe(
      `inline; filename="Radiografia (dashboard, contraste).pdf"; filename*=UTF-8''Radiograf%C3%ADa%20%28dashboard%2C%20contraste%29.pdf`,
    );
  });

  it("?descargar=1 usa attachment", async () => {
    const sha = await subirArchivo("pdf falso 2", "application/pdf");
    const token = await tarjetaConArchivo("c-descarga", "informe.pdf", sha, "application/pdf", 11);
    const r = await pedir(`/f/${token}?descargar=1`);
    expect(r.headers.get("Content-Disposition")).toMatch(/^attachment; filename="informe\.pdf"/);
  });

  it("un HTML se sirve con Content-Security-Policy: sandbox allow-scripts allow-popups", async () => {
    const sha = await subirArchivo("<h1>hola</h1>", "text/html");
    const token = await tarjetaConArchivo("c-html", "tablero.html", sha, "text/html", 13);
    const r = await pedir(`/f/${token}`);
    expect(r.headers.get("Content-Security-Policy")).toBe("sandbox allow-scripts allow-popups");
    expect(r.headers.get("Content-Type")).toBe("text/html; charset=utf-8"); // un HTML sin <meta charset>
  });

  it("GET /f/ con token desconocido responde 404", async () => {
    const r = await pedir("/f/no-existe");
    expect(r.status).toBe(404);
  });

  it("la miniatura de una tarjeta ingerida tiene token y /f/ la sirve como image/png", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const sha = await subirArchivo(png, "image/png");
    expect((await ingestar({ id: "c-miniatura", miniatura: { sha256: sha } })).status).toBe(201);
    const fila = await env.DB.prepare("SELECT miniatura_token FROM cards WHERE id = 'c-miniatura'").first<{
      miniatura_token: string | null;
    }>();
    expect(fila!.miniatura_token).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const r = await pedir(`/f/${fila!.miniatura_token}`);
    expect(r.status).toBe(200);
    expect(r.headers.get("Content-Type")).toBe("image/png");
    expect(new Uint8Array(await r.arrayBuffer())).toEqual(png);
  });

  it("GET /f/ responde 404 si las filas existen pero falta el objeto en R2", async () => {
    const sha = await shaDe("nunca llegó a R2");
    const token = await tarjetaConArchivo("c-sin-objeto", "perdido.pdf", sha, "application/pdf", 17);
    expect((await pedir(`/f/${token}`)).status).toBe(404);

    await env.DB.prepare("UPDATE cards SET miniatura_sha = ?, miniatura_token = 'tok-mini-sin-objeto' WHERE id = 'c-sin-objeto'")
      .bind(sha)
      .run();
    expect((await pedir("/f/tok-mini-sin-objeto")).status).toBe(404);
  });
});
