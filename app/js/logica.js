// Funciones puras: sin DOM, sin red. Todas las fechas se leen en hora de CDMX.
import { ZONA } from "./config.js";

const fmtDia = new Intl.DateTimeFormat("en-CA", { timeZone: ZONA, year: "numeric", month: "2-digit", day: "2-digit" });
const fmtHora = new Intl.DateTimeFormat("es-MX", { timeZone: ZONA, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const fmtSemana = new Intl.DateTimeFormat("es-MX", { timeZone: ZONA, weekday: "short" });
const fmtMes = new Intl.DateTimeFormat("es-MX", { timeZone: ZONA, month: "short" });
const fmtNumDia = new Intl.DateTimeFormat("es-MX", { timeZone: ZONA, day: "numeric" });

const limpiar = (t) => t.replace(".", "").toLowerCase();

/** "2026-12-03": el día calendario de CDMX. */
export function diaCDMX(fecha) {
  return fmtDia.format(new Date(fecha));
}

function diasEntre(diaA, diaB) {
  return Math.round((Date.parse(diaB) - Date.parse(diaA)) / 86400000);
}

function fechaCorta(d) {
  return `${fmtNumDia.format(d)} ${limpiar(fmtMes.format(d))}`;
}

/** ¿Llegaron archivos nuevos después de reenviarla? Solo mientras la tarjeta sigue por reenviar. */
export const cambioTrasReenvio = (card) => card?.estado === "por_reenviar" && Boolean(card.cambio_tras_reenvio);

/** "Hoy 18:38" | "Ayer 21:43" | "lun 18:46" | "2 dic" */
export function textoFecha(iso, ahora = new Date()) {
  const d = new Date(iso);
  const dif = diasEntre(diaCDMX(d), diaCDMX(ahora));
  const hora = fmtHora.format(d);
  if (dif === 0) return `Hoy ${hora}`;
  if (dif === 1) return `Ayer ${hora}`;
  if (dif > 1 && dif < 7) return `${limpiar(fmtSemana.format(d))} ${hora}`;
  return fechaCorta(d);
}

/** Agrupa tarjetas por día de CDMX, en el orden recibido. Etiqueta: "Hoy", "Ayer" o "lun 30 nov". */
export function agruparPorDia(cards, ahora = new Date()) {
  const hoy = diaCDMX(ahora);
  const grupos = [];
  const porDia = new Map();
  for (const c of cards) {
    const d = new Date(c.fecha);
    const dia = diaCDMX(d);
    let g = porDia.get(dia);
    if (!g) {
      const dif = diasEntre(dia, hoy);
      const etiqueta = dif === 0 ? "Hoy" : dif === 1 ? "Ayer" : `${limpiar(fmtSemana.format(d))} ${fechaCorta(d)}`;
      g = { dia, etiqueta, cards: [] };
      porDia.set(dia, g);
      grupos.push(g);
    }
    g.cards.push(c);
  }
  return grupos;
}

/**
 * Cuántos destinos ya marcados se marcaron a mano ("Marcar como enviado": el ✓ sin compartir nada desde la app;
 * `marcado_por` = `mano`) y si son todos los marcados.
 */
export function marcasAMano(card) {
  const marcados = (card.destinos ?? []).filter((d) => d.marcado_en);
  const aMano = marcados.filter((d) => d.marcado_por === "mano").length;
  return { aMano, todas: aMano > 0 && aMano === marcados.length };
}

/** "Marcado a mano" (todos los marcados), "2 a mano" (algunos) o "" (ninguno): lo que dice el Historial. */
export function textoAMano(card) {
  const { aMano, todas } = marcasAMano(card);
  return todas ? "Marcado a mano" : aMano > 0 ? `${aMano} a mano` : "";
}

/** "1 de 3", "✓ Reenviado" o "✓ Marcado a mano" (todos marcados) o "" (ninguno, o un solo destino pendiente). */
export function progresoDestinos(card) {
  const destinos = card.destinos ?? [];
  const total = destinos.length;
  const hechos = destinos.filter((d) => d.marcado_en).length;
  let texto = "";
  if (total > 0 && hechos === total) texto = marcasAMano(card).todas ? "✓ Marcado a mano" : "✓ Reenviado";
  else if (hechos > 0) texto = `${hechos} de ${total}`;
  return { hechos, total, texto };
}

/** {PNG: 7, PDF: 2} -> "7 PNG · 2 PDF" */
export function resumenArchivos(porTipo) {
  return Object.entries(porTipo ?? {}).map(([tipo, n]) => `${n} ${tipo}`).join(" · ");
}

/** Cerrar la hoja de compartir sin enviar no es un error. */
export function clasificarErrorCompartir(error) {
  return error?.name === "AbortError" ? "cancelado" : "fallo";
}

const VACIOS = {
  todo: "No hay tarjetas en la bandeja",
  por_reenviar: "Nada por reenviar",
  reenviadas: "Todavía no hay reenviados",
  avisos: "Sin avisos",
};

/** Texto de la bandeja vacía para cada filtro de la API. */
export function mensajeFiltro(filtro) {
  return VACIOS[filtro] ?? VACIOS.todo;
}

/** "ab12cd34" -> "AB12-CD34": mayúsculas, sin espacios ni guiones, 8 caracteres como máximo. */
export function formatearCodigo(texto) {
  const limpio = String(texto ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 8);
  return limpio.length > 4 ? `${limpio.slice(0, 4)}-${limpio.slice(4)}` : limpio;
}

export function codigoCompleto(texto) {
  return formatearCodigo(texto).replace("-", "").length === 8;
}

/** Nombre sugerido del equipo según el user agent: "iPhone" o "Mac" (también iPad y Android). */
export function nombreEquipo(userAgent) {
  const ua = String(userAgent ?? "");
  if (/iPhone|iPod/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return "Android";
  if (/Macintosh|Mac OS X/.test(ua)) return "Mac";
  return "Equipo";
}

/**
 * Al abrir la app o al volver a ella: ¿entra sin pedir Face ID / Touch ID?
 * - Equipo recordado (7-dic-2026): con sesión guardada entra siempre, sin plazo. La sesión no vence sola; si se cerró
 *   desde otro equipo, el Worker responde 401 y `pedir` bloquea la app.
 * - Sin sesión, la entrada sin red (solo lectura) dura `limiteMs` desde la mayor entre `ocultoDesde` (se ocultó una
 *   ventana) y `visibleEn` (otra seguía visible).
 * → "sesion" | "solo-lectura" | null (pedir Face ID / Touch ID)
 */
export function sigueDesbloqueada({ sesion, soloLectura, ocultoDesde, visibleEn = null, ahora, limiteMs }) {
  if (sesion && typeof sesion.token === "string" && sesion.token) return "sesion";
  if (!soloLectura) return null;
  const horas = [ocultoDesde, visibleEn].filter((n) => typeof n === "number" && Number.isFinite(n));
  if (!horas.length) return null;
  const fuera = ahora - Math.max(...horas);
  return fuera < 0 || fuera >= limiteMs ? null : "solo-lectura";
}

/** Texto en español para un error de la ceremonia de passkey o de la API. */
export function mensajeErrorPasskey(err, contexto) {
  const nombre = err?.name;
  if (nombre === "InvalidStateError" && contexto === "alta") {
    return "Este equipo ya tiene la passkey (iCloud): usa Desbloquear";
  }
  if (nombre === "NotAllowedError" || nombre === "AbortError") {
    return "Se canceló o se agotó el tiempo. Intenta de nuevo.";
  }
  if (nombre === "NotSupportedError" || nombre === "SecurityError") {
    return "Este equipo o navegador no permite passkeys aquí.";
  }
  if (nombre === "SinConexion") return "Sin conexión. Intenta de nuevo cuando vuelva.";
  if (nombre === "ErrorApi") {
    if (err.estado === 401) return "No se reconoció la passkey. Si es un equipo nuevo, dalo de alta.";
    if (err.estado === 400 && contexto === "alta") return "Código inválido o vencido. Pide uno nuevo.";
    return "No se pudo completar. Intenta de nuevo.";
  }
  return "No se pudo completar. Intenta de nuevo.";
}

/** ¿Las opciones pedidas en `en` (ms; falsy = nunca) siguen vigentes en `ahora`? */
export function opcionesVigentes(en, ahora, vidaMs) {
  return Boolean(en) && ahora - en <= vidaMs;
}

// --- Bandeja ---

const fmtSemanaLarga = new Intl.DateTimeFormat("es-MX", { timeZone: ZONA, weekday: "long" });

/** El destino que guarda el Worker cuando un tipo no tiene destinos. */
export const SIN_DESTINO = "Elegir al reenviar";

/**
 * La tarjeta "Entrar al portal" (tipo `portal`, worker/src/portal.ts): una pendiente para Alejandro, no un envío.
 * Su único destino es el paso por hacer: sin ✓ está pendiente y con ✓, hecha (el Worker la marca al llegar el corte).
 */
/**
 * Reportes privados (14-dic-2026): solo para Alejandro, nunca para los equipos. Hoy, "Mis bonos y fondo NL"
 * (`bonos`). Igual que `TIPOS_PRIVADOS` en worker/src/privado.ts: sin Reenviar ni "Guardar imágenes en Fotos".
 */
export const TIPOS_PRIVADOS = ["bonos"];
export const esPrivado = (card) => TIPOS_PRIVADOS.includes(card?.tipo);
export const NOTA_PRIVADO = "Privado: solo para ti. No se reenvía a ningún grupo.";

export const TIPO_PORTAL = "portal";
export const esPortal = (card) => card?.tipo === TIPO_PORTAL;
export const TEXTO_PORTAL = "Entrar al portal";
/**
 * El atajo de iOS que abre la Mac mini: el mismo que el Worker pone en la tarjeta del portal (`ATAJOS.portal` en
 * worker/src/dashboards.ts). Va aquí también para el botón fijo de Ajustes, que no depende de que haya tarjeta.
 */
export const ATAJO_PORTAL = "shortcuts://run-shortcut?name=Entrar%20al%20portal";

/**
 * Título y nota de la sección del detalle de una tarjeta del portal. Una que cerró la tarjeta de otro día
 * (`marcado_por` = `portal`) no dice "Ya entraste": nadie entró, solo quedó relevada.
 */
export function seccionPortal(card) {
  if (card.estado !== "reenviada") return { titulo: "Pendiente", nota: "Se marca sola cuando llega el corte. Mientras, sigue pendiente." };
  const marcados = card.destinos.filter((d) => d.marcado_en);
  if (marcados.length > 0 && marcados.every((d) => d.marcado_por === "portal")) {
    return { titulo: "Cerrada", nota: "La cerró la tarjeta del portal de un día después. La pendiente es la más nueva." };
  }
  return { titulo: "Ya entraste", nota: null };
}

/** Cómo se muestra un destino: el marcador del Worker se lee igual en la cuadrícula, el panel, la lista y el detalle. */
export function nombreDestino(destino) {
  return destino === SIN_DESTINO ? "Eliges el grupo al reenviar" : destino;
}

/**
 * Textos de la fila de un destino ya reenviado en el detalle (`cuando`: "Hoy 18:38"). La fila sin grupo
 * (SIN_DESTINO) no tiene un nombre que repetir: dice "Reenviado" con su fecha y pregunta por "este envío".
 */
export function textosMarca(destino, cuando, portal = false, aMano = false) {
  if (portal) return { nombre: "Hecha", etiqueta: `Hecha, ${cuando}. Quitar la marca`, pregunta: "¿Quitar la marca? Volverá a quedar pendiente." };
  const vuelve = "Volverá a quedar por reenviar.";
  if (destino === SIN_DESTINO) {
    const nombre = aMano ? "Marcado a mano" : "Reenviado";
    return { nombre, etiqueta: `${nombre}, ${cuando}. Quitar la marca`, pregunta: `¿Quitar la marca de este envío? ${vuelve}` };
  }
  // Marcado a mano ("Marcar como enviado"): la app no vio salir el envío, así que no dice "Reenviado a".
  const etiqueta = aMano ? `${destino}, marcado a mano, ${cuando}. Quitar la marca` : `Reenviado a ${destino}, ${cuando}. Quitar la marca`;
  return { nombre: destino, etiqueta, pregunta: `¿Quitar la marca de ${destino}? ${vuelve}` };
}

/** Ya se compartió, pero la marca ✓ no se guardó (sin señal, un 5xx o la sesión vencida): se reintenta sola. */
export const TEXTO_FALTA_MARCA = "Enviado · falta guardar la marca";

/** La tarjeta del panel navy: la `por_reenviar` de `fecha` más reciente; si no hay, la más reciente. */
export function tarjetaPanel(cards) {
  let reciente = null;
  let pendiente = null;
  const despues = (a, b) => !b || Date.parse(a.fecha) > Date.parse(b.fecha);
  for (const c of cards ?? []) {
    if (despues(c, reciente)) reciente = c;
    if (c.estado === "por_reenviar" && despues(c, pendiente)) pendiente = c;
  }
  return pendiente ?? reciente;
}

/** "Jueves 3 dic · 2 por reenviar" (día de CDMX). */
export function textoEncabezado(ahora, porReenviar) {
  const d = new Date(ahora);
  const semana = fmtSemanaLarga.format(d);
  const cuenta = porReenviar > 0 ? `${porReenviar} por reenviar` : "nada por reenviar";
  return `${semana.charAt(0).toUpperCase()}${semana.slice(1)} ${fechaCorta(d)} · ${cuenta}`;
}

/** "18:38": la hora de CDMX. */
export function textoHora(iso) {
  return fmtHora.format(new Date(iso));
}

/** "hoy" | "ayer" | "mié" | "2 dic" */
function textoDia(iso, ahora) {
  const d = new Date(iso);
  const dif = diasEntre(diaCDMX(d), diaCDMX(ahora));
  if (dif === 0) return "hoy";
  if (dif === 1) return "ayer";
  if (dif > 1 && dif < 7) return limpiar(fmtSemana.format(d));
  return fechaCorta(d);
}

/**
 * Pie de una tarjeta del mosaico: `texto` (se puede cortar) y `cuando` (siempre se ve).
 * estado: "reenviado" (✓ y el día de la última marca) | "parcial" ("1 de 3") | "pendiente" (a quién va) | "aviso".
 */
export function pieTarjeta(card, ahora = new Date()) {
  const cuando = textoFecha(card.fecha, ahora);
  if (card.estado === "aviso") return { estado: "aviso", texto: "Solo para ti", cuando };
  const destinos = card.destinos ?? [];
  const p = progresoDestinos(card);
  if (p.total > 0 && p.hechos === p.total) {
    const ultima = destinos.map((d) => d.marcado_en).sort().at(-1);
    const mano = marcasAMano(card);
    const texto = esPortal(card) ? "Hecha" : mano.todas ? "Marcado a mano" : mano.aMano > 0 ? `Reenviado · ${mano.aMano} a mano` : "Reenviado";
    return { estado: "reenviado", texto, cuando: textoDia(ultima, ahora) };
  }
  if (esPortal(card)) return { estado: "pendiente", texto: "Pendiente", cuando };
  if (p.hechos > 0) return { estado: "parcial", texto: p.texto, cuando };
  const texto = p.total > 1 ? `${p.total} grupos` : nombreDestino(destinos[0]?.destino ?? "");
  return { estado: "pendiente", texto, cuando };
}

/** "Va para A, B" con el prefijo dado; "Solo para ti" en los avisos; en la del portal, si sigue pendiente. */
export function textoDestinos(card, prefijo) {
  if (card.estado === "aviso") return "Solo para ti";
  if (esPortal(card)) return card.estado === "reenviada" ? "Hecha" : "Pendiente hasta que entres al portal";
  const nombres = (card.destinos ?? []).map((d) => d.destino);
  if (!nombres.length) return "";
  if (nombres.length === 1 && nombres[0] === SIN_DESTINO) return nombreDestino(SIN_DESTINO);
  return `${prefijo} ${nombres.join(", ")}`;
}

/** Nombre del tipo según la config; si no está, el id con espacios. */
export function nombreTipo(tipo, tipos) {
  return (tipos ?? []).find((t) => t.id === tipo)?.nombre ?? String(tipo).replace(/_/g, " ");
}

/** "92% · +4 pts vs D" -> { principal: "92%", resto: "+4 pts vs D" }; sin KPI, null. */
export function partirKpi(kpi) {
  const t = String(kpi ?? "").trim();
  if (!t) return null;
  const i = t.indexOf(" · ");
  return i < 0 ? { principal: t, resto: "" } : { principal: t.slice(0, i), resto: t.slice(i + 3) };
}

export const GRUPO_OTROS = "Otros";

/** El botón de la bandeja donde va un tipo: su `grupo` de la config (migración 0010); sin él, "Otros". */
export function grupoDeTipo(tipo, tipos) {
  const g = (tipos ?? []).find((t) => t.id === tipo)?.grupo;
  return typeof g === "string" && g.trim() ? g.trim() : GRUPO_OTROS;
}

/** Los ids de tipo de un grupo, en el orden de la config: con ellos se pide `GET /cards?tipo=a,b`. */
export function tiposDeGrupo(grupo, tipos) {
  return (tipos ?? []).filter((t) => grupoDeTipo(t.id, tipos) === grupo).map((t) => t.id);
}

/** Qué abre #/reporte/<clave>: un tipo de la config (solo ese tipo) o un grupo (sus tipos). */
export function idsDeReporte(clave, tipos) {
  if ((tipos ?? []).some((t) => t.id === clave)) return { tipo: clave, ids: [clave] };
  return { tipo: null, ids: tiposDeGrupo(clave, tipos) };
}

/** El dashboard de un reporte: el de su tarjeta más reciente que tenga uno (`dashboard` de GET /cards). */
export function dashboardDeReporte(cards) {
  return (cards ?? []).find((c) => c.dashboard)?.dashboard ?? null;
}

/**
 * Los botones de la bandeja: junta por grupo el resumen por tipo de `GET /bandeja/resumen`
 * ({ tipo, n, nuevos, por_reenviar, ultima }). Sin tarjetas no hay botón. Primero el que recibió algo más reciente.
 */
export function gruposBandeja(resumenTipos, tipos) {
  const grupos = new Map();
  for (const f of resumenTipos ?? []) {
    if (!f || !(f.n > 0)) continue;
    const nombre = grupoDeTipo(f.tipo, tipos);
    const g = grupos.get(nombre) ?? { nombre, tipos: [], n: 0, nuevos: 0, por_reenviar: 0, ultima: null };
    g.tipos.push(f.tipo);
    g.n += f.n;
    g.nuevos += f.nuevos ?? 0;
    g.por_reenviar += f.por_reenviar ?? 0;
    if (f.ultima && (!g.ultima || Date.parse(f.ultima.fecha) > Date.parse(g.ultima.fecha))) g.ultima = f.ultima;
    grupos.set(nombre, g);
  }
  const ms = (g) => (g.ultima ? Date.parse(g.ultima.fecha) || 0 : 0);
  return [...grupos.values()].sort((a, b) => ms(b) - ms(a) || a.nombre.localeCompare(b.nombre, "es"));
}

/** "11 tarjetas · Hoy 21:38": cuántas hay en el botón y cuándo llegó la última. */
export function textoCuentaGrupo(g, ahora = new Date()) {
  const cuenta = `${g.n} ${g.n === 1 ? "tarjeta" : "tarjetas"}`;
  return g.ultima ? `${cuenta} · ${textoFecha(g.ultima.fecha, ahora)}` : cuenta;
}

/** Lo que dice el punto del botón: "2 por reenviar", "1 nueva" o "" (sin punto). */
export function textoMarcaGrupo(g) {
  if (g.por_reenviar > 0) return `${g.por_reenviar} por reenviar`;
  if (g.nuevos > 0) return `${g.nuevos} ${g.nuevos === 1 ? "nueva" : "nuevas"}`;
  return "";
}

/** Al recargar se piden tantas tarjetas como ya se ven (30 a 100, el máximo de la API). */
export function limiteRecarga(cargadas) {
  return Math.min(100, Math.max(30, cargadas));
}

/**
 * Precarga tras un intento (`archivos`: File[] si bajó, null si falló).
 * El éxito limpia el fallo, y un fallo nunca tapa archivos válidos ya bajados.
 */
export function precargaTras(previa, archivos) {
  if (archivos) return { archivos, fallo: false };
  if (previa?.archivos) return { archivos: previa.archivos, fallo: false };
  return { archivos: null, fallo: true };
}

/**
 * Qué hace el Reenviar del panel navy. `destinos`: cuántos tiene la tarjeta;
 * `detalle`: "cargando" | "listo" | "fallo"; `precarga`: { archivos, fallo } o null; `separado`: ver `partesReenvio`.
 * → "detalle" (varios destinos, sin detalle o con imágenes y PDF) | "compartir" | "respaldo" | "esperar" (botón desactivado).
 */
export function accionReenviar({ destinos, detalle, precarga, separado = false }) {
  if (destinos !== 1 || detalle === "fallo") return "detalle";
  if (detalle !== "listo") return "esperar";
  if (separado) return "detalle"; // imágenes y PDF van en dos hojas: los dos botones están en el detalle
  if (precarga?.archivos) return "compartir";
  return precarga?.fallo ? "respaldo" : "esperar";
}

// --- Detalle y Reenviar ---

/**
 * Texto de la hoja de respaldo: `n` archivos que se descargan y `copiado` (true, false o null mientras no se sabe).
 * Solo dice que el pie quedó copiado si de verdad se copió.
 */
export function textoRespaldo(n, copiado) {
  const base = "No se abrió el menú Compartir";
  const archivos = n === 1 ? "se descarga el archivo" : n > 1 ? `se descargan los ${n} archivos` : "";
  if (copiado === true) return `${base}: ${archivos ? `${archivos} y ` : ""}el pie queda copiado.`;
  const inicio = archivos ? `${base}: ${archivos}.` : `${base}.`;
  return copiado === false ? `${inicio} El pie no se copió: usa Copiar pie.` : inicio;
}

/** "Hoy 18:38" | "Ayer 21:43" | "lun 18:46" | "9 nov 18:20": como `textoFecha`, pero siempre con la hora de CDMX. */
export function textoFechaHora(iso, ahora = new Date()) {
  const texto = textoFecha(iso, ahora);
  return /\d:\d\d$/.test(texto) ? texto : `${texto} ${textoHora(iso)}`;
}

/** Progreso arriba de los destinos: "1 de 3"; con un solo destino no hace falta (""). */
export function progresoDetalle(card) {
  const { hechos, total } = progresoDestinos(card);
  return total > 1 ? `${hechos} de ${total}` : "";
}

/** "imagen" | "pdf" | "html" | "texto" | "otro", por tipo MIME y, si no alcanza, por extensión. */
export function clasificarArchivo({ nombre = "", mime = "" } = {}) {
  const m = String(mime).toLowerCase();
  const i = String(nombre).lastIndexOf(".");
  const ext = i > 0 ? String(nombre).slice(i + 1).toLowerCase() : "";
  if (m.startsWith("image/")) return "imagen";
  if (m === "application/pdf" || ext === "pdf") return "pdf";
  if (m.startsWith("text/html") || ext === "html" || ext === "htm") return "html";
  if (m.startsWith("text/plain") || ext === "txt") return "texto";
  return "otro";
}

/**
 * Lo que se reenvía: todo, menos lo que se apagó en el detalle. El .html del dashboard va con el PDF y
 * lleva la casilla "Incluir al reenviar", encendida (7-dic-2026); `excluidos` son los nombres apagados.
 * Sirve con la lista de la tarjeta ({ nombre, mime }) y con los `File` precargados ({ name, type }).
 */
export function archivosAReenviar(lista, excluidos = new Set()) {
  return (lista ?? []).filter((a) => !excluidos.has(a.nombre ?? a.name ?? ""));
}

/**
 * Las dos partes de un reenvío: las imágenes, que solas llegan a WhatsApp como fotos, y lo demás (PDF, HTML…).
 * `separado`: hay de las dos, así que van en dos hojas de compartir (juntas, WhatsApp manda todo como archivo).
 */
export function partesReenvio(lista, excluidos) {
  const esImagen = (a) => clasificarArchivo({ nombre: a.nombre ?? a.name ?? "", mime: a.mime ?? a.type ?? "" }) === "imagen";
  const elegidos = archivosAReenviar(lista, excluidos);
  const imagenes = elegidos.filter(esImagen);
  const documentos = elegidos.filter((a) => !esImagen(a));
  return { imagenes, documentos, separado: imagenes.length > 0 && documentos.length > 0 };
}

/** El botón de la parte que no son imágenes. */
export function etiquetaDocumentos(documentos) {
  const hayPdf = (documentos ?? []).some((a) => clasificarArchivo({ nombre: a.nombre ?? a.name ?? "", mime: a.mime ?? a.type ?? "" }) === "pdf");
  return hayPdf ? "Reenviar PDF" : "Reenviar archivos";
}

/**
 * Visor: las imágenes en una tira y lo demás en filas, en el orden de la tarjeta.
 * La miniatura de la tarjeta acompaña al primer PDF solo si no hay imágenes: el watcher la saca
 * de la primera imagen y, si no hay, del primer PDF.
 */
export function visorArchivos(card) {
  const lista = card?.lista_archivos ?? [];
  const imagenes = lista.filter((a) => clasificarArchivo(a) === "imagen");
  let miniatura = imagenes.length ? null : card.miniatura ?? null;
  const filas = lista.filter((a) => clasificarArchivo(a) !== "imagen").map((archivo) => {
    const tipo = clasificarArchivo(archivo);
    const fila = { archivo, tipo, miniatura: tipo === "pdf" ? miniatura : null };
    if (tipo === "pdf") miniatura = null;
    return fila;
  });
  return { imagenes, filas };
}

/** El link de la tarjeta si es http(s); cualquier otro esquema (javascript:, data:…) no se muestra. */
export function enlaceSeguro(link) {
  try {
    const u = new URL(String(link ?? "").trim());
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

/** El texto del botón del link: el `link_boton` del meta ("Ver grabación") o, si no trae, "Abrir dashboard". */
export function textoBotonLink(card) {
  const propio = typeof card?.link_boton === "string" ? card.link_boton.trim() : "";
  return propio || "Abrir dashboard";
}

/**
 * El link de un aviso que no trae `link`: el primero http(s) escrito en su pie (los avisos lo llevan ahí, como
 * "👉 https://…"), sin la puntuación ni las marcas de WhatsApp que lo cierran. Solo en avisos: en las demás
 * tarjetas el pie es lo que se reenvía. null si no hay.
 */
export function linkDeAviso(card) {
  if (card?.estado !== "aviso" || enlaceSeguro(card.link)) return null;
  const m = /https?:\/\/[^\s<>"']+/.exec(String(card.pie ?? ""));
  return m ? enlaceSeguro(m[0].replace(/[.,;:!?)\]*_~]+$/, "")) : null;
}

/** Esquemas que abren otra app del equipo. Lista cerrada: lo que no esté aquí no se muestra como botón. */
const APPS = { "jump:": "Abrir Jump Desktop", "shortcuts:": "Abrir atajo" };

/**
 * El link de la tarjeta si abre una app permitida: Jump Desktop (`jump://…`) o un atajo de iOS por su nombre
 * (`shortcuts://run-shortcut?name=…`; de Atajos no se acepta nada más). `{ href, texto }` o null.
 */
export function enlaceDeApp(link) {
  try {
    const u = new URL(String(link ?? "").trim());
    if (u.protocol === "shortcuts:" && u.hostname !== "run-shortcut") return null;
    return Object.hasOwn(APPS, u.protocol) ? { href: u.href, texto: APPS[u.protocol] } : null;
  } catch {
    return null;
  }
}

/** ¿Es el mismo pie? Se compara en NFC, como lo guarda el Worker. */
export function mismoPie(a, b) {
  return String(a ?? "").normalize("NFC") === String(b ?? "").normalize("NFC");
}

// --- Historial y Ajustes ---

/** Ruta de `GET /cards` para el Historial; solo manda los filtros con valor. `tipo: "todos"` es sin filtro. */
export function consultaHistorial({ q = "", tipo = "", desde = "", hasta = "", cursor = "", limite = 30 } = {}) {
  const p = new URLSearchParams({ vista: "historial", limite: String(limite) });
  const texto = String(q).trim();
  if (texto) p.set("q", texto);
  if (tipo && tipo !== "todos") p.set("tipo", tipo);
  if (desde) p.set("desde", desde);
  if (hasta) p.set("hasta", hasta);
  if (cursor) p.set("cursor", cursor);
  return `/cards?${p}`;
}

/** Error de un rango de días `YYYY-MM-DD` (el Worker también lo rechaza con 400), o null. */
export function errorRango(desde, hasta) {
  return desde && hasta && desde > hasta ? "La fecha inicial es posterior a la final" : null;
}

/**
 * El botón de buscar de la bandeja pide el foco en el texto de Historial. En el iPhone, enfocar fuera del
 * toque no abre el teclado: solo se enfoca con puntero fino (Mac); en el iPhone se toca el campo.
 */
export function debeEnfocarBusqueda({ pedido, punteroFino }) {
  return Boolean(pedido && punteroFino);
}

/**
 * Decide cuándo repinta la bandeja: solo si cambió la firma de lo que se ve. "Cargar más" pinta un estado
 * transitorio ("Cargando…") y por eso invalida la firma: cualquier llamada que termine después repinta,
 * aunque otras recargas encadenadas se hayan descartado y los datos no cambien.
 */
export function controlPintado() {
  let firma = "";
  return {
    invalidar() { firma = ""; },
    alEmpezarMas() { firma = ""; },
    alTerminar(nueva) {
      const cambio = nueva !== firma;
      firma = nueva;
      return cambio;
    },
  };
}

/** ¿El detalle nuevo del panel ya dice que la tarjeta se marcó? Hasta que la recarga repinte, el botón sigue desactivado. */
export function panelYaMarcado(detalle, card) {
  return Boolean(detalle && detalle.id === card.id && !detalle.fallo && detalle.estado !== "por_reenviar");
}

/** Cerrar sesión: avisa al servidor si hay sesión de Worker (`llamarApi`), pero cierra la local pase lo que pase. */
export async function salirDeSesion({ llamarApi, cerrarLocal, irABloqueo }) {
  if (llamarApi) {
    try { await llamarApi(); } catch { /* sin red o sesión ya vencida: igual se cierra la local */ }
  }
  cerrarLocal();
  irABloqueo();
}

export const MAX_DESTINOS = 10;
export const MAX_DESTINO = 80;
export const MAX_NOMBRE_TIPO = 60; // el límite del Worker (config.ts)
export const VARIABLES_PIE = ["<fecha>", "<link>", "<etiqueta>", "<nombre>", "<periodo>"];

/** Agrega un destino (chip) recortado; sin texto no hace nada. → { destinos, error } */
export function agregarDestino(destinos, texto) {
  const nombre = String(texto ?? "").trim().normalize("NFC");
  if (!nombre) return { destinos, error: null };
  if (nombre.length > MAX_DESTINO) return { destinos, error: `Un destino admite hasta ${MAX_DESTINO} caracteres` };
  if (destinos.includes(nombre)) return { destinos, error: "Ese destino ya está" };
  if (destinos.length >= MAX_DESTINOS) return { destinos, error: `Hasta ${MAX_DESTINOS} destinos por tipo` };
  return { destinos: [...destinos, nombre], error: null };
}

export function quitarDestino(destinos, nombre) {
  return destinos.filter((d) => d !== nombre);
}

/** Cuerpo de `PUT /config`: lo editable, con los mismos ids (`solo_lectura` lo conserva el servidor). */
export function cuerpoConfig(config) {
  return {
    tipos: config.tipos.map(({ id, nombre, destinos, pie, aviso, solo_lectura }) => ({ id, nombre, destinos: [...destinos], pie, aviso, solo_lectura })),
    silencio: { activo: config.silencio.activo, inicio: config.silencio.inicio, fin: config.silencio.fin },
  };
}

/** ¿Lo editable de la config difiere de lo guardado? (`actualizado` no cuenta) */
export function hayCambiosConfig(guardada, actual) {
  return JSON.stringify(cuerpoConfig(guardada)) !== JSON.stringify(cuerpoConfig(actual));
}

/** El `campo` de un 400 de `PUT /config` → dónde mostrarlo: { tipo, campo } | { silencio } | { general }. */
export function ubicarErrorConfig(campo) {
  const t = /^tipos\.([^.]+)\.([^.]+)$/.exec(String(campo ?? ""));
  if (t) return { tipo: t[1], campo: t[2] };
  const s = /^silencio(?:\.(.+))?$/.exec(String(campo ?? ""));
  if (s) return { silencio: s[1] ?? "" };
  return { general: true };
}

/** Mensaje de error al cargar `que`; tras cada "Reintentar" (`reintentos`) cambia, para que se note que volvió a intentar. */
export function textoErrorCarga(que, sinConexion, reintentos = 0, conCopia = true) {
  const sin = conCopia ? `Sin conexión y sin copia guardada de ${que}.` : "Sin conexión.";
  const base = sinConexion ? sin : `${/^(los|las) /.test(que) ? "No se pudieron cargar" : "No se pudo cargar"} ${que}.`;
  return reintentos > 0 ? `${base} Sigue igual (intento ${reintentos + 1}).` : base;
}

/** Mensaje del 400 de `PUT /config` ("tipos.budget.nombre inválido: de 1 a 60 caracteres") → "De 1 a 60 caracteres". */
export function textoErrorConfig(mensaje) {
  if (!mensaje) return "No se pudo guardar";
  const regla = /inválido: (.+)$/.exec(mensaje)?.[1];
  return regla ? regla[0].toUpperCase() + regla.slice(1) : mensaje;
}

/** Línea de la confirmación de Vanessa en el detalle; null si la tarjeta no la pide. */
export function textoConfirmacion(card, ahora = new Date()) {
  if (!card.confirmacion) return null;
  const e = card.confirmacion_estado;
  if (!e) return "⏳ Falta que Vanessa confirme";
  if (e.resultado === "ok") return `✅ Confirmado por Vanessa · ${textoFechaHora(e.en, ahora)}`;
  return `✏️ Vanessa pide corrección: ${e.comentario ?? ""}`.trim();
}

const LINEA_VANESSA = "Confírmame aquí: ";
const LINEA_VANESSA_RE = /^Confírmame aquí: https?:\/\/\S+\/q\/[A-Za-z0-9_-]+[ \t]*$/m;

/** El pie con el link nuevo de Vanessa: cambia la línea del link viejo o, si no hay, la agrega al final. */
export function pieConLinkVanessa(pie, link) {
  const linea = LINEA_VANESSA + link;
  const texto = String(pie ?? "");
  if (LINEA_VANESSA_RE.test(texto)) return texto.replace(LINEA_VANESSA_RE, linea);
  const base = texto.trimEnd();
  return base ? `${base}\n\n${linea}` : linea;
}

/**
 * Qué puede hacer este equipo con los avisos: "instalar" (iPhone fuera de la pantalla de inicio),
 * "sin_soporte", "bloqueado" (permiso negado), "activo" o "activar".
 */
export function estadoAvisos({ soporte, instalada, ios, permiso, suscrito }) {
  if (ios && !instalada) return "instalar";
  if (!soporte) return "sin_soporte";
  if (permiso === "denied") return "bloqueado";
  if (suscrito && permiso === "granted") return "activo";
  return "activar";
}

export const TEXTOS_AVISOS = {
  instalar: "Para recibir avisos, agrega la app a la pantalla de inicio (Compartir › Agregar a inicio) y ábrela desde ahí.",
  sin_soporte: "Este navegador no puede recibir avisos.",
  bloqueado: "Los avisos están bloqueados para esta app. Actívalos en Configuración › Notificaciones.",
  activo: "Avisos activos en este equipo.",
  activar: "Este equipo todavía no recibe avisos.",
};

/** Una fila de la lista de equipos: "iPhone · este equipo" o "Mac mini · último aviso hoy 6:05 pm". */
export function textoEquipo(e, ahora = new Date()) {
  const partes = [e.equipo];
  if (e.este) partes.push("este equipo");
  if (e.ultimo_ok) partes.push(`último aviso ${textoFechaHora(e.ultimo_ok, ahora)}`);
  return partes.join(" · ");
}

/** Una fila de la lista de sesiones abiertas: "iPhone · este equipo · último uso Hoy 21:02" o "Mac · sin uso reciente". */
export function textoSesion(s, ahora = new Date()) {
  const partes = [s.equipo || "Equipo"];
  if (s.esta) partes.push("este equipo");
  partes.push(s.ultimo_uso ? `último uso ${textoFechaHora(s.ultimo_uso, ahora)}` : `abierta ${textoFechaHora(s.creado, ahora)}`);
  return partes.join(" · ");
}

/** La llave pública VAPID (base64url) como la pide pushManager.subscribe. */
export function llaveAplicacion(base64url) {
  const b64 = base64url.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(base64url.length / 4) * 4, "=");
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

/** SHA-256 hex del endpoint: el mismo `endpoint_hash` que guarda el Worker. */
export async function hashEndpoint(endpoint) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

/**
 * "Este equipo" es el del endpoint de este navegador (no el de la passkey, que iCloud sincroniza).
 * `suscrito` solo si el servidor todavía lo tiene: si lo quitaron desde otro equipo, vuelve a "Activar".
 */
export function marcarEste(equipos, hashLocal) {
  const lista = equipos.map((e) => ({ ...e, este: hashLocal !== null && e.endpoint_hash === hashLocal }));
  return { equipos: lista, suscrito: lista.some((e) => e.este) };
}

/** La promesa, o un error si no termina en `ms` (p. ej. un service worker que nunca queda listo). */
export function conLimite(promesa, ms) {
  let reloj;
  const limite = new Promise((_, rechazar) => { reloj = setTimeout(() => rechazar(new Error("Tardó demasiado")), ms); });
  return Promise.race([promesa, limite]).finally(() => clearTimeout(reloj));
}

// --- Estado y Horarios ---

const DIAS_CORTOS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const ORDEN_SEMAFORO = { rojo: 0, amarillo: 1, verde: 2, gris: 3 };

const mayuscula = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);
const minuscula = (t) => (t ? t[0].toLowerCase() + t.slice(1) : t);
/** ["a", "b", "c"] -> "a, b y c" */
const enLista = (partes) => (partes.length > 1 ? `${partes.slice(0, -1).join(", ")} y ${partes.at(-1)}` : partes[0] ?? "");
/** "09:28" -> "9:28" */
const sinCero = (hora) => String(hora).replace(/^0(?=\d)/, "");
const horaCorta = (d) => sinCero(fmtHora.format(d));
/** "las 17:05" | "la 1:05" */
const conArticulo = (hora) => `${hora.startsWith("1:") ? "la" : "las"} ${hora}`;
const unicos = (lista) => [...new Set(lista)];

/** Días del mes en orden: los números, luego penúltimo (−2) y último (−1). */
const ordenarDiasMes = (dias) => unicos(dias).sort((a, b) => (a > 0 ? a : 100 + a) - (b > 0 ? b : 100 + b));
const nombreDiaMes = (n) => (n === -1 ? "último" : n === -2 ? "penúltimo" : String(n));

function textoDiasSemana(dias) {
  const d = unicos(dias).filter((n) => n >= 0 && n <= 6).sort((a, b) => a - b);
  if (d.length === 7) return "Todos los días";
  const partes = [];
  for (let i = 0; i < d.length;) {
    let j = i;
    while (d[j + 1] === d[j] + 1) j++;
    // Tres o más días seguidos se leen como rango: "lun a sáb".
    if (j - i >= 2) partes.push(`${DIAS_CORTOS[d[i]]} a ${DIAS_CORTOS[d[j]]}`);
    else for (let k = i; k <= j; k++) partes.push(DIAS_CORTOS[d[k]]);
    i = j + 1;
  }
  return mayuscula(enLista(partes));
}

function textoDiasDelMes(dias) {
  const d = ordenarDiasMes(dias);
  const numeros = d.filter((n) => n > 0);
  const finales = d.filter((n) => n < 0).map(nombreDiaMes);
  if (!numeros.length) return finales.length ? mayuscula(`${enLista(finales)} día`) : "";
  return `${numeros.length > 1 ? "Días" : "Día"} ${enLista([...numeros.map(String), ...finales])}`;
}

/**
 * "Dom y mié · 17:05" | "Lun a sáb · 11:25 y 19:25" | "Todos los días · 21:39" | "Día 14 y penúltimo · 16:56" |
 * "Lun · 9:28 · excepto día 1" (un horario semanal que no corre ciertos días del mes)
 */
export function textoHorario(h) {
  if (!h) return "";
  const dias = h.cada === "mes" ? textoDiasDelMes(h.dias ?? []) : textoDiasSemana(h.dias ?? []);
  const excepto = h.cada === "semana" && h.excepto?.length ? `excepto ${minuscula(textoDiasDelMes(h.excepto))}` : "";
  return [dias, enLista((h.horas ?? []).map(sinCero)), excepto].filter(Boolean).join(" · ");
}

/** Lo que se espera un reporte antes de darlo por no llegado, si el horario no dice otra cosa (minutos). */
export const TOLERANCIA_MIN = 30;
/** Las opciones de Ajustes › Horarios, en minutos. */
export const TOLERANCIAS = [30, 60, 120, 180];

/** 30 → "30 min" | 60 → "1 h" | 120 → "2 h" | 90 → "1 h 30 min" */
export function textoTolerancia(min) {
  const m = Number(min) || TOLERANCIA_MIN;
  const horas = Math.floor(m / 60);
  return [horas ? `${horas} h` : "", m % 60 ? `${m % 60} min` : ""].filter(Boolean).join(" ");
}

/** "" si es hoy | "lun" (hace menos de una semana) | "20 nov" */
function diaSiNoEsHoy(d, ahora) {
  const dif = diasEntre(diaCDMX(d), diaCDMX(ahora));
  if (dif === 0) return "";
  return dif > 0 && dif < 7 ? limpiar(fmtSemana.format(d)) : fechaCorta(d);
}

/**
 * El texto que acompaña al punto del semáforo de una fila de `GET /estado` (el color lo calcula el Worker).
 * Las horas, en CDMX; si la llegada o la corrida esperada no son de hoy, con su día: "el lun a las 9:28".
 */
export function textoSemaforo(fila, ahora = Date.now()) {
  const color = fila.semaforo;
  const cuando = (iso) => {
    const d = new Date(iso);
    return { dia: diaSiNoEsHoy(d, ahora), hora: horaCorta(d) };
  };
  if (color === "verde" || (color === "amarillo" && fila.llegada)) {
    const base = color === "verde" ? "Llegó a tiempo" : "Llegó tarde";
    if (!fila.llegada) return base;
    const { dia, hora } = cuando(fila.llegada);
    return `${base} · ${dia ? `${dia} ` : ""}${hora}`;
  }
  if (color === "amarillo" || color === "rojo") {
    if (!fila.esperada) return color === "rojo" ? "No llegó" : "Se espera";
    const { dia, hora } = cuando(fila.esperada);
    if (color === "rojo") return `No llegó · se esperaba ${dia ? `el ${dia} ` : ""}a ${conArticulo(hora)}`;
    return `Se espera desde ${dia ? `el ${dia} a ` : ""}${conArticulo(hora)}`;
  }
  if (!fila.horario) return "Sin horario";
  if (fila.horario.vigilar === false) return "Sin vigilar";
  return "Aún sin corrida vigilada";
}

/** "hoy 19:25" | "mañana 9:28" | "mié 9 dic 17:05"; sin próxima corrida, "". */
export function cuandoProxima(iso, ahora = Date.now()) {
  if (!iso) return "";
  const d = new Date(iso);
  const dif = diasEntre(diaCDMX(ahora), diaCDMX(d));
  const hora = horaCorta(d);
  if (dif === 0) return `hoy ${hora}`;
  if (dif === 1) return `mañana ${hora}`;
  return `${limpiar(fmtSemana.format(d))} ${fechaCorta(d)} ${hora}`;
}

/** "hoy 17:12" | "ayer 21:39" | "mié 9:28" | "20 nov 10:49": cuándo llegó algo, con la hora como en el semáforo. */
export function cuandoLlego(iso, ahora = Date.now()) {
  const d = new Date(iso);
  const dif = diasEntre(diaCDMX(d), diaCDMX(ahora));
  const dia = dif === 0 ? "hoy" : dif === 1 ? "ayer" : diaSiNoEsHoy(d, ahora);
  return `${dia} ${horaCorta(d)}`;
}

/** Primero lo que pide atención: rojos, amarillos, verdes y grises. Dentro de cada color, el orden recibido. */
export function ordenarEstado(filas) {
  const orden = (f) => ORDEN_SEMAFORO[f.semaforo] ?? ORDEN_SEMAFORO.gris;
  return (filas ?? []).map((f, i) => [f, i]).sort((a, b) => orden(a[0]) - orden(b[0]) || a[1] - b[1]).map(([f]) => f);
}

/** La línea de arriba de Estado: "1 no llegó · 2 atrasadas" o "Todo llegó a tiempo". */
export function resumenEstado(filas) {
  const cuenta = (color) => (filas ?? []).filter((f) => f.semaforo === color).length;
  const rojos = cuenta("rojo");
  const amarillos = cuenta("amarillo");
  const partes = [];
  if (rojos) partes.push(rojos === 1 ? "1 no llegó" : `${rojos} no llegaron`);
  if (amarillos) partes.push(amarillos === 1 ? "1 atrasada" : `${amarillos} atrasadas`);
  if (partes.length) return partes.join(" · ");
  return cuenta("verde") ? "Todo llegó a tiempo" : "Aún sin corridas vigiladas";
}

export const MAX_HORAS = 4; // el límite del Worker (horarios.ts)

/** Lo escrito en un campo de lista: se separa con comas, espacios o "y". */
const partesDeLista = (texto) => String(texto ?? "").normalize("NFC").toLowerCase().split(/[\s,;]+/).filter((p) => p && p !== "y");

/** "1, 10, 20, penúltimo" -> [1, 10, 20, -2] (−1 = último, −2 = penúltimo); null si algo no se entiende o está vacío. */
export function leerDiasMes(texto) {
  const dias = [];
  for (const p of partesDeLista(texto)) {
    if (p === "último" || p === "ultimo") dias.push(-1);
    else if (p === "penúltimo" || p === "penultimo") dias.push(-2);
    else if (/^\d{1,2}$/.test(p) && Number(p) >= 1 && Number(p) <= 31) dias.push(Number(p));
    else return null;
  }
  return dias.length ? ordenarDiasMes(dias) : null;
}

/** [1, 10, 20, -2] -> "1, 10, 20, penúltimo": lo que se ve en el campo de Ajustes. */
export function textoDiasMes(dias) {
  return ordenarDiasMes(dias ?? []).map(nombreDiaMes).join(", ");
}

/** "11:25, 9:28" -> ["09:28", "11:25"]; null si algo no es una hora, no hay ninguna o son más de 4. */
export function leerHoras(texto) {
  const horas = [];
  for (const p of partesDeLista(texto)) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(p);
    if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
    horas.push(`${m[1].padStart(2, "0")}:${m[2]}`);
  }
  const lista = unicos(horas).sort();
  return lista.length >= 1 && lista.length <= MAX_HORAS ? lista : null;
}

/**
 * El horario de un tipo como se edita en Ajustes › Horarios. `cada: ""` es sin horario. Los días del mes y las
 * horas van como texto, tal cual se escriben; se leen al guardar (`leerBorradorHorario`).
 */
export function borradorHorario(tipo, horario) {
  return {
    tipo,
    cada: horario?.cada ?? "",
    vigilar: horario?.vigilar ?? true,
    diasSemana: horario?.cada === "semana" ? [...horario.dias] : [],
    diasMes: horario?.cada === "mes" ? textoDiasMes(horario.dias) : "",
    horas: (horario?.horas ?? []).map(sinCero).join(", "),
    tolerancia: horario?.tolerancia ?? TOLERANCIA_MIN,
    excepto: horario?.cada === "semana" ? textoDiasMes(horario.excepto ?? []) : "",
  };
}

/** El borrador como lo pide `PUT /horarios`: { horario } (null = sin horario), o { campo, error } con lo que falta. */
export function leerBorradorHorario(b) {
  if (!b.cada) return { horario: null };
  const semana = b.cada === "semana";
  const dias = semana ? unicos(b.diasSemana).sort((x, y) => x - y) : leerDiasMes(b.diasMes);
  if (!dias?.length) {
    return { campo: "dias", error: semana ? "Elige al menos un día" : "Revisa los días: del 1 al 31, «último» o «penúltimo»" };
  }
  const horas = leerHoras(b.horas);
  if (!horas) return { campo: "horas", error: `Revisa las horas: de 1 a ${MAX_HORAS}, escritas como 11:25` };
  // Los días en que no corre: solo en un horario por semana, y el campo puede ir vacío.
  const hayExcepto = semana && String(b.excepto ?? "").trim() !== "";
  const excepto = hayExcepto ? leerDiasMes(b.excepto) : [];
  if (!excepto) return { campo: "excepto", error: "Revisa los días: del 1 al 31, «último» o «penúltimo»" };
  const tolerancia = Number(b.tolerancia) || TOLERANCIA_MIN;
  // Como el Worker: la tolerancia de siempre y la lista vacía no viajan.
  return {
    horario: {
      tipo: b.tipo, vigilar: Boolean(b.vigilar), cada: b.cada, dias, horas,
      ...(tolerancia === TOLERANCIA_MIN ? {} : { tolerancia }),
      ...(excepto.length ? { excepto } : {}),
    },
  };
}

/** El `campo` de un 400 de `PUT /horarios` ("horarios.budget.horas") → { tipo, campo } | { general }. */
export function ubicarErrorHorarios(campo) {
  const m = /^horarios\.([^.]+)(?:\.([^.]+))?$/.exec(String(campo ?? ""));
  return m ? { tipo: m[1], campo: m[2] ?? "general" } : { general: true };
}

// --- Cifras en color (13-dic-2026): verde lo que sube o va bien, rojo lo que baja o va mal, ámbar lo que va casi.
const NUM = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?`;
const UNIDAD = String.raw`\s?(?:%|pts?\b|pp\b|puntos\b)`;
const REGLAS_CIFRA = [
  // "+4 pts", "-8.8%", "−3 pp": el signo dice si subió o bajó. Sin unidad no cuenta (un teléfono "+52…" no es cifra).
  { re: new RegExp(String.raw`(?<![\w+\-−.,])[+\-−]\s?(?:${NUM})${UNIDAD}`, "gu"),
    tono: (m) => (m[0].trimStart()[0] === "+" ? "sube" : "baja") },
  // "ritmo 83%": 100% o más va bien, de 90 a 99 casi, menos de 90 va atrás.
  { re: new RegExp(String.raw`(?<=\britmo:?\s)(?:${NUM})\s?%`, "giu"),
    tono: (m) => { const n = Number(m[0].replace(/[^\d.]/g, "")); return n >= 100 ? "sube" : n >= 90 ? "medio" : "baja"; } },
  // "subió 4 pts", "bajó a 83%", "cayó 2.1%" (las líneas de "Qué cambió").
  { re: new RegExp(String.raw`\b(?:sub(?:e|ió|ieron|en)|crec(?:e|ió|ieron)|aument(?:a|ó|aron)|baj(?:a|ó|aron|an)|ca(?:e|yó|yeron|en)|disminu(?:ye|yó|yeron))\s(?:a\s|de\s|en\s)?(?:${NUM})${UNIDAD}`, "giu"),
    tono: (m) => (/^(sub|crec|aument)/i.test(m[0]) ? "sube" : "baja") },
];

/**
 * Parte un texto en tramos para pintar sus cifras: [{ texto, tono }], con tono "sube" | "baja" | "medio" | null.
 * Solo colorea lo que dice por sí mismo si es bueno o malo (un signo, un ritmo, "subió"/"bajó"); lo demás queda igual.
 */
export function tramosCifras(texto) {
  const t = String(texto ?? "");
  const marcas = [];
  for (const regla of REGLAS_CIFRA) {
    for (const m of t.matchAll(regla.re)) {
      const ini = m.index;
      const fin = ini + m[0].length;
      if (marcas.some((x) => ini < x.fin && fin > x.ini)) continue; // la primera regla gana
      marcas.push({ ini, fin, tono: regla.tono(m) });
    }
  }
  marcas.sort((a, b) => a.ini - b.ini);
  const tramos = [];
  let i = 0;
  for (const m of marcas) {
    if (m.ini > i) tramos.push({ texto: t.slice(i, m.ini), tono: null });
    tramos.push({ texto: t.slice(m.ini, m.fin), tono: m.tono });
    i = m.fin;
  }
  if (i < t.length || !tramos.length) tramos.push({ texto: t.slice(i), tono: null });
  return tramos;
}
