// Correo › iCloud (13-dic-2026). Lee el Recibidos de iCloud por IMAP (imap.mail.me.com:993, TLS) con una contraseña de
// app de Apple. Secretos que pone Alejandro: ICLOUD_USUARIO (su correo de iCloud) e ICLOUD_CLAVE_APP. Solo lee y
// marca leído / no leído (IMAP \Seen); no envía ni borra nada. Leer un correo no lo marca leído (BODY.PEEK).
// Los ids son "ic-<UIDVALIDITY>-<UID>": si iCloud renumera el buzón, un id viejo da "ya no existe" en vez de otro correo.
// En local y en pruebas (CORREO_SIMULADO=1 o ICLOUD_SIMULADO=1) habla con un servidor IMAP simulado con correos inventados.
import PostalMime from "postal-mime";
import { paginaCorreo, tieneImagenesRemotas } from "./gmail-mime";
import { textoDeHtml, type Mensaje } from "./gmail";
import {
  ClienteImap, ErrorImap, RechazoImap, datosDeFetch, entreComillas, fechaImap, isoDeInternal, uidValidity, uidsDeBusqueda,
  type DatosFetch, type Transporte,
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
/** Ese correo ya no está en el Recibidos de iCloud (se borró, se movió o el buzón se renumeró). */
export class NoExisteIcloud extends Error {}

const simulado = (env: Cloudflare.Env) => env.CORREO_SIMULADO === "1" || env.ICLOUD_SIMULADO === "1";

/** Hay con qué entrar: usuario y contraseña de app (o el modo simulado). */
export const icloudConfigurado = (env: Cloudflare.Env) => simulado(env) || (Boolean(env.ICLOUD_USUARIO) && Boolean(env.ICLOUD_CLAVE_APP));

/** El correo de iCloud que se muestra en la app: sale del secreto, nunca del repo. */
export const correoIcloud = (env: Cloudflare.Env): string | null =>
  simulado(env) ? "alejandro@icloud.simulado" : env.ICLOUD_USUARIO?.trim() || null;

const ID = /^ic-(\d{1,10})-(\d{1,10})$/;
export const esIdIcloud = (id: string) => ID.test(id);
const idDe = (validez: string, uid: number) => `ic-${validez}-${uid}`;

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
 * Abre una sesión: entra, abre el Recibidos (EXAMINE para leer; SELECT para cambiar marcas), corre `f` y sale.
 * Convierte los errores: LOGIN rechazado → SinIcloud; red o protocolo → ErrorIcloud.
 */
async function sesion<T>(env: Cloudflare.Env, modo: "leer" | "cambiar", f: (c: ClienteImap, validez: string) => Promise<T>): Promise<T> {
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
      const validez = uidValidity(await c.comando(`${modo === "leer" ? "EXAMINE" : "SELECT"} INBOX`)) ?? "0";
      const r = await f(c, validez);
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

/** El UID de un id, si es de este buzón (misma UIDVALIDITY); si no, ya no existe. */
function uidDe(id: string, validez: string): number {
  const m = ID.exec(id);
  if (!m || m[1] !== validez) throw new NoExisteIcloud("el buzón cambió");
  return Number(m[2]);
}

// --- Leer cabeceras y cuerpos

const remitente = (d: { name?: string; address?: string } | undefined) => {
  const correo = (d?.address ?? "").toLowerCase();
  return { nombre: (d?.name ?? "").trim() || correo || "(sin remitente)", correo };
};

/** Una fila de la lista a partir de sus cabeceras (From, Subject, Date) y sus marcas. */
async function mensajeDe(d: DatosFetch, validez: string): Promise<Mensaje> {
  const crudo = d.cuerpos.get(SECCION_CABECERAS) ?? new Uint8Array();
  const e = await PostalMime.parse(crudo);
  const id = idDe(validez, d.uid);
  return {
    id,
    hilo: id,
    de: remitente(e.from),
    asunto: (e.subject ?? "").trim() || "(sin asunto)",
    fecha: isoDeInternal(d.fecha) ?? (e.date ? new Date(e.date).toISOString() : new Date(0).toISOString()),
    extracto: "",
    no_leido: !d.flags.some((f) => f.toLowerCase() === "\\seen"),
    estrella: d.flags.some((f) => f.toLowerCase() === "\\flagged"),
  };
}

/**
 * Una página del Recibidos, del más nuevo al más viejo. `pagina`: el UID más viejo que ya se vio (sigue con los
 * anteriores). Uno por correo: iCloud no tiene conversaciones.
 */
export async function listar(
  env: Cloudflare.Env,
  op: { dias: number; noLeidos: boolean; pagina: string | null; ahoraMs?: number },
): Promise<{ mensajes: Mensaje[]; siguiente: string | null }> {
  return sesion(env, "leer", async (c, validez) => {
    const desde = fechaImap((op.ahoraMs ?? Date.now()) - op.dias * 86_400_000);
    let uids = uidsDeBusqueda(await c.comando(`UID SEARCH SINCE ${desde}${op.noLeidos ? " UNSEEN" : ""}`)).sort((a, b) => b - a);
    if (op.pagina) uids = uids.filter((u) => u < Number(op.pagina));
    const pagina = uids.slice(0, POR_PAGINA);
    if (!pagina.length) return { mensajes: [], siguiente: null };
    const datos = datosDeFetch(await c.comando(`UID FETCH ${pagina.join(",")} (UID FLAGS INTERNALDATE ${CABECERAS})`));
    const mensajes = await Promise.all(datos.map((d) => mensajeDe(d, validez)));
    mensajes.sort((a, b) => Date.parse(b.fecha) - Date.parse(a.fecha));
    return { mensajes, siguiente: uids.length > POR_PAGINA ? String(pagina[pagina.length - 1]) : null };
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
  return sesion(env, "leer", async (c, validez) => {
    const { d, e } = await bajar(c, uidDe(id, validez));
    const m = await mensajeDe({ ...d, cuerpos: new Map() }, validez);
    const html = e.html ?? null;
    const texto = html ? textoDeHtml(html) : e.text ?? "";
    return {
      ...m,
      de: remitente(e.from),
      asunto: (e.subject ?? "").trim() || "(sin asunto)",
      extracto: texto.replace(/\s+/g, " ").trim().slice(0, 200),
      para: direcciones(e.to),
      cc: direcciones(e.cc),
      en_recibidos: true,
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
  return sesion(env, "leer", async (c, validez) => {
    const { e } = await bajar(c, uidDe(id, validez));
    if (e.html) return paginaCorreo({ tipo: "html", contenido: e.html });
    return paginaCorreo(e.text ? { tipo: "texto", contenido: e.text } : null);
  });
}

/** Marca leído o no leído (\Seen). */
export async function marcarLeido(env: Cloudflare.Env, id: string, leido: boolean): Promise<void> {
  await sesion(env, "cambiar", async (c, validez) => {
    const uid = uidDe(id, validez);
    const r = await c.comando(`UID STORE ${uid} ${leido ? "+" : "-"}FLAGS.SILENT (\\Seen)`);
    // STORE de un UID que ya no existe no falla: se revisa que siga ahí.
    const hay = uidsDeBusqueda(await c.comando(`UID SEARCH UID ${uid}`));
    if (!hay.includes(uid)) throw new NoExisteIcloud("no existe");
    return r;
  });
}

/**
 * Importantes: los correos del Recibidos de las últimas 24 h (hasta `max`) que `falta(id)` diga, cada uno con el
 * inicio de su texto para Claude. Una sola sesión.
 */
export async function recientes(
  env: Cloudflare.Env,
  falta: (ids: string[]) => Promise<Set<string>>,
  op: { ahoraMs: number; max?: number; maxTexto?: number },
): Promise<{ m: Mensaje; texto: string }[]> {
  return sesion(env, "leer", async (c, validez) => {
    const uids = uidsDeBusqueda(await c.comando(`UID SEARCH SINCE ${fechaImap(op.ahoraMs - 86_400_000)}`)).sort((a, b) => b - a);
    const desde = op.ahoraMs - 86_400_000;
    const pendientes = await falta(uids.map((u) => idDe(validez, u)));
    const elegidos = uids.filter((u) => pendientes.has(idDe(validez, u))).slice(0, op.max ?? 20);
    if (!elegidos.length) return [];
    const datos = datosDeFetch(await c.comando(`UID FETCH ${elegidos.join(",")} (UID FLAGS INTERNALDATE BODY.PEEK[]<0.60000>)`));
    const salida: { m: Mensaje; texto: string }[] = [];
    for (const d of datos) {
      const e = await PostalMime.parse(d.cuerpos.get("BODY[]") ?? new Uint8Array());
      const id = idDe(validez, d.uid);
      const fecha = isoDeInternal(d.fecha) ?? new Date(op.ahoraMs).toISOString();
      if (Date.parse(fecha) < desde) continue; // SINCE compara solo el día
      const texto = (e.html ? textoDeHtml(e.html) : e.text ?? "").replace(/[ \t\r\f\v]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
      salida.push({
        m: { id, hilo: id, de: remitente(e.from), asunto: (e.subject ?? "").trim() || "(sin asunto)", fecha, extracto: "", no_leido: true, estrella: false },
        texto: texto.slice(0, op.maxTexto ?? 1500),
      });
    }
    return salida;
  });
}

// --- Servidor IMAP simulado (local y pruebas): correos inventados, en memoria mientras viva el Worker.

type CorreoSimulado = { uid: number; flags: Set<string>; fecha: number; crudo: string };
let buzonSimulado: CorreoSimulado[] | null = null;
export const VALIDEZ_SIMULADA = "1700000000";

/** Solo pruebas: vuelve a los correos inventados de inicio (con fechas contadas desde `ahoraMs`). */
export function reiniciarIcloudSimulado(ahoraMs = Date.now()) {
  const h = (n: number) => ahoraMs - n * 3_600_000;
  // `resto`: las demás cabeceras, una línea en blanco y el cuerpo.
  const correo = (de: string, asunto: string, fecha: number, resto: string) =>
    [`From: ${de}`, "To: Alejandro <alejandro@icloud.simulado>", `Subject: ${asunto}`, `Date: ${new Date(fecha).toUTCString()}`,
      `Message-ID: <${fecha}@simulado>`, "MIME-Version: 1.0", resto].join("\r\n");
  buzonSimulado = [
    { uid: 101, flags: new Set(["\\Seen"]), fecha: h(200), crudo: correo("Club Deportivo <avisos@club.example>", "Cuota de diciembre", h(200), 'Content-Type: text/plain; charset="utf-8"\r\n\r\nTu cuota de diciembre ya está disponible.') },
    { uid: 102, flags: new Set(), fecha: h(30), crudo: correo("Banco Ejemplo <alertas@banco.example>", "=?UTF-8?B?Q2FyZ28gcG9yIGF1dG9yaXphcjogJDQsNTAw?=", h(30), 'Content-Type: text/html; charset="utf-8"\r\n\r\n<p>Hay un <b>cargo por autorizar</b> de $4,500 en tu tarjeta.</p><img src="https://banco.example/logo.png">') },
    { uid: 103, flags: new Set(["\\Seen"]), fecha: h(5), crudo: correo("Laura Méndez <laura@familia.example>", "Fotos del domingo", h(5),
      'Content-Type: multipart/mixed; boundary="xyz"\r\n\r\n--xyz\r\nContent-Type: text/plain; charset="utf-8"\r\n\r\nTe mando las fotos del domingo.\r\n--xyz\r\nContent-Type: image/jpeg; name="foto.jpg"\r\nContent-Disposition: attachment; filename="foto.jpg"\r\nContent-Transfer-Encoding: base64\r\n\r\n/9j/4AAQSkZJRgABAQ==\r\n--xyz--') },
    { uid: 104, flags: new Set(), fecha: h(1), crudo: correo("Tienda en Línea <ofertas@tienda.example>", "Solo hoy: 30% de descuento", h(1), 'List-Unsubscribe: <https://tienda.example/baja>\r\nContent-Type: text/plain; charset="utf-8"\r\n\r\nAprovecha el 30% en toda la tienda.') },
  ];
}

function internal(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getUTCDate())}-${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()]}-${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} +0000`;
}

function servidorSimulado(): Transporte {
  if (!buzonSimulado) reiniciarIcloudSimulado();
  const buzon = buzonSimulado as CorreoSimulado[];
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
    if (/^(SELECT|EXAMINE) INBOX/i.test(cmd)) { mandar(`* ${buzon.length} EXISTS\r\n* OK [UIDVALIDITY ${VALIDEZ_SIMULADA}] UIDs\r\n`); return ok(); }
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
      if (/UNSEEN/i.test(q)) lista = lista.filter((x) => !x.flags.has("\\Seen"));
      const uid = /UID (\d+)/i.exec(q);
      if (uid) lista = lista.filter((x) => x.uid === Number(uid[1]));
      mandar(`* SEARCH${lista.map((x) => ` ${x.uid}`).join("")}\r\n`);
      return ok();
    }
    m = /^UID FETCH (\S+) \((.*)\)$/i.exec(cmd);
    if (m) {
      const uids = conjunto(m[1]);
      const items = m[2];
      for (const x of buzon.filter((y) => uids.includes(y.uid))) {
        const partes: (string | Uint8Array)[] = [`* ${x.uid - 100} FETCH (UID ${x.uid} FLAGS (${[...x.flags].join(" ")}) INTERNALDATE "${internal(x.fecha)}"`];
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
    m = /^UID STORE (\d+) ([+-])FLAGS\.SILENT \((.*)\)$/i.exec(cmd);
    if (m) {
      const x = buzon.find((y) => y.uid === Number(m?.[1]));
      for (const f of m[3].split(" ")) if (x) { if (m[2] === "+") x.flags.add(f); else x.flags.delete(f); }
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
