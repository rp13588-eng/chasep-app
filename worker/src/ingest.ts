import { Hono } from "hono";
import { esPrivado } from "./privado";
import type { MiddlewareHandler } from "hono";
import { textoBusqueda } from "./busqueda";
import { leerConfig } from "./config";
import { avisar } from "./notificar";
import type { Motivo } from "./notificar";
import { recalcularEstado } from "./estado";
import { guardarDeWhatsapp } from "./pendientes-datos";
import { renderizarPie } from "./pie";
import { CIERRAN_PORTAL, TIPO_PORTAL, cerrarPortal } from "./portal";
import type { AccionPlaud, EntradaIngest, Tipo } from "./tipos";
import { asegurarToken } from "./vanessa";
import { ahoraISO, igualesSeguro, nfc, tokenAleatorio } from "./util";
import { esObjeto, SHA_VALIDO, validar } from "./validar-ingest";
import type { Entrada } from "./validar-ingest";

type Ambiente = { Bindings: Cloudflare.Env };

const MAX_BYTES = 50 * 1024 * 1024;
const SIN_DESTINOS = "Elegir al reenviar";

export const exigirIngest: MiddlewareHandler<Ambiente> = async (c, next) => {
  const m = /^Bearer (.+)$/.exec(c.req.header("Authorization") ?? "");
  if (!m || !(await igualesSeguro(m[1], c.env.INGEST_TOKEN))) {
    return c.json({ error: "no autorizado" }, 401);
  }
  await next();
};

export const ingest = new Hono<Ambiente>();

// En Hono, "/ingest/*" también cubre "/ingest" (POST /ingest).
ingest.use("/ingest/*", exigirIngest);

async function existe(db: D1Database, sha: string): Promise<boolean> {
  return (await db.prepare("SELECT 1 AS x FROM objetos WHERE sha256 = ?").bind(sha).first()) !== null;
}

// Hono despacha HEAD a la ruta GET (y quita el cuerpo), así que HEAD se atiende aquí.
ingest.get("/ingest/archivos/:sha", async (c) => {
  const sha = c.req.param("sha");
  if (!SHA_VALIDO.test(sha)) return c.json({ error: "sha inválido" }, 400);
  return new Response(null, { status: (await existe(c.env.DB, sha)) ? 200 : 404 });
});

ingest.put("/ingest/archivos/:sha", async (c) => {
  const sha = c.req.param("sha");
  if (!SHA_VALIDO.test(sha)) return c.json({ error: "sha inválido" }, 400);

  const largo = c.req.header("Content-Length");
  if (largo === undefined || !/^\d+$/.test(largo)) return c.json({ error: "falta Content-Length" }, 411);
  if (Number(largo) > MAX_BYTES) return c.json({ error: "archivo demasiado grande" }, 413);

  if (await existe(c.env.DB, sha)) return c.json({ existe: true }, 200);

  const mime = c.req.header("Content-Type") ?? "application/octet-stream";
  let objeto: R2Object | null;
  try {
    // R2 calcula el SHA-256 y rechaza el put si no coincide: el Worker no lo calcula.
    objeto = await c.env.ARCHIVOS.put(`archivos/${sha}`, c.req.raw.body, { sha256: sha, httpMetadata: { contentType: mime } });
  } catch (e) {
    // 10037 es el código de R2 para "el SHA-256 indicado no coincide"; lo demás es un error real.
    if (!String(e).includes("(10037)")) throw e;
    return c.json({ error: "el sha256 no coincide con el contenido" }, 422);
  }
  // put solo devuelve null con condiciones (onlyIf), que aquí no se usan.
  if (!objeto) throw new Error("R2 no devolvió el objeto guardado");
  // Los bytes son los que guardó R2, no los que anunció el cliente.
  await c.env.DB
    .prepare("INSERT OR IGNORE INTO objetos (sha256, mime, bytes, subido) VALUES (?, ?, ?, ?)")
    .bind(sha, mime, objeto.size, ahoraISO())
    .run();
  return c.json({ existe: false }, 201);
});

// ---------- POST /ingest: la tarjeta completa ----------

/**
 * Lo que ya hay en D1 de una tarjeta que se actualiza. Solo sirve para decidir (201/200, tipo,
 * visto_en, búsqueda): el lote nunca reescribe con estos valores lo que la app pudo cambiar.
 */
type Previa = {
  tipo: string;
  pie: string;
  pie_editado: number;
  texto_extra: string | null;
  cambio_tras_reenvio: string | null;
  shas: string[];
  destinos: string[];
};

/** Una acción de Plaud en NFC y sin espacios de sobra; lo opcional que no viene queda en null. */
function accionNormal(a: AccionPlaud): AccionPlaud {
  const t = (x: string | null | undefined) => (x?.trim() ? nfc(x.trim()) : null);
  return {
    texto: nfc(a.texto.trim()), pidio: t(a.pidio), para: t(a.para), estado: a.estado,
    entregables: (a.entregables ?? []).map(nfc), borrador: a.borrador?.trim() ? nfc(a.borrador) : null, falta: t(a.falta),
    origen: a.origen ?? "pedido", por_que: t(a.por_que),
  };
}

export function normalizar(e: EntradaIngest): Entrada {
  return {
    id: e.id,
    tipo: e.tipo,
    titulo: nfc(e.titulo),
    fecha: new Date(e.fecha).toISOString(),
    generado: new Date(e.generado).toISOString(),
    archivos: e.archivos.map((a) => ({ nombre: nfc(a.nombre), sha256: a.sha256, mime: a.mime, bytes: a.bytes })),
    miniatura: e.miniatura?.sha256 ?? null,
    pie: e.pie ?? null,
    texto_extra: e.texto_extra ?? null,
    link: e.link ?? null,
    // En blanco cuenta como que no viene.
    link_boton: e.link_boton?.trim() ? nfc(e.link_boton.trim()) : null,
    kpi: e.kpi ?? null,
    destinos: e.destinos ? [...new Set(e.destinos.map(nfc))] : null,
    confirmacion: e.confirmacion ?? false,
    variables: e.variables ?? {},
    importado: e.importado ?? false,
    acciones: e.acciones ? e.acciones.map(accionNormal) : null,
    reenviada: e.estado_inicial === "reenviada",
    en_bandeja: e.en_bandeja ?? true,
    reemplaza: e.reemplaza ?? [],
  };
}

/** Los SHA que todavía no están en `objetos`, con una sola consulta. */
async function faltantes(db: D1Database, shas: string[]): Promise<string[]> {
  if (shas.length === 0) return [];
  const { results } = await db
    .prepare(
      "SELECT j.value AS sha FROM json_each(?) AS j WHERE NOT EXISTS (SELECT 1 FROM objetos AS o WHERE o.sha256 = j.value) ORDER BY j.key",
    )
    .bind(JSON.stringify(shas))
    .all<{ sha: string }>();
  return results.map((f) => f.sha);
}

/** La tarjeta guardada con sus archivos y destinos, en una sola consulta; null si no existe. */
export async function leerPrevia(db: D1Database, id: string): Promise<Previa | null> {
  const fila = await db
    .prepare(
      `SELECT tipo, pie, pie_editado, texto_extra, cambio_tras_reenvio,
         (SELECT json_group_array(sha256) FROM card_archivos WHERE card_id = cards.id) AS shas,
         (SELECT json_group_array(destino) FROM card_destinos WHERE card_id = cards.id) AS destinos
       FROM cards WHERE id = ?`,
    )
    .bind(id)
    .first<Omit<Previa, "shas" | "destinos"> & { shas: string; destinos: string }>();
  if (!fila) return null;
  return { ...fila, shas: JSON.parse(fila.shas), destinos: JSON.parse(fila.destinos) };
}

/**
 * SQL: ¿el payload (JSON de archivos en el parámetro ?n) trae algún sha256 que la tarjeta ?1 no tiene en
 * card_archivos? Es por contenido: un archivo nuevo o uno regenerado (mismo nombre, otro SHA) cuenta; quitar
 * archivos, renombrar o copiar con otro nombre bytes que ya tenía, no (los destinos ya los recibieron). Se evalúa al escribir y solo vale antes de que el lote toque card_archivos.
 */
const agrega = (n: number) =>
  `EXISTS (SELECT 1 FROM json_each(?${n}) AS j WHERE NOT EXISTS (
     SELECT 1 FROM card_archivos AS a WHERE a.card_id = ?1 AND a.sha256 = json_extract(j.value, '$.sha256')))`;

const conjuntoSha = (shas: string[]) => [...new Set(shas)].sort().join(",");

/**
 * Todas las escrituras de un POST /ingest, para un solo DB.batch: de 4 a 10 sentencias. Lo que la
 * app puede cambiar entre las lecturas y el lote (pie editado, ✓, filas que siguen) se decide en
 * SQL al escribir, nunca con valores leídos antes.
 */
export function escrituras(db: D1Database, e: Entrada, tipos: Tipo[], previa: Previa | null, ahora: string): D1PreparedStatement[] {
  // El tipo no cambia al actualizar; uno desconocido se guarda como "otros".
  const tipo = tipos.find((t) => t.id === (previa?.tipo ?? e.tipo)) ?? tipos.find((t) => t.id === "otros");
  if (!tipo) throw new Error("la config no tiene el tipo 'otros'");

  // null = los destinos no cambian (al actualizar, si el payload no los trae).
  let destinos = e.destinos ?? (previa ? null : tipo.destinos);
  if (destinos?.length === 0 && !tipo.solo_lectura) destinos = [SIN_DESTINOS];
  // Un reporte privado (Mis bonos y fondo NL) nunca lleva destinos, aunque el meta traiga alguno.
  if (esPrivado(tipo.id)) destinos = previa ? null : [];

  // Cada archivo lleva un token nuevo; solo lo usan las filas que se insertan.
  const filas = JSON.stringify(e.archivos.map((a) => ({ ...a, token: tokenAleatorio() })));
  const miniaturaToken = e.miniatura === null ? null : tokenAleatorio();

  // Para la búsqueda. En la base, el pie se decide en SQL (abajo), con el pie_editado del momento.
  const pie = previa
    ? (previa.pie_editado === 0 && e.pie !== null ? e.pie : previa.pie)
    : (e.pie ?? renderizarPie(tipo.pie, e.variables));
  const textoExtra = e.texto_extra ?? previa?.texto_extra ?? null;
  const busqueda = textoBusqueda(
    { titulo: e.titulo, pie, texto_extra: textoExtra, kpi: e.kpi },
    destinos ?? previa?.destinos ?? [],
    e.archivos.map((a) => a.nombre),
    tipo.nombre,
  );

  const lote: D1PreparedStatement[] = [];
  if (previa) {
    const cambioSha = conjuntoSha(previa.shas) !== conjuntoSha(e.archivos.map((a) => a.sha256));
    lote.push(
      db
        .prepare(
          `UPDATE cards SET titulo = ?2, fecha = ?3, kpi = ?4, link = ?5, link_boton = ?15, texto_extra = COALESCE(?6, texto_extra),
             confirmacion = ?7,
             miniatura_token = CASE WHEN miniatura_sha IS ?8 AND miniatura_token IS NOT NULL THEN miniatura_token ELSE ?9 END,
             miniatura_sha = ?8,
             pie = CASE WHEN pie_editado = 0 THEN COALESCE(?10, pie) ELSE pie END,
             busqueda = ?11, actualizado = ?12,
             visto_en = CASE WHEN ?13 = 1 THEN NULL ELSE visto_en END,
             version_archivos = version_archivos + CASE WHEN ${agrega(14)} THEN 1 ELSE 0 END,
             cambio_tras_reenvio = CASE WHEN ${agrega(14)}
               AND EXISTS (SELECT 1 FROM card_destinos WHERE card_id = cards.id AND marcado_en IS NOT NULL)
               THEN ?12 ELSE cambio_tras_reenvio END,
             hecho_en = CASE WHEN ?13 = 1 THEN NULL ELSE hecho_en END,
             en_bandeja = CASE WHEN ?13 = 1 AND hecho_en IS NOT NULL THEN 1
               WHEN ${agrega(14)}
               AND EXISTS (SELECT 1 FROM card_destinos WHERE card_id = cards.id AND marcado_en IS NOT NULL)
               THEN 1 ELSE en_bandeja END
           WHERE id = ?1`,
        )
        .bind(e.id, e.titulo, e.fecha, e.kpi, e.link, e.texto_extra, e.confirmacion ? 1 : 0, e.miniatura, miniaturaToken,
          e.pie, busqueda, ahora, cambioSha ? 1 : 0, filas, e.link_boton),
      // Todavía con las filas de card_archivos de antes (el DELETE y el INSERT vienen después): "agrega"
      // da lo mismo que en el UPDATE de arriba. Las dos marcas se quitan solo si la tarjeta agrega.
      db
        .prepare(
          `UPDATE card_destinos SET marcado_en = NULL, marcado_por = NULL
           WHERE card_id = ?1 AND marcado_en IS NOT NULL AND ${agrega(2)}`,
        )
        .bind(e.id, filas),
      // Se borra solo lo que ya no viene igual (mismo nombre y mismo SHA); lo que sigue no se toca.
      db
        .prepare(
          `DELETE FROM card_archivos WHERE card_id = ?1 AND NOT EXISTS (
             SELECT 1 FROM json_each(?2) AS j
             WHERE json_extract(j.value, '$.nombre') = card_archivos.nombre
               AND json_extract(j.value, '$.sha256') = card_archivos.sha256)`,
        )
        .bind(e.id, filas),
    );
  } else {
    lote.push(
      db
        .prepare(
          `INSERT INTO cards (id, tipo, titulo, fecha, generado, pie, texto_extra, link, link_boton, kpi, confirmacion, estado,
             en_bandeja, visto_en, miniatura_sha, miniatura_token, importado, busqueda, creado, actualizado)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'por_reenviar', ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(e.id, tipo.id, e.titulo, e.fecha, e.generado, pie, textoExtra, e.link, e.link_boton, e.kpi, e.confirmacion ? 1 : 0,
          e.en_bandeja ? 1 : 0, e.reenviada ? ahora : null, e.miniatura, miniaturaToken, e.importado ? 1 : 0,
          busqueda, ahora, ahora),
    );
  }
  // Las filas que siguen conservan su SHA, su r2_key y su token_url; del payload solo toman orden, mime y bytes.
  lote.push(
    db
      .prepare(
        `INSERT INTO card_archivos (card_id, nombre, sha256, mime, bytes, r2_key, token_url, orden)
         SELECT ?1, json_extract(value, '$.nombre'), json_extract(value, '$.sha256'), json_extract(value, '$.mime'),
                json_extract(value, '$.bytes'), 'archivos/' || json_extract(value, '$.sha256'),
                json_extract(value, '$.token'), key
         FROM json_each(?2) WHERE true
         ON CONFLICT (card_id, nombre) DO UPDATE SET mime = excluded.mime, bytes = excluded.bytes, orden = excluded.orden`,
      )
      .bind(e.id, filas),
  );
  if (destinos) {
    // Se quitan los que ya no vienen y entran los nuevos. A los que siguen el lote solo les cambia
    // el orden (del payload): su ✓ nunca se reescribe, así sobrevive un PATCH que llegue en medio.
    if (previa) {
      lote.push(
        db
          .prepare("DELETE FROM card_destinos WHERE card_id = ?1 AND destino NOT IN (SELECT value FROM json_each(?2))")
          .bind(e.id, JSON.stringify(destinos)),
      );
    }
    // Las importadas ya se reenviaron antes: su marca lleva la fecha del propio envío (generado), no la de la importación.
    const marca = !previa && e.reenviada ? (e.importado ? e.generado : ahora) : null;
    lote.push(
      db
        .prepare(
          `INSERT INTO card_destinos (card_id, destino, orden, marcado_en, marcado_por)
           SELECT ?1, value, key, ?3, ?4 FROM json_each(?2) WHERE true
           ON CONFLICT (card_id, destino) DO UPDATE SET orden = excluded.orden`,
        )
        .bind(e.id, JSON.stringify(destinos), marca, marca ? "importacion" : null),
    );
  }
  // Acciones Plaud: vienen enteras en cada envío; sin el campo, las de antes se quedan.
  if (e.acciones) lote.push(db.prepare("UPDATE cards SET acciones = ?2 WHERE id = ?1").bind(e.id, JSON.stringify(e.acciones)));
  lote.push(recalcularEstado(db, e.id));
  // Llegó un reporte que solo sale con la sesión del portal: la tarjeta "Entrar al portal" pendiente queda hecha.
  if (!e.importado && CIERRAN_PORTAL.includes(tipo.id)) lote.push(...cerrarPortal(db, ahora));
  // Llegó la tarjeta del portal de un día nuevo: la de antes, si seguía pendiente, se cierra sola.
  if (!e.importado && !previa && tipo.id === TIPO_PORTAL) lote.push(...cerrarPortal(db, ahora, "portal", e.id));
  if (e.reemplaza.length > 0) {
    lote.push(
      db
        .prepare("DELETE FROM cards WHERE id IN (SELECT value FROM json_each(?1)) AND id <> ?2")
        .bind(JSON.stringify(e.reemplaza), e.id),
    );
  }
  return lote;
}

ingest.post("/ingest", async (c) => {
  let cuerpo: unknown;
  try {
    cuerpo = await c.req.json();
  } catch {
    return c.json({ error: "el cuerpo no es JSON", campo: "cuerpo" }, 400);
  }
  if (!esObjeto(cuerpo)) return c.json({ error: "el cuerpo debe ser un objeto", campo: "cuerpo" }, 400);
  const fallo = validar(cuerpo);
  if (fallo) return c.json(fallo, 400);
  const e = normalizar(cuerpo as EntradaIngest);
  const db = c.env.DB;

  // Pendientes de WhatsApp: solo filas, sin tarjeta, aviso ni llegada.
  if (e.tipo === "pendientes") return c.json({ ok: true, pendientes: await guardarDeWhatsapp(c.env, e.id, e.pie ?? "", Date.now()) });

  // Lecturas (3 llamadas a D1 en paralelo); no se llama a R2.
  const shas = [...new Set([...e.archivos.map((a) => a.sha256), ...(e.miniatura ? [e.miniatura] : [])])];
  const [faltan, config, previa] = await Promise.all([faltantes(db, shas), leerConfig(db), leerPrevia(db, e.id)]);
  if (faltan.length > 0) return c.json({ error: "faltan archivos por subir", faltan }, 409);

  // Escritura: una sola llamada.
  await db.batch(escrituras(db, e, config.tipos, previa, ahoraISO()));

  // Vanessa: un token por versión de archivos de las tarjetas que piden confirmación.
  // Si esto falla, la tarjeta ya está guardada: se registra y el aviso sale igual (el watcher no reintenta).
  await asegurarToken(db, e.id).catch((err) => console.error("token de confirmación", e.id, err));

  // Aviso: solo al crearse (si no viene ya reenviada ni importada) o cuando cambió tras reenviarse.
  const despues = await db
    .prepare("SELECT tipo, titulo, kpi, cambio_tras_reenvio, estado, pie FROM cards WHERE id = ?")
    .bind(e.id)
    .first<{ tipo: string; titulo: string; kpi: string | null; cambio_tras_reenvio: string | null; estado: string; pie: string }>();
  // Estado (Fase 4): cada envío que llega, nuevo o repetido, queda anotado con su hora. La importación no cuenta.
  // Si esto falla, la tarjeta ya está guardada: se registra y la ingesta responde igual.
  if (despues && !e.importado) {
    await db
      .prepare("INSERT INTO llegadas (card_id, tipo, en) VALUES (?, ?, ?)")
      .bind(e.id, despues.tipo, ahoraISO())
      .run()
      .catch((err) => console.error("llegada", e.id, err));
  }
  let motivo: Motivo | null = null;
  if (despues && !previa && !e.importado && !e.reenviada && e.en_bandeja) motivo = "nueva";
  if (despues && previa && despues.cambio_tras_reenvio && despues.cambio_tras_reenvio !== previa.cambio_tras_reenvio) motivo = "cambio";
  if (despues && motivo) {
    // Una falla del push nunca tumba la ingesta: el watcher no debe reintentar por eso.
    // Con `estado` y `pie`: un aviso sin `kpi` lleva en el push las primeras líneas de su pie (cuerpoAviso).
    const envio = avisar(c.env, config, { id: e.id, ...despues }, motivo).catch((err) => console.error("aviso", e.id, err));
    try {
      c.executionCtx.waitUntil(envio);
    } catch {
      await envio; // En pruebas no hay ExecutionContext.
    }
  }
  return previa ? c.json({ id: e.id, creada: false }, 200) : c.json({ id: e.id, creada: true }, 201);
});

