// Rutas del Correo (12-dic-2026, parte 1: conectar Gmail y bandeja de solo lectura). Todas con sesión, menos la vuelta
// de Google (`/correo/oauth/callback`), que llega como navegación del navegador y se valida con el state de un solo uso.
import { entra, exclusionGmail, guardarFiltro, leerFiltro, validarFiltro } from "./correo-filtro";
import { Hono } from "hono";
import { exigirSesion } from "./auth";
import {
  ErrorGmail,
  SECCIONES,
  SinGmail,
  completarConexion,
  configurado,
  consultaGmail,
  cuenta,
  tieneAgenda,
  tieneHojas,
  NoExiste,
  cambiarHilo,
  desconectar,
  firmaVer,
  firmaVerValida,
  idValido,
  leer,
  listar,
  paginaDe,
  tomarState,
  urlConectar,
  type ListaTrabajo,
  type Seccion,
  ACCIONES_LOTE,
  MAX_LOTE,
  lote,
  type AccionLote,
  CambioDestinatarios,
  responder,
  leerTrabajo,
  sinLeer as sinLeerGmail,
} from "./gmail";
import { cspCorreo } from "./gmail-mime";
import * as icloud from "./icloud";
import { claudeListo } from "./importantes";
import { ahoraISO } from "./util";

type Ambiente = { Bindings: Cloudflare.Env; Variables: { sesionHash: string } };

const CLAVE_TRABAJO = "correo_trabajo";
const MAX_DOMINIOS = 50;
const MAX_REMITENTES = 200;
const DOMINIO = /^(?=.{3,253}$)[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/;
const CORREO = /^[a-z0-9._%+-]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/;
const PAGINA = /^[A-Za-z0-9_-]{1,200}$/;

export const correo = new Hono<Ambiente>();

const redireccion = (url: string) => `${new URL(url).origin}/correo/oauth/callback`;

correo.get("/correo/estado", exigirSesion, async (c) => {
  const cta = await cuenta(c.env);
  return c.json({
    configurado: configurado(c.env),
    conectado: Boolean(cta),
    correo: cta?.correo ?? null,
    conectado_en: cta?.conectado ?? null,
    agenda: tieneAgenda(cta),
    hojas: tieneHojas(cta),
  });
});

// El link a la pantalla de permiso de Google. La app lo pide al pintar "Conectar Gmail" y lo pone en un <a>, así el
// toque abre Google sin que Safari lo bloquee como ventana emergente. Vale 10 min y un solo uso.
correo.post("/correo/conectar", exigirSesion, async (c) => {
  if (!configurado(c.env)) return c.json({ error: "Falta configurar Google en el Worker", campo: "google" }, 503);
  return c.json({ url: await urlConectar(c.env, redireccion(c.req.url)) });
});

/** Página simple de la vuelta de Google: dice qué pasó y lleva de regreso a la app. */
function pagina(c: { env: Cloudflare.Env }, ok: boolean, texto: string) {
  const esc = (s: string) => s.replace(/[&<>"]/g, (x) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[x] as string);
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Correo · CHASEP Reportes</title><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f4f6f9;color:#0b2545;font:16px/1.5 -apple-system,system-ui,sans-serif}
main{max-width:22rem;margin:1.5rem;padding:1.75rem;background:#fff;border:1px solid #d5dbe3;border-radius:16px;text-align:center}
h1{font-size:1.25rem;margin:0 0 .5rem}p{margin:0 0 1.25rem;color:#44546a}
a{display:inline-block;padding:.7rem 1.2rem;border-radius:10px;background:#0b3d91;color:#fff;text-decoration:none;font-weight:600}
</style></head><body><main><h1>${ok ? "Gmail conectado" : "No se pudo conectar Gmail"}</h1><p>${esc(texto)}</p>
<a href="${esc(c.env.APP_ORIGIN)}/#/correo">Volver a la app</a></main></body></html>`;
  return new Response(html, {
    status: ok ? 200 : 400,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}

correo.get("/correo/oauth/callback", async (c) => {
  const state = c.req.query("state") ?? "";
  const verificador = state ? await tomarState(c.env, state) : null;
  if (!verificador) return pagina(c, false, "El link para conectar ya venció o ya se usó. Vuelve a tocar «Conectar Gmail» en la app.");
  if (c.req.query("error")) return pagina(c, false, "No diste el permiso en Google. Puedes intentarlo de nuevo desde la app.");
  const codigo = c.req.query("code") ?? "";
  if (!codigo) return pagina(c, false, "Google no mandó el código. Vuelve a intentarlo desde la app.");
  try {
    const cta = await completarConexion(c.env, codigo, verificador, redireccion(c.req.url));
    return pagina(c, true, `La app ya puede leer ${cta}. Cierra esta ventana y vuelve a la app.`);
  } catch (e) {
    console.error("correo conectar", e instanceof Error ? e.message : e);
    return pagina(c, false, "Google no aceptó la conexión. Vuelve a intentarlo desde la app.");
  }
});

correo.post("/correo/desconectar", exigirSesion, async (c) => {
  await desconectar(c.env);
  return c.json({ ok: true });
});

correo.get("/correo/trabajo", exigirSesion, async (c) => c.json(await leerTrabajo(c.env)));

correo.put("/correo/trabajo", exigirSesion, async (c) => {
  const cuerpo = (await c.req.json().catch(() => null)) as { dominios?: unknown; remitentes?: unknown } | null;
  const error = (campo: string, texto: string) => c.json({ error: texto, campo }, 400);
  if (!cuerpo || !Array.isArray(cuerpo.dominios) || !Array.isArray(cuerpo.remitentes)) return error("cuerpo", "Faltan dominios o remitentes");
  if (cuerpo.dominios.length > MAX_DOMINIOS) return error("dominios", `Hasta ${MAX_DOMINIOS} dominios`);
  if (cuerpo.remitentes.length > MAX_REMITENTES) return error("remitentes", `Hasta ${MAX_REMITENTES} remitentes`);
  const dominios: string[] = [];
  for (const d of cuerpo.dominios) {
    const v = typeof d === "string" ? d.trim().toLowerCase().replace(/^@/, "") : "";
    if (!DOMINIO.test(v)) return error("dominios", `Dominio no válido: ${String(d).slice(0, 60)}`);
    if (!dominios.includes(v)) dominios.push(v);
  }
  const remitentes: { nombre: string; correo: string }[] = [];
  for (const r of cuerpo.remitentes) {
    const o = (r ?? {}) as { nombre?: unknown; correo?: unknown };
    const correoR = typeof o.correo === "string" ? o.correo.trim().toLowerCase() : "";
    if (!CORREO.test(correoR)) return error("remitentes", `Correo no válido: ${String(o.correo ?? "").slice(0, 60)}`);
    const nombre = typeof o.nombre === "string" ? o.nombre.trim().slice(0, 80) : "";
    if (!remitentes.some((x) => x.correo === correoR)) remitentes.push({ nombre: nombre || correoR, correo: correoR });
  }
  const valor: ListaTrabajo = { dominios, remitentes };
  await c.env.DB
    .prepare("INSERT INTO config (clave, valor, actualizado) VALUES (?1, ?2, ?3) ON CONFLICT (clave) DO UPDATE SET valor = ?2, actualizado = ?3")
    .bind(CLAVE_TRABAJO, JSON.stringify(valor), ahoraISO())
    .run();
  return c.json(valor);
});

// Filtro de correos (19-dic-2026; correo-filtro.ts): qué remitentes y dominios de Gmail no entran a la app.
correo.get("/correo/filtro", exigirSesion, async (c) => c.json(await leerFiltro(c.env)));

correo.put("/correo/filtro", exigirSesion, async (c) => {
  const v = validarFiltro(await c.req.json().catch(() => null));
  if ("error" in v) return c.json(v, 400);
  await guardarFiltro(c.env, v, ahoraISO());
  return c.json(v);
});

correo.get("/correo/mensajes", exigirSesion, async (c) => {
  const seccion = c.req.query("seccion") ?? "trabajo";
  if (!SECCIONES.includes(seccion as Seccion)) return c.json({ error: "Sección desconocida", campo: "seccion" }, 400);
  const dias = Number(c.req.query("dias") ?? 7);
  if (dias !== 7 && dias !== 30) return c.json({ error: "Días: 7 o 30", campo: "dias" }, 400);
  const pagina = c.req.query("pagina") ?? null;
  if (pagina !== null && !PAGINA.test(pagina)) return c.json({ error: "Página no válida", campo: "pagina" }, 400);
  const [trabajo, filtro] = await Promise.all([leerTrabajo(c.env), leerFiltro(c.env)]);
  const q = consultaGmail(seccion as Seccion, { dias, noLeidos: c.req.query("no_leidos") === "1" }, trabajo, exclusionGmail(filtro));
  if (q === null) return c.json({ mensajes: [], siguiente: null, sin_lista: true });
  try {
    const r = await listar(c.env, q, pagina);
    return c.json(seccion === "pendientes" ? r : { ...r, mensajes: r.mensajes.filter((m) => entra(m.de.correo, filtro)) });
  } catch (e) {
    if (e instanceof SinGmail) return c.json({ error: "Gmail no está conectado", campo: "gmail" }, 409);
    if (e instanceof ErrorGmail) {
      console.error("correo listar", e.message);
      return c.json({ error: "Gmail no respondió" }, 502);
    }
    throw e;
  }
});

/** Errores de Gmail como respuesta: 409 sin cuenta, 404 si ya no existe, 502 si Gmail falla. */
function errorGmail(c: { json: (d: unknown, s: 409 | 404 | 502) => Response }, e: unknown, que: string): Response {
  if (e instanceof SinGmail) return c.json({ error: "Gmail no está conectado", campo: "gmail" }, 409);
  if (e instanceof NoExiste) return c.json({ error: "Ese correo ya no existe en Gmail" }, 404);
  if (e instanceof ErrorGmail) {
    console.error(que, e.message);
    return c.json({ error: "Gmail no respondió" }, 502);
  }
  throw e;
}

// Parte 2: leer un correo. Trae cabeceras y adjuntos, y la dirección firmada de la página con el cuerpo (iframe).
correo.get("/correo/mensajes/:id", exigirSesion, async (c) => {
  const id = c.req.param("id");
  if (!idValido(id)) return c.json({ error: "Correo no válido", campo: "id" }, 400);
  try {
    const detalle = await leer(c.env, id);
    return c.json({ ...detalle, importancia: await importanciaDe(c.env, id), ver: `/correo/ver/${id}?f=${encodeURIComponent(await firmaVer(c.env, id))}` });
  } catch (e) {
    return errorGmail(c, e, "correo leer");
  }
});

// La página del cuerpo. El iframe no manda la sesión: la firma (15 min) dice que la pidió la app. Su CSP no deja
// correr scripts ni enviar formularios, y solo con `imagenes=1` deja cargar imágenes de internet.
correo.get("/correo/ver/:id", async (c) => {
  const id = c.req.param("id");
  const firma = c.req.query("f") ?? "";
  const cabeceras = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };
  // Un id de iCloud de una carpeta de nombre largo pasa de los 40 caracteres de uno de Gmail.
  if (!(idValido(id) || icloud.esIdIcloud(id)) || !(await firmaVerValida(c.env, id, firma))) {
    return new Response("El link venció. Vuelve a abrir el correo en la app.", { status: 403, headers: { ...cabeceras, "Content-Type": "text/plain; charset=utf-8" } });
  }
  try {
    const html = icloud.esIdIcloud(id) ? await icloud.paginaDe(c.env, id) : await paginaDe(c.env, id);
    return new Response(html, {
      headers: { ...cabeceras, "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": cspCorreo(c.env.APP_ORIGIN, c.req.query("imagenes") === "1") },
    });
  } catch (e) {
    const r = icloud.esIdIcloud(id) ? errorIcloud(c, e, "icloud ver") : errorGmail(c, e, "correo ver");
    return new Response("No se pudo abrir el correo.", { status: r.status, headers: { ...cabeceras, "Content-Type": "text/plain; charset=utf-8" } });
  }
});

// Leído, pendiente (estrella) y Recibidos (archivar y deshacer) de una conversación.
correo.patch("/correo/hilos/:hilo", exigirSesion, async (c) => {
  const hilo = c.req.param("hilo");
  if (!idValido(hilo)) return c.json({ error: "Conversación no válida", campo: "hilo" }, 400);
  const b = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!b || typeof b !== "object") return c.json({ error: "Cuerpo no válido", campo: "cuerpo" }, 400);
  const cambio: { leido?: boolean; estrella?: boolean; recibidos?: boolean; mensaje?: string } = {};
  for (const k of ["leido", "estrella", "recibidos"] as const) {
    if (b[k] === undefined) continue;
    if (typeof b[k] !== "boolean") return c.json({ error: `${k}: sí o no`, campo: k }, 400);
    cambio[k] = b[k] as boolean;
  }
  if (b.mensaje !== undefined) {
    if (typeof b.mensaje !== "string" || !idValido(b.mensaje)) return c.json({ error: "Correo no válido", campo: "mensaje" }, 400);
    cambio.mensaje = b.mensaje;
  }
  if (cambio.estrella === true && !cambio.mensaje) return c.json({ error: "Falta el correo para la estrella", campo: "mensaje" }, 400);
  if (cambio.leido === undefined && cambio.estrella === undefined && cambio.recibidos === undefined) {
    return c.json({ error: "Nada que cambiar", campo: "cuerpo" }, 400);
  }
  try {
    await cambiarHilo(c.env, hilo, cambio);
    return c.json({ ok: true });
  } catch (e) {
    return errorGmail(c, e, "correo cambiar");
  }
});

// Parte 3: varias conversaciones a la vez (Publicidad y Avisos): archivar o papelera, y sus Deshacer. La app pregunta antes.
correo.post("/correo/lote", exigirSesion, async (c) => {
  const b = (await c.req.json().catch(() => null)) as { hilos?: unknown; accion?: unknown } | null;
  if (!b || typeof b !== "object") return c.json({ error: "Cuerpo no válido", campo: "cuerpo" }, 400);
  if (typeof b.accion !== "string" || !ACCIONES_LOTE.includes(b.accion as AccionLote)) return c.json({ error: "Acción no válida", campo: "accion" }, 400);
  const hilos = b.hilos;
  if (!Array.isArray(hilos) || !hilos.length || hilos.length > MAX_LOTE) {
    return c.json({ error: `Entre 1 y ${MAX_LOTE} conversaciones`, campo: "hilos" }, 400);
  }
  if (!hilos.every((h) => typeof h === "string" && idValido(h))) return c.json({ error: "Conversación no válida", campo: "hilos" }, 400);
  try {
    const r = await lote(c.env, [...new Set(hilos as string[])], b.accion as AccionLote);
    return c.json({ ok: true, ...r });
  } catch (e) {
    return errorGmail(c, e, "correo lote");
  }
});

// Parte 4: responder. La app manda el texto y los destinatarios que mostró; el Worker los vuelve a armar con el
// original y solo envía si coinciden. No hay Deshacer: la confirmación en la app es antes de llegar aquí.
const MAX_TEXTO = 20_000;
correo.post("/correo/responder", exigirSesion, async (c) => {
  const b = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!b || typeof b !== "object") return c.json({ error: "Cuerpo no válido", campo: "cuerpo" }, 400);
  if (typeof b.id !== "string" || !idValido(b.id)) return c.json({ error: "Correo no válido", campo: "id" }, 400);
  if (typeof b.texto !== "string" || !b.texto.trim()) return c.json({ error: "Escribe la respuesta", campo: "texto" }, 400);
  if (b.texto.length > MAX_TEXTO) return c.json({ error: `Hasta ${MAX_TEXTO} caracteres`, campo: "texto" }, 400);
  if (b.todos !== undefined && typeof b.todos !== "boolean") return c.json({ error: "todos: sí o no", campo: "todos" }, 400);
  const lista = (v: unknown) => (Array.isArray(v) && v.every((x) => typeof x === "string") ? (v as string[]).map((x) => x.toLowerCase()) : null);
  const para = lista(b.para);
  const cc = lista(b.cc ?? []);
  if (!para || !cc) return c.json({ error: "Destinatarios no válidos", campo: "para" }, 400);
  try {
    const r = await responder(c.env, b.id, b.texto, b.todos === true, { para, cc });
    return c.json({ ok: true, ...r });
  } catch (e) {
    if (e instanceof CambioDestinatarios) {
      return c.json({ error: "Los destinatarios ya no coinciden: abre el correo otra vez", campo: "para" }, 409);
    }
    return errorGmail(c, e, "correo responder");
  }
});

// --- Importantes (13-dic-2026): lo que Claude decidió de cada correo nuevo (importantes.ts) y la opinión de Alejandro.

type FilaImportancia = { mensaje: string; hilo: string; de_nombre: string; de_correo: string; asunto: string; recibido: string; importante: number | null; razon: string | null; opinion: "si" | "no" | null };

/** El veredicto de un correo para el lector ("¿Era importante?"), o null si no se clasificó. */
async function importanciaDe(env: Cloudflare.Env, id: string) {
  const f = await env.DB.prepare("SELECT importante, razon, opinion FROM correo_importancia WHERE mensaje = ? AND importante IS NOT NULL")
    .bind(id)
    .first<{ importante: number; razon: string | null; opinion: "si" | "no" | null }>()
    .catch(() => null);
  return f ? { importante: f.importante === 1, razon: f.razon, opinion: f.opinion } : null;
}

// La sección Importantes: lo que Claude marcó (o Alejandro dijo "Sí era"), del más nuevo al más viejo. Sale de D1:
// no pregunta a Gmail, así que un correo que ya se borró allá sigue aquí y al abrirlo dice que ya no existe.
correo.get("/correo/importantes", exigirSesion, async (c) => {
  const dias = Number(c.req.query("dias") ?? 7);
  if (dias !== 7 && dias !== 30) return c.json({ error: "Días: 7 o 30", campo: "dias" }, 400);
  const cuentaPedida = c.req.query("cuenta") ?? "gmail";
  if (cuentaPedida !== "gmail" && cuentaPedida !== "icloud") return c.json({ error: "Cuenta: gmail o icloud", campo: "cuenta" }, 400);
  const desde = new Date(Date.now() - dias * 86_400_000).toISOString();
  // Los de iCloud tienen id "ic-…" (icloud.ts); los de Gmail, no.
  const deCuenta = cuentaPedida === "icloud" ? "mensaje LIKE 'ic-%'" : "mensaje NOT LIKE 'ic-%'";
  const { results } = await c.env.DB.prepare(
    `SELECT mensaje, hilo, de_nombre, de_correo, asunto, recibido, importante, razon, opinion FROM correo_importancia
     WHERE recibido >= ? AND (importante = 1 OR opinion = 'si') AND filtrado = 0 AND ${deCuenta} ORDER BY recibido DESC LIMIT 100`,
  ).bind(desde).all<FilaImportancia>();
  // Si sigue sin leer se pregunta a Gmail / iCloud en ese momento (D1 no lo sabe). Si no contesta, sin bolita ni filtro.
  let sinLeer: Set<string> | null = null;
  try {
    if (results.length) sinLeer = cuentaPedida === "icloud" ? await icloud.sinLeer(c.env, results.map((f) => f.mensaje)) : await sinLeerGmail(c.env, dias);
  } catch (e) {
    console.error("importantes sin leer", e instanceof Error ? e.message : e);
  }
  const soloNoLeidos = c.req.query("no_leidos") === "1";
  const filas = soloNoLeidos && sinLeer ? results.filter((f) => sinLeer?.has(f.mensaje)) : results;
  return c.json({
    activo: claudeListo(c.env),
    leidos_conocidos: sinLeer !== null,
    mensajes: filas.map((f) => ({
      id: f.mensaje,
      hilo: f.hilo,
      de: { nombre: f.de_nombre, correo: f.de_correo },
      asunto: f.asunto,
      fecha: f.recibido,
      razon: f.razon,
      opinion: f.opinion,
      no_leido: sinLeer ? sinLeer.has(f.mensaje) : false,
    })),
  });
});

// "Sí era" / "No era" (o null para quitar la opinión). Solo de correos ya clasificados.
correo.patch("/correo/importantes/:id", exigirSesion, async (c) => {
  const id = c.req.param("id");
  if (!idValido(id) && !icloud.esIdIcloud(id)) return c.json({ error: "Correo no válido", campo: "id" }, 400);
  const cuerpo = (await c.req.json().catch(() => null)) as { opinion?: unknown } | null;
  const opinion = cuerpo?.opinion;
  if (opinion !== "si" && opinion !== "no" && opinion !== null) return c.json({ error: "Opinión: si, no o null", campo: "opinion" }, 400);
  const r = await c.env.DB.prepare("UPDATE correo_importancia SET opinion = ?, opinion_en = ? WHERE mensaje = ? AND importante IS NOT NULL")
    .bind(opinion, opinion === null ? null : ahoraISO(), id)
    .run();
  if (!r.meta.changes) return c.json({ error: "Ese correo no está clasificado" }, 404);
  return c.json({ ok: true, opinion });
});

// --- iCloud (13-dic-2026): el Recibidos de iCloud por IMAP (icloud.ts). Solo lectura más leído / no leído.

/** Errores de iCloud como respuesta: 409 sin credenciales (o ya no valen), 404 si ya no existe, 502 si iCloud falla. */
function errorIcloud(c: { json: (d: unknown, s: 409 | 404 | 502) => Response }, e: unknown, que: string): Response {
  if (e instanceof icloud.SinIcloud) return c.json({ error: "iCloud no está conectado", campo: "icloud" }, 409);
  if (e instanceof icloud.NoExisteIcloud) return c.json({ error: "Ese correo ya no está en iCloud" }, 404);
  if (e instanceof icloud.ErrorIcloud) {
    console.error(que, e.message);
    return c.json({ error: "iCloud no respondió" }, 502);
  }
  throw e;
}

correo.get("/correo/icloud/estado", exigirSesion, (c) =>
  c.json({ configurado: icloud.icloudConfigurado(c.env), correo: icloud.icloudConfigurado(c.env) ? icloud.correoIcloud(c.env) : null }));

correo.get("/correo/icloud/mensajes", exigirSesion, async (c) => {
  const dias = Number(c.req.query("dias") ?? 7);
  if (dias !== 7 && dias !== 30) return c.json({ error: "Días: 7 o 30", campo: "dias" }, 400);
  const pagina = c.req.query("pagina") ?? null;
  if (pagina !== null && !icloud.CURSOR.test(pagina)) return c.json({ error: "Página no válida", campo: "pagina" }, 400);
  try {
    return c.json(await icloud.listar(c.env, { dias, noLeidos: c.req.query("no_leidos") === "1", pagina }));
  } catch (e) {
    return errorIcloud(c, e, "icloud listar");
  }
});

correo.get("/correo/icloud/mensajes/:id", exigirSesion, async (c) => {
  const id = c.req.param("id");
  if (!icloud.esIdIcloud(id)) return c.json({ error: "Correo no válido", campo: "id" }, 400);
  try {
    const detalle = await icloud.leer(c.env, id);
    return c.json({ ...detalle, importancia: await importanciaDe(c.env, id), ver: `/correo/ver/${id}?f=${encodeURIComponent(await firmaVer(c.env, id))}` });
  } catch (e) {
    return errorIcloud(c, e, "icloud leer");
  }
});

correo.patch("/correo/icloud/mensajes/:id", exigirSesion, async (c) => {
  const id = c.req.param("id");
  if (!icloud.esIdIcloud(id)) return c.json({ error: "Correo no válido", campo: "id" }, 400);
  const b = (await c.req.json().catch(() => null)) as { leido?: unknown } | null;
  if (typeof b?.leido !== "boolean") return c.json({ error: "leido: sí o no", campo: "leido" }, 400);
  try {
    await icloud.marcarLeido(c.env, id, b.leido);
    return c.json({ ok: true });
  } catch (e) {
    return errorIcloud(c, e, "icloud marcar");
  }
});
