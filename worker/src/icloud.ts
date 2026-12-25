// Correo › iCloud (13-dic-2026). Lee el correo de iCloud por IMAP (imap.mail.me.com:993, TLS) con una contraseña de
// app de Apple. Secretos que pone Alejandro: ICLOUD_USUARIO (su correo de iCloud) e ICLOUD_CLAVE_APP. Solo lee y
// marca leído / no leído (IMAP \Seen); no envía ni borra nada. Leer un correo no lo marca leído (BODY.PEEK).
// Un correo ya respondido (\Answered, lo pone Mail al responder) cuenta como leído, y el cron le pone \Seen en iCloud.
// Lee todas las carpetas menos Enviados, Borradores, Papelera, No deseado y Bloqueados (buzonesQueSeLeen).
// Los ids son "ic-<UIDVALIDITY>-<UID>" en el Recibidos e "ic-x<carpeta en hex>-<UIDVALIDITY>-<UID>" en otra carpeta:
// si iCloud renumera la carpeta, un id viejo da "ya no existe" en vez de otro correo.
// En local y en pruebas (CORREO_SIMULADO=1 o ICLOUD_SIMULADO=1) habla con un servidor IMAP simulado con correos inventados.
import PostalMime from "postal-mime";
import { paginaCorreo, tieneImagenesRemotas } from "./gmail-mime";
import { textoDeHtml, type Mensaje } from "./gmail";
import {
  ClienteImap, ErrorImap, RechazoImap, buzonesDeLista, datosDeFetch, entreComillas, fechaImap, isoDeInternal, uidValidity,
  uidsDeBusqueda, type Buzon, type DatosFetch, type Transporte,
} from "./imap";

const SERVIDOR = { hostname: "imap.mail.me.com", port: 993 };
const POR_PAGINA = 20;
const LIMITE_MS = 25_000; // una sesión IMAP completa (conectar, entrar, leer, salir)
const MAX_BYTES = 8_000_000; // lo que se baja de un correo para leerlo (los adjuntos grandes no caben)
const CABECERAS = "BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)]";
const SECCION_CABECERAS = "BODY[HEADER.FIELDS (FROM SUBJECT DATE)]";

/** Sin credenciales, o iCloud ya no las acepta (se borró la contraseña de app): la app dice que falta conectarlo. */
export class SinIcloud extends Error {}
/** iCloud no respondió como se esperaba (red, tiempo, protocolo). */
export class ErrorIcloud extends Error {}
/** Ese correo ya no está en su carpeta de iCloud (se borró, se movió o la carpeta se renumeró). */
export class NoExisteIcloud extends Error {}

const simulado = (env: Cloudflare.Env) => env.CORREO_SIMULADO === "1" || env.ICLOUD_SIMULADO === "1";

/** Hay con qué entrar: usuario y contraseña de app (o el modo simulado). */
export const icloudConfigurado = (env: Cloudflare.Env) => simulado(env) || (Boolean(env.ICLOUD_USUARIO) && Boolean(env.ICLOUD_CLAVE_APP));

/** El correo de iCloud que se muestra en la app: sale del secreto, nunca del repo. */
export const correoIcloud = (env: Cloudflare.Env): string | null =>
  simulado(env) ? "alejandro@icloud.simulado" : env.ICLOUD_USUARIO?.trim() || null;

const ID = /^ic-(?:x((?:[0-9a-f]{2}){1,200})-)?(\d{1,10})-(\d{1,10})$/;
export const esIdIcloud = (id: string) => ID.test(id);
const esRecibidos = (buzon: string) => buzon.toUpperCase() === "INBOX";
const aHex = (t: string) => [...new TextEncoder().encode(t)].map((b) => b.toString(16).padStart(2, "0")).join("");
const deHex = (h: string) => new TextDecoder().decode(new Uint8Array((h.match(/../g) ?? []).map((x) => parseInt(x, 16))));
const idDe = (buzon: string, validez: string, uid: number) =>
  esRecibidos(buzon) ? `ic-${validez}-${uid}` : `ic-x${aHex(buzon)}-${validez}-${uid}`;
/** Carpeta, UIDVALIDITY y UID de un id. */
function partesDe(id: string): { buzon: string; validez: string; uid: number } {
  const m = ID.exec(id);
  if (!m) throw new NoExisteIcloud("id no válido");
  return { buzon: m[1] ? deHex(m[1]) : "INBOX", validez: m[2], uid: Number(m[3]) };
}

/** Carpetas que no se leen: lo que mandó o tiró Alejandro, el correo no deseado y el de remitentes bloqueados ("Blocked"). */
const MARCAS_FUERA = new Set(["\\noselect", "\\nonexistent", "\\sent", "\\drafts", "\\trash", "\\junk", "\\all"]);
const NOMBRES_FUERA = new Set(["sent messages", "sent", "deleted messages", "trash", "drafts", "junk", "spam", "notes", "blocked"]);
const MAX_BUZONES = 20;

/** Las carpetas que se leen, el Recibidos primero. */
export function buzonesQueSeLeen(lista: Buzon[]): string[] {
  const buenos = lista
    .filter((b) => !b.marcas.some((m) => MARCAS_FUERA.has(m.toLowerCase())) && !NOMBRES_FUERA.has(b.nombre.toLowerCase()))
    .map((b) => b.nombre);
  const recibidos = buenos.filter(esRecibidos);
  return [...(recibidos.length ? recibidos : ["INBOX"]), ...buenos.filter((b) => !esRecibidos(b))].slice(0, MAX_BUZONES);
}

// --- Sesión IMAP

let transporteDePrueba: (() => Transporte) | null = null;
/** Solo pruebas: otro transporte (por ejemplo, uno que falla). null regresa al normal. */
export function usarTransporte(f: (() => Transporte) | null) {
  transporteDePrueba = f;
}

async function abrirSocket(): Promise<Transporte> {
  const { connect } = await import("cloudflare:sockets");
  const s = connect(SERVIDOR, { secureTransport: "on", allowHalfOpen: false });
  const lector = s.readable.getReader();
  const escritor = s.writable.getWriter();
  return {
    async leer() {
      const r = await lector.read();
      return r.done ? null : r.value;
    },
    escribir: (d) => escritor.write(d),
    async cerrar() {
      await s.close();
    },
  };
}

function conLimite<T>(p: Promise<T>, ms: number): Promise<T> {
  let reloj: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p,
    new Promise<never>((_, no) => { reloj = setTimeout(() => no(new ErrorImap("iCloud tardó demasiado")), ms); }),
  ]).finally(() => clearTimeout(reloj));
}

/**
 * Abre una sesión: entra, corre `f` y sale. Convierte los errores: LOGIN rechazado → SinIcloud; red o protocolo → ErrorIcloud.
 */
async function sesion<T>(env: Cloudflare.Env, f: (c: ClienteImap) => Promise<T>): Promise<T> {
  if (!icloudConfigurado(env)) throw new SinIcloud("faltan los secretos de iCloud");
  const t = transporteDePrueba ? transporteDePrueba() : simulado(env) ? servidorSimulado() : await abrirSocket().catch((e) => {
    throw new ErrorIcloud(`no se pudo conectar: ${e instanceof Error ? e.message : e}`);
  });
  const c = new ClienteImap(t);
  try {
    return await conLimite((async () => {
      await c.saludo();
      const usuario = simulado(env) ? "simulado" : (env.ICLOUD_USUARIO ?? "").trim();
      const clave = simulado(env) ? "simulado" : (env.ICLOUD_CLAVE_APP ?? "").replace(/\s+/g, "");
      try {
        await c.comando(`LOGIN ${entreComillas(usuario)} ${entreComillas(clave)}`);
      } catch (e) {
        if (e instanceof RechazoImap) throw new SinIcloud("iCloud no aceptó el usuario o la contraseña de app");
        throw e;
      }
      const r = await f(c);
      await c.comando("LOGOUT").catch(() => {});
      return r;
    })(), LIMITE_MS);
  } catch (e) {
    if (e instanceof SinIcloud || e instanceof NoExisteIcloud) throw e;
    throw new ErrorIcloud(e instanceof Error ? e.message : String(e));
  } finally {
    await c.cerrar();
  }
}

/** Abre una carpeta (EXAMINE para leer; SELECT para cambiar marcas) y da su UIDVALIDITY. */
async function abrir(c: ClienteImap, buzon: string, modo: "leer" | "cambiar"): Promise<string> {
  return uidValidity(await c.comando(`${modo === "leer" ? "EXAMINE" : "SELECT"} ${entreComillas(buzon)}`)) ?? "0";
}

/** Las carpetas de la cuenta que se leen. */
async function buzones(c: ClienteImap): Promise<string[]> {
  return buzonesQueSeLeen(buzonesDeLista(await c.comando('LIST "" "*"')));
}

/** Abre la carpeta de un id y da su UID; si la carpeta se renumeró, ya no existe. */
async function abrirDeId(c: ClienteImap, id: string, modo: "leer" | "cambiar"): Promise<number> {
  const p = partesDe(id);
  const validez = await abrir(c, p.buzon, modo).catch((e) => {
    if (e instanceof RechazoImap) throw new NoExisteIcloud("la carpeta ya no existe");
    throw e;
  });
  if (validez !== p.validez) throw new NoExisteIcloud("la carpeta cambió");
  return p.uid;
}

// --- Leer cabeceras y cuerpos

const remitente = (d: { name?: string; address?: string } | undefined) => {
  const correo = (d?.address ?? "").toLowerCase();
  return { nombre: (d?.name ?? "").trim() || correo || "(sin remitente)", correo };
};

/** Sin leer = ni visto ni respondido: lo que Alejandro ya respondió (en Mail) no se le vuelve a mostrar como nuevo. */
const sinLeerSegun = (flags: string[]) => !flags.some((f) => ["\\seen", "\\answered"].includes(f.toLowerCase()));

/** Una fila de la lista a partir de sus cabeceras (From, Subject, Date) y sus marcas. */
async function mensajeDe(d: DatosFetch, buzon: string, validez: string): Promise<Mensaje> {
  const crudo = d.cuerpos.get(SECCION_CABECERAS) ?? new Uint8Array();
  const e = await PostalMime.parse(crudo);
  const id = idDe(buzon, validez, d.uid);
  return {
    id,
    hilo: id,
    de: remitente(e.from),
    asunto: (e.subject ?? "").trim() || "(sin asunto)",
    fecha: isoDeInternal(d.fecha) ?? (e.date ? new Date(e.date).toISOString() : new Date(0).toISOString()),
    extracto: "",
    no_leido: sinLeerSegun(d.flags),
    estrella: d.flags.some((f) => f.toLowerCase() === "\\flagged"),
    aviso: false,
  };
}

type Entrada = { buzon: string; validez: string; uid: number; ms: number; id: string };
const masNuevo = (a: { ms: number; id: string }, b: { ms: number; id: string }) => b.ms - a.ms || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

/** Las fechas (INTERNALDATE) de unos UID de la carpeta abierta, en un solo FETCH por rango. */
async function fechasDe(c: ClienteImap, uids: number[]): Promise<Map<number, number>> {
  const quiero = new Set(uids);
  const r = new Map<number, number>();
  if (!uids.length) return r;
  const datos = datosDeFetch(await c.comando(`UID FETCH ${Math.min(...uids)}:${Math.max(...uids)} (UID INTERNALDATE)`));
  for (const d of datos) if (quiero.has(d.uid)) r.set(d.uid, Date.parse(isoDeInternal(d.fecha) ?? "") || 0);
  return r;
}

/** Cursor de página: fecha (ms) e id del último correo que ya se vio. */
export const CURSOR = /^(\d{1,15})_(ic-[0-9a-fx-]{3,420})$/;

/**
 * Una página de todas las carpetas que se leen, del más nuevo al más viejo. `pagina`: el cursor del último correo que
 * ya se vio (sigue con los anteriores). Uno por correo: iCloud no tiene conversaciones.
 */
export async function listar(
  env: Cloudflare.Env,
  op: { dias: number; noLeidos: boolean; pagina: string | null; ahoraMs?: number },
): Promise<{ mensajes: Mensaje[]; siguiente: string | null }> {
  return sesion(env, async (c) => {
    const desde = fechaImap((op.ahoraMs ?? Date.now()) - op.dias * 86_400_000);
    const todas: Entrada[] = [];
    for (const buzon of await buzones(c)) {
      const validez = await abrir(c, buzon, "leer").catch((e) => { if (e instanceof RechazoImap) return null; throw e; });
      if (validez === null) continue;
      const uids = uidsDeBusqueda(await c.comando(`UID SEARCH SINCE ${desde}${op.noLeidos ? " UNSEEN UNANSWERED" : ""}`));
      const fechas = await fechasDe(c, uids);
      for (const uid of uids) todas.push({ buzon, validez, uid, ms: fechas.get(uid) ?? 0, id: idDe(buzon, validez, uid) });
    }
    todas.sort(masNuevo);
    const cursor = op.pagina ? CURSOR.exec(op.pagina) : null;
    const resto = cursor ? todas.filter((x) => masNuevo({ ms: Number(cursor[1]), id: cursor[2] }, x) < 0) : todas;
    const pagina = resto.slice(0, POR_PAGINA);
    if (!pagina.length) return { mensajes: [], siguiente: null };
    const mensajes: Mensaje[] = [];
    for (const buzon of [...new Set(pagina.map((x) => x.buzon))]) {
      const deAqui = pagina.filter((x) => x.buzon === buzon);
      const validez = await abrir(c, buzon, "leer");
      const datos = datosDeFetch(await c.comando(`UID FETCH ${deAqui.map((x) => x.uid).join(",")} (UID FLAGS INTERNALDATE ${CABECERAS})`));
      mensajes.push(...(await Promise.all(datos.map((d) => mensajeDe(d, buzon, validez)))));
    }
    mensajes.sort((a, b) => Date.parse(b.fecha) - Date.parse(a.fecha));
    const ultimo = pagina[pagina.length - 1];
    return { mensajes, siguiente: resto.length > POR_PAGINA ? `${ultimo.ms}_${ultimo.id}` : null };
  });
}

/** De unos ids, los que siguen sin leer (para Importantes). Los que ya no existen no salen. */
export async function sinLeer(env: Cloudflare.Env, ids: string[]): Promise<Set<string>> {
  const r = new Set<string>();
  const validos = ids.filter(esIdIcloud);
  if (!validos.length) return r;
  return sesion(env, async (c) => {
    const porBuzon = new Map<string, { validez: string; uid: number; id: string }[]>();
    for (const id of validos) {
      const p = partesDe(id);
      porBuzon.set(p.buzon, [...(porBuzon.get(p.buzon) ?? []), { validez: p.validez, uid: p.uid, id }]);
    }
    for (const [buzon, lista] of porBuzon) {
      const validez = await abrir(c, buzon, "leer").catch((e) => { if (e instanceof RechazoImap) return null; throw e; });
      const deAqui = lista.filter((x) => x.validez === validez);
      if (!deAqui.length) continue;
      const sin = new Set(uidsDeBusqueda(await c.comando(`UID SEARCH UNSEEN UNANSWERED UID ${deAqui.map((x) => x.uid).join(",")}`)));
      for (const x of deAqui) if (sin.has(x.uid)) r.add(x.id);
    }
    return r;
  });
}

/** Pendientes: de unos ids, los ya respondidos (\Answered, lo pone Mail al responder). Los que ya no existen no salen. */
export async function respondidos(env: Cloudflare.Env, ids: string[]): Promise<Set<string>> {
  const r = new Set<string>();
  const validos = ids.filter(esIdIcloud);
  if (!validos.length) return r;
  return sesion(env, async (c) => {
    const porBuzon = new Map<string, { validez: string; uid: number; id: string }[]>();
    for (const id of validos) {
      const p = partesDe(id);
      porBuzon.set(p.buzon, [...(porBuzon.get(p.buzon) ?? []), { validez: p.validez, uid: p.uid, id }]);
    }
    for (const [buzon, lista] of porBuzon) {
      const validez = await abrir(c, buzon, "leer").catch((e) => { if (e instanceof RechazoImap) return null; throw e; });
      const deAqui = lista.filter((x) => x.validez === validez);
      if (!deAqui.length) continue;
      const datos = datosDeFetch(await c.comando(`UID FETCH ${deAqui.map((x) => x.uid).join(",")} (UID FLAGS)`));
      const contestados = new Set(datos.filter((d) => d.flags.some((f) => f.toLowerCase() === "\\answered")).map((d) => d.uid));
      for (const x of deAqui) if (contestados.has(x.uid)) r.add(x.id);
    }
    return r;
  });
}

type Correo = Awaited<ReturnType<typeof PostalMime.parse>>;

async function bajar(c: ClienteImap, uid: number): Promise<{ d: DatosFetch; e: Correo }> {
  const [d] = datosDeFetch(await c.comando(`UID FETCH ${uid} (UID FLAGS INTERNALDATE BODY.PEEK[]<0.${MAX_BYTES}>)`));
  if (!d) throw new NoExisteIcloud("no existe");
  const crudo = d.cuerpos.get("BODY[]") ?? new Uint8Array();
  return { d, e: await PostalMime.parse(crudo) };
}

const direcciones = (lista: { name?: string; address?: string }[] | undefined) =>
  (lista ?? []).map((x) => (x.name ? `${x.name} <${x.address ?? ""}>` : x.address ?? "")).filter(Boolean).join(", ");

export type DetalleIcloud = Mensaje & {
  para: string;
  cc: string;
  en_recibidos: boolean;
  adjuntos: { nombre: string; tamano: number }[];
  html: boolean;
  imagenes_remotas: boolean;
  baja: boolean;
  /** iCloud es solo lectura en la app: sin Responder. */
  respuesta: { asunto: string; para: string[]; cc_todos: string[] };
  /** Para "Abrir en Mail" (message://<Message-ID>), si el correo lo trae. */
  message_id: string | null;
};

/** Un correo con sus cabeceras y adjuntos. Leerlo no lo marca leído. */
export async function leer(env: Cloudflare.Env, id: string): Promise<DetalleIcloud> {
  return sesion(env, async (c) => {
    const { d, e } = await bajar(c, await abrirDeId(c, id, "leer"));
    const p = partesDe(id);
    const m = await mensajeDe({ ...d, cuerpos: new Map() }, p.buzon, p.validez);
    const html = e.html ?? null;
    const texto = html ? textoDeHtml(html) : e.text ?? "";
    return {
      ...m,
      de: remitente(e.from),
      asunto: (e.subject ?? "").trim() || "(sin asunto)",
      extracto: texto.replace(/\s+/g, " ").trim().slice(0, 200),
      para: direcciones(e.to),
      cc: direcciones(e.cc),
      en_recibidos: esRecibidos(p.buzon),
      adjuntos: (e.attachments ?? [])
        .filter((a) => a.disposition !== "inline" || a.filename)
        .map((a) => ({ nombre: a.filename || "(adjunto)", tamano: typeof a.content === "string" ? a.content.length : a.content.byteLength })),
      html: Boolean(html),
      imagenes_remotas: Boolean(html) && tieneImagenesRemotas(html ?? ""),
      baja: (e.headers ?? []).some((h) => h.key.toLowerCase() === "list-unsubscribe"),
      respuesta: { asunto: "", para: [], cc_todos: [] },
      message_id: e.messageId?.replace(/^<|>$/g, "") || null,
    };
  });
}

/** La página (HTML) del cuerpo para el iframe. */
export async function paginaDe(env: Cloudflare.Env, id: string): Promise<string> {
  return sesion(env, async (c) => {
    const { e } = await bajar(c, await abrirDeId(c, id, "leer"));
    if (e.html) return paginaCorreo({ tipo: "html", contenido: e.html });
    return paginaCorreo(e.text ? { tipo: "texto", contenido: e.text } : null);
  });
}

/** Marca leído o no leído (\Seen). */
export async function marcarLeido(env: Cloudflare.Env, id: string, leido: boolean): Promise<void> {
  await sesion(env, async (c) => {
    const uid = await abrirDeId(c, id, "cambiar");
    const r = await c.comando(`UID STORE ${uid} ${leido ? "+" : "-"}FLAGS.SILENT (\\Seen)`);
    // STORE de un UID que ya no existe no falla: se revisa que siga ahí.
    const hay = uidsDeBusqueda(await c.comando(`UID SEARCH UID ${uid}`));
    if (!hay.includes(uid)) throw new NoExisteIcloud("no existe");
    return r;
  });
}

/**
 * Importantes: los correos de las últimas 24 h de todas las carpetas que se leen (hasta `max`, el Recibidos primero) que
 * `falta(ids)` diga, cada uno con el inicio de su texto para Claude. Una sola sesión. De paso, lo respondido en los
 * últimos 30 días que siga sin leer queda leído en iCloud (respondido = leído).
 */
export async function recientes(
  env: Cloudflare.Env,
  falta: (ids: string[]) => Promise<Set<string>>,
  op: { ahoraMs: number; max?: number; maxTexto?: number },
): Promise<{ m: Mensaje; texto: string }[]> {
  return sesion(env, async (c) => {
    const desde = op.ahoraMs - 86_400_000;
    const vistos: { buzon: string; validez: string; uid: number; id: string }[] = [];
    for (const buzon of await buzones(c)) {
      const validez = await abrir(c, buzon, "cambiar").catch((e) => { if (e instanceof RechazoImap) return null; throw e; });
      if (validez === null) continue;
      await respondidosLeidos(c, buzon, op.ahoraMs);
      const uids = uidsDeBusqueda(await c.comando(`UID SEARCH SINCE ${fechaImap(desde)}`)).sort((a, b) => b - a);
      for (const uid of uids) vistos.push({ buzon, validez, uid, id: idDe(buzon, validez, uid) });
    }
    const pendientes = await falta(vistos.map((x) => x.id));
    const elegidos = vistos.filter((x) => pendientes.has(x.id)).slice(0, op.max ?? 20);
    const salida: { m: Mensaje; texto: string }[] = [];
    for (const buzon of [...new Set(elegidos.map((x) => x.buzon))]) {
      const validez = await abrir(c, buzon, "leer");
      const uids = elegidos.filter((x) => x.buzon === buzon).map((x) => x.uid);
      const datos = datosDeFetch(await c.comando(`UID FETCH ${uids.join(",")} (UID FLAGS INTERNALDATE BODY.PEEK[]<0.60000>)`));
      for (const d of datos) {
        const e = await PostalMime.parse(d.cuerpos.get("BODY[]") ?? new Uint8Array());
        const id = idDe(buzon, validez, d.uid);
        const fecha = isoDeInternal(d.fecha) ?? new Date(op.ahoraMs).toISOString();
        if (Date.parse(fecha) < desde) continue; // SINCE compara solo el día
        const texto = (e.html ? textoDeHtml(e.html) : e.text ?? "").replace(/[ \t\r\f\v]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
        salida.push({
          m: { id, hilo: id, de: remitente(e.from), asunto: (e.subject ?? "").trim() || "(sin asunto)", fecha, extracto: "", no_leido: sinLeerSegun(d.flags), estrella: false, aviso: false },
          texto: texto.slice(0, op.maxTexto ?? 1500),
        });
      }
    }
    return salida;
  });
}

/**
 * Pedido de Apple (24-dic-2026): los correos de las carpetas que se leen cuyo remitente es de `dominio` (o un subdominio),
 * desde `desdeMs`, que no estén en `vistos` (hasta `max`, del más nuevo al más viejo), con el inicio de su texto.
 * Solo lee (EXAMINE y BODY.PEEK): no los marca leídos.
 */
export async function correosDe(
  env: Cloudflare.Env,
  dominio: string,
  desdeMs: number,
  vistos: Set<string>,
  max = 10,
): Promise<{ m: Mensaje; texto: string }[]> {
  const del = (correo: string) => { const d = correo.toLowerCase().split("@")[1] ?? ""; return d === dominio || d.endsWith(`.${dominio}`); };
  return sesion(env, async (c) => {
    const salida: { m: Mensaje; texto: string }[] = [];
    for (const buzon of await buzones(c)) {
      const validez = await abrir(c, buzon, "leer").catch((e) => { if (e instanceof RechazoImap) return null; throw e; });
      if (validez === null) continue;
      const uids = uidsDeBusqueda(await c.comando(`UID SEARCH SINCE ${fechaImap(desdeMs)} FROM ${entreComillas(dominio)}`))
        .filter((u) => !vistos.has(idDe(buzon, validez, u)))
        .sort((a, b) => b - a)
        .slice(0, max);
      if (!uids.length) continue;
      for (const d of datosDeFetch(await c.comando(`UID FETCH ${uids.join(",")} (UID FLAGS INTERNALDATE BODY.PEEK[]<0.60000>)`))) {
        const e = await PostalMime.parse(d.cuerpos.get("BODY[]") ?? new Uint8Array());
        const de = remitente(e.from);
        const fecha = isoDeInternal(d.fecha) ?? new Date().toISOString();
        if (!del(de.correo) || Date.parse(fecha) < desdeMs) continue; // FROM busca texto; SINCE compara solo el día
        const id = idDe(buzon, validez, d.uid);
        const texto = (e.html ? textoDeHtml(e.html) : e.text ?? "").replace(/[ \t\r\f\v]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
        salida.push({
          m: { id, hilo: id, de, asunto: (e.subject ?? "").trim() || "(sin asunto)", fecha, extracto: "", no_leido: sinLeerSegun(d.flags), estrella: false, aviso: false },
          texto: texto.slice(0, 3000),
        });
      }
    }
    return salida.sort((a, b) => Date.parse(a.m.fecha) - Date.parse(b.m.fecha)).slice(-max);
  });
}

/** En la carpeta abierta para cambiar: lo respondido (últimos 30 días) que siga sin \Seen, queda leído. Si falla, sigue. */
async function respondidosLeidos(c: ClienteImap, buzon: string, ahoraMs: number): Promise<void> {
  try {
    const uids = uidsDeBusqueda(await c.comando(`UID SEARCH UNSEEN ANSWERED SINCE ${fechaImap(ahoraMs - 30 * 86_400_000)}`));
    if (uids.length) await c.comando(`UID STORE ${uids.slice(0, 200).join(",")} +FLAGS.SILENT (\\Seen)`);
  } catch (e) {
    if (!(e instanceof RechazoImap)) throw e;
    console.error("icloud respondidos sin marcar leído", buzon, e.message);
  }
}

// --- Servidor IMAP simulado (local y pruebas): correos inventados, en memoria mientras viva el Worker.

type CorreoSimulado = { uid: number; flags: Set<string>; fecha: number; crudo: string };
type CarpetaSimulada = { marcas: string; validez: string; correos: CorreoSimulado[] };
let cuentaSimulada: Record<string, CarpetaSimulada> | null = null;
export const VALIDEZ_SIMULADA = "1700000000";
export const VALIDEZ_FAMILIA_SIMULADA = "1700000001";

/** Solo pruebas: vuelve a los correos inventados de inicio (con fechas contadas desde `ahoraMs`). */
/** Pruebas: las marcas de un correo simulado, y ponerle una (como hace Mail al responder: \Answered). */
export function marcasIcloudSimuladas(buzon: string, uid: number, poner?: string): string[] {
  const x = cuentaSimulada?.[buzon]?.correos.find((y) => y.uid === uid);
  if (x && poner) x.flags.add(poner);
  return x ? [...x.flags] : [];
}

export function reiniciarIcloudSimulado(ahoraMs = Date.now()) {
  const h = (n: number) => ahoraMs - n * 3_600_000;
  // `resto`: las demás cabeceras, una línea en blanco y el cuerpo.
  const correo = (de: string, asunto: string, fecha: number, resto: string) =>
    [`From: ${de}`, "To: Alejandro <alejandro@icloud.simulado>", `Subject: ${asunto}`, `Date: ${new Date(fecha).toUTCString()}`,
      `Message-ID: <${fecha}@simulado>`, "MIME-Version: 1.0", resto].join("\r\n");
  const recibidos: CorreoSimulado[] = [
    { uid: 101, flags: new Set(["\\Seen"]), fecha: h(200), crudo: correo("Club Deportivo <avisos@club.example>", "Cuota de diciembre", h(200), 'Content-Type: text/plain; charset="utf-8"\r\n\r\nTu cuota de diciembre ya está disponible.') },
    { uid: 102, flags: new Set(), fecha: h(30), crudo: correo("Banco Ejemplo <alertas@banco.example>", "=?UTF-8?B?Q2FyZ28gcG9yIGF1dG9yaXphcjogJDQsNTAw?=", h(30), 'Content-Type: text/html; charset="utf-8"\r\n\r\n<p>Hay un <b>cargo por autorizar</b> de $4,500 en tu tarjeta.</p><img src="https://banco.example/logo.png">') },
    { uid: 103, flags: new Set(["\\Seen"]), fecha: h(5), crudo: correo("Laura Méndez <laura@familia.example>", "Fotos del domingo", h(5),
      'Content-Type: multipart/mixed; boundary="xyz"\r\n\r\n--xyz\r\nContent-Type: text/plain; charset="utf-8"\r\n\r\nTe mando las fotos del domingo.\r\n--xyz\r\nContent-Type: image/jpeg; name="foto.jpg"\r\nContent-Disposition: attachment; filename="foto.jpg"\r\nContent-Transfer-Encoding: base64\r\n\r\n/9j/4AAQSkZJRgABAQ==\r\n--xyz--') },
    { uid: 104, flags: new Set(), fecha: h(1), crudo: correo("Tienda en Línea <ofertas@tienda.example>", "Solo hoy: 30% de descuento", h(1), 'List-Unsubscribe: <https://tienda.example/baja>\r\nContent-Type: text/plain; charset="utf-8"\r\n\r\nAprovecha el 30% en toda la tienda.') },
  ];
  // Una carpeta propia con correo de una persona (como las que deja una regla de Mail), y las que no se leen.
  const texto = 'Content-Type: text/plain; charset="utf-8"\r\n\r\n';
  cuentaSimulada = {
    INBOX: { marcas: "\\HasNoChildren", validez: VALIDEZ_SIMULADA, correos: recibidos },
    Familia: { marcas: "\\HasNoChildren", validez: VALIDEZ_FAMILIA_SIMULADA, correos: [
      { uid: 7, flags: new Set(), fecha: h(3), crudo: correo("Mamá <mama@familia.example>", "¿Vienes a comer el domingo?", h(3), `${texto}Hijo, ¿vienes a comer el domingo? Avísame.`) },
    ] },
    "Sent Messages": { marcas: "\\HasNoChildren \\Sent", validez: "1700000002", correos: [
      { uid: 1, flags: new Set(["\\Seen"]), fecha: h(2), crudo: correo("Alejandro <alejandro@icloud.simulado>", "Enviado por mí", h(2), `${texto}No debe salir.`) },
    ] },
    "Deleted Messages": { marcas: "\\HasNoChildren \\Trash", validez: "1700000003", correos: [
      { uid: 1, flags: new Set(), fecha: h(2), crudo: correo("Basura <x@basura.example>", "Tirado", h(2), `${texto}No debe salir.`) },
    ] },
  };
}

/** Solo pruebas: agrega un correo de texto al servidor simulado y devuelve su UID. */
export function agregarIcloudSimulado(buzon: string, de: string, asunto: string, cuerpo: string, fechaMs: number): number {
  if (!cuentaSimulada) reiniciarIcloudSimulado();
  const x = (cuentaSimulada as Record<string, CarpetaSimulada>)[buzon];
  const uid = Math.max(0, ...x.correos.map((c) => c.uid)) + 1;
  const crudo = [`From: ${de}`, "To: Alejandro <alejandro@icloud.simulado>", `Subject: ${asunto}`, `Date: ${new Date(fechaMs).toUTCString()}`,
    `Message-ID: <${fechaMs}.${uid}@simulado>`, "MIME-Version: 1.0", 'Content-Type: text/plain; charset="utf-8"', "", cuerpo].join("\r\n");
  x.correos.push({ uid, flags: new Set(), fecha: fechaMs, crudo });
  return uid;
}

function internal(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getUTCDate())}-${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()]}-${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} +0000`;
}

function servidorSimulado(): Transporte {
  if (!cuentaSimulada) reiniciarIcloudSimulado();
  const cuenta = cuentaSimulada as Record<string, CarpetaSimulada>;
  let buzon: CorreoSimulado[] = [];
  const enc = new TextEncoder();
  const salida: Uint8Array[] = [enc.encode("* OK [CAPABILITY IMAP4rev1] simulado listo\r\n")];
  let esperando: ((d: Uint8Array | null) => void) | null = null;
  let cerrado = false;
  let pendiente = "";
  const mandar = (s: string | Uint8Array) => {
    const d = typeof s === "string" ? enc.encode(s) : s;
    if (esperando) { const f = esperando; esperando = null; f(d); } else salida.push(d);
  };
  const literal = (s: string) => {
    const b = enc.encode(s);
    return { cabeza: `{${b.length}}\r\n`, b };
  };
  const conjunto = (s: string) => s.split(",").flatMap((p) => {
    const [a, b] = p.split(":");
    if (b === undefined) return [Number(a)];
    const fin = b === "*" ? 1e9 : Number(b);
    return buzon.filter((x) => x.uid >= Number(a) && x.uid <= fin).map((x) => x.uid);
  });
  const atender = (linea: string) => {
    const [etiqueta, ...resto] = linea.split(" ");
    const cmd = resto.join(" ");
    const ok = (txt = "listo") => mandar(`${etiqueta} OK ${txt}\r\n`);
    if (/^LOGIN /i.test(cmd)) return ok();
    if (/^LIST /i.test(cmd)) {
      for (const [nombre, x] of Object.entries(cuenta)) mandar(`* LIST (${x.marcas}) "/" "${nombre}"\r\n`);
      return ok();
    }
    const abre = /^(?:SELECT|EXAMINE) (?:"([^"]*)"|(\S+))$/i.exec(cmd);
    if (abre) {
      const nombre = abre[1] ?? abre[2];
      const x = Object.entries(cuenta).find(([n]) => n === nombre || (n === "INBOX" && nombre.toUpperCase() === "INBOX"))?.[1];
      if (!x) return mandar(`${etiqueta} NO no existe\r\n`);
      buzon = x.correos;
      mandar(`* ${buzon.length} EXISTS\r\n* OK [UIDVALIDITY ${x.validez}] UIDs\r\n`);
      return ok();
    }
    if (/^LOGOUT/i.test(cmd)) { mandar("* BYE adiós\r\n"); return ok(); }
    let m = /^UID SEARCH (.*)$/i.exec(cmd);
    if (m) {
      const q = m[1];
      let lista = buzon;
      const desde = /SINCE (\d{1,2})-(\w{3})-(\d{4})/i.exec(q);
      if (desde) {
        const ms = Date.parse(`${desde[1]} ${desde[2]} ${desde[3]} 00:00:00 UTC`);
        lista = lista.filter((x) => x.fecha >= ms);
      }
      const de = /FROM "([^"]*)"/i.exec(q);
      if (de) lista = lista.filter((x) => (/^From: (.*)$/im.exec(x.crudo)?.[1] ?? "").toLowerCase().includes(de[1].toLowerCase()));
      if (/UNSEEN/i.test(q)) lista = lista.filter((x) => !x.flags.has("\\Seen"));
      if (/\bUNANSWERED\b/i.test(q)) lista = lista.filter((x) => !x.flags.has("\\Answered"));
      else if (/\bANSWERED\b/i.test(q)) lista = lista.filter((x) => x.flags.has("\\Answered"));
      const uid = /UID ([\d,]+)/i.exec(q);
      if (uid) { const quiero = uid[1].split(",").map(Number); lista = lista.filter((x) => quiero.includes(x.uid)); }
      mandar(`* SEARCH${lista.map((x) => ` ${x.uid}`).join("")}\r\n`);
      return ok();
    }
    m = /^UID FETCH (\S+) \((.*)\)$/i.exec(cmd);
    if (m) {
      const uids = conjunto(m[1]);
      const items = m[2];
      for (const x of buzon.filter((y) => uids.includes(y.uid))) {
        const partes: (string | Uint8Array)[] = [`* ${buzon.indexOf(x) + 1} FETCH (UID ${x.uid} FLAGS (${[...x.flags].join(" ")}) INTERNALDATE "${internal(x.fecha)}"`];
        if (/HEADER\.FIELDS/i.test(items)) {
          const l = literal(`${x.crudo.split("\r\n\r\n")[0].split("\r\n").filter((y) => /^(From|Subject|Date):/i.test(y)).join("\r\n")}\r\n\r\n`);
          partes.push(` ${SECCION_CABECERAS} ${l.cabeza}`, l.b);
        }
        if (/BODY\.PEEK\[\]/i.test(items)) {
          const l = literal(x.crudo);
          partes.push(` BODY[]<0> ${l.cabeza}`, l.b);
        }
        partes.push(")\r\n");
        for (const p of partes) mandar(p);
      }
      return ok();
    }
    m = /^UID STORE ([\d,]+) ([+-])FLAGS\.SILENT \((.*)\)$/i.exec(cmd);
    if (m) {
      const quiero = m[1].split(",").map(Number);
      for (const x of buzon.filter((y) => quiero.includes(y.uid))) for (const f of m[3].split(" ")) { if (m[2] === "+") x.flags.add(f); else x.flags.delete(f); }
      return ok();
    }
    mandar(`${etiqueta} BAD no entiendo\r\n`);
  };
  return {
    async leer() {
      if (salida.length) return salida.shift() as Uint8Array;
      if (cerrado) return null;
      return new Promise((r) => { esperando = r; });
    },
    async escribir(d) {
      pendiente += new TextDecoder().decode(d);
      let i;
      while ((i = pendiente.indexOf("\r\n")) >= 0) {
        const linea = pendiente.slice(0, i);
        pendiente = pendiente.slice(i + 2);
        atender(linea);
      }
    },
    async cerrar() {
      cerrado = true;
      if (esperando) { const f = esperando; esperando = null; f(null); }
    },
  };
}
