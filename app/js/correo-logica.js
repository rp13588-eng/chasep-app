// Lógica pura del Correo (12-dic-2026): secciones, la ruta de la API y la lista de Trabajo como texto. Sin DOM.

export const SECCIONES_CORREO = [
  { id: "importantes", etiqueta: "Importantes" },
  { id: "trabajo", etiqueta: "Trabajo" },
  { id: "pendientes", etiqueta: "Pendientes" },
  { id: "publicidad", etiqueta: "Publicidad" },
  { id: "avisos", etiqueta: "Avisos" },
];
const IDS = new Set(SECCIONES_CORREO.map((s) => s.id));

// iCloud (13-dic-2026): segunda cuenta, de solo lectura (más leído / no leído). Sin Trabajo ni lotes: Importantes y Todos (todas las carpetas menos Enviados, Papelera y No deseado).
export const CUENTAS_CORREO = [
  { id: "gmail", etiqueta: "Gmail" },
  { id: "icloud", etiqueta: "iCloud" },
];
export const SECCIONES_ICLOUD = [
  { id: "importantes", etiqueta: "Importantes" },
  { id: "recibidos", etiqueta: "Todos" },
];
export const seccionesDe = (cuenta) => (cuenta === "icloud" ? SECCIONES_ICLOUD : SECCIONES_CORREO);

/** Los ids de iCloud: "ic-…" en el Recibidos e "ic-x<carpeta en hex>-…" en otra carpeta (igual que ID en worker/src/icloud.ts). */
export const esIdIcloud = (id) => /^ic-(?:x[0-9a-f]+-)?\d+-\d+$/.test(String(id ?? ""));
export const cuentaDeId = (id) => (esIdIcloud(id) ? "icloud" : "gmail");

/** La ruta de la API para un correo: leerlo y marcarlo. En Gmail se marca la conversación; en iCloud, el correo. */
export const rutaDetalleCorreo = (id) => (esIdIcloud(id) ? `/correo/icloud/mensajes/${encodeURIComponent(id)}` : `/correo/mensajes/${encodeURIComponent(id)}`);
export const rutaMarcarLeido = (m) => (esIdIcloud(m.id) ? `/correo/icloud/mensajes/${encodeURIComponent(m.id)}` : `/correo/hilos/${encodeURIComponent(m.hilo)}`);

/** "Abrir en Mail": el correo por su Message-ID (message://), en el iPhone y la Mac. */
/** Abren la app Spark y la app Mail (sin un correo en particular: iCloud no está conectado y no hay Message-ID). */
export const ENLACE_SPARK = "readdle-spark://";
export const ENLACE_MAIL = "message://";
export const enlaceMail = (messageId) => (messageId ? `message://${encodeURIComponent(`<${messageId}>`)}` : null);

/** "#/correo/avisos" → "avisos"; lo desconocido o vacío → "trabajo". */
export function seccionDeRuta(id) {
  return IDS.has(id) ? id : "trabajo";
}

/** La página de `GET /correo/mensajes` que toca. */
export function rutaMensajes({ cuenta = "gmail", seccion, dias = 7, noLeidos = false, pagina = null }) {
  // Importantes sale de D1 (lo que clasificó Claude), sin páginas; si sigue sin leer lo dice Gmail / iCloud.
  if (seccion === "importantes") {
    const q = new URLSearchParams({ dias: String(dias) });
    if (cuenta === "icloud") q.set("cuenta", "icloud");
    if (noLeidos) q.set("no_leidos", "1");
    return `/correo/importantes?${q}`;
  }
  if (cuenta === "icloud") {
    const q = new URLSearchParams({ dias: String(dias) });
    if (noLeidos) q.set("no_leidos", "1");
    if (pagina) q.set("pagina", pagina);
    return `/correo/icloud/mensajes?${q}`;
  }
  const p = new URLSearchParams({ seccion, dias: String(dias) });
  if (noLeidos) p.set("no_leidos", "1");
  if (pagina) p.set("pagina", pagina);
  return `/correo/mensajes?${p}`;
}

/** Lo que dice una sección sin correos. */
export function textoVacioCorreo(seccion, { dias = 7, noLeidos = false, sinLista = false, sinClaude = false } = {}) {
  if (seccion === "importantes") {
    return sinClaude ? "Importantes empieza cuando el Worker tenga la llave de Claude." : `No hay correos importantes${noLeidos ? " sin leer" : ""} de los últimos ${dias} días.`;
  }
  if (seccion === "trabajo" && sinLista) return "Falta la lista de Trabajo: agrégala en Ajustes › Correo.";
  if (seccion === "pendientes") return noLeidos ? "No hay pendientes sin leer." : "No hay pendientes. Marca un correo con estrella en Gmail para verlo aquí.";
  const que = { trabajo: "correos de Trabajo", publicidad: "publicidad", avisos: "avisos", recibidos: "correos" }[seccion] ?? "correos";
  return `No hay ${que}${noLeidos ? " sin leer" : ""} de los últimos ${dias} días.`;
}

/** Una línea por dominio. */
export function textoDominios(lista) {
  return (lista?.dominios ?? []).join("\n");
}

/** Una línea por remitente: "Nombre <correo>", o solo el correo si el nombre es el mismo correo. */
export function textoRemitentes(lista) {
  return (lista?.remitentes ?? []).map((r) => (r.nombre && r.nombre !== r.correo ? `${r.nombre} <${r.correo}>` : r.correo)).join("\n");
}

/** El texto de los dos cuadros de Ajustes → el cuerpo de `PUT /correo/trabajo`. El Worker valida cada uno. */
export function listaTrabajoDeTexto(dominios, remitentes) {
  // Los dominios también se pueden separar con comas; un remitente no ("Pérez, Juan <…>").
  const lineas = (t, sep) => String(t ?? "").split(sep).map((x) => x.trim()).filter(Boolean);
  return {
    dominios: lineas(dominios, /\r?\n|,/).map((d) => d.replace(/^@/, "").toLowerCase()),
    remitentes: lineas(remitentes, /\r?\n/).map((l) => {
      const m = /^(.*?)\s*<([^>]+)>\s*$/.exec(l);
      if (m) return { nombre: m[1].replace(/^"|"$/g, "").trim(), correo: m[2].trim().toLowerCase() };
      return { nombre: "", correo: l.toLowerCase() };
    }),
  };
}

/** "Abrir en Gmail": la conversación en la cuenta conectada (sirve aunque ya esté archivada). */
export function enlaceGmail(correo, hilo) {
  const cuenta = correo ? `?authuser=${encodeURIComponent(correo)}` : "";
  return `https://mail.google.com/mail/${cuenta}#all/${encodeURIComponent(hilo)}`;
}

/** "48 KB" | "1.2 MB" */
export function textoTamano(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** El aviso mientras sale una respuesta (14-dic-2026: Enviar ya no pregunta; hay 5 s para Deshacer). */
export function textoEnviando(para, cc = []) {
  if (!para.length) return "Enviando…";
  return `Enviando a ${para.join(", ")}${cc.length ? ` y ${cc.length} en copia` : ""}…`;
}

/** "#/correo/<id>" */
export const rutaCorreo = (id) => `#/correo/${encodeURIComponent(id)}`;

// Parte 3: varias conversaciones a la vez, solo en Publicidad y Avisos.
export const MAX_LOTE = 20; // por llamada a POST /correo/lote
export const seccionConLote = (seccion) => seccion === "publicidad" || seccion === "avisos";

/** [1..45] → [[1..20], [21..40], [41..45]] */
export function trozos(lista, n = MAX_LOTE) {
  const salida = [];
  for (let i = 0; i < lista.length; i += n) salida.push(lista.slice(i, i + n));
  return salida;
}

const conversaciones = (n) => (n === 1 ? "1 conversación" : `${n} conversaciones`);

/** La pregunta antes de archivar o mandar a la papelera. */
export function textoConfirmarLote(accion, n) {
  if (accion === "papelera") {
    return `¿Mandar ${conversaciones(n)} a la papelera? Gmail las borra solas a los 30 días; hasta entonces se pueden sacar.`;
  }
  return `¿Archivar ${conversaciones(n)}? Salen del Recibidos; siguen en Gmail, en Todos.`;
}

/** El aviso al terminar: "3 conversaciones archivadas · 1 no se pudo". */
export function textoLote(accion, hechos, fallidos = 0) {
  const que = accion === "papelera"
    ? `${conversaciones(hechos)} en la papelera`
    : `${conversaciones(hechos)} ${hechos === 1 ? "archivada" : "archivadas"}`;
  return fallidos ? `${que} · ${fallidos === 1 ? "1 no se pudo" : `${fallidos} no se pudieron`}` : que;
}

/** Lo que se manda al tocar "Sí era" / "No era": tocar otra vez el que ya está elegido quita la opinión. */
export function opinionNueva(actual, tocada) {
  return actual === tocada ? null : tocada;
}

// Deslizar un correo (13-dic-2026): a la derecha lo marca leído (o no leído si ya lo estaba). Gmail ya lo permite con
// el permiso gmail.modify; iCloud, con la misma contraseña de app (IMAP \\Seen).
export const UMBRAL_DESLIZAR = 80; // px: menos que esto regresa la fila a su lugar sin hacer nada

/** Lo que haría soltar la fila ya deslizada `dx` px: "leido" | "no_leido" | null (poco, o hacia la izquierda). */
export function accionDeslizar(dx, noLeido) {
  if (!(dx >= UMBRAL_DESLIZAR)) return null;
  return noLeido === false ? "no_leido" : "leido";
}

/** Lo que dice el fondo mientras se desliza. */
export const textoDeslizar = (noLeido) => (noLeido === false ? "No leído" : "Leído");

/** Lo que le falta a la conexión de Google (`GET /correo/estado`) y cómo darlo; null si no falta nada. */
export function textoPermisosGoogle({ agenda, hojas } = {}) {
  const falta = [];
  if (!agenda) falta.push({ que: "tu agenda (para el resumen de las 6:00)", api: "Google Calendar" });
  if (!hojas) falta.push({ que: "tus hojas de cálculo (para el archivo de distribuidores de CHASEP Oficina)", api: "Google Sheets API" });
  if (!falta.length) return null;
  const que = falta.map((f) => f.que).join(" y ");
  const apis = falta.map((f) => f.api).join(" y ");
  return `Falta que la app vea ${que}. Primero activa ${apis} en Google Cloud; luego toca «Conectar de nuevo» y acepta todo.`;
}

// ---------- Filtro de correos (19-dic-2026; igual que worker/src/correo-filtro.ts) ----------

/** "Nombre <A@B.com>" o "a@b.com" → "a@b.com". */
const soloCorreo = (c) => (/<([^>]+)>/.exec(String(c ?? ""))?.[1] ?? String(c ?? "")).trim().toLowerCase();
export const dominioDeCorreo = (c) => { const x = soloCorreo(c); return x.slice(x.lastIndexOf("@") + 1); };
export const filtroVacio = () => ({ dominios_no: [], remitentes_no: [], remitentes_si: [] });
/** Lo que llegue (o nada) → un filtro con sus tres listas. */
export const filtroCompleto = (f) => {
  const lista = (x) => (Array.isArray(x) ? x.filter((y) => typeof y === "string") : []);
  return { dominios_no: lista(f?.dominios_no), remitentes_no: lista(f?.remitentes_no), remitentes_si: lista(f?.remitentes_si) };
};

/** ¿Entra a la app un correo de este remitente? Remitente NO, luego remitente SÍ, luego dominio exacto. */
export function entraCorreo(remitente, filtro) {
  const f = filtroCompleto(filtro);
  const c = soloCorreo(remitente);
  if (f.remitentes_no.includes(c)) return false;
  if (f.remitentes_si.includes(c)) return true;
  return !f.dominios_no.includes(dominioDeCorreo(c));
}

/**
 * El filtro después de un cambio: `{ tipo: "remitente" | "dominio", valor, entra }`. Dejar entrar a un remitente de un
 * dominio apagado lo anota en `remitentes_si`; prender un dominio borra esas excepciones, que ya no hacen falta.
 */
export function filtroCon(f, { tipo, valor, entra }) {
  const v = tipo === "dominio" ? String(valor).trim().toLowerCase().replace(/^@/, "") : soloCorreo(valor);
  const sin = (lista, x) => lista.filter((y) => y !== x);
  const con = (lista, x) => (lista.includes(x) ? lista : [...lista, x]);
  const n = filtroCompleto(f);
  if (tipo === "dominio") {
    if (entra) {
      n.dominios_no = sin(n.dominios_no, v);
      n.remitentes_si = n.remitentes_si.filter((r) => dominioDeCorreo(r) !== v);
    } else {
      n.dominios_no = con(n.dominios_no, v);
    }
    return n;
  }
  if (entra) {
    n.remitentes_no = sin(n.remitentes_no, v);
    if (n.dominios_no.includes(dominioDeCorreo(v))) n.remitentes_si = con(n.remitentes_si, v);
  } else {
    n.remitentes_no = con(n.remitentes_no, v);
    n.remitentes_si = sin(n.remitentes_si, v);
  }
  return n;
}

/** Lo que se escribe en "Agregar": con @ y algo antes es un remitente; si no, un dominio. null si está vacío. */
export function entradaFiltro(texto) {
  const t = soloCorreo(texto);
  if (!t) return null;
  return /^[^@\s]+@[^@\s]+$/.test(t) ? { tipo: "remitente", valor: t } : { tipo: "dominio", valor: t.replace(/^@/, "") };
}
