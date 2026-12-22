// Google y Gmail de mentira para el Correo: solo con CORREO_SIMULADO = "1" (vista previa local y pruebas). Responde
// como las rutas reales que usa `gmail.ts` (token, revocar, perfil, lista y metadatos de un mensaje), con correos
// inventados cuya edad se cuenta desde ahora. Nada de aquí es de Alejandro.
type Ficticio = { recibidos?: boolean; papelera?: boolean; adjunto?: { nombre: string; datos: string }; adjuntos?: string[]; id: string; de: string; asunto: string; extracto: string; horas: number; cat: "principal" | "promo" | "avisos"; no_leido: boolean; estrella: boolean };

const ORIGINALES: Ficticio[] = [
  { id: "s01", de: '"Distribuidores Hycite" <avisos@hycite.com>', asunto: "Estado de cuenta de noviembre", extracto: "Adjuntamos el estado de cuenta del periodo. Cualquier duda, escríbanos.", horas: 2, cat: "principal", no_leido: true, estrella: false },
  { id: "s02", de: '"Oficina" <oficina@ejemplo.com>', asunto: "Depósitos de la semana", extracto: "Te paso los depósitos que llegaron hoy para que los revises &amp; confirmes.", horas: 5, cat: "principal", no_leido: true, estrella: true },
  { id: "s03", de: '"Royal Prestige" <noticias@royalprestige.com>', asunto: "Lanzamiento de la línea 2027", extracto: "Conoce los productos nuevos y las fechas de la convención.", horas: 26, cat: "promo", no_leido: false, estrella: false },
  { id: "s04", de: '"Distribuidor Norte" <distribuidor.norte@ejemplo.com>', asunto: "Pedido de la semana", extracto: "Quedó listo el pedido; ¿lo recogemos el lunes?", horas: 30, cat: "principal", no_leido: false, estrella: false },
  { id: "s05", de: '"Tienda en línea" <ofertas@tienda.ejemplo>', asunto: "Solo hoy: 40% en electrónica", extracto: "Aprovecha las ofertas de fin de semana antes de que se acaben.", horas: 3, cat: "promo", no_leido: true, estrella: false },
  { id: "s06", de: '"Banco Ejemplo" <alertas@banco.ejemplo>', asunto: "Se realizó un cargo a tu tarjeta", extracto: "Cargo por $1,250.00 en COMERCIO EJEMPLO. Si no lo reconoces, llámanos.", horas: 1, cat: "avisos", no_leido: true, estrella: false },
  { id: "s07", de: '"Paquetería" <envios@paqueteria.ejemplo>', asunto: "Tu paquete va en camino", extracto: "El envío 123456 llega mañana entre 9:00 y 14:00.", horas: 20, cat: "avisos", no_leido: false, estrella: false },
  { id: "s08", de: '"Boletín de negocios" <boletin@noticias.ejemplo>', asunto: "Las 5 noticias de la semana", extracto: "Lo que pasó en los mercados, en cinco minutos de lectura.", horas: 50, cat: "promo", no_leido: false, estrella: false },
  { id: "s09", de: '"Red social" <notificaciones@red.ejemplo>', asunto: "Tienes 3 notificaciones nuevas", extracto: "A 3 personas les gustó tu publicación.", horas: 8, cat: "avisos", no_leido: true, estrella: false },
  { id: "s10", de: '"Distribuidores Hycite" <avisos@hycite.com>', asunto: "Cierre de mes: fechas", extracto: "Recordatorio de las fechas de cierre del mes de diciembre.", horas: 24 * 12, cat: "principal", no_leido: false, estrella: true },
  { id: "s11", de: '"Aerolínea" <reservas@aerolinea.ejemplo>', asunto: "Confirmación de tu vuelo", extracto: "Tu reservación ABC123 está confirmada. Documenta en línea 24 h antes.", horas: 24 * 9, cat: "avisos", no_leido: false, estrella: false },
  { id: "s12", de: '"Cursos en línea" <hola@cursos.ejemplo>', asunto: "Tu certificado está listo", extracto: "Felicidades por terminar el curso. Descarga tu certificado.", horas: 24 * 20, cat: "promo", no_leido: true, estrella: false },
  { id: "s13", de: "contabilidad@ejemplo.com", asunto: "Facturas pendientes", extracto: "Faltan tres facturas de noviembre para cerrar la contabilidad.", horas: 24 * 40, cat: "principal", no_leido: false, estrella: true },
];

// Estado que cambian "leído", "pendiente", "archivar" y "papelera" (por isolate). Las pruebas lo reinician.
let FICTICIOS: Ficticio[] = ORIGINALES.map((f) => ({ ...f, recibidos: true }));
// Lo que "envió" responder: el raw que llegó a messages/send, para que las pruebas lo revisen. Nada sale de aquí.
// `ms`: cuándo; sale en su conversación como un mensaje con la etiqueta SENT (Pendientes: "ya contestó").
let ENVIADOS: { raw: string; threadId: string; ms: number }[] = [];
export const enviadosSimulados = () => ENVIADOS;
// Cuántas llamadas recibió "Gmail" (las pruebas cuidan el límite de 50 subrequests del plan gratis).
let LLAMADAS = 0;
export const llamadasGmailSimuladas = () => LLAMADAS;
export function reiniciarSimulado(): void {
  FICTICIOS = ORIGINALES.map((f) => ({ ...f, recibidos: true }));
  ENVIADOS = [];
  LLAMADAS = 0;
}
/** Pruebas: un correo inventado más, en Recibidos. */
export function agregarSimulado(f: Ficticio): void {
  FICTICIOS.push({ recibidos: true, ...f });
}
/** Pruebas: cambia un correo inventado (edad, estrella, categoría…). */
export function ajustarSimulado(id: string, cambios: Partial<Omit<Ficticio, "id">>): void {
  const f = FICTICIOS.find((x) => x.id === id);
  if (f) Object.assign(f, cambios);
}
/** Pruebas: Alejandro contestó la conversación de un correo (desde el iPhone, por ejemplo) a la hora `ms`. */
export function contestarSimulado(id: string, ms = Date.now()): void {
  ENVIADOS.push({ raw: "", threadId: `h-${id}`, ms });
}

const b64 = (t: string) => btoa(String.fromCharCode(...new TextEncoder().encode(t))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
/** El cuerpo de cada correo inventado: s01 con imagen de internet y un PDF adjunto; s02 solo texto; el resto, HTML sencillo. */
function cuerpo(f: Ficticio) {
  const cabeceras = [
    { name: "From", value: f.de },
    { name: "To", value: "alejandro@ejemplo.com" },
    { name: "Subject", value: f.asunto },
    { name: "Message-ID", value: `<${f.id}@simulado.ejemplo>` },
    // s01 con copia a otra persona (para "Responder a todos"); s05 con Reply-To.
    ...(f.id === "s01" ? [{ name: "Cc", value: '"Contabilidad" <contabilidad@ejemplo.com>, alejandro@ejemplo.com' }] : []),
    ...(f.id === "s05" ? [{ name: "Reply-To", value: "respuestas@tienda.ejemplo" }] : []),
  ];
  if (f.id === "s02") {
    return { mimeType: "text/plain", headers: [...cabeceras, { name: "Content-Type", value: "text/plain; charset=UTF-8" }], body: { size: 90, data: b64(`Hola:\n\n${f.extracto.replace("&amp;", "&")}\n\nSaludos,\nOficina`) } };
  }
  const imagen = f.id === "s01" || f.cat === "promo" ? `<p><img src="https://imagenes.ejemplo/logo.png" alt="Logo" width="120"></p>` : "";
  const html = `<div style="font-family:Arial;color:#222">${imagen}<h2 style="color:#0E2350">${f.asunto}</h2><p>${f.extracto}</p><p><a href="https://ejemplo.com/detalle">Ver detalle</a></p><script>alert(1)</script></div>`;
  const alternativa = {
    mimeType: "multipart/alternative",
    parts: [
      { partId: "0.0", mimeType: "text/plain", headers: [{ name: "Content-Type", value: "text/plain; charset=UTF-8" }], body: { size: 40, data: b64(f.extracto) } },
      { partId: "0.1", mimeType: "text/html", headers: [{ name: "Content-Type", value: "text/html; charset=UTF-8" }], body: { size: html.length, data: b64(html) } },
    ],
  };
  // Publicidad y avisos traen List-Unsubscribe, como los boletines reales (en Gmail sale "Anular suscripción").
  const baja = f.cat === "principal" ? [] : [{ name: "List-Unsubscribe", value: "<https://ejemplo.com/baja>" }];
  // Parámetros financieros: un correo con un adjunto inventado por la prueba (datos en base64url).
  if (f.adjunto) {
    return {
      mimeType: "multipart/mixed",
      headers: cabeceras,
      parts: [{ partId: "0", ...alternativa }, { partId: "1", mimeType: "application/octet-stream", filename: f.adjunto.nombre, body: { size: f.adjunto.datos.length, attachmentId: `adj-${f.id}` } }],
    };
  }
  // Corte desde el correo de Muse: varios adjuntos, solo con nombre (el Worker no los baja).
  if (f.adjuntos) {
    return {
      mimeType: "multipart/mixed",
      headers: cabeceras,
      parts: [{ partId: "0", ...alternativa }, ...f.adjuntos.map((nombre, i) => ({ partId: String(i + 1), mimeType: "application/vnd.ms-excel", filename: nombre, body: { size: 1000, attachmentId: `x${i}-${f.id}` } }))],
    };
  }
  if (f.id !== "s01") return { ...alternativa, headers: [...cabeceras, ...baja] };
  return {
    mimeType: "multipart/mixed",
    headers: cabeceras,
    parts: [{ partId: "0", ...alternativa }, { partId: "1", mimeType: "application/pdf", filename: "Estado_de_cuenta.pdf", body: { size: 48213, attachmentId: "adj1" } }],
  };
}

/** El permiso y el acceso de mentira que da el token simulado (las pruebas revisan que no queden en claro en D1). */
const PERMISO = "permiso-simulado";
const ACCESO = "acceso-simulado";

const json = (datos: unknown, status = 200) => new Response(JSON.stringify(datos), { status, headers: { "Content-Type": "application/json" } });

function correoDe(de: string): string {
  return (/<([^>]+)>/.exec(de)?.[1] ?? de).toLowerCase();
}

/** Lo que entiende de la búsqueda: lo que arma `consultaGmail`, y nada más. */
function coincide(f: Ficticio, q: string): boolean {
  const desde = (grupo: string) => grupo.split(" OR ").some((t) => correoDe(f.de).endsWith(t.trim().toLowerCase()));
  const incluir = /(?:^| )from:\(([^)]*)\)/.exec(q);
  if (incluir && !desde(incluir[1])) return false;
  // Puede haber dos: la lista de Trabajo y el filtro de correos (19-dic-2026).
  for (const excluir of q.matchAll(/-from:\(([^)]*)\)/g)) if (desde(excluir[1])) return false;
  if (f.papelera && !/(?:^| )in:trash/.test(q)) return false; // como Gmail: la papelera no sale en las búsquedas
  if (q.includes("in:inbox") && !f.recibidos) return false;
  if (q.includes("is:starred") && !f.estrella) return false;
  if (q.includes("is:unread") && !f.no_leido) return false;
  // "-category:x" excluye (Importantes); "category:x" sola exige. Los inventados no tienen "social": son "avisos".
  if (/(?:^| )-category:promotions/.test(q) && f.cat === "promo") return false;
  if (/(?:^| )category:promotions/.test(q) && f.cat !== "promo") return false;
  if (/(?:^| |\{)category:updates/.test(q) && f.cat !== "avisos") return false;
  if (q.includes("has:attachment") && !f.adjunto && !f.adjuntos && f.id !== "s01") return false;
  // subject:"frase" (Corte desde el correo de Muse).
  const frase = /subject:"([^"]+)"/.exec(q);
  if (frase && !f.asunto.toLowerCase().includes(frase[1].toLowerCase())) return false;
  // subject:("A" OR "B"): alguna de las frases en el asunto (Parámetros financieros).
  const asunto = /subject:\(([^)]*)\)/.exec(q);
  if (asunto) {
    const frases = [...asunto[1].matchAll(/"([^"]+)"/g)].map((x) => x[1].toLowerCase());
    if (!frases.some((x) => f.asunto.toLowerCase().includes(x))) return false;
  }
  const dias = /newer_than:(\d+)d/.exec(q);
  if (dias && f.horas > Number(dias[1]) * 24) return false;
  return true;
}

const etiquetas = (f: Ficticio) => [
  ...(f.cat === "promo" ? ["CATEGORY_PROMOTIONS"] : f.cat === "avisos" ? ["CATEGORY_UPDATES"] : []),
  ...(f.no_leido ? ["UNREAD"] : []),
  ...(f.estrella ? ["STARRED"] : []),
  ...(f.recibidos ? ["INBOX"] : []),
];

export async function fetchSimulado(url: string, init?: RequestInit): Promise<Response> {
  const u = new URL(url);
  if (u.hostname === "oauth2.googleapis.com" && u.pathname === "/token") {
    const p = new URLSearchParams(String(init?.body ?? ""));
    if (p.get("grant_type") === "authorization_code") {
      if (p.get("code") !== "simulado") return json({ error: "invalid_grant" }, 400);
      return json({
        access_token: ACCESO,
        expires_in: 3600,
        refresh_token: PERMISO,
        scope: "https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/spreadsheets.readonly",
      });
    }
    return json({ access_token: ACCESO, expires_in: 3600 });
  }
  if (u.hostname === "oauth2.googleapis.com" && u.pathname === "/revoke") return json({});
  if (u.hostname === "www.googleapis.com" && u.pathname === "/calendar/v3/calendars/primary/events") return eventosSimulados(u);
  if (u.hostname !== "gmail.googleapis.com") return json({ error: "simulado" }, 404);
  LLAMADAS++;
  const ruta = u.pathname.replace("/gmail/v1/users/me", "");
  if (ruta === "/profile") return json({ emailAddress: "alejandro@ejemplo.com" });
  if (ruta === "/messages") {
    const todos = FICTICIOS.filter((f) => coincide(f, u.searchParams.get("q") ?? "")).sort((a, b) => a.horas - b.horas);
    const desde = Number(u.searchParams.get("pageToken") ?? 0);
    const max = Number(u.searchParams.get("maxResults") ?? 20);
    const pagina = todos.slice(desde, desde + max);
    // Como Google (15-dic-2026): con `fields` y sin resultados responde 200 con el cuerpo vacío, no con "{}".
    if (!pagina.length && u.searchParams.has("fields")) return new Response("", { status: 200 });
    return json({
      messages: pagina.map((f) => ({ id: f.id, threadId: `h-${f.id}` })),
      ...(desde + max < todos.length ? { nextPageToken: String(desde + max) } : {}),
    });
  }
  const modificar = /^\/(messages|threads)\/([^/]+)\/modify$/.exec(ruta);
  if (modificar && init?.method === "POST") {
    const id = modificar[1] === "threads" ? modificar[2].replace(/^h-/, "") : modificar[2];
    const f = FICTICIOS.find((x) => x.id === id);
    if (!f) return json({ error: "no existe" }, 404);
    const { addLabelIds = [], removeLabelIds = [] } = JSON.parse(String(init.body ?? "{}")) as { addLabelIds?: string[]; removeLabelIds?: string[] };
    for (const [lista, valor] of [[addLabelIds, true], [removeLabelIds, false]] as const) {
      if (lista.includes("UNREAD")) f.no_leido = valor;
      if (lista.includes("STARRED")) f.estrella = valor;
      if (lista.includes("INBOX")) f.recibidos = valor;
    }
    return json({ id: f.id });
  }
  if (ruta === "/messages/send" && init?.method === "POST") {
    const { raw = "", threadId = "" } = JSON.parse(String(init.body ?? "{}")) as { raw?: string; threadId?: string };
    ENVIADOS.push({ raw, threadId, ms: Date.now() });
    return json({ id: `enviado-${ENVIADOS.length}`, threadId });
  }
  const papelera = /^\/threads\/h-([^/]+)\/(trash|untrash)$/.exec(ruta);
  if (papelera && init?.method === "POST") {
    const f = FICTICIOS.find((x) => x.id === papelera[1]);
    if (!f) return json({ error: "no existe" }, 404);
    f.papelera = papelera[2] === "trash";
    return json({ id: `h-${f.id}` });
  }
  // Una conversación (Pendientes): el correo inventado y lo que Alejandro contestó en ella.
  const hilo = /^\/threads\/h-([^/]+)$/.exec(ruta);
  if (hilo && (init?.method ?? "GET") === "GET") {
    const f = FICTICIOS.find((x) => x.id === hilo[1]);
    if (!f || f.papelera) return json({ error: "no existe" }, 404);
    const enviados = ENVIADOS.filter((e) => e.threadId === `h-${f.id}`).map((e) => ({ labelIds: ["SENT"], internalDate: String(e.ms) }));
    return json({ messages: [{ labelIds: etiquetas(f), internalDate: String(Date.now() - f.horas * 3_600_000) }, ...enviados] });
  }
  const adj = /^\/messages\/([^/]+)\/attachments\/adj-([^/]+)$/.exec(ruta);
  if (adj) {
    const fa = FICTICIOS.find((x) => x.id === adj[1] && x.adjunto);
    return fa ? json({ data: fa.adjunto!.datos, size: fa.adjunto!.datos.length }) : json({ error: "no existe" }, 404);
  }
  const m = /^\/messages\/([^/]+)$/.exec(ruta);
  const f = m && FICTICIOS.find((x) => x.id === m[1]);
  if (!f) return json({ error: "no existe" }, 404);
  return json({
    id: f.id,
    threadId: `h-${f.id}`,
    labelIds: etiquetas(f),
    snippet: f.extracto,
    internalDate: String(Date.now() - f.horas * 3_600_000),
    payload: u.searchParams.get("format") === "full"
      ? cuerpo(f)
      : u.searchParams.has("metadataHeaders") ? { headers: cuerpo(f).headers } : { headers: [{ name: "From", value: f.de }, { name: "Subject", value: f.asunto }] },
  });
}

/**
 * Agenda de mentira (resumen de las 6:00): tres eventos del día que pide `timeMin` (hora de CDMX) y uno cancelado que
 * no debe salir; si pide varios días (hoy y los próximos, en el resumen), además uno el tercer día del rango (pasado
 * mañana). `llamadasAgendaSimuladas` cuenta las consultas. Con AGENDA_SIMULADA = "no_activada" contesta
 * como Google cuando falta activar Calendar en Google Cloud.
 */
let AGENDA_SIMULADA: "ok" | "no_activada" | "sin_permiso" = "ok";
let LLAMADAS_AGENDA = 0;
export const llamadasAgendaSimuladas = () => LLAMADAS_AGENDA;
export function fijarAgendaSimulada(modo: typeof AGENDA_SIMULADA): void {
  AGENDA_SIMULADA = modo;
}

function eventosSimulados(u: URL): Response {
  LLAMADAS_AGENDA++;
  if (AGENDA_SIMULADA === "no_activada")
    return json({ error: { code: 403, message: "Google Calendar API has not been used in project 1 before or it is disabled.", errors: [{ reason: "accessNotConfigured" }] } }, 403);
  if (AGENDA_SIMULADA === "sin_permiso")
    return json({ error: { code: 403, message: "Request had insufficient authentication scopes.", errors: [{ reason: "insufficientPermissions" }] } }, 403);
  const dia = (u.searchParams.get("timeMin") ?? "2026-12-14T00:00:00-06:00").slice(0, 10);
  // Varios días (hoy y las fechas cercanas de Pendientes): los de hoy y uno más el tercer día del rango.
  const varios = (u.searchParams.get("timeMax") ?? "").slice(0, 10) > dia;
  const tercero = new Date(Date.parse(`${dia}T12:00:00Z`) + 2 * 86_400_000).toISOString().slice(0, 10);
  return json({
    items: [
      { status: "confirmed", summary: "Pago de la renta", start: { date: dia }, end: { date: dia } },
      { status: "confirmed", summary: "Junta de líderes", location: "Oficina Boulevares", start: { dateTime: `${dia}T09:00:00-06:00` }, end: { dateTime: `${dia}T10:30:00-06:00` } },
      { status: "cancelled", summary: "Comida cancelada", start: { dateTime: `${dia}T14:00:00-06:00` }, end: { dateTime: `${dia}T15:00:00-06:00` } },
      {
        status: "confirmed", summary: "Llamada que rechacé", start: { dateTime: `${dia}T16:00:00-06:00` }, end: { dateTime: `${dia}T16:30:00-06:00` },
        attendees: [{ self: true, responseStatus: "declined" }],
      },
      { status: "confirmed", summary: "Zoom TMR", start: { dateTime: `${dia}T19:00:00-06:00` }, end: { dateTime: `${dia}T20:00:00-06:00` } },
      ...(varios
        ? [{ status: "confirmed", summary: "Revisión de inventario", start: { dateTime: `${tercero}T10:00:00-06:00` }, end: { dateTime: `${tercero}T11:00:00-06:00` } }]
        : []),
    ],
  });
}
