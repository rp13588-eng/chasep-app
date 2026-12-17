// Mis avisos (15-dic-2026; docs/superpowers/specs/2026-12-15-mis-avisos-design.md): reglas de Alejandro y su revisión.
import { Hono } from "hono";
import { z } from "zod";
import { exigirSesion } from "./auth";
import { leerConfig } from "./config";
import { contarPorReenviar, enviarATodos } from "./notificar";
import { enSilencio } from "./silencio";
import { canonico, CONCEPTOS, cumple, equiposDe, leerValor, nuevaCache, type Concepto, type Por } from "./mis-avisos-datos";
import { misAvisosEntender } from "./mis-avisos-entender";
import { juntar, marcarNovedad, vigilancia } from "./mis-avisos-libres";
import { ahoraISO } from "./util";

export const MAX_AVISOS = 50;

export type FilaAviso = { id: number; clase: "regla" | "libre"; texto: string | null; entendido: string | null; cumple: number; callado: number; evento: number; motivo: string | null; motivo_aviso: string | null; rechazos: string | null; concepto: Concepto | "libre"; por: Por; equipo: string; condicion: "abajo" | "arriba"; cifra: number; activo: number; creado: string; ultimo_dato: string | null; ultimo_valor: number | null; ultimo_aviso: string | null; nota: string | null };
type Fila = FilaAviso;
const salida = (f: Fila) => ({ ...f, activo: Boolean(f.activo), cumple: Boolean(f.cumple), callado: Boolean(f.callado), evento: Boolean(f.evento), opinable: f.motivo_aviso !== null });

const Concepto_ = z.enum(["budget", "ritmo", "compras", "financiamiento"]);
const Por_ = z.enum(["red", "subterritorio", "compania"]);
const Condicion_ = z.enum(["abajo", "arriba"]);
const Cifra_ = z.number().finite().min(-1000).max(1000);
const Regla = z.object({ clase: z.literal("regla"), concepto: Concepto_, por: Por_, equipo: z.string().trim().min(1).max(80), condicion: Condicion_, cifra: Cifra_ });
const Libre = z.object({ clase: z.literal("libre"), texto: z.string().trim().min(3).max(200), entendido: z.string().trim().min(1).max(160) });
const Nuevo = z.discriminatedUnion("clase", [Regla, Libre]);
/** La regla sin `clase` (cuerpo de antes) cuenta como regla. */
const conClase = (b: unknown) => (b && typeof b === "object" && !Array.isArray(b) && !("clase" in b) ? { clase: "regla", ...b } : b);
const Opinion = z.object({ opinion: z.literal("no") });
const Cambio = z.object({ activo: z.boolean().optional(), por: Por_.optional(), equipo: z.string().trim().min(1).max(80).optional(), condicion: Condicion_.optional(), cifra: Cifra_.optional() });

const ID_LIBRE = ["libre", "", "", "", 0] as const;
const leer = (db: D1Database, id: number) => db.prepare("SELECT * FROM mis_avisos WHERE id = ?").bind(id).first<Fila>();

export const misAvisos = new Hono<{ Bindings: Cloudflare.Env }>();
misAvisos.route("/", misAvisosEntender);

misAvisos.get("/mis-avisos", exigirSesion, async (c) => {
  const { results } = await c.env.DB.prepare("SELECT * FROM mis_avisos ORDER BY id").all<Fila>();
  const cache = nuevaCache();
  const avisos = await Promise.all(results.map(async (f) => {
    if (f.clase === "libre") return { ...salida(f), actual: null };
    const { existe: _, ...actual } = await leerValor(c.env, f.concepto as Concepto, f.por, f.equipo, cache);
    return { ...salida(f), actual };
  }));
  return c.json({ avisos, vigilancia: await vigilancia(c.env, Date.now()) });
});

misAvisos.get("/mis-avisos/equipos", exigirSesion, async (c) => {
  const concepto = c.req.query("concepto") as Concepto;
  if (!CONCEPTOS.includes(concepto)) return c.json({ error: "concepto" }, 400);
  return c.json({ equipos: await equiposDe(c.env, concepto) });
});

misAvisos.post("/mis-avisos", exigirSesion, async (c) => {
  const p = Nuevo.safeParse(conClase(await c.req.json().catch(() => null)));
  if (!p.success) return c.json({ error: "datos" }, 400);
  const n = (await c.env.DB.prepare("SELECT COUNT(*) AS n FROM mis_avisos").first<{ n: number }>())!.n;
  if (n >= MAX_AVISOS) return c.json({ error: "limite" }, 409);
  if (p.data.clase === "libre") {
    const r = await c.env.DB.prepare("INSERT INTO mis_avisos (clase, texto, entendido, concepto, por, equipo, condicion, cifra, creado) VALUES ('libre', ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id")
      .bind(p.data.texto, p.data.entendido, ...ID_LIBRE, ahoraISO())
      .first<{ id: number }>();
    await marcarNovedad(c.env);
    return c.json({ aviso: salida((await leer(c.env.DB, r!.id))!) }, 201);
  }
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
  const cuerpo = await c.req.json().catch(() => null);
  const BORRA = "cumple = 0, callado = 0, evento = 0, motivo = NULL, motivo_aviso = NULL, rechazos = NULL, ultimo_dato = NULL, ultimo_valor = NULL, ultimo_aviso = NULL, nota = NULL";
  if (cuerpo && typeof cuerpo === "object" && "opinion" in cuerpo) {
    // "No era esto": solo un libre con un push por opinar. Guarda lo que decía ese push (hasta 5). Lo calla solo si se
    // sigue cumpliendo: si ya dejó de cumplirse, el siguiente sí tiene que sonar.
    if (!Opinion.safeParse(cuerpo).success || actual.clase !== "libre" || !actual.motivo_aviso) return c.json({ error: "datos" }, 400);
    const previos: string[] = actual.rechazos ? JSON.parse(actual.rechazos) : [];
    const rechazos = [...previos, actual.motivo_aviso].slice(-5);
    await c.env.DB.prepare("UPDATE mis_avisos SET rechazos = ?, callado = CASE WHEN cumple = 1 THEN 1 ELSE callado END, motivo_aviso = NULL WHERE id = ?").bind(JSON.stringify(rechazos), id).run();
    return c.json({ aviso: salida((await leer(c.env.DB, id))!) });
  }
  if (cuerpo && typeof cuerpo === "object" && "clase" in cuerpo) {
    // Un cuerpo completo reemplaza el aviso (puede cambiar de clase) y borra todo su estado.
    const n = Nuevo.safeParse(cuerpo);
    if (!n.success) return c.json({ error: "datos" }, 400);
    if (n.data.clase === "libre") {
      await c.env.DB.prepare(`UPDATE mis_avisos SET clase = 'libre', texto = ?, entendido = ?, concepto = ?, por = ?, equipo = ?, condicion = ?, cifra = ?, ${BORRA} WHERE id = ?`)
        .bind(n.data.texto, n.data.entendido, ...ID_LIBRE, id).run();
      await marcarNovedad(c.env);
    } else {
      const e = await canonico(c.env, n.data.concepto, n.data.por, n.data.equipo);
      if (!e) return c.json({ error: "equipo" }, 404);
      await c.env.DB.prepare(`UPDATE mis_avisos SET clase = 'regla', texto = NULL, entendido = NULL, concepto = ?, por = ?, equipo = ?, condicion = ?, cifra = ?, ${BORRA} WHERE id = ?`)
        .bind(n.data.concepto, n.data.por, e, n.data.condicion, n.data.cifra, id).run();
    }
    return c.json({ aviso: salida((await leer(c.env.DB, id))!) });
  }
  const p = Cambio.safeParse(cuerpo);
  if (!p.success) return c.json({ error: "datos" }, 400);
  const d = p.data;
  if (actual.clase === "libre" && (d.por !== undefined || d.equipo !== undefined || d.condicion !== undefined || d.cifra !== undefined)) return c.json({ error: "datos" }, 400);
  let equipo = actual.equipo;
  const por = d.por ?? actual.por;
  if (d.equipo !== undefined || d.por !== undefined) {
    const e = await canonico(c.env, actual.concepto as Concepto, por, d.equipo ?? actual.equipo);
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

/**
 * Cron: cada regla activa avisa una vez por corte/mes en que se cumple. En el silencio no revisa. Si suenan varias a la
 * vez van en un solo push: cada uno gasta consultas de D1 por equipo suscrito, y este cron ya anda cerca del tope del
 * plan gratis (50 por invocación). Devuelve cuántas reglas sonaron.
 */
export async function revisarMisAvisos(env: Cloudflare.Env, ahoraMs: number): Promise<number> {
  const config = await leerConfig(env.DB);
  if (enSilencio(config.silencio, ahoraMs)) return 0;
  const { results } = await env.DB.prepare("SELECT * FROM mis_avisos WHERE activo = 1 AND clase = 'regla' ORDER BY id").all<Fila>();
  const suenan: { a: Fila; dato: string; valor: number; etiqueta: string | null }[] = [];
  // Las notas van juntas al final: con muchas reglas, una escritura por cada una pasaría del límite de D1 por invocación.
  const notas: D1PreparedStatement[] = [];
  const cache = nuevaCache();
  for (const a of results) {
    const l = await leerValor(env, a.concepto as Concepto, a.por, a.equipo, cache).catch((e) => {
      // Un concepto que no se pudo leer no calla a los demás; la siguiente corrida lo reintenta.
      console.error("mis avisos", a.id, e);
      return null;
    });
    if (!l) continue;
    if (!l.existe) {
      const nota = `No encuentro a ${a.equipo} en ${NOMBRE[a.concepto as Concepto]}`;
      if (a.nota !== nota) notas.push(env.DB.prepare("UPDATE mis_avisos SET nota = ? WHERE id = ?").bind(nota, a.id));
      continue;
    }
    if (!l.dato || l.dato === a.ultimo_dato || !cumple(l.valor, a.condicion, a.cifra)) {
      if (a.nota) notas.push(env.DB.prepare("UPDATE mis_avisos SET nota = NULL WHERE id = ?").bind(a.id));
      continue;
    }
    suenan.push({ a, dato: l.dato, valor: l.valor!, etiqueta: l.etiqueta });
  }
  if (suenan.length) {
    // Se marcan antes de mandar, en una sola escritura: si el push falla, no se repite cada 10 min.
    await env.DB.prepare(
      `UPDATE mis_avisos SET ultimo_dato = v.dato, ultimo_valor = v.valor, ultimo_aviso = ?2, nota = NULL
       FROM (SELECT json_extract(value, '$.id') AS id, json_extract(value, '$.dato') AS dato, json_extract(value, '$.valor') AS valor FROM json_each(?1)) AS v
       WHERE mis_avisos.id = v.id`,
    ).bind(JSON.stringify(suenan.map(({ a, dato, valor }) => ({ id: a.id, dato, valor }))), new Date(ahoraMs).toISOString()).run();
    const que = ({ a, valor }: (typeof suenan)[number]) => `${a.equipo} · ${NOMBRE[a.concepto as Concepto]} ${pct(valor)}`;
    const [s] = suenan;
    const push =
      suenan.length === 1
        ? { titulo: `🔔 ${que(s)}`, cuerpo: `${s.a.condicion === "abajo" ? "Abajo" : "Arriba"} de tu ${pct(s.a.cifra)} · ${s.etiqueta}`, tag: `mis-avisos-${s.a.id}` }
        : // Su propio `tag`: con el de los libres juntos ("mis-avisos-varios"), uno taparía al otro en el iPhone.
          { titulo: `🔔 ${suenan.length} avisos`, cuerpo: juntar(suenan.map((x) => `${que(x)} (${x.a.condicion} de tu ${pct(x.a.cifra)})`)), tag: "mis-avisos-reglas" };
    await enviarATodos(env, { ...push, url: "#/mis-avisos", badge: await contarPorReenviar(env.DB) }).catch((e) => console.error("mis avisos push", e));
  }
  if (notas.length) await env.DB.batch(notas);
  return suenan.length;
}
