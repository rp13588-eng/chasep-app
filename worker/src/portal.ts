// Tarjeta "Entrar al portal" (tipo `portal`): una pendiente para Alejandro, no un envío. La deja la tarea cuando
// falta la sesión del portal Hycite. Su único destino es el paso por hacer: sin ✓ está pendiente (cuenta en el
// número del ícono, se pone roja a las 24 h y sale en el resumen de las 7:00) y con ✓ queda hecha.
import { leerConfig } from "./config";
import { contarPorReenviar, enviarATodos } from "./notificar";
import { enSilencio } from "./silencio";

export const TIPO_PORTAL = "portal";

/**
 * Los reportes que solo salen con la sesión del portal abierta: si llega uno, Alejandro ya entró. Hoy, el corte
 * semanal y el cierre de mes (los dos son `chasep_interno`). El Reporte HyCite no cuenta: sale del correo, y el
 * día 1 puede llegar antes de que él entre. Compras tampoco: lee el corte que ya sacó CHASEP interno.
 */
export const CIERRAN_PORTAL = ["chasep_interno"];

/** Minutos, desde que llegó la tarjeta, a los que se recuerda si sigue pendiente. */
export const RECORDAR_MIN = [60, 180];

/**
 * Para el lote de `POST /ingest`: marca como hechas las tarjetas del portal que siguen pendientes. Primero el ✓
 * del destino y luego el estado, como hace `recalcularEstado`. Dos casos, que quedan en `marcado_por`:
 * - `corte`: llegó un reporte de `CIERRAN_PORTAL` (Alejandro ya entró). Cierra todas.
 * - `portal`: llegó la tarjeta del portal de otro día (`menos`, que sigue pendiente). Con el reintento diario
 *   (8-dic-2026) la de ayer ya no dice nada nuevo: queda una sola pendiente.
 */
export function cerrarPortal(
  db: D1Database, ahora: string, por: "corte" | "portal" = "corte", menos: string | null = null,
): D1PreparedStatement[] {
  return [
    db
      .prepare(
        `UPDATE card_destinos SET marcado_en = ?1, marcado_por = ?3
         WHERE marcado_en IS NULL AND card_id IN (SELECT id FROM cards WHERE tipo = ?2 AND id IS NOT ?4)`,
      )
      .bind(ahora, TIPO_PORTAL, por, menos),
    db
      .prepare(
        "UPDATE cards SET estado = 'reenviada', cambio_tras_reenvio = NULL WHERE tipo = ?1 AND estado = 'por_reenviar' AND id IS NOT ?2",
      )
      .bind(TIPO_PORTAL, menos),
  ];
}

/**
 * Corre cada 10 min (cron). A cada tarjeta del portal que sigue pendiente le manda "⏰ <título>" al cumplir cada
 * plazo de `RECORDAR_MIN`, una vez por plazo (si el cron llega tarde y se juntan dos, sale uno solo). Primero
 * anota y luego manda: un recordatorio que cae en silencio, con el aviso del tipo apagado o que falla al enviarse
 * no se repite. Devuelve los ids que recordó.
 */
export async function recordarPortal(env: Cloudflare.Env, ahoraMs: number): Promise<string[]> {
  const { results } = await env.DB
    .prepare("SELECT id, titulo, kpi, creado, recordatorios FROM cards WHERE tipo = ? AND estado = 'por_reenviar' AND en_bandeja = 1")
    .bind(TIPO_PORTAL)
    .all<{ id: string; titulo: string; kpi: string | null; creado: string; recordatorios: number }>();
  const tocan = results
    .map((c) => ({ ...c, van: RECORDAR_MIN.filter((m) => ahoraMs - Date.parse(c.creado) >= m * 60_000).length }))
    .filter((c) => c.van > c.recordatorios);
  if (tocan.length === 0) return [];

  const anotadas = await env.DB.batch(
    tocan.map((c) => env.DB.prepare("UPDATE cards SET recordatorios = ?2 WHERE id = ?1 AND recordatorios < ?2").bind(c.id, c.van)),
  );
  const config = await leerConfig(env.DB);
  const tipo = config.tipos.find((t) => t.id === TIPO_PORTAL);
  if ((tipo && !tipo.aviso) || enSilencio(config.silencio, ahoraMs)) return [];

  // Solo las que este disparo anotó: si dos disparos se cruzan, avisa uno.
  const nuevas = tocan.filter((_, i) => anotadas[i].meta.changes > 0);
  if (nuevas.length === 0) return [];
  const badge = await contarPorReenviar(env.DB);
  await Promise.all(
    nuevas.map((c) =>
      enviarATodos(env, {
        titulo: `⏰ ${c.titulo}`,
        cuerpo: c.kpi ? `Sigue pendiente · ${c.kpi}` : "Sigue pendiente",
        url: `#/tarjeta/${encodeURIComponent(c.id)}`,
        badge,
        tag: c.id,
      })),
  );
  return nuevas.map((c) => c.id);
}
