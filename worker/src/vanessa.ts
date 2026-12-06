// Fase 2: página de confirmación de Vanessa (/q/<token>). HTML propio, sin sesión y sin JS.
import { Hono } from "hono";
import { contarPorReenviar, enviarATodos } from "./notificar";
import { ahoraISO, tokenAleatorio } from "./util";

type Ambiente = { Bindings: Cloudflare.Env };

const VIGENCIA_MS = 7 * 86_400_000;
const MAX_COMENTARIO = 1000;

export const vanessa = new Hono<Ambiente>();

/**
 * Al ingestar: si la tarjeta pide confirmación y su versión de archivos todavía no tiene token, crea
 * uno (128 bits, 7 días) y reinicia la confirmación. Así una corrección deja sin valor el link viejo.
 */
export async function asegurarToken(db: D1Database, cardId: string, ahoraMs = Date.now()): Promise<void> {
  const card = await db
    .prepare(
      `SELECT c.version_archivos AS v FROM cards c WHERE c.id = ? AND c.confirmacion = 1
         AND NOT EXISTS (SELECT 1 FROM confirmaciones k WHERE k.card_id = c.id AND k.version_archivos = c.version_archivos)`,
    )
    .bind(cardId)
    .first<{ v: number }>();
  if (!card) return;
  await db.batch([
    db
      .prepare(
        "INSERT OR IGNORE INTO confirmaciones (token, card_id, version_archivos, creado, vence) VALUES (?, ?, ?, ?, ?)",
      )
      .bind(tokenAleatorio(16), cardId, card.v, new Date(ahoraMs).toISOString(), new Date(ahoraMs + VIGENCIA_MS).toISOString()),
    db
      .prepare("UPDATE cards SET confirmado_en = NULL, confirmacion_resultado = NULL, confirmacion_comentario = NULL WHERE id = ?")
      .bind(cardId),
  ]);
}

/**
 * "Nuevo link para Vanessa": borra el token de la versión actual (el link viejo pasa a "ya no es válido"),
 * crea otro de un solo uso y 7 días, y reinicia la respuesta. Todo en un lote.
 */
export async function renovarToken(
  db: D1Database,
  cardId: string,
  ahoraMs = Date.now(),
): Promise<"ok" | "no_existe" | "sin_confirmacion"> {
  const card = await db
    .prepare("SELECT version_archivos AS v, confirmacion FROM cards WHERE id = ?")
    .bind(cardId)
    .first<{ v: number; confirmacion: number }>();
  if (!card) return "no_existe";
  if (card.confirmacion !== 1) return "sin_confirmacion";
  await db.batch([
    db.prepare("DELETE FROM confirmaciones WHERE card_id = ? AND version_archivos = ?").bind(cardId, card.v),
    db
      .prepare("INSERT INTO confirmaciones (token, card_id, version_archivos, creado, vence) VALUES (?, ?, ?, ?, ?)")
      .bind(tokenAleatorio(16), cardId, card.v, new Date(ahoraMs).toISOString(), new Date(ahoraMs + VIGENCIA_MS).toISOString()),
    db
      .prepare("UPDATE cards SET confirmado_en = NULL, confirmacion_resultado = NULL, confirmacion_comentario = NULL WHERE id = ?")
      .bind(cardId),
  ]);
  return "ok";
}

type Fila = {
  token: string;
  card_id: string;
  vence: string;
  usado_en: string | null;
  vigente: number;
  titulo: string;
  kpi: string | null;
};

async function buscar(db: D1Database, token: string): Promise<Fila | null> {
  if (!/^[A-Za-z0-9_-]{10,64}$/.test(token)) return null;
  return db
    .prepare(
      `SELECT k.token, k.card_id, k.vence, k.usado_en, c.titulo, c.kpi,
              (k.version_archivos = c.version_archivos AND c.confirmacion = 1) AS vigente
         FROM confirmaciones k JOIN cards c ON c.id = k.card_id WHERE k.token = ?`,
    )
    .bind(token)
    .first<Fila>();
}

const escapar = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const CSS = `
:root{--azul:#1E5EFF;--navy:#0E2350;--plata:#5B6880;--plata-claro:#C3CBD8;--fondo:#E9EDF3;--rojo:#D63B3B}
*{box-sizing:border-box}
body{margin:0;background:var(--fondo);color:#0F1B33;font:16px/1.5 system-ui,-apple-system,sans-serif}
main{max-width:640px;margin:0 auto;padding:24px 16px 48px}
header{background:var(--navy);color:#fff;border-radius:20px;padding:20px;margin-bottom:16px}
header p{margin:0;color:var(--plata-claro);font-size:14px;letter-spacing:.04em;text-transform:uppercase}
h1{margin:4px 0 0;font-size:22px;line-height:1.25}
.kpi{margin:8px 0 0;font-size:18px;font-weight:600;color:#fff;text-transform:none;letter-spacing:0}
.imagenes img{display:block;width:100%;height:auto;border-radius:16px;background:#fff;margin:0 0 12px;border:1px solid var(--plata-claro)}
form{background:#fff;border-radius:20px;padding:20px;border:1px solid var(--plata-claro)}
label{display:block;font-weight:600;margin-bottom:6px}
textarea{width:100%;min-height:96px;border:1px solid var(--plata-claro);border-radius:12px;padding:12px;font:inherit}
.botones{display:grid;gap:12px;margin-top:16px}
button{font:inherit;font-weight:700;border-radius:999px;padding:14px 18px;border:2px solid var(--azul);cursor:pointer}
.ok{background:var(--azul);color:#fff}
.corregir{background:#fff;color:var(--azul)}
.error{color:var(--rojo);font-weight:600}
.aviso{background:#fff;border-radius:20px;padding:24px;text-align:center;border:1px solid var(--plata-claro)}
.aviso h1{color:var(--navy)}
`;

function pagina(titulo: string, cuerpo: string, status: number): Response {
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${escapar(titulo)} · CHASEP</title><style>${CSS}</style></head><body><main>${cuerpo}</main></body></html>`;
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy":
        "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex",
    },
  });
}

const aviso = (titulo: string, texto: string, status: number) =>
  pagina(titulo, `<div class="aviso"><h1>${escapar(titulo)}</h1><p>${escapar(texto)}</p></div>`, status);

const NO_VALIDO = () => aviso("Este link ya no es válido", "Pídele a Alejandro el nuevo.", 410);
const YA = () => aviso("Ya se había confirmado", "Esta quincena ya tiene tu respuesta. ¡Gracias!", 409);

/** null si el token sirve; si no, la página que lo explica. */
function problema(f: Fila | null, ahoraMs: number): Response | null {
  if (!f) return aviso("Este link ya no es válido", "Pídele a Alejandro el nuevo.", 404);
  if (!f.vigente || Date.parse(f.vence) <= ahoraMs) return NO_VALIDO();
  if (f.usado_en) return YA();
  return null;
}

async function formulario(db: D1Database, f: Fila, error: string | null, comentario: string, status: number) {
  const { results } = await db
    .prepare("SELECT nombre, token_url FROM card_archivos WHERE card_id = ? AND mime LIKE 'image/%' ORDER BY orden")
    .bind(f.card_id)
    .all<{ nombre: string; token_url: string }>();
  const imagenes = results.map((a) => `<img alt="${escapar(a.nombre)}" src="/f/${escapar(a.token_url)}">`).join("");
  return pagina(
    f.titulo,
    `<header><p>CHASEP · Confirmación</p><h1>${escapar(f.titulo)}</h1>${f.kpi ? `<p class="kpi">${escapar(f.kpi)}</p>` : ""}</header>
<section class="imagenes">${imagenes}</section>
<form method="post">
${error ? `<p class="error">${escapar(error)}</p>` : ""}
<label for="comentario">Si hay que corregir algo, escríbelo aquí</label>
<textarea id="comentario" name="comentario" maxlength="${MAX_COMENTARIO}">${escapar(comentario)}</textarea>
<div class="botones"><button class="ok" name="accion" value="ok">Está correcto</button>
<button class="corregir" name="accion" value="corregir">Hay que corregir</button></div>
</form>`,
    status,
  );
}

vanessa.get("/q/:token", async (c) => {
  const f = await buscar(c.env.DB, c.req.param("token"));
  return problema(f, Date.now()) ?? (await formulario(c.env.DB, f!, null, "", 200));
});

vanessa.post("/q/:token", async (c) => {
  const db = c.env.DB;
  const f = await buscar(db, c.req.param("token"));
  const malo = problema(f, Date.now());
  if (malo) return malo;

  const cuerpo = await c.req.parseBody();
  const accion = cuerpo.accion === "corregir" ? "corregir" : cuerpo.accion === "ok" ? "ok" : null;
  const comentario = typeof cuerpo.comentario === "string" ? cuerpo.comentario.trim().slice(0, MAX_COMENTARIO) : "";
  if (!accion) return formulario(db, f!, "Elige «Está correcto» o «Hay que corregir».", comentario, 400);
  if (accion === "corregir" && comentario === "") {
    return formulario(db, f!, "Escribe qué hay que corregir.", comentario, 400);
  }

  // Un solo uso: solo gana el primer envío, aunque lleguen dos a la vez, y solo si la tarjeta sigue en la
  // versión del token (una corrección pudo llegar en medio). Token y tarjeta se marcan en el mismo lote.
  const ahora = ahoraISO();
  const [usado] = await db.batch([
    db
      .prepare(
        `UPDATE confirmaciones SET usado_en = ?1, resultado = ?2, comentario = ?3
           WHERE token = ?4 AND usado_en IS NULL AND vence > ?1
             AND version_archivos = (SELECT version_archivos FROM cards WHERE id = confirmaciones.card_id)`,
      )
      .bind(ahora, accion, comentario || null, f!.token),
    db
      .prepare(
        `UPDATE cards SET confirmado_en = ?1, confirmacion_resultado = ?2, confirmacion_comentario = ?3
           WHERE id = ?4 AND EXISTS (SELECT 1 FROM confirmaciones WHERE token = ?5 AND usado_en = ?1)`,
      )
      .bind(ahora, accion, comentario || null, f!.card_id, f!.token),
  ]);
  if (usado.meta.changes === 0) return problema(await buscar(db, f!.token), Date.now()) ?? YA();

  // Es respuesta directa: avisa aunque sea horario de silencio.
  const envio = enviarATodos(c.env, {
    titulo: accion === "ok" ? `✅ Vanessa confirmó: ${f!.titulo}` : `✏️ Vanessa pide corrección: ${f!.titulo}`,
    cuerpo: accion === "ok" ? (f!.kpi ?? "Está correcto") : comentario,
    url: `#/tarjeta/${encodeURIComponent(f!.card_id)}`,
    badge: await contarPorReenviar(db),
    tag: `${f!.card_id}-vanessa`,
  }).catch((err) => console.error("aviso vanessa", f!.card_id, err));
  try {
    c.executionCtx.waitUntil(envio);
  } catch {
    await envio; // En pruebas no hay ExecutionContext.
  }

  return accion === "ok"
    ? aviso("¡Gracias!", "Le avisé a Alejandro que está correcto.", 200)
    : aviso("¡Gracias!", "Le avisé a Alejandro lo que hay que corregir.", 200);
});
