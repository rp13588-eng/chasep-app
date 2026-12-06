// Envío de avisos: a todos los equipos, al ingestar y en el resumen de las 7:00.
// Sin rutas ni sesión: ingest lo importa y así no se cierra el ciclo auth → ingest → avisos → auth.
import { leerConfig } from "./config";
import { enSilencio, primeraHoraTrasSilencio } from "./silencio";
import type { Config } from "./tipos";
import { ahoraISO } from "./util";
import { enviarPush } from "./webpush";
import type { DatosAviso, Suscripcion } from "./webpush";

/** Tarjetas por reenviar en la bandeja: el número del ícono. */
export async function contarPorReenviar(db: D1Database): Promise<number> {
  const f = await db.prepare("SELECT count(*) AS n FROM cards WHERE estado = 'por_reenviar' AND en_bandeja = 1").first<{ n: number }>();
  return f?.n ?? 0;
}

/**
 * Manda el aviso a todos los equipos, en paralelo. Un 404 o 410 quiere decir que el equipo ya no
 * existe para el servicio de push: se borra. Una falla de un equipo no detiene a los demás.
 */
export async function enviarATodos(env: Cloudflare.Env, datos: DatosAviso): Promise<{ enviados: number; fallidos: number }> {
  const { results } = await env.DB.prepare("SELECT endpoint, p256dh, auth FROM suscripciones").all<Suscripcion>();
  const resultados = await Promise.all(
    results.map(async (s) => {
      let status: number;
      try {
        status = await enviarPush(s, datos, env);
      } catch (e) {
        await env.DB.prepare("UPDATE suscripciones SET ultimo_error = ? WHERE endpoint = ?")
          .bind(`${ahoraISO()} ${String(e).slice(0, 200)}`, s.endpoint)
          .run();
        return false;
      }
      if (status >= 200 && status < 300) {
        await env.DB.prepare("UPDATE suscripciones SET ultimo_ok = ? WHERE endpoint = ?").bind(ahoraISO(), s.endpoint).run();
        return true;
      }
      if (status === 404 || status === 410) {
        await env.DB.prepare("DELETE FROM suscripciones WHERE endpoint = ?").bind(s.endpoint).run();
      } else {
        await env.DB.prepare("UPDATE suscripciones SET ultimo_error = ? WHERE endpoint = ?")
          .bind(`${ahoraISO()} HTTP ${status}`, s.endpoint)
          .run();
      }
      return false;
    }),
  );
  const enviados = resultados.filter(Boolean).length;
  return { enviados, fallidos: resultados.length - enviados };
}

// ---------- Cuándo avisa ----------

const MS_DIA = 86_400_000;

export type Motivo = "nueva" | "cambio";
export type CardAviso = { id: string; tipo: string; titulo: string; kpi: string | null };

/**
 * Aviso de una tarjeta nueva o que cambió tras reenviarse. Respeta el switch del tipo; en silencio
 * la deja para el resumen. Devuelve la promesa del envío (para `waitUntil`) o null si no manda nada.
 */
export async function avisar(env: Cloudflare.Env, config: Config, card: CardAviso, motivo: Motivo, ahoraMs = Date.now()) {
  const tipo = config.tipos.find((t) => t.id === card.tipo);
  if (tipo && !tipo.aviso) return null;
  if (enSilencio(config.silencio, ahoraMs)) {
    await env.DB.prepare("INSERT INTO avisos_pendientes (card_id, motivo, creado) VALUES (?, ?, ?) ON CONFLICT (card_id) DO NOTHING")
      .bind(card.id, motivo, new Date(ahoraMs).toISOString())
      .run();
    return null;
  }
  const badge = await contarPorReenviar(env.DB);
  return enviarATodos(env, {
    titulo: motivo === "cambio" ? `🔄 ${card.titulo}` : card.titulo,
    cuerpo: card.kpi ?? (motivo === "cambio" ? "Cambió después de reenviar" : ""),
    url: `#/tarjeta/${encodeURIComponent(card.id)}`,
    badge,
    tag: card.id,
  });
}

const juntar = (partes: string[]) => partes.filter(Boolean).join(" · ");

/**
 * Corre cada hora (cron). Solo trabaja en la primera hora después del silencio: un solo aviso con
 * lo que llegó de noche y lo que lleva más de 24 h sin reenviar. Luego vacía los pendientes.
 */
export async function resumenDeLas7(env: Cloudflare.Env, ahoraMs: number): Promise<void> {
  const config = await leerConfig(env.DB);
  if (!primeraHoraTrasSilencio(config.silencio, ahoraMs)) return;
  const nuevas = (
    await env.DB.prepare(
      "SELECT c.titulo FROM avisos_pendientes p JOIN cards c ON c.id = p.card_id ORDER BY p.creado",
    ).all<{ titulo: string }>()
  ).results;
  const limite = new Date(ahoraMs - MS_DIA).toISOString();
  const atrasadas = (
    await env.DB.prepare(
      `SELECT titulo FROM cards WHERE estado = 'por_reenviar' AND en_bandeja = 1
         AND COALESCE(cambio_tras_reenvio, generado) < ? AND id NOT IN (SELECT card_id FROM avisos_pendientes)
       ORDER BY generado`,
    ).bind(limite).all<{ titulo: string }>()
  ).results;
  await env.DB.prepare("DELETE FROM avisos_pendientes").run();
  if (nuevas.length + atrasadas.length === 0) return;

  const s = (n: number, uno: string, varios: string) => (n === 0 ? "" : `${n} ${n === 1 ? uno : varios}`);
  const titulos = [...nuevas, ...atrasadas].map((f) => `• ${f.titulo}`);
  await enviarATodos(env, {
    titulo: `📬 ${juntar([s(nuevas.length, "nueva", "nuevas"), s(atrasadas.length, "atrasada", "atrasadas")])}`,
    cuerpo: titulos.slice(0, 6).join("\n") + (titulos.length > 6 ? `\n… y ${titulos.length - 6} más` : ""),
    url: "#/",
    badge: await contarPorReenviar(env.DB),
    tag: "resumen",
  });
}
