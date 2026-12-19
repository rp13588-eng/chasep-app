// Uso y tope del día de Pregúntale a Claude (Opus 5.5; docs/superpowers/specs/2026-12-19-preguntale-inteligente-fase1-design.md).
// Una fila por día de CDMX en `pregunta_uso`: preguntas, tokens y costo en US$.
import { Hono } from "hono";
import { diaCdmx } from "./agenda";
import { exigirSesion } from "./auth";

export const TOPE_DIA = 60;

/** Tarifas de Claude Opus 5.5 al 19-dic-2026, en US$ por millón de tokens. */
export const TARIFAS = { entrada: 4, salida: 20, cache_lectura: 0.2, cache_escritura: 5 } as const;

export type Tokens = { entrada: number; cache_lectura: number; cache_escritura: number; salida: number };

export function costoDe(t: Tokens): number {
  return (
    (t.entrada * TARIFAS.entrada + t.salida * TARIFAS.salida + t.cache_lectura * TARIFAS.cache_lectura + t.cache_escritura * TARIFAS.cache_escritura) /
    1_000_000
  );
}

/** Suma 1 pregunta al día solo si van menos de 60. `false` = tope alcanzado (no suma). */
export async function apartarPregunta(env: Cloudflare.Env, ahoraMs: number): Promise<boolean> {
  const r = await env.DB
    .prepare(
      "INSERT INTO pregunta_uso (dia, preguntas) VALUES (?, 1) ON CONFLICT(dia) DO UPDATE SET preguntas = preguntas + 1 WHERE preguntas < ?",
    )
    .bind(diaCdmx(ahoraMs), TOPE_DIA)
    .run();
  return (r.meta.changes ?? 0) > 0;
}

/** Suma los tokens de una respuesta (y su costo) al día. */
export async function sumarTokens(env: Cloudflare.Env, ahoraMs: number, t: Tokens): Promise<void> {
  await env.DB
    .prepare(
      `INSERT INTO pregunta_uso (dia, entrada, cache_lectura, cache_escritura, salida, costo) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
       ON CONFLICT(dia) DO UPDATE SET entrada = entrada + ?2, cache_lectura = cache_lectura + ?3,
         cache_escritura = cache_escritura + ?4, salida = salida + ?5, costo = costo + ?6`,
    )
    .bind(diaCdmx(ahoraMs), t.entrada, t.cache_lectura, t.cache_escritura, t.salida, costoDe(t))
    .run();
}

export type Uso = { hoy: { preguntas: number; costo: number }; mes: { preguntas: number; costo: number }; tope: number };

export async function leerUso(env: Cloudflare.Env, ahoraMs: number): Promise<Uso> {
  const hoy = diaCdmx(ahoraMs);
  const filas = await env.DB
    .prepare("SELECT dia, preguntas, costo FROM pregunta_uso WHERE dia >= ? AND dia <= ?")
    .bind(`${hoy.slice(0, 7)}-01`, hoy)
    .all<{ dia: string; preguntas: number; costo: number }>();
  const uso: Uso = { hoy: { preguntas: 0, costo: 0 }, mes: { preguntas: 0, costo: 0 }, tope: TOPE_DIA };
  for (const f of filas.results) {
    uso.mes.preguntas += f.preguntas;
    uso.mes.costo += f.costo;
    if (f.dia === hoy) uso.hoy = { preguntas: f.preguntas, costo: f.costo };
  }
  return uso;
}

export const preguntaUso = new Hono<{ Bindings: Cloudflare.Env }>();

preguntaUso.get("/pregunta/uso", exigirSesion, async (c) => c.json(await leerUso(c.env, Date.now())));
