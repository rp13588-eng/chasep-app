/**
 * Recordatorios en la app Recordatorios (iCloud) de Alejandro. Los Recordatorios de iCloud no se ven por CalDAV, así que el
 * Worker deja la orden en `recordatorios_orden` y el watcher de la Mac mini la lee (GET /ingest/recordatorios), crea el
 * recordatorio con osascript y la marca hecha. El mismo `uid` se crea una sola vez.
 */
import { Hono } from "hono";
import { exigirIngest } from "./ingest";

/** `prioridad` 1 = alta en Recordatorios; `hora` "HH:MM" (CDMX) del aviso. Sin ellas: sin prioridad y a las 9:00. */
export type Recordatorio = { uid: string; titulo: string; nota: string; vence: string; prioridad?: number | null; hora?: string | null };

export async function crearRecordatorio(env: Cloudflare.Env, r: Recordatorio): Promise<void> {
  await env.DB
    .prepare("INSERT OR IGNORE INTO recordatorios_orden (uid, titulo, nota, vence, creado, prioridad, hora) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(r.uid, r.titulo.slice(0, 200), r.nota.slice(0, 1000), r.vence, new Date().toISOString(), r.prioridad ?? null,
      r.hora && /^\d{2}:\d{2}$/.test(r.hora) ? r.hora : null)
    .run();
}

/** Día y hora de la CDMX ("AAAA-MM-DD", "HH:MM"), dos minutos después de `ms`, para que un recordatorio urgente suene ya. */
export function cuandoCdmx(ms: number): { dia: string; hora: string } {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(ms + 2 * 60_000))
      .map((x) => [x.type, x.value]),
  );
  return { dia: `${p.year}-${p.month}-${p.day}`, hora: `${p.hour}:${p.minute}` };
}

export const recordatorios = new Hono<{ Bindings: Cloudflare.Env }>();

recordatorios.get("/ingest/recordatorios", exigirIngest, async (c) => {
  const { results } = await c.env.DB.prepare("SELECT uid, titulo, nota, vence, prioridad, hora FROM recordatorios_orden WHERE hecho IS NULL ORDER BY creado LIMIT 20").all<Recordatorio>();
  return c.json({ recordatorios: results });
});

recordatorios.post("/ingest/recordatorios/:uid/hecho", exigirIngest, async (c) => {
  const r = await c.env.DB.prepare("UPDATE recordatorios_orden SET hecho = ? WHERE uid = ? AND hecho IS NULL").bind(new Date().toISOString(), c.req.param("uid")).run();
  return r.meta.changes ? c.json({ ok: true }) : c.json({ error: "no existe" }, 404);
});
