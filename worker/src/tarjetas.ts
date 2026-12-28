import { Hono, type MiddlewareHandler } from "hono";
import { linkDe, pieConDashboard } from "./dashboards";
import { exigirSesion } from "./auth";
import { textoBusqueda } from "./busqueda";
import { recalcularEstado } from "./estado";
import { resumenAviso } from "./pie";
import { esPrivado } from "./privado";
import { CABECERA, llaveVigente, SIN_LLAVE } from "./bonos-pin";
import type { AccionPlaud, Cambiada, DetalleCard, Destino, ResumenCard } from "./tipos";
import { aBase64Url, ahoraISO, deBase64Url, nfc, plegar } from "./util";
import { esObjeto } from "./validar-ingest";
import { renovarToken } from "./vanessa";

type Ambiente = { Bindings: Cloudflare.Env; Variables: { sesionHash: string } };

const MS_DIA = 86_400_000;
export const LINEA_CONFIRMACION = "Confírmame aquí: ";
const LINEA_CONFIRMACION_RE = /^Confírmame aquí: https?:\/\/\S+\/q\/[A-Za-z0-9_-]+[ \t]*$/gm;
const MAX_CAMBIADAS = 10;
const FECHA_UTC = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/;
const ID_CARD = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
const DIA = /^\d{4}-\d\d-\d\d$/;

type FilaResumen = {
  id: string;
  tipo: string;
  titulo: string;
  fecha: string;
  creado: string;
  generado: string;
  kpi: string | null;
  estado: ResumenCard["estado"];
  en_bandeja: number;
  visto_en: string | null;
  hecho_en: string | null;
  miniatura_token: string | null;
  version_archivos: number;
  cambio_tras_reenvio: string | null;
  destinos: string;
  nombres: string;
  pie_aviso: string | null;
  explicacion_breve: string | null;
  link: string | null;
  link_boton: string | null;
};

type FilaDetalle = FilaResumen & {
  acciones: string | null;
  acciones_hechas: string | null;
  pie: string;
  pie_editado: number;
  texto_extra: string | null;
  confirmacion: number;
  actualizado: string;
  confirmado_en: string | null;
  confirmacion_resultado: "ok" | "corregir" | null;
  confirmacion_comentario: string | null;
  token_confirmacion: string | null;
  explicacion: string | null;
  vigia: string | null;
};

type Error400 = { error: string; campo: string };

const SUBCONSULTAS = `
  (SELECT json_group_array(json_object('destino', d.destino, 'marcado_en', d.marcado_en, 'marcado_por', d.marcado_por) ORDER BY d.orden)
     FROM card_destinos d WHERE d.card_id = c.id) AS destinos,
  (SELECT json_group_array(a.nombre ORDER BY a.orden)
     FROM card_archivos a WHERE a.card_id = c.id) AS nombres,
  CASE WHEN c.estado = 'aviso' AND c.kpi IS NULL THEN c.pie END AS pie_aviso,
  (SELECT json_extract(e.lineas, '$[0]') FROM card_explicacion e
    WHERE e.card_id = c.id AND e.version = c.version_archivos AND e.lineas IS NOT NULL AND e.opinion IS NULL) AS explicacion_breve`;

/** Extensión en mayúsculas; sin extensión cuenta como `OTROS`. */
function extension(nombre: string): string {
  const i = nombre.lastIndexOf(".");
  return i > 0 && i < nombre.length - 1 ? nombre.slice(i + 1).toUpperCase() : "OTROS";
}

/** El dashboard de una tarjeta (para el botón de arriba del reporte): solo un link http(s) que no sea otra cosa ("Ver grabación"). */
function dashboardDe(tipo: string, link: string | null, linkBoton: string | null): string | null {
  if (linkBoton) return null;
  const l = linkDe(tipo, link).link;
  return l && /^https?:\/\//i.test(l) ? l : null;
}

/** Una tarjeta privada sin la contraseña de Mis bonos: el título y su estado, sin cifras ni vista previa. */
function cerrada(r: ResumenCard): ResumenCard {
  return { ...r, kpi: null, resumen: null, miniatura: null, explicacion_breve: null, dashboard: null, cerrada: true };
}

function resumen(f: FilaResumen, origen: string, ahora: number): ResumenCard {
  const nombres = JSON.parse(f.nombres) as string[];
  const por_tipo: Record<string, number> = {};
  for (const n of nombres) {
    const e = extension(n);
    por_tipo[e] = (por_tipo[e] ?? 0) + 1;
  }
  return {
    id: f.id,
    tipo: f.tipo,
    titulo: f.titulo,
    fecha: f.fecha,
    creado: f.creado,
    kpi: f.kpi,
    resumen: resumenAviso(f.pie_aviso),
    estado: f.estado,
    en_bandeja: f.en_bandeja === 1,
    nuevo: f.visto_en === null,
    hecho_en: f.hecho_en ?? null,
    // Desde que se generó, no desde que llegó al Worker: lo importado se pone rojo según su edad real.
    // Si cambió después de reenviarse, cuenta desde ese cambio: no sale roja de golpe.
    roja: f.estado === "por_reenviar" && Date.parse(f.cambio_tras_reenvio ?? f.generado) < ahora - MS_DIA,
    version_archivos: f.version_archivos,
    cambio_tras_reenvio: f.cambio_tras_reenvio,
    destinos: JSON.parse(f.destinos) as Destino[],
    miniatura: f.miniatura_token ? `${origen}/f/${f.miniatura_token}` : null,
    archivos: { total: nombres.length, por_tipo },
    explicacion_breve: f.explicacion_breve ?? null,
    dashboard: dashboardDe(f.tipo, f.link, f.link_boton),
  };
}

/** Detalle de una tarjeta: una sola llamada a D1 (batch de tarjeta y archivos). */
export async function leerDetalle(db: D1Database, id: string, origen: string): Promise<DetalleCard | null> {
  const [tarjeta, archivos] = await db.batch([
    db
      .prepare(
        `SELECT c.id, c.tipo, c.titulo, c.fecha, c.creado, c.kpi, c.estado, c.en_bandeja, c.visto_en, c.hecho_en,
                c.miniatura_token, c.pie, c.pie_editado, c.texto_extra, c.link, c.link_boton, c.confirmacion, c.acciones, c.acciones_hechas,
                c.generado, c.actualizado, c.version_archivos, c.cambio_tras_reenvio,
                c.confirmado_en, c.confirmacion_resultado, c.confirmacion_comentario,
                (SELECT token FROM confirmaciones k WHERE k.card_id = c.id AND k.version_archivos = c.version_archivos)
                  AS token_confirmacion,
                (SELECT json_object('lineas', json(e.lineas), 'generado', e.generado, 'opinion', e.opinion)
                   FROM card_explicacion e WHERE e.card_id = c.id AND e.version = c.version_archivos AND e.lineas IS NOT NULL)
                  AS explicacion,
                (SELECT json_object('respuesta', v.respuesta, 'aplicado', v.aplicado IS NOT NULL)
                   FROM vigia_preguntas v WHERE v.card_id = c.id) AS vigia, ${SUBCONSULTAS}
           FROM cards c WHERE c.id = ?`,
      )
      .bind(id),
    db
      .prepare("SELECT nombre, mime, bytes, token_url FROM card_archivos WHERE card_id = ? ORDER BY orden")
      .bind(id),
  ]);
  const f = (tarjeta.results as FilaDetalle[])[0];
  if (!f) return null;
  const lista = (archivos.results as { nombre: string; mime: string; bytes: number; token_url: string }[]).map((a) => ({
    nombre: a.nombre,
    mime: a.mime,
    bytes: a.bytes,
    url: `${origen}/f/${a.token_url}`,
  }));
  const dashboard = linkDe(f.tipo, f.link);
  const editado = f.pie_editado === 1;
  const linkConfirmacion = f.confirmacion === 1 && f.token_confirmacion ? `${origen}/q/${f.token_confirmacion}` : null;
  // Con `link_boton` el link no es un dashboard (p. ej. una grabación): el pie ya lo trae a su modo.
  let pie = !editado && dashboard.enPie && !f.link_boton ? pieConDashboard(f.pie, dashboard.link) : f.pie;
  if (!editado && linkConfirmacion) pie = `${pie.trimEnd()}\n\n${LINEA_CONFIRMACION}${linkConfirmacion}`.trimStart();
  // Un pie editado conserva su texto, pero el link de Vanessa siempre es el de la versión actual:
  // tras una corrección, el viejo ya no sirve.
  if (editado && linkConfirmacion) pie = pie.replace(LINEA_CONFIRMACION_RE, `${LINEA_CONFIRMACION}${linkConfirmacion}`);
  return {
    ...resumen(f, origen, Date.now()),
    pie,
    pie_editado: editado,
    texto_extra: f.texto_extra,
    link: dashboard.link,
    link_boton: dashboard.link ? f.link_boton : null,
    acciones: f.acciones ? conHechas(JSON.parse(f.acciones) as AccionPlaud[], f.acciones_hechas) : null,
    confirmacion: f.confirmacion === 1,
    generado: f.generado,
    actualizado: f.actualizado,
    visto_en: f.visto_en,
    lista_archivos: lista,
    link_confirmacion: linkConfirmacion,
    confirmacion_estado:
      f.confirmado_en && f.confirmacion_resultado
        ? { resultado: f.confirmacion_resultado, en: f.confirmado_en, comentario: f.confirmacion_comentario }
        : null,
    explicacion: f.explicacion ? (JSON.parse(f.explicacion) as DetalleCard["explicacion"]) : null,
    vigia: f.vigia ? vigiaDe(f.vigia) : null,
  };
}

function vigiaDe(texto: string): DetalleCard["vigia"] {
  const v = JSON.parse(texto) as { respuesta: "si" | "no" | null; aplicado: number | boolean };
  return { respuesta: v.respuesta ?? null, aplicado: Boolean(v.aplicado) };
}

function diaValido(s: string): boolean {
  if (!DIA.test(s)) return false;
  const ms = Date.parse(`${s}T00:00:00Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === s;
}

function decodificarCursor(s: string): { fecha: string; id: string } | null {
  if (!/^[A-Za-z0-9_-]+$/.test(s)) return null;
  let texto: string;
  try {
    texto = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(deBase64Url(s));
  } catch {
    return null;
  }
  const i = texto.indexOf("|");
  if (i < 0) return null;
  const fecha = texto.slice(0, i);
  const id = texto.slice(i + 1);
  return FECHA_UTC.test(fecha) && ID_CARD.test(id) ? { fecha, id } : null;
}

const escaparLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

const ID_TIPO = /^[a-z0-9_]{1,40}$/;
const MAX_TIPOS_FILTRO = 20;

export const tarjetas = new Hono<Ambiente>();
tarjetas.use("/cards", exigirSesion);
tarjetas.use("/cards/*", exigirSesion);
tarjetas.use("/bandeja/*", exigirSesion);

// El detalle de una tarjeta privada (y todo lo que lo devuelve) pide la contraseña de Mis bonos (21-dic-2026).
const cerrarPrivada: MiddlewareHandler<Ambiente> = async (c, next) => {
  const f = await c.env.DB.prepare("SELECT tipo FROM cards WHERE id = ?").bind(c.req.param("id")).first<{ tipo: string }>();
  if (f && esPrivado(f.tipo) && !(await llaveVigente(c.env.DB, c.req.header(CABECERA)))) return c.json(SIN_LLAVE, 423);
  await next();
};
tarjetas.use("/cards/:id", cerrarPrivada);
tarjetas.use("/cards/:id/*", cerrarPrivada);

type FilaConteo = { tipo: string; n: number; nuevos: number; por_reenviar: number };
type FilaUltima = { tipo: string; id: string; titulo: string; fecha: string };

// Los botones de la bandeja (un grupo por reporte): cuántas tarjetas hay en la bandeja por tipo, cuántas sin ver,
// cuántas por reenviar y la más reciente. La app junta los tipos por su `grupo` de la config.
tarjetas.get("/bandeja/resumen", async (c) => {
  const db = c.env.DB;
  const [conteos, ultimas] = await db.batch([
    db.prepare(
      `SELECT tipo, count(*) AS n, sum(visto_en IS NULL) AS nuevos, sum(estado = 'por_reenviar') AS por_reenviar
         FROM cards WHERE en_bandeja = 1 GROUP BY tipo`,
    ),
    db.prepare(
      `SELECT tipo, id, titulo, fecha FROM (
         SELECT tipo, id, titulo, fecha, row_number() OVER (PARTITION BY tipo ORDER BY fecha DESC, id DESC) AS r
           FROM cards WHERE en_bandeja = 1)
        WHERE r = 1`,
    ),
  ]);
  const ultima = new Map((ultimas.results as FilaUltima[]).map((u) => [u.tipo, { id: u.id, titulo: u.titulo, fecha: u.fecha }]));
  return c.json({
    tipos: (conteos.results as FilaConteo[]).map((f) => ({
      tipo: f.tipo, n: f.n, nuevos: f.nuevos, por_reenviar: f.por_reenviar, ultima: ultima.get(f.tipo) ?? null,
    })),
  });
});

tarjetas.get("/cards", async (c) => {
  const p = c.req.query();
  const malo = (campo: string) => c.json<Error400>({ error: `${campo} inválido`, campo }, 400);

  const vista = p.vista ?? "bandeja";
  if (vista !== "bandeja" && vista !== "historial") return malo("vista");
  const filtro = p.filtro ?? "todo";
  if (!["todo", "por_reenviar", "reenviadas", "avisos"].includes(filtro)) return malo("filtro");

  let limite = 30;
  if (p.limite !== undefined) {
    if (!/^\d{1,3}$/.test(p.limite)) return malo("limite");
    limite = Number(p.limite);
    if (limite < 1 || limite > 100) return malo("limite");
  }
  const cursor = p.cursor === undefined ? null : decodificarCursor(p.cursor);
  if (p.cursor !== undefined && !cursor) return malo("cursor");
  if (p.desde !== undefined && !diaValido(p.desde)) return malo("desde");
  if (p.hasta !== undefined && !diaValido(p.hasta)) return malo("hasta");
  if (p.desde !== undefined && p.hasta !== undefined && p.desde > p.hasta) return malo("desde");

  const cond: string[] = [];
  const args: (string | number)[] = [];
  if (vista === "bandeja") cond.push("c.en_bandeja = 1");
  if (filtro === "por_reenviar") cond.push("c.estado = 'por_reenviar'");
  else if (filtro === "reenviadas") cond.push("c.estado = 'reenviada'");
  else if (filtro === "avisos") cond.push("c.estado = 'aviso'");
  if (p.q !== undefined && plegar(p.q).trim() !== "") {
    cond.push("c.busqueda LIKE ? ESCAPE '\\'");
    args.push(`%${escaparLike(plegar(p.q).trim())}%`);
  }
  if (p.tipo !== undefined) {
    // Uno o varios ids de tipo separados por coma (un botón de la bandeja junta varios tipos).
    const lista = p.tipo.split(",");
    if (lista.length > MAX_TIPOS_FILTRO || !lista.every((t) => ID_TIPO.test(t))) return malo("tipo");
    cond.push(`c.tipo IN (${lista.map(() => "?").join(", ")})`);
    args.push(...lista);
  }
  // Días de CDMX (UTC−6 fijo): [desde 06:00Z, día siguiente a hasta 06:00Z).
  if (p.desde !== undefined) {
    cond.push("c.fecha >= ?");
    args.push(`${p.desde}T06:00:00.000Z`);
  }
  if (p.hasta !== undefined) {
    const sig = new Date(Date.parse(`${p.hasta}T06:00:00.000Z`) + MS_DIA).toISOString();
    cond.push("c.fecha < ?");
    args.push(sig);
  }
  if (cursor) {
    cond.push("(c.fecha < ? OR (c.fecha = ? AND c.id < ?))");
    args.push(cursor.fecha, cursor.fecha, cursor.id);
  }

  const db = c.env.DB;
  const donde = cond.length ? `WHERE ${cond.join(" AND ")}` : "";
  // Una sola llamada a D1: la página, el contador y (solo en la primera página) las cambiadas viajan en el mismo batch.
  const [pagina, contador, cambiadas] = await db.batch([
    db
      .prepare(
        `SELECT c.id, c.tipo, c.titulo, c.fecha, c.creado, c.generado, c.kpi, c.estado, c.en_bandeja, c.visto_en, c.hecho_en,
                c.miniatura_token, c.version_archivos, c.cambio_tras_reenvio, c.link, c.link_boton, ${SUBCONSULTAS}
           FROM cards c ${donde} ORDER BY c.fecha DESC, c.id DESC LIMIT ?`,
      )
      .bind(...args, limite + 1),
    db.prepare("SELECT count(*) AS n FROM cards WHERE estado = 'por_reenviar' AND en_bandeja = 1"),
    // Cualquier fecha, en cualquier vista: es lo que la bandeja usa para avisar.
    db
      .prepare(
        `SELECT id, titulo, cambio_tras_reenvio FROM cards WHERE estado = 'por_reenviar' AND cambio_tras_reenvio IS NOT NULL
          ORDER BY cambio_tras_reenvio DESC, id DESC LIMIT ?`,
      )
      .bind(cursor ? 0 : MAX_CAMBIADAS),
  ]);

  const filas = pagina.results as FilaResumen[];
  const hayMas = filas.length > limite;
  const visibles = hayMas ? filas.slice(0, limite) : filas;
  const origen = new URL(c.req.url).origin;
  const ahora = Date.now();
  const ultima = visibles[visibles.length - 1];
  // La contraseña de Mis bonos solo se revisa si en esta página hay una tarjeta privada.
  const abierto = visibles.some((f) => esPrivado(f.tipo)) && (await llaveVigente(db, c.req.header(CABECERA)));
  return c.json({
    cards: visibles.map((f) => (esPrivado(f.tipo) && !abierto ? cerrada(resumen(f, origen, ahora)) : resumen(f, origen, ahora))),
    siguiente: hayMas && ultima ? aBase64Url(new TextEncoder().encode(`${ultima.fecha}|${ultima.id}`)) : null,
    por_reenviar: (contador.results[0] as { n: number }).n,
    cambiadas: cambiadas.results as Cambiada[],
  });
});

tarjetas.get("/cards/:id", async (c) => {
  const d = await leerDetalle(c.env.DB, c.req.param("id"), new URL(c.req.url).origin);
  return d ? c.json(d) : c.json({ error: "no encontrada" }, 404);
});

// "No es correcto" (o deshacerlo) en la explicación de Claude: { opinion: "no" | null }. Devuelve el detalle.
tarjetas.patch("/cards/:id/explicacion", async (c) => {
  const id = c.req.param("id");
  const cuerpo = await c.req.json().catch(() => null);
  if (!esObjeto(cuerpo) || (cuerpo.opinion !== "no" && cuerpo.opinion !== null)) return c.json({ error: "opinion inválida", campo: "opinion" }, 400);
  const r = await c.env.DB.prepare(
    `UPDATE card_explicacion SET opinion = ?2, opinion_en = CASE WHEN ?2 IS NULL THEN NULL ELSE ?3 END
      WHERE card_id = ?1 AND lineas IS NOT NULL AND version = (SELECT version_archivos FROM cards WHERE id = ?1)`,
  )
    .bind(id, cuerpo.opinion, new Date().toISOString())
    .run();
  if (!r.meta.changes) return c.json({ error: "sin explicación" }, 404);
  const d = await leerDetalle(c.env.DB, id, new URL(c.req.url).origin);
  return d ? c.json(d) : c.json({ error: "no encontrada" }, 404);
});

// "Nuevo link para Vanessa": invalida el anterior y devuelve el detalle con el pie ya cambiado.
tarjetas.post("/cards/:id/vanessa", async (c) => {
  const id = c.req.param("id");
  const r = await renovarToken(c.env.DB, id);
  if (r === "no_existe") return c.json({ error: "no encontrada" }, 404);
  if (r === "sin_confirmacion") return c.json({ error: "esta tarjeta no pide confirmación" }, 400);
  const d = await leerDetalle(c.env.DB, id, new URL(c.req.url).origin);
  return d ? c.json(d) : c.json({ error: "no encontrada" }, 404);
});

const MAX_PIE = 4000;

function leerHechas(v: string | null): string[] {
  if (!v) return [];
  try {
    const l = JSON.parse(v) as unknown;
    return Array.isArray(l) ? l.filter((t): t is string => typeof t === "string") : [];
  } catch {
    return [];
  }
}

/** Las acciones con `hecho: true` las que se palomearon (por su texto). */
function conHechas(acciones: AccionPlaud[], hechas: string | null): (AccionPlaud & { hecho: boolean })[] {
  const h = new Set(leerHechas(hechas));
  return acciones.map((a) => ({ ...a, hecho: h.has(a.texto) }));
}

/** `aMano`: la marca ✓ se puso con "Marcar como enviado", sin compartir nada desde la app. */
type Cambios = {
  pie?: string;
  visto?: true;
  destino?: { nombre: string; marcado: boolean; aMano: boolean };
  version?: number;
  /** Solo avisos: hecho sale de la bandeja; false lo regresa. */
  hecho?: boolean;
  /** "Marcar todo como reenviado": todos los destinos pendientes, a mano. */
  todos?: true;
  /** Una acción Plaud palomeada (por su texto). */
  accion?: { texto: string; hecho: boolean };
};

/** Revisa el cuerpo de PATCH; devuelve los cambios o el primer campo que no cuadra. */
function validarPatch(v: unknown): Cambios | Error400 {
  const mal = (campo: string): Error400 => ({ error: `${campo} inválido`, campo });
  if (!esObjeto(v)) return { error: "el cuerpo debe ser un objeto", campo: "cuerpo" };
  const cambios: Cambios = {};
  if (v.pie !== undefined) {
    if (typeof v.pie !== "string" || nfc(v.pie).length > MAX_PIE) return mal("pie");
    cambios.pie = nfc(v.pie);
  }
  if (v.visto !== undefined) {
    if (v.visto !== true) return mal("visto");
    cambios.visto = true;
  }
  if (v.destino !== undefined) {
    if (!esObjeto(v.destino)) return mal("destino");
    if (typeof v.destino.nombre !== "string") return mal("destino.nombre");
    if (typeof v.destino.marcado !== "boolean") return mal("destino.marcado");
    // `a_mano` solo acompaña a una marca: quitarla no lleva cómo se puso.
    const aMano = v.destino.a_mano;
    if (aMano !== undefined && (typeof aMano !== "boolean" || !v.destino.marcado)) return mal("destino.a_mano");
    cambios.destino = { nombre: nfc(v.destino.nombre), marcado: v.destino.marcado, aMano: aMano === true };
  }
  if (v.version_archivos !== undefined) {
    // Solo acompaña a una marca ✓: al quitarla, o sin destino, nunca se pide versión.
    const v1 = v.version_archivos;
    if (typeof v1 !== "number" || !Number.isInteger(v1) || v1 < 1 || !cambios.destino?.marcado) return mal("version_archivos");
    cambios.version = v1;
  }
  if (v.hecho !== undefined) {
    if (typeof v.hecho !== "boolean") return mal("hecho");
    cambios.hecho = v.hecho;
  }
  if (v.todos !== undefined) {
    if (v.todos !== true) return mal("todos");
    cambios.todos = true;
  }
  if (v.accion !== undefined) {
    if (!esObjeto(v.accion) || typeof v.accion.texto !== "string" || !v.accion.texto.trim() || v.accion.texto.length > 200) return mal("accion.texto");
    if (typeof v.accion.hecho !== "boolean") return mal("accion.hecho");
    cambios.accion = { texto: nfc(v.accion.texto), hecho: v.accion.hecho };
  }
  if (cambios.pie === undefined && !cambios.visto && !cambios.destino && cambios.hecho === undefined && !cambios.todos && !cambios.accion) {
    return { error: "el cuerpo no trae pie, visto, destino, hecho, todos ni accion", campo: "cuerpo" };
  }
  return cambios;
}

type Previa = { tipo: string; titulo: string; pie: string; texto_extra: string | null; kpi: string | null; estado: string; acciones: string | null; acciones_hechas: string | null };

// Tres llamadas a D1: lecturas (batch), escrituras (batch) y el detalle (batch); con un 409, una más.
tarjetas.patch("/cards/:id", async (c) => {
  const id = c.req.param("id");
  let cuerpo: unknown;
  try {
    cuerpo = await c.req.json();
  } catch {
    return c.json<Error400>({ error: "el cuerpo no es JSON", campo: "cuerpo" }, 400);
  }
  const cambios = validarPatch(cuerpo);
  if ("error" in cambios) return c.json(cambios, 400);

  const db = c.env.DB;
  const [tarjeta, destinos, archivos, nombreTipo] = await db.batch([
    db.prepare("SELECT tipo, titulo, pie, texto_extra, kpi, estado, acciones, acciones_hechas FROM cards WHERE id = ?").bind(id),
    db.prepare("SELECT destino FROM card_destinos WHERE card_id = ? ORDER BY orden").bind(id),
    db.prepare("SELECT nombre FROM card_archivos WHERE card_id = ? ORDER BY orden").bind(id),
    db
      .prepare(
        `SELECT json_extract(t.value, '$.nombre') AS nombre FROM config, json_each(config.valor) AS t
          WHERE config.clave = 'tipos' AND json_extract(t.value, '$.id') = (SELECT tipo FROM cards WHERE id = ?)`,
      )
      .bind(id),
  ]);
  const previa = (tarjeta.results as Previa[])[0];
  if (!previa) return c.json({ error: "no encontrada" }, 404);
  const nombresDestino = (destinos.results as { destino: string }[]).map((d) => d.destino);
  if (cambios.destino && !nombresDestino.includes(cambios.destino.nombre)) {
    return c.json<Error400>({ error: "destino inválido: la tarjeta no lo tiene", campo: "destino.nombre" }, 400);
  }
  if (cambios.hecho !== undefined && previa.estado !== "aviso") {
    return c.json<Error400>({ error: "hecho: solo los avisos se marcan como hechos", campo: "hecho" }, 400);
  }
  if (cambios.todos && !nombresDestino.length) {
    return c.json<Error400>({ error: "todos: la tarjeta no tiene destinos", campo: "todos" }, 400);
  }
  let hechas: string[] | null = null;
  if (cambios.accion) {
    const textos = previa.acciones ? (JSON.parse(previa.acciones) as AccionPlaud[]).map((a) => a.texto) : [];
    if (!textos.includes(cambios.accion.texto)) return c.json<Error400>({ error: "accion: la tarjeta no la tiene", campo: "accion.texto" }, 400);
    const antes = leerHechas(previa.acciones_hechas).filter((t) => textos.includes(t) && t !== cambios.accion!.texto);
    hechas = cambios.accion.hecho ? [...antes, cambios.accion.texto] : antes;
  }

  const ahora = ahoraISO();
  const lote: D1PreparedStatement[] = [];
  // Con versión, cada escritura se hace solo si la tarjeta sigue en esa versión (`con`, ?1 = id). El batch de
  // D1 es una transacción: ningún ingest se cuela entre la guarda y las demás sentencias, así que la guarda
  // con changes = 0 es un 409 y el resto no escribió nada. Un ingest que subió la versión antes del lote gana.
  const v = cambios.version;
  const con = (sql: string, ...args: (string | number | null)[]) =>
    v === undefined
      ? db.prepare(sql).bind(...args)
      : db.prepare(`${sql} AND (SELECT version_archivos FROM cards WHERE id = ?1) = ?${args.length + 1}`).bind(...args, v);
  if (v !== undefined) {
    lote.push(db.prepare("UPDATE cards SET version_archivos = version_archivos WHERE id = ?1 AND version_archivos = ?2").bind(id, v));
  }
  if (cambios.pie !== undefined) {
    const busqueda = textoBusqueda(
      { titulo: previa.titulo, pie: cambios.pie, texto_extra: previa.texto_extra, kpi: previa.kpi },
      nombresDestino,
      (archivos.results as { nombre: string }[]).map((a) => a.nombre),
      (nombreTipo.results[0] as { nombre: string } | undefined)?.nombre ?? previa.tipo,
    );
    lote.push(con("UPDATE cards SET pie = ?2, pie_editado = 1, busqueda = ?3, actualizado = ?4 WHERE id = ?1", id, cambios.pie, busqueda, ahora));
  }
  if (cambios.visto) {
    lote.push(con("UPDATE cards SET visto_en = COALESCE(visto_en, ?2) WHERE id = ?1", id, ahora));
  }
  if (cambios.destino) {
    lote.push(
      con(
        "UPDATE card_destinos SET marcado_en = ?3, marcado_por = ?4 WHERE card_id = ?1 AND destino = ?2",
        id, cambios.destino.nombre, cambios.destino.marcado ? ahora : null, cambios.destino.aMano ? "mano" : "app",
      ),
    );
  }
  if (cambios.todos) {
    lote.push(con("UPDATE card_destinos SET marcado_en = ?2, marcado_por = 'mano' WHERE card_id = ?1 AND marcado_en IS NULL", id, ahora));
  }
  if (cambios.hecho !== undefined) {
    lote.push(
      con(
        "UPDATE cards SET hecho_en = ?2, en_bandeja = ?3, visto_en = COALESCE(visto_en, ?4) WHERE id = ?1",
        id, cambios.hecho ? ahora : null, cambios.hecho ? 0 : 1, ahora,
      ),
    );
  }
  if (hechas) {
    lote.push(con("UPDATE cards SET acciones_hechas = ?2 WHERE id = ?1", id, hechas.length ? JSON.stringify(hechas) : null));
  }
  lote.push(recalcularEstado(db, id));
  const resultados = await db.batch(lote);
  if (v !== undefined && resultados[0].meta.changes === 0) {
    const actual = await db.prepare("SELECT version_archivos AS v FROM cards WHERE id = ?").bind(id).first<{ v: number }>();
    // Si la tarjeta desapareció entre tanto (un reemplaza), ya no hay nada que versionar.
    if (!actual) return c.json({ error: "no encontrada" }, 404);
    return c.json({ error: "la tarjeta cambió después de compartir", campo: "version_archivos", version_archivos: actual.v }, 409);
  }

  const d = await leerDetalle(db, id, new URL(c.req.url).origin);
  return d ? c.json(d) : c.json({ error: "no encontrada" }, 404);
});
