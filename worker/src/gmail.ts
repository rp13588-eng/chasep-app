// Cliente de Google para el Correo (12-dic-2026): conexión OAuth, permiso cifrado y lectura de Gmail.
// Permiso único `gmail.modify` (leer, etiquetas, archivar, papelera y enviar; no borra para siempre).
// Con CORREO_SIMULADO = "1" (solo local y pruebas) las llamadas van a `fetchSimulado`, que imita a Google.
import { cifrar, descifrar } from "./correo-cifrado";
import { fetchSimulado } from "./gmail-simulado";
import { adjuntosDe, cuerpoDe, decodificar, paginaCorreo, tieneImagenesRemotas, type ParteGmail } from "./gmail-mime";
import { asuntoRespuesta, destinatarios, mimeRespuesta, type Destinatarios } from "./gmail-respuesta";
import { aBase64Url, ahoraISO, deBase64Url, sha256Hex, tokenAleatorio } from "./util";

export const PERMISO = "https://www.googleapis.com/auth/gmail.modify";
/** Agenda del resumen de las 6:00 (13-dic-2026): solo leer el calendario. Si Alejandro no lo da, Gmail sigue igual. */
export const PERMISO_AGENDA = "https://www.googleapis.com/auth/calendar.readonly";
/** CHASEP Oficina (15-dic-2026): leer el archivo de distribuidores de Drive. Solo lectura de hojas; sin él, Oficina sigue a mano. */
export const PERMISO_HOJAS = "https://www.googleapis.com/auth/spreadsheets.readonly";
const AUTORIZAR = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN = "https://oauth2.googleapis.com/token";
const REVOCAR = "https://oauth2.googleapis.com/revoke";
const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";
const MIN_STATE = 10;
const PARA_REFRESH = "correo-refresh";
const PARA_ACCESO = "correo-acceso";

export type Seccion = "trabajo" | "pendientes" | "publicidad" | "avisos";
export const SECCIONES: readonly Seccion[] = ["trabajo", "pendientes", "publicidad", "avisos"];

export type ListaTrabajo = { dominios: string[]; remitentes: { nombre: string; correo: string }[] };

export type Mensaje = {
  id: string;
  hilo: string;
  de: { nombre: string; correo: string };
  asunto: string;
  fecha: string;
  extracto: string;
  no_leido: boolean;
  estrella: boolean;
  /** Notificaciones de Gmail (CATEGORY_UPDATES); en iCloud siempre false. Un aviso nunca es pendiente. */
  aviso: boolean;
};

/** Gmail no respondió como se esperaba (red, 5xx, cuota). */
export class ErrorGmail extends Error {}
/** No hay cuenta conectada, o Google ya no acepta el permiso guardado (se quitó la cuenta). */
export class SinGmail extends Error {}

const simulado = (env: Cloudflare.Env) => env.CORREO_SIMULADO === "1";
const pedirGoogle = (env: Cloudflare.Env, url: string, init?: RequestInit) =>
  simulado(env) ? fetchSimulado(url, init) : fetch(url, init);

/** Google listo para conectar: cliente OAuth y llave de cifrado (o el modo simulado). */
export function configurado(env: Cloudflare.Env): boolean {
  return simulado(env) || Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.CORREO_CLAVE);
}

/** En modo simulado, una llave fija de pruebas; en producción, el secreto. */
function clave(env: Cloudflare.Env): string {
  if (env.CORREO_CLAVE) return env.CORREO_CLAVE;
  if (simulado(env)) return btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
  throw new Error("Falta CORREO_CLAVE");
}

const clienteId = (env: Cloudflare.Env) => env.GOOGLE_CLIENT_ID ?? "cliente-simulado";
const clienteSecreto = (env: Cloudflare.Env) => env.GOOGLE_CLIENT_SECRET ?? "secreto-simulado";

/** Arma el link a la pantalla de permiso de Google y guarda su state (un solo uso, 10 min) con su PKCE. */
export async function urlConectar(env: Cloudflare.Env, redireccion: string): Promise<string> {
  const state = tokenAleatorio();
  const verificador = tokenAleatorio(48);
  const reto = aBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verificador))));
  const ahora = Date.now();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM correo_oauth WHERE expira <= ?").bind(new Date(ahora).toISOString()),
    env.DB.prepare("INSERT INTO correo_oauth (state_hash, verificador, expira) VALUES (?, ?, ?)")
      .bind(await sha256Hex(state), verificador, new Date(ahora + MIN_STATE * 60_000).toISOString()),
  ]);
  const p = new URLSearchParams({
    client_id: clienteId(env),
    redirect_uri: redireccion,
    response_type: "code",
    scope: `${PERMISO} ${PERMISO_AGENDA} ${PERMISO_HOJAS}`,
    include_granted_scopes: "true",
    access_type: "offline",
    prompt: "consent",
    state,
    code_challenge: reto,
    code_challenge_method: "S256",
  });
  return `${AUTORIZAR}?${p}`;
}

/** Saca (y borra) el state; null si no existe o ya venció. */
export async function tomarState(env: Cloudflare.Env, state: string): Promise<string | null> {
  const hash = await sha256Hex(state);
  const fila = await env.DB
    .prepare("DELETE FROM correo_oauth WHERE state_hash = ? RETURNING verificador, expira")
    .bind(hash)
    .first<{ verificador: string; expira: string }>();
  if (!fila || fila.expira <= ahoraISO()) return null;
  return fila.verificador;
}

type RespuestaToken = { access_token?: string; expires_in?: number; refresh_token?: string; scope?: string; error?: string };

async function pedirToken(env: Cloudflare.Env, campos: Record<string, string>): Promise<{ estado: number; datos: RespuestaToken }> {
  let r: Response;
  try {
    r = await pedirGoogle(env, TOKEN, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: clienteId(env), client_secret: clienteSecreto(env), ...campos }),
    });
  } catch {
    throw new ErrorGmail("Google no respondió");
  }
  const datos = (await r.json().catch(() => ({}))) as RespuestaToken;
  return { estado: r.status, datos };
}

/** Cambia el código de Google por el permiso, lee a qué cuenta pertenece y lo guarda cifrado. Devuelve el correo. */
export async function completarConexion(env: Cloudflare.Env, codigo: string, verificador: string, redireccion: string): Promise<string> {
  const { estado, datos } = await pedirToken(env, {
    code: codigo,
    code_verifier: verificador,
    redirect_uri: redireccion,
    grant_type: "authorization_code",
  });
  if (estado !== 200 || !datos.access_token) throw new ErrorGmail(`token ${estado} ${datos.error ?? ""}`.trim());
  if (!datos.refresh_token) throw new ErrorGmail("Google no dio permiso duradero");
  if (!(datos.scope ?? "").split(" ").includes(PERMISO)) throw new ErrorGmail("Falta el permiso de Gmail");
  const perfil = await gmailGet<{ emailAddress?: string }>(env, datos.access_token, "/profile");
  const correo = perfil.emailAddress ?? "";
  if (!correo) throw new ErrorGmail("Gmail no dijo la cuenta");
  const k = clave(env);
  const ahora = Date.now();
  await env.DB
    .prepare(
      `INSERT INTO correo_cuenta (id, correo, refresh_cifrado, acceso_cifrado, acceso_expira, conectado, permisos) VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6)
       ON CONFLICT (id) DO UPDATE SET correo = ?1, refresh_cifrado = ?2, acceso_cifrado = ?3, acceso_expira = ?4, conectado = ?5, permisos = ?6`,
    )
    .bind(
      correo,
      await cifrar(k, PARA_REFRESH, datos.refresh_token),
      await cifrar(k, PARA_ACCESO, datos.access_token),
      new Date(ahora + (datos.expires_in ?? 3600) * 1000).toISOString(),
      new Date(ahora).toISOString(),
      datos.scope ?? "",
    )
    .run();
  return correo;
}

export async function cuenta(env: Cloudflare.Env): Promise<{ correo: string; conectado: string; permisos: string | null } | null> {
  return env.DB.prepare("SELECT correo, conectado, permisos FROM correo_cuenta WHERE id = 1").first<{ correo: string; conectado: string; permisos: string | null }>();
}

/** ¿La conexión trae el permiso de la agenda? Las de antes del 13-dic-2026 no (permisos NULL). */
export const tieneAgenda = (cta: { permisos: string | null } | null) => Boolean(cta?.permisos?.split(" ").includes(PERMISO_AGENDA));
/** ¿La conexión trae el permiso de leer hojas (padrón de Oficina)? Las de antes del 15-dic-2026 no. */
export const tieneHojas = (cta: { permisos: string | null } | null) => Boolean(cta?.permisos?.split(" ").includes(PERMISO_HOJAS));

/** GET a otra API de Google (Calendar) con el mismo acceso. 401: SinGmail; red caída: ErrorGmail. Devuelve la respuesta tal cual. */
export async function pedirConAcceso(env: Cloudflare.Env, url: string): Promise<Response> {
  const token = await acceso(env);
  let r: Response;
  try {
    r = await pedirGoogle(env, url, { headers: { Authorization: `Bearer ${token}` } });
  } catch {
    throw new ErrorGmail("Google no respondió");
  }
  if (r.status === 401) throw new SinGmail("Google rechazó el acceso");
  return r;
}

/** Acceso vigente para llamar a Gmail: el guardado si le queda más de 1 min; si no, uno nuevo con el permiso. */
async function acceso(env: Cloudflare.Env): Promise<string> {
  const fila = await env.DB
    .prepare("SELECT refresh_cifrado, acceso_cifrado, acceso_expira FROM correo_cuenta WHERE id = 1")
    .first<{ refresh_cifrado: string; acceso_cifrado: string | null; acceso_expira: string | null }>();
  if (!fila) throw new SinGmail("sin cuenta");
  const k = clave(env);
  if (fila.acceso_cifrado && fila.acceso_expira && Date.parse(fila.acceso_expira) - Date.now() > 60_000) {
    return descifrar(k, PARA_ACCESO, fila.acceso_cifrado);
  }
  const refresh = await descifrar(k, PARA_REFRESH, fila.refresh_cifrado);
  const { estado, datos } = await pedirToken(env, { refresh_token: refresh, grant_type: "refresh_token" });
  if (estado === 400 && datos.error === "invalid_grant") {
    // Alejandro quitó el permiso en su cuenta de Google (o venció): la cuenta se desconecta y la app pide conectar de nuevo.
    await env.DB.prepare("DELETE FROM correo_cuenta WHERE id = 1").run();
    throw new SinGmail("permiso retirado");
  }
  if (estado !== 200 || !datos.access_token) throw new ErrorGmail(`refresh ${estado}`);
  // Si D1 no deja guardarlo (límite diario de escrituras), el token sirve igual: la próxima vez se pide otro.
  await env.DB
    .prepare("UPDATE correo_cuenta SET acceso_cifrado = ?, acceso_expira = ? WHERE id = 1")
    .bind(await cifrar(k, PARA_ACCESO, datos.access_token), new Date(Date.now() + (datos.expires_in ?? 3600) * 1000).toISOString())
    .run()
    .catch((e) => console.error("gmail: no pude guardar el acceso", e));
  return datos.access_token;
}

/** Quita el permiso en Google (si responde) y borra la cuenta de D1. */
export async function desconectar(env: Cloudflare.Env): Promise<void> {
  const fila = await env.DB.prepare("SELECT refresh_cifrado FROM correo_cuenta WHERE id = 1").first<{ refresh_cifrado: string }>();
  if (fila) {
    try {
      const refresh = await descifrar(clave(env), PARA_REFRESH, fila.refresh_cifrado);
      await pedirGoogle(env, REVOCAR, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: refresh }),
      });
    } catch {
      // Si Google no responde, la cuenta se borra igual: sin el permiso guardado, la app ya no puede leer nada.
    }
  }
  await env.DB.prepare("DELETE FROM correo_cuenta WHERE id = 1").run();
}

async function gmailGet<T>(env: Cloudflare.Env, token: string, ruta: string): Promise<T> {
  let r: Response;
  try {
    r = await pedirGoogle(env, GMAIL + ruta, { headers: { Authorization: `Bearer ${token}` } });
  } catch {
    throw new ErrorGmail("Gmail no respondió");
  }
  if (r.status === 401) throw new SinGmail("Gmail rechazó el acceso");
  if (!r.ok) throw new ErrorGmail(`Gmail ${r.status}`);
  // Con `fields` y sin resultados (una búsqueda vacía), Google responde 200 con el cuerpo vacío (15-dic-2026).
  const texto = await r.text();
  return (texto.trim() ? JSON.parse(texto) : {}) as T;
}

/** Términos `from:` de la lista de Trabajo, o null si está vacía. */
function deTrabajo(t: ListaTrabajo): string | null {
  const todos = [...t.dominios, ...t.remitentes.map((r) => r.correo)];
  return todos.length ? `from:(${todos.join(" OR ")})` : null;
}

/**
 * La búsqueda de Gmail de cada sección. Trabajo: la lista de remitentes y dominios, en el Recibidos. Pendientes: los
 * de estrella, estén donde estén y sin límite de días (es la lista de por hacer). Publicidad: Promociones. Avisos:
 * Notificaciones y Redes sociales. Lo de Trabajo no sale en Publicidad ni en Avisos. null: Trabajo sin lista.
 */
export function consultaGmail(
  seccion: Seccion,
  op: { dias: number; noLeidos: boolean },
  trabajo: ListaTrabajo,
  sinFiltrados: string | null = null,
): string | null {
  const t = deTrabajo(trabajo);
  const partes: string[] = [];
  if (seccion === "trabajo") {
    if (!t) return null;
    partes.push("in:inbox", t);
  } else if (seccion === "pendientes") {
    partes.push("is:starred", "-in:trash");
  } else {
    partes.push("in:inbox", seccion === "publicidad" ? "category:promotions" : "{category:updates category:social}");
    if (t) partes.push(`-${t}`);
  }
  if (seccion !== "pendientes") partes.push(`newer_than:${op.dias}d`);
  // Filtro de correos (19-dic-2026): no en Pendientes, donde la estrella la puso él.
  if (sinFiltrados && seccion !== "pendientes") partes.push(sinFiltrados);
  if (op.noLeidos) partes.push("is:unread");
  return partes.join(" ");
}

const ENTIDADES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
/** El extracto de Gmail viene con entidades HTML (&#39;, &amp;). */
export function sinEntidades(s: string): string {
  return s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (todo, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : todo;
    }
    return ENTIDADES[e.toLowerCase()] ?? todo;
  });
}

/** `"Nombre" <a@b.com>` → { nombre, correo }. Sin nombre, el nombre es el correo. */
export function analizarRemitente(de: string): { nombre: string; correo: string } {
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(de);
  if (m) {
    const correo = m[2].trim().toLowerCase();
    return { nombre: m[1].trim() || correo, correo };
  }
  const correo = de.trim().toLowerCase();
  return { nombre: correo, correo };
}

type MetaGmail = {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: { headers?: { name: string; value: string }[] };
};

/** Una página de una sección: hasta 20 correos (uno por conversación), del más nuevo al más viejo. */
export async function listar(
  env: Cloudflare.Env,
  q: string,
  pagina: string | null,
): Promise<{ mensajes: Mensaje[]; siguiente: string | null }> {
  const token = await acceso(env);
  const p = new URLSearchParams({ q, maxResults: "20" });
  if (pagina) p.set("pageToken", pagina);
  const lista = await gmailGet<{ messages?: { id: string; threadId: string }[]; nextPageToken?: string }>(env, token, `/messages?${p}`);
  const vistos = new Set<string>();
  const ids = (lista.messages ?? []).filter((m) => !vistos.has(m.threadId) && vistos.add(m.threadId));
  const meta = new URLSearchParams([
    ["format", "metadata"],
    ["metadataHeaders", "From"],
    ["metadataHeaders", "Subject"],
    ["fields", "id,threadId,labelIds,snippet,internalDate,payload/headers"],
  ]);
  const detalles = await Promise.all(ids.map((m) => gmailGet<MetaGmail>(env, token, `/messages/${m.id}?${meta}`)));
  const mensajes = detalles.map((d): Mensaje => {
    const cab = (n: string) => d.payload?.headers?.find((x) => x.name.toLowerCase() === n)?.value ?? "";
    const etiquetas = d.labelIds ?? [];
    return {
      id: d.id,
      hilo: d.threadId,
      de: analizarRemitente(cab("from")),
      asunto: cab("subject") || "(sin asunto)",
      fecha: new Date(Number(d.internalDate ?? 0)).toISOString(),
      extracto: sinEntidades(d.snippet ?? ""),
      no_leido: etiquetas.includes("UNREAD"),
      estrella: etiquetas.includes("STARRED"),
      aviso: etiquetas.includes("CATEGORY_UPDATES"),
    };
  });
  return { mensajes, siguiente: lista.nextPageToken ?? null };
}

/** Los ids de los correos sin leer de los últimos `dias` días (para Importantes); hasta 1,000. */
export async function sinLeer(env: Cloudflare.Env, dias: number): Promise<Set<string>> {
  const token = await acceso(env);
  const r = new Set<string>();
  let pagina: string | undefined;
  for (let i = 0; i < 2; i++) {
    const p = new URLSearchParams({ q: `is:unread newer_than:${dias}d`, maxResults: "500", fields: "messages/id,nextPageToken" });
    if (pagina) p.set("pageToken", pagina);
    const lista = await gmailGet<{ messages?: { id: string }[]; nextPageToken?: string }>(env, token, `/messages?${p}`);
    for (const m of lista.messages ?? []) r.add(m.id);
    pagina = lista.nextPageToken;
    if (!pagina) break;
  }
  return r;
}

/** Parámetros financieros (14-dic-2026): ids de los correos de una búsqueda, del más nuevo al más viejo (hasta `max`). */
export async function buscarIds(env: Cloudflare.Env, q: string, max = 100): Promise<string[]> {
  const token = await acceso(env);
  const r: string[] = [];
  let pagina: string | undefined;
  while (r.length < max) {
    const p = new URLSearchParams({ q, maxResults: String(Math.min(100, max - r.length)), fields: "messages/id,nextPageToken" });
    if (pagina) p.set("pageToken", pagina);
    const lista = await gmailGet<{ messages?: { id: string }[]; nextPageToken?: string }>(env, token, `/messages?${p}`);
    for (const m of lista.messages ?? []) r.push(m.id);
    pagina = lista.nextPageToken;
    if (!pagina) break;
  }
  return r;
}

export type ConAdjuntos = { id: string; asunto: string; fecha: string; adjuntos: { nombre: string; adjunto: string; tamano: number }[] };

/** Asunto, fecha y los adjuntos (con su id de Gmail) de un correo. */
export async function mensajeConAdjuntos(env: Cloudflare.Env, id: string): Promise<ConAdjuntos> {
  const token = await acceso(env);
  const m = await completo(env, token, id);
  const adjuntos: ConAdjuntos["adjuntos"] = [];
  const recorrer = (p: ParteGmail) => {
    if (p.filename && p.body?.attachmentId) adjuntos.push({ nombre: p.filename, adjunto: p.body.attachmentId, tamano: p.body.size ?? 0 });
    for (const h of p.parts ?? []) recorrer(h);
  };
  if (m.payload) recorrer(m.payload);
  const asunto = m.payload?.headers?.find((x) => x.name.toLowerCase() === "subject")?.value ?? "";
  return { id: m.id, asunto, fecha: new Date(Number(m.internalDate ?? 0)).toISOString(), adjuntos };
}

/** Los bytes de un adjunto. */
export async function bajarAdjunto(env: Cloudflare.Env, id: string, adjunto: string): Promise<Uint8Array> {
  const token = await acceso(env);
  const r = await gmailGet<{ data?: string }>(env, token, `/messages/${id}/attachments/${adjunto}`);
  return deBase64Url(r.data ?? "");
}

/** Lo que Pendientes necesita de una conversación: cuándo mandó Alejandro mensajes en ella (ms) y si sigue en Recibidos. */
export type EstadoHilo = { enviados: number[]; en_recibidos: boolean };
export const MAX_HILOS = 30;

/**
 * Pendientes: el estado de hasta 30 conversaciones, en paralelo. Una que ya no existe (404) sale sin Recibidos. 401:
 * SinGmail; otra falla: ErrorGmail (la lista sale sin filtrar).
 */
export async function estadoHilos(env: Cloudflare.Env, hilos: string[]): Promise<Map<string, EstadoHilo>> {
  const r = new Map<string, EstadoHilo>();
  const lista = [...new Set(hilos)].slice(0, MAX_HILOS);
  if (!lista.length) return r;
  const token = await acceso(env);
  const campos = new URLSearchParams({ format: "minimal", fields: "messages(labelIds,internalDate)" });
  await Promise.all(lista.map(async (hilo) => {
    try {
      const h = await gmailGet<{ messages?: { labelIds?: string[]; internalDate?: string }[] }>(env, token, `/threads/${hilo}?${campos}`);
      const mensajes = h.messages ?? [];
      r.set(hilo, {
        enviados: mensajes.filter((m) => (m.labelIds ?? []).includes("SENT")).map((m) => Number(m.internalDate ?? 0)),
        en_recibidos: mensajes.some((m) => (m.labelIds ?? []).includes("INBOX")),
      });
    } catch (e) {
      if (e instanceof ErrorGmail && e.message === "Gmail 404") r.set(hilo, { enviados: [], en_recibidos: false });
      else throw e;
    }
  }));
  return r;
}

// --- Parte 2: leer un correo y cambiar sus etiquetas (leído, pendiente, Recibidos).

const ID_GMAIL = /^[A-Za-z0-9-]{1,40}$/;
export const idValido = (id: string) => ID_GMAIL.test(id);

export type Detalle = Mensaje & {
  para: string;
  cc: string;
  en_recibidos: boolean;
  adjuntos: { nombre: string; tamano: number }[];
  html: boolean;
  imagenes_remotas: boolean;
  /** Trae List-Unsubscribe: Gmail muestra "Anular suscripción" junto al remitente. */
  baja: boolean;
  /** A quién iría una respuesta (parte 4): `para` siempre; `cc_todos` solo con "Responder a todos". */
  respuesta: { asunto: string; para: string[]; cc_todos: string[] };
};

type CompletoGmail = MetaGmail & { payload?: ParteGmail };

async function completo(env: Cloudflare.Env, token: string, id: string): Promise<CompletoGmail> {
  return gmailGet<CompletoGmail>(env, token, `/messages/${id}?format=full`);
}

/** El texto del cuerpo; una parte grande viene aparte, como "adjunto" del mensaje. */
async function textoCuerpo(env: Cloudflare.Env, token: string, id: string, payload: ParteGmail | undefined) {
  const c = payload ? cuerpoDe(payload) : null;
  if (!c) return null;
  let datos = c.parte.body?.data ?? "";
  if (!datos && c.parte.body?.attachmentId) {
    datos = (await gmailGet<{ data?: string }>(env, token, `/messages/${id}/attachments/${c.parte.body.attachmentId}`)).data ?? "";
  }
  return { tipo: c.tipo, contenido: decodificar(datos, c.charset) };
}

/** Un correo con sus cabeceras, adjuntos y si trae imágenes de internet. Leerlo no lo marca como leído. */
export async function leer(env: Cloudflare.Env, id: string): Promise<Detalle> {
  const token = await acceso(env);
  const m = await completo(env, token, id);
  const cab = (n: string) => m.payload?.headers?.find((x) => x.name.toLowerCase() === n)?.value ?? "";
  const etiquetas = m.labelIds ?? [];
  const cuerpo = await textoCuerpo(env, token, id, m.payload);
  const propio = (await cuenta(env))?.correo ?? "";
  return {
    id: m.id,
    hilo: m.threadId,
    de: analizarRemitente(cab("from")),
    para: cab("to"),
    cc: cab("cc"),
    asunto: cab("subject") || "(sin asunto)",
    fecha: new Date(Number(m.internalDate ?? 0)).toISOString(),
    extracto: sinEntidades(m.snippet ?? ""),
    no_leido: etiquetas.includes("UNREAD"),
    estrella: etiquetas.includes("STARRED"),
    aviso: etiquetas.includes("CATEGORY_UPDATES"),
    en_recibidos: etiquetas.includes("INBOX"),
    adjuntos: m.payload ? adjuntosDe(m.payload) : [],
    html: cuerpo?.tipo === "html",
    imagenes_remotas: cuerpo?.tipo === "html" && tieneImagenesRemotas(cuerpo.contenido),
    baja: Boolean(cab("list-unsubscribe")),
    respuesta: {
      asunto: asuntoRespuesta(cab("subject")),
      para: destinatarios(cab, propio, false).para,
      cc_todos: destinatarios(cab, propio, true).cc,
    },
  };
}

/** La página (HTML) que muestra el cuerpo del correo en el iframe. */
export async function paginaDe(env: Cloudflare.Env, id: string): Promise<string> {
  const token = await acceso(env);
  const m = await completo(env, token, id);
  return paginaCorreo(await textoCuerpo(env, token, id, m.payload));
}

/** POST a Gmail; 401 = permiso que Google ya no acepta, 404 = ya no existe. */
async function postGmail(env: Cloudflare.Env, token: string, ruta: string, cuerpo?: unknown): Promise<void> {
  let r: Response;
  try {
    r = await pedirGoogle(env, `${GMAIL}${ruta}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, ...(cuerpo ? { "Content-Type": "application/json" } : {}) },
      ...(cuerpo ? { body: JSON.stringify(cuerpo) } : {}),
    });
  } catch {
    throw new ErrorGmail("Gmail no respondió");
  }
  if (r.status === 401) throw new SinGmail("Gmail rechazó el acceso");
  if (r.status === 404) throw new NoExiste("no existe");
  if (!r.ok) throw new ErrorGmail(`Gmail ${r.status}`);
}

async function modificar(env: Cloudflare.Env, ruta: string, agregar: string[], quitar: string[]): Promise<void> {
  if (!agregar.length && !quitar.length) return;
  await postGmail(env, await acceso(env), `${ruta}/modify`, { addLabelIds: agregar, removeLabelIds: quitar });
}

/** El correo o la conversación ya no existe (se borró en Gmail). */
export class NoExiste extends Error {}

/**
 * Cambios de una conversación. Leído y Recibidos van a toda la conversación (como en Gmail). La estrella se pone en
 * el correo que se ve (`mensaje`) y se quita de toda la conversación, para que salga de Pendientes.
 */
export async function cambiarHilo(
  env: Cloudflare.Env,
  hilo: string,
  c: { leido?: boolean; estrella?: boolean; recibidos?: boolean; mensaje?: string },
): Promise<void> {
  const agregar: string[] = [];
  const quitar: string[] = [];
  if (c.leido !== undefined) (c.leido ? quitar : agregar).push("UNREAD");
  if (c.recibidos !== undefined) (c.recibidos ? agregar : quitar).push("INBOX");
  if (c.estrella === false) quitar.push("STARRED");
  await modificar(env, `/threads/${hilo}`, agregar, quitar);
  if (c.estrella === true && c.mensaje) await modificar(env, `/messages/${c.mensaje}`, ["STARRED"], []);
}

export type AccionLote = "archivar" | "recibidos" | "papelera" | "sacar_papelera";
export const ACCIONES_LOTE: readonly AccionLote[] = ["archivar", "recibidos", "papelera", "sacar_papelera"];
/** Hasta 20 conversaciones por llamada: sacar de la papelera usa 2 llamadas a Gmail por conversación (límite de 50). */
export const MAX_LOTE = 20;

/**
 * Varias conversaciones a la vez (Publicidad y Avisos). Archivar quita la etiqueta de Recibidos; Papelera la manda a
 * la papelera de Gmail, que la vacía sola a los 30 días: desde aquí nunca se borra nada para siempre. "recibidos" y
 * "sacar_papelera" son sus Deshacer (sacar de la papelera también la regresa a Recibidos). Si Google ya no acepta el
 * permiso, falla todo (SinGmail); si una conversación falla, sigue con las demás y la devuelve en `fallidos`.
 */
export async function lote(env: Cloudflare.Env, hilos: string[], accion: AccionLote): Promise<{ hechos: string[]; fallidos: string[] }> {
  const token = await acceso(env);
  const uno = async (hilo: string) => {
    const ruta = `/threads/${hilo}`;
    if (accion === "archivar") return postGmail(env, token, `${ruta}/modify`, { removeLabelIds: ["INBOX"] });
    if (accion === "recibidos") return postGmail(env, token, `${ruta}/modify`, { addLabelIds: ["INBOX"] });
    if (accion === "papelera") return postGmail(env, token, `${ruta}/trash`);
    await postGmail(env, token, `${ruta}/untrash`);
    await postGmail(env, token, `${ruta}/modify`, { addLabelIds: ["INBOX"] });
  };
  const resultados = await Promise.allSettled(hilos.map(uno));
  if (resultados.some((r) => r.status === "rejected" && r.reason instanceof SinGmail)) throw new SinGmail("Gmail rechazó el acceso");
  const hechos: string[] = [];
  const fallidos: string[] = [];
  resultados.forEach((r, i) => (r.status === "fulfilled" ? hechos : fallidos).push(hilos[i]));
  if (!hechos.length && resultados.some((r) => r.status === "rejected" && r.reason instanceof ErrorGmail)) throw new ErrorGmail("Gmail no respondió al lote");
  return { hechos, fallidos };
}

/** Los destinatarios que vio Alejandro ya no son los que saldrían (el correo cambió o la app mandó otros). */
export class CambioDestinatarios extends Error {}

const igual = (a: string[], b: string[]) => a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i]);

/**
 * Manda la respuesta a un correo, en su conversación. Los destinatarios los arma el Worker con el original (nunca los
 * escribe la app) y deben ser los mismos que la app mostró y Alejandro confirmó (`vistos`); si no, no se envía.
 * Enviada, la conversación queda leída en Gmail (`leido`); si eso falla, la respuesta ya salió y solo dice `leido: false`.
 */
export async function responder(
  env: Cloudflare.Env,
  id: string,
  texto: string,
  todos: boolean,
  vistos: Destinatarios,
): Promise<Destinatarios & { asunto: string; leido: boolean }> {
  const token = await acceso(env);
  const propio = (await cuenta(env))?.correo;
  if (!propio) throw new SinGmail("sin cuenta");
  const campos = ["From", "Reply-To", "To", "Cc", "Subject", "Message-ID", "References"].map((n) => `metadataHeaders=${n}`).join("&");
  let m: CompletoGmail;
  try {
    m = await gmailGet<CompletoGmail>(env, token, `/messages/${id}?format=metadata&${campos}`);
  } catch (e) {
    if (e instanceof ErrorGmail && /404/.test(e.message)) throw new NoExiste("no existe");
    throw e;
  }
  const cab = (n: string) => m.payload?.headers?.find((x) => x.name.toLowerCase() === n)?.value ?? "";
  const d = destinatarios(cab, propio, todos);
  if (!d.para.length) throw new CambioDestinatarios("sin destinatario");
  if (!igual(d.para, vistos.para) || !igual(d.cc, vistos.cc)) throw new CambioDestinatarios("cambiaron");
  const asunto = asuntoRespuesta(cab("subject"));
  const raw = mimeRespuesta({ de: propio, ...d, asunto, enRespuestaA: cab("message-id"), referencias: cab("references"), texto });
  await postGmail(env, token, "/messages/send", { raw, threadId: m.threadId });
  let leido = true;
  try {
    await postGmail(env, token, `/threads/${m.threadId}/modify`, { removeLabelIds: ["UNREAD"] });
  } catch (e) {
    leido = false;
    console.error("correo responder: no se marcó leído", e instanceof Error ? e.message : e);
  }
  return { ...d, asunto, leido };
}

/** Firma de la dirección de la página de un correo: vale 15 min, sin pasar por la sesión (un iframe no manda encabezados). */
const VIDA_VER_MS = 15 * 60_000;
async function llaveVer(env: Cloudflare.Env): Promise<CryptoKey> {
  const base = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`correo-ver|${clave(env)}`));
  return crypto.subtle.importKey("raw", base, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function firmaVer(env: Cloudflare.Env, id: string, ahora = Date.now()): Promise<string> {
  const expira = ahora + VIDA_VER_MS;
  const sello = await crypto.subtle.sign("HMAC", await llaveVer(env), new TextEncoder().encode(`${id}|${expira}`));
  return `${expira}.${aBase64Url(new Uint8Array(sello))}`;
}

export async function firmaVerValida(env: Cloudflare.Env, id: string, firma: string): Promise<boolean> {
  const [exp, sello] = firma.split(".");
  const expira = Number(exp);
  if (!Number.isFinite(expira) || expira < Date.now() || !sello || !/^[A-Za-z0-9_-]+$/.test(sello)) return false;
  return crypto.subtle.verify("HMAC", await llaveVer(env), deBase64Url(sello), new TextEncoder().encode(`${id}|${expira}`));
}

// --- Importantes: el texto que se manda a Claude para clasificar un correo nuevo.

/** HTML → texto: sin estilos, scripts ni etiquetas, con las entidades resueltas y los espacios juntos. */
export function textoDeHtml(html: string): string {
  return sinEntidades(
    html
      .replace(/<(style|script|head)\b[\s\S]*?<\/\1\s*>/gi, " ")
      .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  );
}

/** El inicio del cuerpo de un correo en texto plano, hasta `max` caracteres. Leerlo no lo marca como leído. */
export async function inicioDelTexto(env: Cloudflare.Env, id: string, max = 1500): Promise<string> {
  const token = await acceso(env);
  const m = await completo(env, token, id);
  const cuerpo = await textoCuerpo(env, token, id, m.payload);
  const texto = !cuerpo ? sinEntidades(m.snippet ?? "") : cuerpo.tipo === "html" ? textoDeHtml(cuerpo.contenido) : cuerpo.contenido;
  return texto.replace(/[ \t\r\f\v]+/g, " ").replace(/\s*\n\s*/g, "\n").trim().slice(0, max);
}

/** La lista de Trabajo guardada en D1 (`config.correo_trabajo`). Rota o vacía: sin dominios ni remitentes. */
export async function leerTrabajo(env: Cloudflare.Env): Promise<ListaTrabajo> {
  const f = await env.DB.prepare("SELECT valor FROM config WHERE clave = 'correo_trabajo'").first<{ valor: string }>();
  try {
    const v = JSON.parse(f?.valor ?? "{}") as Partial<ListaTrabajo>;
    return { dominios: v.dominios ?? [], remitentes: v.remitentes ?? [] };
  } catch {
    return { dominios: [], remitentes: [] };
  }
}

/**
 * Un correo nuevo (no respuesta) desde la cuenta conectada. Solo lo usa CHASEP Oficina para su aviso de 5 días a la
 * administradora: la única excepción a "el sistema no manda correos" (CLAUDE.md, 14-dic-2026). `raw` ya viene armado.
 */
export async function enviarNuevo(env: Cloudflare.Env, armar: (de: string) => string): Promise<void> {
  const token = await acceso(env);
  const propio = (await cuenta(env))?.correo;
  if (!propio) throw new SinGmail("sin cuenta");
  await postGmail(env, token, "/messages/send", { raw: armar(propio) });
}
