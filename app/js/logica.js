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

/** "1 de 3", "✓ Reenviado" (todos marcados) o "" (ninguno, o un solo destino pendiente). */
export function progresoDestinos(card) {
  const destinos = card.destinos ?? [];
  const total = destinos.length;
  const hechos = destinos.filter((d) => d.marcado_en).length;
  let texto = "";
  if (total > 0 && hechos === total) texto = "✓ Reenviado";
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
 * Al abrir la app o al volver a ella: ¿sigue desbloqueada sin pedir Face ID / Touch ID?
 * Sí solo si hay sesión sin vencer (o entró en solo lectura) y pasaron menos de `limiteMs` desde la mayor entre `ocultoDesde` (se ocultó una ventana) y `visibleEn` (otra seguía visible).
 * → "sesion" | "solo-lectura" | null (bloquear)
 */
export function sigueDesbloqueada({ sesion, soloLectura, ocultoDesde, visibleEn = null, ahora, limiteMs }) {
  // Los 15 min cuentan desde la última señal de la app: cuando se ocultó una ventana o cuando otra seguía visible.
  const horas = [ocultoDesde, visibleEn].filter((n) => typeof n === "number" && Number.isFinite(n));
  if (!horas.length) return null;
  const fuera = ahora - Math.max(...horas);
  if (fuera < 0 || fuera >= limiteMs) return null;
  if (sesion && typeof sesion.token === "string" && sesion.token && Date.parse(sesion.expira) > ahora) return "sesion";
  return soloLectura ? "solo-lectura" : null;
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

/** Cómo se muestra un destino: el marcador del Worker se lee igual en la cuadrícula, el panel, la lista y el detalle. */
export function nombreDestino(destino) {
  return destino === SIN_DESTINO ? "Eliges el grupo al reenviar" : destino;
}

/**
 * Textos de la fila de un destino ya reenviado en el detalle (`cuando`: "Hoy 18:38"). La fila sin grupo
 * (SIN_DESTINO) no tiene un nombre que repetir: dice "Reenviado" con su fecha y pregunta por "este envío".
 */
export function textosMarca(destino, cuando) {
  const vuelve = "Volverá a quedar por reenviar.";
  if (destino === SIN_DESTINO) {
    return { nombre: "Reenviado", etiqueta: `Reenviado, ${cuando}. Quitar la marca`, pregunta: `¿Quitar la marca de este envío? ${vuelve}` };
  }
  return { nombre: destino, etiqueta: `Reenviado a ${destino}, ${cuando}. Quitar la marca`, pregunta: `¿Quitar la marca de ${destino}? ${vuelve}` };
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
    return { estado: "reenviado", texto: "Reenviado", cuando: textoDia(ultima, ahora) };
  }
  if (p.hechos > 0) return { estado: "parcial", texto: p.texto, cuando };
  const texto = p.total > 1 ? `${p.total} grupos` : nombreDestino(destinos[0]?.destino ?? "");
  return { estado: "pendiente", texto, cuando };
}

/** "Va para A, B" con el prefijo dado; "Solo para ti" en los avisos. */
export function textoDestinos(card, prefijo) {
  if (card.estado === "aviso") return "Solo para ti";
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

/** "Avisos para mí · 2"; con más páginas, "N+" para no contar de menos. */
export function textoAvisos(n, hayMas) {
  return `Avisos para mí · ${n}${hayMas ? "+" : ""}`;
}

/**
 * Textos de la fila de avisos de la bandeja. `avisos`: { n, hayMas, ultimo } o null si todavía no se cargaron;
 * `fallo`: la última petición de avisos falló. Solo una respuesta vacía de verdad dice "Sin avisos".
 */
export function textosFilaAvisos(avisos, fallo) {
  if (!avisos) return { titulo: "Avisos para mí", ultimo: fallo ? "No se pudieron cargar los avisos" : "Cargando…" };
  return { titulo: textoAvisos(avisos.n, avisos.hayMas), ultimo: avisos.ultimo?.titulo ?? mensajeFiltro("avisos") };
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
 * `detalle`: "cargando" | "listo" | "fallo"; `precarga`: { archivos, fallo } o null.
 * → "detalle" (varios destinos o sin detalle) | "compartir" | "respaldo" | "esperar" (botón desactivado).
 */
export function accionReenviar({ destinos, detalle, precarga }) {
  if (destinos !== 1 || detalle === "fallo") return "detalle";
  if (detalle !== "listo") return "esperar";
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
 * Lo que se reenvía: todo menos los .html, que van solo si se eligieron ("Incluir al reenviar").
 * Sirve con la lista de la tarjeta ({ nombre, mime }) y con los `File` precargados ({ name, type }).
 */
export function archivosAReenviar(lista, incluidos = new Set()) {
  return (lista ?? []).filter((a) => {
    const nombre = a.nombre ?? a.name ?? "";
    return clasificarArchivo({ nombre, mime: a.mime ?? a.type ?? "" }) !== "html" || incluidos.has(nombre);
  });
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
