import { Hono } from "hono";
import type { MiddlewareHandler } from "hono";
import { ahoraISO, igualesSeguro } from "./util";

type Ambiente = { Bindings: Cloudflare.Env };

const MAX_BYTES = 50 * 1024 * 1024;
const SHA_VALIDO = /^[0-9a-f]{64}$/;

export const exigirIngest: MiddlewareHandler<Ambiente> = async (c, next) => {
  const m = /^Bearer (.+)$/.exec(c.req.header("Authorization") ?? "");
  if (!m || !(await igualesSeguro(m[1], c.env.INGEST_TOKEN))) {
    return c.json({ error: "no autorizado" }, 401);
  }
  await next();
};

export const ingest = new Hono<Ambiente>();

ingest.use("/ingest/*", exigirIngest);

async function existe(db: D1Database, sha: string): Promise<boolean> {
  return (await db.prepare("SELECT 1 AS x FROM objetos WHERE sha256 = ?").bind(sha).first()) !== null;
}

// Hono despacha HEAD a la ruta GET (y quita el cuerpo), así que HEAD se atiende aquí.
ingest.get("/ingest/archivos/:sha", async (c) => {
  const sha = c.req.param("sha");
  if (!SHA_VALIDO.test(sha)) return c.json({ error: "sha inválido" }, 400);
  return new Response(null, { status: (await existe(c.env.DB, sha)) ? 200 : 404 });
});

ingest.put("/ingest/archivos/:sha", async (c) => {
  const sha = c.req.param("sha");
  if (!SHA_VALIDO.test(sha)) return c.json({ error: "sha inválido" }, 400);

  const largo = c.req.header("Content-Length");
  if (largo === undefined || !/^\d+$/.test(largo)) return c.json({ error: "falta Content-Length" }, 411);
  const bytes = Number(largo);
  if (bytes > MAX_BYTES) return c.json({ error: "archivo demasiado grande" }, 413);

  if (await existe(c.env.DB, sha)) return c.json({ existe: true }, 200);

  const mime = c.req.header("Content-Type") ?? "application/octet-stream";
  try {
    // R2 calcula el SHA-256 y rechaza el put si no coincide: el Worker no lo calcula.
    await c.env.ARCHIVOS.put(`archivos/${sha}`, c.req.raw.body, { sha256: sha, httpMetadata: { contentType: mime } });
  } catch (e) {
    // 10037 es el código de R2 para "el SHA-256 indicado no coincide"; lo demás es un error real.
    if (!String(e).includes("(10037)")) throw e;
    return c.json({ error: "el sha256 no coincide con el contenido" }, 422);
  }
  await c.env.DB
    .prepare("INSERT OR IGNORE INTO objetos (sha256, mime, bytes, subido) VALUES (?, ?, ?, ?)")
    .bind(sha, mime, bytes, ahoraISO())
    .run();
  return c.json({ existe: false }, 201);
});
