// Vigía de WhatsApp (25-dic-2026): "¿Agendo esto?". Ver la nota de abajo.
import { Hono } from "hono";
import { exigirSesion } from "./auth";
import { leerConfig } from "./config";
import { escrituras, exigirIngest, leerPrevia, normalizar } from "./ingest";
import { avisar } from "./notificar";
import type { EntradaIngest } from "./tipos";
import { esObjeto, validar } from "./validar-ingest";

export const vigiaPreguntas = new Hono<{ Bindings: Cloudflare.Env }>();

/**
 * El vigía de WhatsApp de la Mac mini (~/vigia-whatsapp) ya no crea nada cuando duda si algo es una cita: deja aquí una
 * tarjeta de "Avisos para mí" con la pregunta y un pedazo del chat. Alejandro contesta Sí o No en la app (`POST
 * /vigia/respuesta/:id`); en su siguiente vuelta el vigía lee las respuestas (`GET /ingest/vigia/respuestas`), con Sí lo
 * agenda, guarda el caso para aprender y avisa que ya lo aplicó (`POST /ingest/vigia/aplicadas`). El mismo `id`
 * pregunta una sola vez. El push respeta el silencio.
 */
const ID = /^[a-z0-9][a-z0-9_.-]{0,100}$/;
const PREFIJO = "vigia-q-";

vigiaPreguntas.post("/ingest/vigia/pregunta", exigirIngest, async (c) => {
  const b = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!esObjeto(b)) return c.json({ error: "el cuerpo debe ser un objeto", campo: "cuerpo" }, 400);
  const { id, titulo, cuerpo } = b;
  if (typeof id !== "string" || !ID.test(id)) return c.json({ error: "id: minúsculas, números, _ . - (hasta 101)", campo: "id" }, 400);
  if (typeof titulo !== "string" || !titulo.trim() || titulo.length > 120) return c.json({ error: "titulo: 1 a 120 caracteres", campo: "titulo" }, 400);
  if (typeof cuerpo !== "string" || !cuerpo.trim() || cuerpo.length > 1500) return c.json({ error: "cuerpo: 1 a 1500 caracteres", campo: "cuerpo" }, 400);
  const cardId = PREFIJO + id;
  const db = c.env.DB;
  const ahora = new Date().toISOString();
  const [config, previa] = await Promise.all([leerConfig(db), leerPrevia(db, cardId)]);
  if (previa) return c.json({ id: cardId, creada: false }, 200);
  const entrada: EntradaIngest = {
    id: cardId, tipo: "avisos", titulo: titulo.trim(), fecha: ahora, generado: ahora, archivos: [], pie: cuerpo.trim(), destinos: [],
  };
  const fallo = validar(entrada);
  if (fallo) return c.json(fallo, 400);
  await db.batch([
    ...escrituras(db, normalizar(entrada), config.tipos, null, ahora),
    db.prepare("INSERT INTO vigia_preguntas (card_id, creado) VALUES (?, ?) ON CONFLICT (card_id) DO NOTHING").bind(cardId, ahora),
  ]);
  const envio = avisar(c.env, config, { id: cardId, tipo: "avisos", titulo: titulo.trim(), kpi: null, estado: "aviso", pie: cuerpo.trim() }, "nueva")
    .catch((err) => console.error("vigia pregunta", cardId, err));
  try {
    c.executionCtx.waitUntil(envio);
  } catch {
    await envio; // En pruebas no hay ExecutionContext.
  }
  return c.json({ id: cardId, creada: true }, 201);
});

/** Las contestadas que el vigía todavía no aplica: `{ respuestas: [{ id, respuesta }] }` (id sin el prefijo). */
vigiaPreguntas.get("/ingest/vigia/respuestas", exigirIngest, async (c) => {
  const r = await c.env.DB.prepare(
    "SELECT card_id, respuesta FROM vigia_preguntas WHERE respuesta IS NOT NULL AND aplicado IS NULL ORDER BY respondido LIMIT 50",
  ).all<{ card_id: string; respuesta: "si" | "no" }>();
  return c.json({ respuestas: r.results.map((x) => ({ id: x.card_id.slice(PREFIJO.length), respuesta: x.respuesta })) });
});

/** `{ ids: [...] }` (sin el prefijo): ya las aplicó. Después ya no se puede cambiar la respuesta. */
vigiaPreguntas.post("/ingest/vigia/aplicadas", exigirIngest, async (c) => {
  const b = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  const ids = esObjeto(b) && Array.isArray(b.ids) ? b.ids : null;
  if (!ids || ids.length > 50 || !ids.every((x) => typeof x === "string" && ID.test(x))) {
    return c.json({ error: "ids: hasta 50 ids", campo: "ids" }, 400);
  }
  const ahora = new Date().toISOString();
  if (ids.length) {
    await c.env.DB.batch(ids.map((x) =>
      c.env.DB.prepare("UPDATE vigia_preguntas SET aplicado = ? WHERE card_id = ? AND respuesta IS NOT NULL AND aplicado IS NULL").bind(ahora, PREFIJO + x)));
  }
  return c.json({ ok: true });
});

vigiaPreguntas.use("/vigia/*", exigirSesion);

/** `{ respuesta: "si" | "no" | null }` (null = deshacer). 409 si el vigía ya la aplicó. */
vigiaPreguntas.post("/vigia/respuesta/:id", async (c) => {
  const b = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  const respuesta = esObjeto(b) ? b.respuesta : undefined;
  if (respuesta !== "si" && respuesta !== "no" && respuesta !== null) return c.json({ error: 'respuesta: "si", "no" o null', campo: "respuesta" }, 400);
  const id = c.req.param("id");
  const db = c.env.DB;
  const fila = await db.prepare("SELECT aplicado FROM vigia_preguntas WHERE card_id = ?").bind(id).first<{ aplicado: string | null }>();
  if (!fila) return c.json({ error: "no existe" }, 404);
  if (fila.aplicado) return c.json({ error: "ya_aplicada" }, 409);
  const ahora = new Date().toISOString();
  await db.batch([
    db.prepare("UPDATE vigia_preguntas SET respuesta = ?, respondido = ? WHERE card_id = ? AND aplicado IS NULL")
      .bind(respuesta, respuesta === null ? null : ahora, id),
    // Contestada, sale de lo nuevo.
    db.prepare("UPDATE cards SET visto_en = coalesce(visto_en, ?) WHERE id = ?").bind(ahora, id),
  ]);
  return c.json({ respuesta, aplicado: false });
});
