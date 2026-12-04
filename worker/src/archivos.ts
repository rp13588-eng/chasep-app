import { Hono } from "hono";
import { disposicion } from "./util";

export const archivos = new Hono<{ Bindings: Cloudflare.Env }>();

type Hallado = { nombre: string; mime: string; r2_key: string };

/** El Content-Type que se sirve: el texto, con `charset=utf-8` (un .txt o un HTML sin `<meta charset>` saldría
 *  con los acentos rotos). El mime guardado no cambia: el watcher y la app lo comparan tal cual. */
function tipoServido(mime: string): string {
  const m = mime.toLowerCase();
  return m === "text/plain" || m === "text/html" ? `${m}; charset=utf-8` : mime;
}

async function buscar(db: D1Database, token: string): Promise<Hallado | null> {
  const archivo = await db
    .prepare("SELECT nombre, mime, r2_key FROM card_archivos WHERE token_url = ?")
    .bind(token)
    .first<Hallado>();
  if (archivo) return archivo;
  const mini = await db
    .prepare("SELECT miniatura_sha FROM cards WHERE miniatura_token = ?")
    .bind(token)
    .first<{ miniatura_sha: string | null }>();
  if (!mini?.miniatura_sha) return null;
  return { nombre: "miniatura.png", mime: "image/png", r2_key: `archivos/${mini.miniatura_sha}` };
}

archivos.get("/f/:token", async (c) => {
  const hallado = await buscar(c.env.DB, c.req.param("token"));
  if (!hallado) return c.json({ error: "no encontrado" }, 404);
  const objeto = await c.env.ARCHIVOS.get(hallado.r2_key);
  if (!objeto) return c.json({ error: "no encontrado" }, 404);

  const modo = c.req.query("descargar") === "1" ? "attachment" : "inline";
  const headers = new Headers({
    "Content-Type": tipoServido(hallado.mime),
    "Content-Length": String(objeto.size),
    "Content-Disposition": disposicion(hallado.nombre, modo),
    "Cache-Control": "private, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
  });
  // Un HTML se ejecuta aislado: sin origen propio, sin acceso a la API.
  if (hallado.mime.toLowerCase().startsWith("text/html")) {
    headers.set("Content-Security-Policy", "sandbox allow-scripts allow-popups");
  }
  return new Response(objeto.body, { headers });
});
