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

/** ¿Pasó el tiempo en segundo plano que obliga a pedir Face ID / Touch ID otra vez? */
export function debeBloquear(ocultoDesde, ahora, limiteMs) {
  return ocultoDesde !== null && ahora - ocultoDesde >= limiteMs;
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
  const texto = p.total > 1 ? `${p.total} grupos` : (destinos[0]?.destino ?? "");
  return { estado: "pendiente", texto, cuando };
}

/** "Va para A, B" con el prefijo dado; "Solo para ti" en los avisos. */
export function textoDestinos(card, prefijo) {
  if (card.estado === "aviso") return "Solo para ti";
  const nombres = (card.destinos ?? []).map((d) => d.destino);
  if (!nombres.length) return "";
  if (nombres.length === 1 && nombres[0] === SIN_DESTINO) return "Eliges el grupo al reenviar";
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
