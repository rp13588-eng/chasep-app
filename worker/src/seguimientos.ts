// Seguir correos (30-dic-2026; docs/superpowers/specs/2026-12-30-seguir-correos-design.md). Alejandro escribe en Mis
// avisos qué correo seguir ("pedido de la tienda: envío y entrega"); en cada cron se revisan los correos nuevos de
// Gmail e iCloud contra los seguimientos activos y, si uno toca, sale un push. Reemplaza las vigilancias con Spark.
import { Hono } from "hono";
import { z } from "zod";
import { exigirSesion } from "./auth";

export const MAX_ACTIVOS = 20;
export const DIAS_VIGENCIA = 30;
const MS_DIA = 86_400_000;

export type FilaSeguimiento = { id: number; texto: string; creado: string; activo: number; termino: string | null; motivo_fin: string | null; vence: string };
type FilaHistorial = { mensaje: string; cuenta: string; recibido: string | null; asunto: string | null; seguimiento_id: number; titulo: string | null; que_paso: string | null; final: number };
export type Estado = "siguiendo" | "termino" | "vencio" | "apagado";

export const MOTIVO_VENCIO = "Venció";

export function estadoDe(s: FilaSeguimiento, ahoraMs: number): Estado {
  if (s.activo) return Date.parse(s.vence) < ahoraMs ? "vencio" : "siguiendo";
  if (s.motivo_fin === MOTIVO_VENCIO) return "vencio";
  return s.termino && s.motivo_fin ? "termino" : "apagado";
}

const venceDesde = (ms: number) => new Date(ms + DIAS_VIGENCIA * MS_DIA).toISOString();
const Nuevo = z.object({ texto: z.string().trim().min(3).max(200) });
const Cambio = z.object({ activo: z.boolean() });

export const seguimientos = new Hono<{ Bindings: Cloudflare.Env }>();

seguimientos.get("/seguimientos", exigirSesion, async (c) => {
  const [segs, hist] = await c.env.DB.batch([
    c.env.DB.prepare("SELECT * FROM seguimientos ORDER BY activo DESC, creado DESC, id DESC"),
    c.env.DB.prepare(
      "SELECT mensaje, cuenta, recibido, asunto, seguimiento_id, titulo, que_paso, final FROM seguimiento_correos WHERE seguimiento_id IS NOT NULL ORDER BY recibido DESC",
    ),
  ]);
  const porSeg = new Map<number, FilaHistorial[]>();
  for (const h of hist.results as FilaHistorial[]) {
    const l = porSeg.get(h.seguimiento_id) ?? [];
    l.push(h);
    porSeg.set(h.seguimiento_id, l);
  }
  const ahora = Date.now();
  return c.json({
    seguimientos: (segs.results as FilaSeguimiento[]).map((s) => ({
      ...s,
      estado: estadoDe(s, ahora),
      historial: (porSeg.get(s.id) ?? []).map(({ seguimiento_id: _, ...h }) => h),
    })),
  });
});

seguimientos.post("/seguimientos", exigirSesion, async (c) => {
  const p = Nuevo.safeParse(await c.req.json().catch(() => null));
  if (!p.success) return c.json({ error: "datos" }, 400);
  const n = (await c.env.DB.prepare("SELECT COUNT(*) AS n FROM seguimientos WHERE activo = 1").first<{ n: number }>())!.n;
  if (n >= MAX_ACTIVOS) return c.json({ error: "limite" }, 409);
  const ahora = Date.now();
  const r = await c.env.DB.prepare("INSERT INTO seguimientos (texto, creado, vence) VALUES (?, ?, ?) RETURNING id")
    .bind(p.data.texto, new Date(ahora).toISOString(), venceDesde(ahora))
    .first<{ id: number }>();
  return c.json({ id: r!.id }, 201);
});

seguimientos.patch("/seguimientos/:id", exigirSesion, async (c) => {
  const id = Number(c.req.param("id"));
  const p = Cambio.safeParse(await c.req.json().catch(() => null));
  if (!p.success || !Number.isInteger(id)) return c.json({ error: "datos" }, 400);
  const actual = await c.env.DB.prepare("SELECT * FROM seguimientos WHERE id = ?").bind(id).first<FilaSeguimiento>();
  if (!actual) return c.json({ error: "no_existe" }, 404);
  if (p.data.activo) {
    if (!actual.activo) {
      const n = (await c.env.DB.prepare("SELECT COUNT(*) AS n FROM seguimientos WHERE activo = 1").first<{ n: number }>())!.n;
      if (n >= MAX_ACTIVOS) return c.json({ error: "limite" }, 409);
    }
    await c.env.DB.prepare("UPDATE seguimientos SET activo = 1, termino = NULL, motivo_fin = NULL, vence = ? WHERE id = ?").bind(venceDesde(Date.now()), id).run();
  } else {
    await c.env.DB.prepare("UPDATE seguimientos SET activo = 0, termino = NULL, motivo_fin = NULL WHERE id = ?").bind(id).run();
  }
  return c.json({ ok: true });
});

seguimientos.delete("/seguimientos/:id", exigirSesion, async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "datos" }, 400);
  const [borrado] = await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM seguimientos WHERE id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM seguimiento_correos WHERE seguimiento_id = ?").bind(id),
  ]);
  if (!borrado.meta.changes) return c.json({ error: "no_existe" }, 404);
  return c.json({ ok: true });
});
