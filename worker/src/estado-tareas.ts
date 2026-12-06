// Fase 4 · Pantalla "Estado": una fila por tipo con su última tarjeta, la corrida esperada y su semáforo.
// (estado.ts es otra cosa: el estado de cada tarjeta.)
import { Hono } from "hono";
import { exigirSesion } from "./auth";
import { ErrorValidacion, leerConfig } from "./config";
import {
  conDesde, consultaLlegada, desdeDe, leerHorarios, proximaCorrida, semaforo, SIN_VIGILANCIA, toleranciaMs, ultimaCorrida, validarHorarios,
} from "./horarios";
import type { Horario, Horarios, Semaforo } from "./horarios";
import { ahoraISO } from "./util";

type Ambiente = { Bindings: Cloudflare.Env; Variables: { sesionHash: string } };

export type FilaEstado = {
  tipo: string;
  nombre: string;
  horario: Horario | null; // null: el tipo no tiene horario
  ultima: { id: string; titulo: string; en: string } | null; // la última tarjeta que llegó de ese tipo
  esperada: string | null; // la última corrida esperada (≤ ahora)
  llegada: string | null; // la llegada que cuenta para esa corrida
  proxima: string | null; // la siguiente corrida esperada
  semaforo: Semaforo;
};

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

/** El estado de todos los tipos, en el orden de la config. Tres llamadas a D1. */
export async function leerEstado(db: D1Database, ahoraMs: number): Promise<FilaEstado[]> {
  const [config, horarios, ultimas] = await Promise.all([
    leerConfig(db),
    leerHorarios(db),
    // Con un solo max(), SQLite toma las demás columnas de esa misma fila. Una tarjeta borrada no cuenta.
    db
      .prepare("SELECT l.tipo, l.card_id AS id, c.titulo, max(l.en) AS en FROM llegadas l JOIN cards c ON c.id = l.card_id GROUP BY l.tipo")
      .all<{ tipo: string; id: string; titulo: string; en: string }>(),
  ]);
  const corridas = horarios.tipos.map((h) => ({ h, esperada: ultimaCorrida(h, ahoraMs), proxima: proximaCorrida(h, ahoraMs) }));
  const conCorrida = corridas.filter((c) => c.esperada !== null);
  const llegadas = new Map<string, string | null>();
  if (conCorrida.length > 0) {
    const filas = await db.batch<{ en: string | null }>(conCorrida.map((c) => consultaLlegada(db, c.h.tipo, c.esperada!, c.proxima)));
    conCorrida.forEach((c, i) => llegadas.set(c.h.tipo, filas[i].results[0]?.en ?? null));
  }
  return config.tipos.map((t) => {
    const u = ultimas.results.find((x) => x.tipo === t.id);
    const c = corridas.find((x) => x.h.tipo === t.id);
    const llegada = llegadas.get(t.id) ?? null;
    return {
      tipo: t.id,
      nombre: t.nombre,
      horario: c?.h ?? null,
      ultima: u ? { id: u.id, titulo: u.titulo, en: u.en } : null,
      esperada: iso(c?.esperada ?? null),
      llegada,
      proxima: iso(c?.proxima ?? null),
      semaforo: c && c.h.vigilar ? semaforo(c.esperada, llegada === null ? null : Date.parse(llegada), ahoraMs, desdeDe(c.h, horarios.desde), toleranciaMs(c.h)) : "gris",
    };
  });
}

export const estadoTareas = new Hono<Ambiente>();
estadoTareas.use("/estado", exigirSesion);
estadoTareas.use("/horarios", exigirSesion);

estadoTareas.get("/estado", async (c) => {
  const ahora = Date.now();
  return c.json({ ahora: new Date(ahora).toISOString(), filas: await leerEstado(c.env.DB, ahora) });
});

// Un tipo que no venga en la lista queda sin horario. El `desde` general no se toca; el de cada horario
// se mueve a ahora si cambió (conDesde), para que el cambio no dispare un "No llegó" de una corrida pasada.
estadoTareas.put("/horarios", async (c) => {
  let cuerpo: unknown;
  try {
    cuerpo = await c.req.json();
  } catch {
    return c.json({ error: "el cuerpo no es JSON", campo: "cuerpo" }, 400);
  }
  const db = c.env.DB;
  const [config, guardados] = await Promise.all([leerConfig(db), leerHorarios(db)]);
  let tipos: Horario[];
  try {
    tipos = validarHorarios(cuerpo, config.tipos.map((t) => t.id));
  } catch (e) {
    if (e instanceof ErrorValidacion) return c.json({ error: e.message, campo: e.campo }, 400);
    throw e;
  }
  // Sin la fila de la migración, la vigilancia empieza al guardar por primera vez.
  const ahora = ahoraISO();
  const desde = guardados.desde === SIN_VIGILANCIA ? ahora : guardados.desde;
  const nuevos: Horarios = { desde, tipos: conDesde(tipos, guardados.tipos, ahora) };
  await db
    .prepare(
      "INSERT INTO config (clave, valor, actualizado) VALUES ('horarios', ?1, ?2) ON CONFLICT (clave) DO UPDATE SET valor = excluded.valor, actualizado = excluded.actualizado",
    )
    .bind(JSON.stringify(nuevos), ahora)
    .run();
  return c.json({ tipos });
});
