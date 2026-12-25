// Vigilancias (25-dic-2026): la alerta máxima que manda la tarea de la Mac mini (Claude con Spark). Ver la nota de la ruta.
import { Hono } from "hono";
import { leerConfig } from "./config";
import { escrituras, exigirIngest, leerPrevia, normalizar } from "./ingest";
import { contarPorReenviar, enviarATodos } from "./notificar";
import { resumenAviso } from "./pie";
import { crearRecordatorio, cuandoCdmx } from "./recordatorios";
import type { EntradaIngest } from "./tipos";
import { esObjeto, validar } from "./validar-ingest";

export const alerta = new Hono<{ Bindings: Cloudflare.Env }>();

/**
 * Vigilancias (25-dic-2026): Claude, desde una tarea de la Mac mini, revisa con Spark los correos que Alejandro le pidió
 * vigilar (el pedido de Apple…) y, por cada hallazgo nuevo, llama aquí. Alerta máxima: una tarjeta de "Avisos para mí",
 * un push que suena también en el silencio y, con `recordatorio`, un recordatorio con prioridad alta en su app
 * Recordatorios (lo crea el watcher). El mismo `id` avisa una sola vez.
 */
const ID_ALERTA = /^[a-z0-9][a-z0-9_.-]{0,100}$/;
alerta.post("/ingest/alerta", exigirIngest, async (c) => {
  const b = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!esObjeto(b)) return c.json({ error: "el cuerpo debe ser un objeto", campo: "cuerpo" }, 400);
  const { id, titulo, cuerpo, link, recordatorio } = b;
  if (typeof id !== "string" || !ID_ALERTA.test(id)) return c.json({ error: "id: minúsculas, números, _ . - (hasta 101)", campo: "id" }, 400);
  if (typeof titulo !== "string" || !titulo.trim() || titulo.length > 120) return c.json({ error: "titulo: 1 a 120 caracteres", campo: "titulo" }, 400);
  if (typeof cuerpo !== "string" || cuerpo.length > 1500) return c.json({ error: "cuerpo: hasta 1500 caracteres", campo: "cuerpo" }, 400);
  if (link !== undefined && link !== null && (typeof link !== "string" || !/^https:\/\/\S{1,500}$/.test(link))) return c.json({ error: "link: https", campo: "link" }, 400);
  if (recordatorio !== undefined && typeof recordatorio !== "boolean") return c.json({ error: "recordatorio: booleano", campo: "recordatorio" }, 400);
  const cardId = `vigia-${id}`;
  const db = c.env.DB;
  const ahora = Date.now();
  const [config, previa] = await Promise.all([leerConfig(db), leerPrevia(db, cardId)]);
  if (previa) return c.json({ id: cardId, creada: false }, 200);
  const entrada: EntradaIngest = {
    id: cardId, tipo: "avisos", titulo: titulo.trim(), fecha: new Date(ahora).toISOString(), generado: new Date(ahora).toISOString(),
    archivos: [], pie: cuerpo.trim() || titulo.trim(), link: (link as string | undefined) ?? null, destinos: [],
  };
  const fallo = validar(entrada);
  if (fallo) return c.json(fallo, 400);
  await db.batch(escrituras(db, normalizar(entrada), config.tipos, null, new Date(ahora).toISOString()));
  if (recordatorio) {
    const { dia, hora } = cuandoCdmx(ahora);
    await crearRecordatorio(c.env, { uid: cardId, titulo: titulo.trim(), nota: (cuerpo.trim() || "Aviso de tus vigilancias.").slice(0, 1000), vence: dia, hora, prioridad: 1 });
  }
  const envio = enviarATodos(c.env, {
    titulo: titulo.trim(), cuerpo: resumenAviso(cuerpo.trim() || titulo.trim()) ?? "", url: `#/tarjeta/${encodeURIComponent(cardId)}`,
    badge: await contarPorReenviar(db), tag: cardId,
  }).catch((err) => console.error("alerta", cardId, err));
  try {
    c.executionCtx.waitUntil(envio);
  } catch {
    await envio; // En pruebas no hay ExecutionContext.
  }
  return c.json({ id: cardId, creada: true }, 201);
});
