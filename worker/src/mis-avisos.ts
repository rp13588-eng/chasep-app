// Mis avisos (15-dic-2026; docs/superpowers/specs/2026-12-15-mis-avisos-design.md): reglas de Alejandro y su revisión.
import { Hono } from "hono";
import { z } from "zod";
import { exigirSesion } from "./auth";
import { leerConfig } from "./config";
import { contarPorReenviar, enviarATodos } from "./notificar";
import { enSilencio } from "./silencio";
import { canonico, CONCEPTOS, cumple, equiposDe, leerValor, nuevaCache, type Concepto, type Por } from "./mis-avisos-datos";
import { ahoraISO } from "./util";

export const MAX_AVISOS = 30;

type Fila = { id: number; concepto: Concepto; por: Por; equipo: string; condicion: "abajo" | "arriba"; cifra: number; activo: number; creado: string; ultimo_dato: string | null; ultimo_valor: number | null; ultimo_aviso: string | null; nota: string | null };
const salida = (f: Fila) => ({ ...f, activo: Boolean(f.activo) });

const Concepto_ = z.enum(["budget", "ritmo", "compras", "financiamiento"]);
const Por_ = z.enum(["red", "subterritorio", "compania"]);
const Condicion_ = z.enum(["abajo", "arriba"]);
const Cifra_ = z.number().finite().min(-1000).max(1000);
const Nuevo = z.object({ concepto: Concepto_, por: Por_, equipo: z.string().trim().min(1).max(80), condicion: Condicion_, cifra: Cifra_ });
const Cambio = z.object({ activo: z.boolean().optional(), por: Por_.optional(), equipo: z.string().trim().min(1).max(80).optional(), condicion: Condicion_.optional(), cifra: Cifra_.optional() });

const leer = (db: D1Database, id: number) => db.prepare("SELECT * FROM mis_avisos WHERE id = ?").bind(id).first<Fila>();

export const misAvisos = new Hono<{ Bindings: Cloudflare.Env }>();

misAvisos.get("/mis-avisos", exigirSesion, async (c) => {
  const { results } = await c.env.DB.prepare("SELECT * FROM mis_avisos ORDER BY id").all<Fila>();
  const cache = nuevaCache();
  const avisos = await Promise.all(results.map(async (f) => {
    const { existe: _, ...actual } = await leerValor(c.env, f.concepto, f.por, f.equipo, cache);
    return { ...salida(f), actual };
  }));
  return c.json({ avisos });
});

misAvisos.get("/mis-avisos/equipos", exigirSesion, async (c) => {
  const concepto = c.req.query("concepto") as Concepto;
  if (!CONCEPTOS.includes(concepto)) return c.json({ error: "concepto" }, 400);
  return c.json({ equipos: await equiposDe(c.env, concepto) });
});

misAvisos.post("/mis-avisos", exigirSesion, async (c) => {
  const p = Nuevo.safeParse(await c.req.json().catch(() => null));
  if (!p.success) return c.json({ error: "datos" }, 400);
  const n = (await c.env.DB.prepare("SELECT COUNT(*) AS n FROM mis_avisos").first<{ n: number }>())!.n;
  if (n >= MAX_AVISOS) return c.json({ error: "limite" }, 409);
  const equipo = await canonico(c.env, p.data.concepto, p.data.por, p.data.equipo);
  if (!equipo) return c.json({ error: "equipo" }, 404);
  const r = await c.env.DB.prepare("INSERT INTO mis_avisos (concepto, por, equipo, condicion, cifra, creado) VALUES (?, ?, ?, ?, ?, ?) RETURNING id")
    .bind(p.data.concepto, p.data.por, equipo, p.data.condicion, p.data.cifra, ahoraISO())
    .first<{ id: number }>();
  return c.json({ aviso: salida((await leer(c.env.DB, r!.id))!) }, 201);
});

misAvisos.patch("/mis-avisos/:id", exigirSesion, async (c) => {
  const id = Number(c.req.param("id"));
  const actual = Number.isInteger(id) ? await leer(c.env.DB, id) : null;
  if (!actual) return c.json({ error: "no existe" }, 404);
  const p = Cambio.safeParse(await c.req.json().catch(() => null));
  if (!p.success) return c.json({ error: "datos" }, 400);
  const d = p.data;
  let equipo = actual.equipo;
  const por = d.por ?? actual.por;
  if (d.equipo !== undefined || d.por !== undefined) {
    const e = await canonico(c.env, actual.concepto, por, d.equipo ?? actual.equipo);
    if (!e) return c.json({ error: "equipo" }, 404);
    equipo = e;
  }
  const regla = d.condicion ?? actual.condicion;
  const cifra = d.cifra ?? actual.cifra;
  const cambioRegla = equipo !== actual.equipo || por !== actual.por || regla !== actual.condicion || cifra !== actual.cifra;
  await c.env.DB.prepare(
    `UPDATE mis_avisos SET activo = ?, por = ?, equipo = ?, condicion = ?, cifra = ?${cambioRegla ? ", ultimo_dato = NULL, ultimo_valor = NULL, ultimo_aviso = NULL, nota = NULL" : ""} WHERE id = ?`,
  ).bind(d.activo === undefined ? actual.activo : d.activo ? 1 : 0, por, equipo, regla, cifra, id).run();
  return c.json({ aviso: salida((await leer(c.env.DB, id))!) });
});

misAvisos.delete("/mis-avisos/:id", exigirSesion, async (c) => {
  await c.env.DB.prepare("DELETE FROM mis_avisos WHERE id = ?").bind(Number(c.req.param("id")) || 0).run();
  return c.json({ ok: true });
});

const NOMBRE: Record<Concepto, string> = { budget: "budget", ritmo: "budget vs ritmo", compras: "compras vs año pasado", financiamiento: "financiamiento" };
const pct = (n: number) => `${n.toLocaleString("es-MX", { maximumFractionDigits: 1 })} %`;

/** Cron: por aviso activo, un push por corte/mes en que se cumple. En el silencio no revisa. Devuelve cuántos avisó. */
export async function revisarMisAvisos(env: Cloudflare.Env, ahoraMs: number): Promise<number> {
  const config = await leerConfig(env.DB);
  if (enSilencio(config.silencio, ahoraMs)) return 0;
  const { results } = await env.DB.prepare("SELECT * FROM mis_avisos WHERE activo = 1 ORDER BY id").all<Fila>();
  let avisados = 0;
  let badge: Promise<number> | undefined;
  const cache = nuevaCache();
  for (const a of results) {
    const l = await leerValor(env, a.concepto, a.por, a.equipo, cache);
    if (!l.existe) {
      const nota = `No encuentro a ${a.equipo} en ${NOMBRE[a.concepto]}`;
      if (a.nota !== nota) await env.DB.prepare("UPDATE mis_avisos SET nota = ? WHERE id = ?").bind(nota, a.id).run();
      continue;
    }
    if (!l.dato || l.dato === a.ultimo_dato || !cumple(l.valor, a.condicion, a.cifra)) {
      if (a.nota) await env.DB.prepare("UPDATE mis_avisos SET nota = NULL WHERE id = ?").bind(a.id).run();
      continue;
    }
    await env.DB.prepare("UPDATE mis_avisos SET ultimo_dato = ?, ultimo_valor = ?, ultimo_aviso = ?, nota = NULL WHERE id = ?")
      .bind(l.dato, l.valor, new Date(ahoraMs).toISOString(), a.id)
      .run();
    avisados++;
    await enviarATodos(env, {
      titulo: `🔔 ${a.equipo} · ${NOMBRE[a.concepto]} ${pct(l.valor!)}`,
      cuerpo: `${a.condicion === "abajo" ? "Abajo" : "Arriba"} de tu ${pct(a.cifra)} · ${l.etiqueta}`,
      url: "#/mis-avisos",
      badge: await (badge ??= contarPorReenviar(env.DB)),
      tag: `mis-avisos-${a.id}`,
    }).catch((e) => console.error("mis avisos push", e));
  }
  return avisados;
}
