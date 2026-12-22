// Envío de avisos: a todos los equipos, al ingestar y en el resumen de las 7:00.
// Sin rutas ni sesión: ingest lo importa y así no se cierra el ciclo auth → ingest → avisos → auth.
import { leerConfig } from "./config";
import { consultaLlegada, desdeDe, leerHorarios, proximaCorrida, toleranciaMs, ultimaCorrida } from "./horarios";
import { resumenAviso } from "./pie";
import { esPrivado } from "./privado";
import { enSilencio, minutoCdmx, primeraHoraTrasSilencio } from "./silencio";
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
export type CardAviso = { id: string; tipo: string; titulo: string; kpi: string | null; estado?: string; pie?: string | null };

/**
 * Lo que dice el push debajo del título: el `kpi`; si no hay y es un aviso (`estado` = `aviso`), las primeras
 * líneas de su pie (pie.ts). Sin eso, un aviso llegaba solo con el título.
 */
export function cuerpoAviso(card: CardAviso, motivo: Motivo): string {
  if (esPrivado(card.tipo)) return "🔒 Ábrelo en Mis bonos con tu contraseña"; // sin cifras en la pantalla bloqueada (21-dic-2026)
  const resumen = card.estado === "aviso" ? resumenAviso(card.pie ?? null) : null;
  return card.kpi ?? resumen ?? (motivo === "cambio" ? "Cambió después de reenviar" : "");
}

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
    cuerpo: cuerpoAviso(card, motivo),
    url: `#/tarjeta/${encodeURIComponent(card.id)}`,
    badge,
    tag: card.id,
  });
}

const juntar = (partes: string[]) => partes.filter(Boolean).join(" · ");

/**
 * Corre cada hora (cron). Solo trabaja en la primera hora después del silencio: un solo aviso con lo que
 * llegó o cambió de noche y sigue sin reenviar, y lo que lleva más de 24 h sin reenviar (de los tipos con
 * aviso), más los correos importantes que llegaron de noche. Borra solo los pendientes que leyó, después de enviar.
 * Devuelve lo que mandó (o null).
 */
export async function resumenDeLas7(env: Cloudflare.Env, ahoraMs: number): Promise<DatosAviso | null> {
  const config = await leerConfig(env.DB);
  if (!primeraHoraTrasSilencio(config.silencio, ahoraMs)) return null;
  const apagados = JSON.stringify(config.tipos.filter((t) => !t.aviso).map((t) => t.id));
  const pendientes = (
    await env.DB.prepare(
      `SELECT p.card_id, p.motivo, c.titulo, c.estado FROM avisos_pendientes p LEFT JOIN cards c ON c.id = p.card_id
       ORDER BY p.creado`,
    ).all<{ card_id: string; motivo: Motivo; titulo: string | null; estado: string | null }>()
  ).results;
  // Ya reenviadas o borradas: no hay nada que avisar.
  const vigentes = pendientes.filter((f) => f.titulo !== null && f.estado !== "reenviada");
  const nuevas = vigentes.filter((f) => f.motivo === "nueva");
  const cambiadas = vigentes.filter((f) => f.motivo === "cambio");
  const limite = new Date(ahoraMs - MS_DIA).toISOString();
  const atrasadas = (
    await env.DB.prepare(
      `SELECT titulo FROM cards WHERE estado = 'por_reenviar' AND en_bandeja = 1
         AND COALESCE(cambio_tras_reenvio, generado) < ?1
         AND id NOT IN (SELECT card_id FROM avisos_pendientes)
         AND tipo NOT IN (SELECT value FROM json_each(?2))
       ORDER BY generado`,
    ).bind(limite, apagados).all<{ titulo: string }>()
  ).results;

  // Reportes que no llegaron mientras había silencio (revisarFaltas). Si llegaron después, ya no se avisan.
  // Si esta lectura falla (p. ej. sin la migración 0006), el resumen sale igual, sin las faltas.
  const faltasPendientes = await env.DB.prepare(
    `SELECT f.tipo, f.esperada,
            EXISTS (SELECT 1 FROM llegadas l WHERE l.tipo = f.tipo AND l.en >= f.esperada) AS llego
     FROM faltas f WHERE f.avisada IS NULL ORDER BY f.esperada`,
  )
    .all<{ tipo: string; esperada: string; llego: number }>()
    .then((r) => r.results)
    .catch((e) => {
      console.error("faltas del resumen", e);
      return [] as { tipo: string; esperada: string; llego: number }[];
    });
  const faltas = faltasPendientes
    .filter((f) => f.llego === 0)
    .map((f) => ({ titulo: `⚠️ No llegó ${config.tipos.find((t) => t.id === f.tipo)?.nombre ?? f.tipo}` }));

  // Correos importantes que llegaron en silencio (importantes.ts los deja sin `avisado`). Sin la migración 0012, sin ellos.
  const correos = await env.DB.prepare(
    "SELECT mensaje, de_nombre, asunto FROM correo_importancia WHERE importante = 1 AND filtrado = 0 AND avisado IS NULL ORDER BY recibido",
  )
    .all<{ mensaje: string; de_nombre: string; asunto: string }>()
    .then((r) => r.results)
    .catch((e) => {
      console.error("importantes del resumen", e);
      return [] as { mensaje: string; de_nombre: string; asunto: string }[];
    });
  const deCorreo = correos.map((c) => ({ titulo: `⭐ ${c.de_nombre}: ${c.asunto}` }));

  let enviado: DatosAviso | null = null;
  if (vigentes.length + atrasadas.length + faltas.length + correos.length > 0) {
    const s = (n: number, uno: string, varios: string) => (n === 0 ? "" : `${n} ${n === 1 ? uno : varios}`);
    const titulos = [...nuevas, ...cambiadas, ...atrasadas, ...faltas, ...deCorreo].map((f) => `• ${f.titulo}`);
    enviado = {
      titulo: `📬 ${juntar([
        s(nuevas.length, "nueva", "nuevas"),
        s(cambiadas.length, "cambió", "cambiaron"),
        s(atrasadas.length, "atrasada", "atrasadas"),
        s(faltas.length, "no llegó", "no llegaron"),
        s(correos.length, "correo importante", "correos importantes"),
      ])}`,
      cuerpo: titulos.slice(0, 6).join("\n") + (titulos.length > 6 ? `\n… y ${titulos.length - 6} más` : ""),
      url: "#/",
      badge: await contarPorReenviar(env.DB),
      tag: "resumen",
    };
    await enviarATodos(env, enviado);
  }
  if (pendientes.length > 0) {
    await env.DB.prepare("DELETE FROM avisos_pendientes WHERE card_id IN (SELECT value FROM json_each(?))")
      .bind(JSON.stringify(pendientes.map((f) => f.card_id)))
      .run();
  }
  if (correos.length > 0) {
    await env.DB.prepare("UPDATE correo_importancia SET avisado = ? WHERE avisado IS NULL AND mensaje IN (SELECT value FROM json_each(?))")
      .bind(new Date(ahoraMs).toISOString(), JSON.stringify(correos.map((c) => c.mensaje)))
      .run();
  }
  // Solo las que leyó: una falta que se anote mientras sale el resumen espera al siguiente.
  if (faltasPendientes.length > 0) {
    const ahora = new Date(ahoraMs).toISOString();
    await env.DB.batch(
      faltasPendientes.map((f) =>
        env.DB.prepare("UPDATE faltas SET avisada = ? WHERE tipo = ? AND esperada = ? AND avisada IS NULL").bind(ahora, f.tipo, f.esperada)),
    );
  }
  return enviado;
}

/** "17:05" → "17:05"; "09:28" → "9:28" (hora de CDMX de un instante). */
function horaCdmx(ms: number): string {
  const m = minutoCdmx(ms);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
}

/**
 * Corre cada 10 min (cron). Por cada tipo vigilado mira su última corrida esperada: si pasó su tolerancia
 * (30 min si el horario no trae otra, y menos de 24 h), es posterior al inicio de la vigilancia y no llegó nada, la anota en `faltas` y manda
 * "⚠️ No llegó <reporte>". Cada falta se anota una sola vez, así que avisa una sola vez. En silencio no
 * suena: queda con `avisada` NULL y sale en el resumen de las 7:00. Lo mismo si el aviso falla: `avisada`
 * solo se llena después de mandarlo. Devuelve los tipos que anotó.
 */
export async function revisarFaltas(env: Cloudflare.Env, ahoraMs: number): Promise<string[]> {
  const [config, horarios] = await Promise.all([leerConfig(env.DB), leerHorarios(env.DB)]);
  const vencidas = horarios.tipos.flatMap((h) => {
    const tipo = config.tipos.find((t) => t.id === h.tipo);
    const esperada = h.vigilar && tipo ? ultimaCorrida(h, ahoraMs) : null;
    if (!tipo || esperada === null || esperada < desdeDe(h, horarios.desde)) return [];
    const pasado = ahoraMs - esperada;
    if (pasado < toleranciaMs(h) || pasado > MS_DIA) return [];
    return [{ tipo, esperada, proxima: proximaCorrida(h, ahoraMs) }];
  });
  if (vencidas.length === 0) return [];

  const llegadas = await env.DB.batch<{ en: string | null }>(vencidas.map((v) => consultaLlegada(env.DB, v.tipo.id, v.esperada, v.proxima)));
  const sinLlegar = vencidas.filter((_, i) => (llegadas[i].results[0]?.en ?? null) === null);
  if (sinLlegar.length === 0) return [];

  const silencio = enSilencio(config.silencio, ahoraMs);
  const ahora = new Date(ahoraMs).toISOString();
  const anotadas = await env.DB.batch(
    sinLlegar.map((v) =>
      env.DB
        .prepare("INSERT INTO faltas (tipo, esperada, detectada, avisada) VALUES (?, ?, ?, NULL) ON CONFLICT (tipo, esperada) DO NOTHING")
        .bind(v.tipo.id, new Date(v.esperada).toISOString(), ahora)),
  );
  // Solo las que esta corrida anotó: las demás ya se avisaron (o esperan al resumen).
  const nuevas = sinLlegar.filter((_, i) => anotadas[i].meta.changes > 0);
  if (!silencio && nuevas.length > 0) {
    const badge = await contarPorReenviar(env.DB);
    await Promise.all(
      nuevas.map((v) =>
        enviarATodos(env, {
          titulo: `⚠️ No llegó ${v.tipo.nombre}`,
          cuerpo: `Se esperaba a las ${horaCdmx(v.esperada)}`,
          url: "#/estado",
          badge,
          tag: `falta-${v.tipo.id}`,
        })),
    );
    await env.DB.batch(
      nuevas.map((v) =>
        env.DB
          .prepare("UPDATE faltas SET avisada = ? WHERE tipo = ? AND esperada = ? AND avisada IS NULL")
          .bind(ahora, v.tipo.id, new Date(v.esperada).toISOString())),
    );
  }
  return nuevas.map((v) => v.tipo.id);
}
