// Reenviar: la hoja de compartir del sistema con los archivos ya precargados y el pie en el portapapeles.
// Safari solo abre la hoja dentro del toque, así que `reenviar` no espera nada antes de `share`.
// La app no envía nada: el usuario elige el chat en la hoja. Nunca links wa.me.
import { pedir, SinConexion, ErrorApi } from "./api.js";
import { obtener } from "./sesion.js";
import { archivosAReenviar, clasificarArchivo, clasificarErrorCompartir, partesReenvio, SIN_DESTINO, textoRespaldo } from "./logica.js";
import { h, aviso } from "./ui.js";

const MAX_EN_MEMORIA = 4; // tarjetas con archivos en memoria (el panel navy, el detalle abierto y las últimas vistas)
const memoria = new Map(); // id de tarjeta → { clave, promesa, archivos }, de la usada hace más tiempo a la última

// --- Imágenes como JPEG (Ajustes): por si WhatsApp no toma un PNG como foto. Se guarda en este equipo. ---

const CLAVE_JPEG = "chasep.imagenes-jpeg";
const CALIDAD_JPEG = 0.92;
const MAX_LADO = 4096; // WhatsApp no guarda más que eso ni en HD
const MAX_PIXELES = 16_000_000; // el lienzo de iOS llega a 16.7 millones de pixeles
const jpegDe = new WeakMap(); // File original → su copia en JPEG, lista desde la precarga (en el toque no se espera)

export function imagenesJpeg() {
  try { return globalThis.localStorage?.getItem(CLAVE_JPEG) === "1"; } catch { return false; }
}

export function ponerImagenesJpeg(si) {
  try {
    if (si) globalThis.localStorage.setItem(CLAVE_JPEG, "1");
    else globalThis.localStorage.removeItem(CLAVE_JPEG);
  } catch { /* sin almacenamiento: se queda en PNG */ }
}

/** Cuánto se reduce una imagen para caber en el lienzo: 1 si ya cabe (lado ≤ 4096 y ≤ 16 millones de pixeles). */
export function escalaJpeg(ancho, alto) {
  return Math.min(1, MAX_LADO / Math.max(ancho, alto), Math.sqrt(MAX_PIXELES / (ancho * alto)));
}

/** La copia en JPEG de una imagen (fondo blanco), o null si no se pudo: entonces sale la original. */
async function aJpeg(archivo) {
  const mapa = await createImageBitmap(archivo);
  try {
    if (!mapa.width || !mapa.height) return null;
    // Una imagen mayor que el lienzo se reduce (misma proporción) en vez de quedarse en PNG.
    const escala = escalaJpeg(mapa.width, mapa.height);
    const width = Math.max(1, Math.round(mapa.width * escala));
    const height = Math.max(1, Math.round(mapa.height * escala));
    const lienzo = globalThis.OffscreenCanvas
      ? new OffscreenCanvas(width, height)
      : Object.assign(document.createElement("canvas"), { width, height });
    const ctx = lienzo.getContext("2d");
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(mapa, 0, 0, width, height);
    const blob = lienzo.convertToBlob
      ? await lienzo.convertToBlob({ type: "image/jpeg", quality: CALIDAD_JPEG })
      : await new Promise((listo) => lienzo.toBlob(listo, "image/jpeg", CALIDAD_JPEG));
    if (blob?.type !== "image/jpeg") return null;
    return new File([blob], `${archivo.name.replace(/\.[^.]+$/, "")}.jpg`, { type: "image/jpeg" });
  } finally {
    mapa.close?.();
  }
}

async function prepararJpeg(archivos) {
  await Promise.all(archivos.map(async (f) => {
    if (clasificarArchivo({ nombre: f.name, mime: f.type }) !== "imagen" || f.type === "image/jpeg") return;
    try {
      const copia = await aJpeg(f);
      if (copia) jpegDe.set(f, copia);
    } catch { /* sale en su formato original */ }
  }));
  return archivos;
}

/** Lo que de verdad se comparte: la copia en JPEG si existe y la opción sigue encendida. */
const paraCompartir = (archivos) => (imagenesJpeg() ? archivos.map((f) => jpegDe.get(f) ?? f) : archivos);

/** Identifica una precarga: los mismos archivos y la misma opción de JPEG. */
const claveDe = (lista) => `${lista.map((a) => a.url).join("\n")}${imagenesJpeg() ? "\njpeg" : ""}`;

/** Descarga los archivos de una DetalleCard como `File` y los guarda en memoria por id de tarjeta. */
export function precargar(card) {
  const lista = card.lista_archivos ?? [];
  const clave = claveDe(lista);
  const previa = memoria.get(card.id);
  memoria.delete(card.id); // usarla la pasa al final: sale la que se usó hace más tiempo
  if (previa?.clave === clave) {
    memoria.set(card.id, previa);
    return previa.promesa;
  }
  const entrada = { clave, archivos: null };
  entrada.promesa = Promise.all(lista.map(async (a) => {
    const r = await fetch(a.url);
    if (!r.ok) throw new Error(`No se pudo descargar ${a.nombre} (${r.status})`);
    return new File([await r.blob()], a.nombre, { type: a.mime });
  })).then((archivos) => (imagenesJpeg() ? prepararJpeg(archivos) : archivos));
  memoria.set(card.id, entrada);
  while (memoria.size > MAX_EN_MEMORIA) memoria.delete(memoria.keys().next().value);
  entrada.promesa.then(
    (archivos) => { entrada.archivos = archivos; },
    // Un fallo se olvida para que el siguiente intento vuelva a descargar.
    () => { if (memoria.get(card.id) === entrada) memoria.delete(card.id); },
  );
  return entrada.promesa;
}

/** Copia sin esperar; resuelve `true` o `false` (sin foco, sin permiso…), nunca rechaza. */
export function copiarTexto(texto) {
  try {
    return navigator.clipboard.writeText(texto ?? "").then(() => true, () => false);
  } catch {
    return Promise.resolve(false);
  }
}

/**
 * Copia un texto que todavía no existe (llega de una petición). En iPhone el portapapeles solo se puede
 * escribir dentro del toque: `ClipboardItem` con una promesa lo aparta en el toque y lo llena al llegar.
 * Sin `ClipboardItem`, o si lo rechaza, intenta copiar al llegar. Resuelve true o false.
 */
export function copiarTextoDiferido(promesa) {
  const alLlegar = () => promesa.then(copiarTexto, () => false);
  try {
    if (globalThis.ClipboardItem && navigator.clipboard?.write) {
      const item = new ClipboardItem({ "text/plain": promesa.then((t) => new Blob([t], { type: "text/plain" })) });
      return navigator.clipboard.write([item]).then(() => true, alLlegar);
    }
  } catch {
    // cae al intento al llegar
  }
  return alLlegar();
}

/** "Copiar pie": copia y lo avisa. Sin pie no copia nada (diría "Pie copiado" sin haber nada). */
export function copiarPie(card) {
  if (!String(card.pie ?? "").trim()) {
    aviso("No hay pie que copiar");
    return Promise.resolve();
  }
  return copiarTexto(card.pie).then((ok) => aviso(ok ? "Pie copiado" : "No se pudo copiar el pie"));
}

// Con la hoja de compartir abierta, un segundo `share` se rechaza (InvalidStateError) y caería en el respaldo.
// La guarda se suelta sola: una promesa de `share` que nunca termina (iOS) no deja Reenviar bloqueado.
const SUELTA_MS = 60000;
const GRACIA_VUELTA_MS = 3000; // al volver a la app, la hoja suele terminar sola en ese momento
let compartiendo = null; // la guarda de la hoja abierta: { soltar }
let hojasVivas = 0; // `share` que no han terminado, también las de una guarda ya suelta

/** La guarda de una hoja: se suelta al terminar `share`, a los 60 s o 3 s después de volver a la app. */
function abrirGuarda() {
  const doc = globalThis.document;
  let gracia = null;
  const guarda = { soltar };
  const reloj = setTimeout(soltar, SUELTA_MS);
  function alVolver() {
    if (!doc.hidden && gracia === null) gracia = setTimeout(soltar, GRACIA_VUELTA_MS);
  }
  function soltar() {
    clearTimeout(reloj);
    clearTimeout(gracia);
    doc?.removeEventListener?.("visibilitychange", alVolver);
    if (compartiendo === guarda) compartiendo = null;
  }
  doc?.addEventListener?.("visibilitychange", alVolver);
  compartiendo = guarda;
  return guarda;
}
// Ya enviado y con la marca en camino ("id\ndestino"): la fila aún dice Reenviar y otro toque lo mandaría dos veces.
const marcandoEnvio = new Set();
const claveEnvio = (id, destino) => `${id}\n${destino}`;

/** ¿Va en camino la marca de este envío? Las vistas desactivan su botón Reenviar mientras sea verdadero. */
export function envioEnCurso(id, destino) {
  return marcandoEnvio.has(claveEnvio(id, destino));
}

/** Cambia el conjunto y avisa con `chasep:envio` para que las vistas actualicen sus botones. */
function cambiarEnvio(envio, enCurso) {
  if (enCurso) marcandoEnvio.add(envio);
  else marcandoEnvio.delete(envio);
  globalThis.dispatchEvent(new Event("chasep:envio"));
}

/** Los archivos de una parte ("imagenes" | "documentos"); sin parte, todo lo que se reenvía. */
function archivosDeParte(lista, excluidos, parte) {
  if (!parte) return archivosAReenviar(lista, excluidos);
  const partes = partesReenvio(lista, excluidos);
  return parte === "imagenes" ? partes.imagenes : partes.documentos;
}

/**
 * Se llama dentro del toque, con los archivos de `precargar` ya listos. Un doble toque se ignora, y también un
 * envío ya compartido cuya marca falta guardar (se guarda con `guardarMarcaPendiente`, sin otra hoja).
 * `parte`: "imagenes" | "documentos" cuando la tarjeta va en dos hojas (`partesReenvio`); el pie se copia con
 * los documentos, y el destino se marca cuando ya salieron las dos partes.
 */
export function reenviar(card, destino, archivos, parte = null) {
  const envio = claveEnvio(card.id, destino);
  if (compartiendo || marcandoEnvio.has(envio) || marcaPendiente(card.id, destino)) return null;
  const copia = parte === "imagenes" ? null : copiarTexto(card.pie); // no se espera
  const elegidos = paraCompartir(archivosDeParte(archivos, card.excluir, parte));
  const datos = elegidos.length ? { files: elegidos } : { text: card.pie };
  if (!navigator.canShare?.(datos)) return respaldo(card, destino, copia, parte);
  const guarda = abrirGuarda();
  const otraViva = hojasVivas > 0; // una hoja de antes que nunca terminó (su guarda ya se soltó)
  hojasVivas++;
  let hoja;
  try {
    hoja = navigator.share(datos);
  } catch (e) {
    hoja = Promise.reject(e); // un navegador que lanza en vez de rechazar no deja Reenviar bloqueado
  }
  return hoja.then(() => {
    hojasVivas--;
    guarda.soltar();
    // También si terminó tarde: sí se mandó.
    return parte ? parteEnviada(card, destino, parte) : marcarEnviado(card.id, destino, versionDe(card));
  }, (e) => {
    hojasVivas--;
    const tarde = compartiendo !== guarda; // la guarda ya se había soltado: no es la hoja del último toque
    guarda.soltar();
    if (clasificarErrorCompartir(e) === "cancelado") return null;
    // La hoja anterior sigue abierta: no se abre otra (tampoco la de respaldo).
    if (otraViva && e?.name === "InvalidStateError") return aviso("Ya hay una hoja de compartir abierta");
    return tarde ? null : respaldo(card, destino, copia, parte);
  });
}

// --- Partes enviadas: con imágenes y PDF en dos hojas, se apunta cuál ya salió (y de qué versión de los archivos).
// Vive en localStorage: iOS puede cerrar la app mientras se está en WhatsApp entre una hoja y la otra.

const CLAVE_PARTES = "chasep.partes-enviadas";
const MAX_PARTES = 60;
let partesMemoria = []; // sin almacenamiento, lo apuntado dura lo que la página

function listaPartes() {
  try {
    const crudo = globalThis.localStorage?.getItem(CLAVE_PARTES);
    if (crudo === undefined) return partesMemoria;
    const lista = JSON.parse(crudo ?? "[]");
    return Array.isArray(lista) ? lista.filter((p) => typeof p?.id === "string" && typeof p?.destino === "string" && typeof p?.parte === "string") : [];
  } catch {
    return partesMemoria;
  }
}

function guardarPartes(lista) {
  partesMemoria = lista.slice(-MAX_PARTES);
  try {
    if (partesMemoria.length) globalThis.localStorage.setItem(CLAVE_PARTES, JSON.stringify(partesMemoria));
    else globalThis.localStorage.removeItem(CLAVE_PARTES);
  } catch { /* sin almacenamiento */ }
}

function quitarPartes(id, destino) {
  const lista = listaPartes();
  const resto = lista.filter((p) => p.id !== id || p.destino !== destino);
  if (resto.length !== lista.length) guardarPartes(resto);
}

/** Las partes ("imagenes", "documentos") de este destino que ya salieron con esta versión de los archivos. */
export function partesEnviadas(id, destino, version) {
  const v = versionValida(version) ?? null;
  return new Set(listaPartes().filter((p) => p.id === id && p.destino === destino && (versionValida(p.version_archivos) ?? null) === v)
    .map((p) => p.parte));
}

/** Tras compartir una parte: con las dos ya fuera se marca el destino; si no, se apunta y se dice cuál falta. */
function parteEnviada(card, destino, parte) {
  const version = versionDe(card);
  const hechas = partesEnviadas(card.id, destino, version).add(parte);
  if (hechas.has("imagenes") && hechas.has("documentos")) return marcarEnviado(card.id, destino, version);
  // Lo apuntado de otra versión ya no vale: se reemplaza.
  const otras = listaPartes().filter((p) => p.id !== card.id || p.destino !== destino);
  guardarPartes([...otras, version === undefined ? { id: card.id, destino, parte } : { id: card.id, destino, parte, version_archivos: version }]);
  globalThis.dispatchEvent(new Event("chasep:envio"));
  aviso(parte === "imagenes" ? "Imágenes compartidas. Falta el PDF." : "PDF compartido. Faltan las imágenes.");
  return null;
}

/** "Marcar como reenviado" a mano: cierra el destino aunque solo haya salido una parte. */
export function marcarReenviado(card, destino) {
  if (marcandoEnvio.has(claveEnvio(card.id, destino)) || marcaPendiente(card.id, destino)) return Promise.resolve(null);
  return marcarEnviado(card.id, destino, versionDe(card));
}

/**
 * "Marcar como enviado": pone el ✓ de un destino sin compartir nada desde la app (ya salió por otro lado, o no
 * hace falta). Queda como marcado a mano y "Quitar marca" lo deshace. No deja marca pendiente: si el PATCH
 * falla, no se compartió nada que haya que recordar.
 */
export function marcarAMano(card, destino) {
  const envio = claveEnvio(card.id, destino);
  if (marcandoEnvio.has(envio) || marcaPendiente(card.id, destino)) return Promise.resolve(null);
  cambiarEnvio(envio, true);
  return marcarConResultado(card.id, destino, true, versionDe(card), "✓ Marcado a mano", true)
    .then((r) => {
      if (r.detalle) refrescarBadge();
      return r.detalle;
    }).finally(() => cambiarEnvio(envio, false));
}

/**
 * El contador del icono, al día tras una marca a mano aunque la Bandeja no esté en pantalla (en el iPhone el
 * detalle la tapa, y ahí no hay hoja de compartir de la que volver). Si falla, la Bandeja lo pone al volver.
 */
async function refrescarBadge() {
  try {
    const r = await pedir("/cards?vista=bandeja&filtro=por_reenviar&limite=1");
    if (Number.isInteger(r?.por_reenviar)) navigator.setAppBadge?.(r.por_reenviar)?.catch(() => {});
  } catch { /* sin red o sin Badging API */ }
}

/**
 * "Marcar todo como enviado": lo mismo para cada destino que falta, uno tras otro, con un solo aviso al final.
 * Los que ya se compartieron y esperan su marca no se tocan (esa marca se guarda sola). Se detiene en el primer
 * fallo. → cuántos quedaron marcados.
 */
export async function marcarTodoAMano(card) {
  const faltan = card.destinos.filter((d) => !d.marcado_en && !marcaPendiente(card.id, d.destino) && !marcandoEnvio.has(claveEnvio(card.id, d.destino)));
  let hechos = 0;
  let fallo = null;
  for (const { destino } of faltan) {
    const envio = claveEnvio(card.id, destino);
    cambiarEnvio(envio, true);
    const { error } = await pedirMarca(card.id, destino, true, versionDe(card), true);
    cambiarEnvio(envio, false);
    if (error) {
      fallo = error;
      break;
    }
    hechos++;
  }
  if (hechos > 0) refrescarBadge();
  if (!fallo) {
    if (hechos > 0) aviso(hechos === 1 ? "✓ Marcado a mano" : `✓ ${hechos} destinos marcados a mano`);
  } else if (esCambioDeVersion(fallo)) {
    aviso(TEXTO_CAMBIO_A_MANO);
    await traerTarjetaNueva(card.id);
  } else {
    const resto = hechos > 0 ? `: se marcaron ${hechos} de ${faltan.length}` : "";
    aviso(fallo instanceof SinConexion ? `Sin conexión${resto || ": no se guardó la marca"}` : `No se pudo guardar la marca${resto}`);
  }
  return hechos;
}

/** La versión de archivos de una tarjeta (entero ≥ 1), o `undefined` si no la trae (una copia vieja en caché). */
const versionValida = (v) => (Number.isInteger(v) && v >= 1 ? v : undefined);
const versionDe = (card) => versionValida(card?.version_archivos);

const TEXTO_CAMBIO = "La tarjeta cambió después de compartir. Revísala y reenvíala.";
const TEXTO_CAMBIO_A_MANO = "La tarjeta cambió: llegaron archivos nuevos. Revísala antes de marcarla.";
const esCambioDeVersion = (e) => e instanceof ErrorApi && e.estado === 409 && e.cuerpo?.campo === "version_archivos";

/** Tras un 409 de versión: pide la tarjeta nueva y la manda a las vistas (`chasep:tarjeta`). Si falla, nada más. */
async function traerTarjetaNueva(id) {
  try {
    const detalle = await pedir(`/cards/${encodeURIComponent(id)}`);
    globalThis.dispatchEvent(new CustomEvent("chasep:tarjeta", { detail: detalle }));
  } catch { /* se verá en la próxima recarga */ }
}

/**
 * PATCH de la marca ✓ de un destino. Avisa a las vistas con `chasep:tarjeta` (detalle: la DetalleCard nueva).
 * `version`: la versión de archivos que se compartió; solo va con `marcado: true`. `textoHecho`: el aviso al
 * guardar una marca que no es un reenvío (la tarjeta del portal: "✓ Hecha").
 */
export async function marcar(id, destino, marcado, version, textoHecho = "✓ Marcado como reenviado") {
  return (await marcarConResultado(id, destino, marcado, version, textoHecho)).detalle;
}

/** Como `marcar`, pero dice también si el servidor rechazó la marca por una versión vieja (`cambio`). */
async function marcarConResultado(id, destino, marcado, version, textoHecho = "✓ Marcado como reenviado", aMano = false) {
  const { detalle, error } = await pedirMarca(id, destino, marcado, version, aMano);
  const cambio = Boolean(marcado && esCambioDeVersion(error));
  if (detalle) aviso(marcado ? textoHecho : "Marca quitada");
  else if (cambio) {
    aviso(aMano ? TEXTO_CAMBIO_A_MANO : TEXTO_CAMBIO);
    await traerTarjetaNueva(id);
  } else aviso(error instanceof SinConexion ? "Sin conexión: no se guardó la marca" : "No se pudo guardar la marca");
  return { detalle: detalle ?? null, cambio };
}

/**
 * El PATCH y sus efectos, sin avisos: → { detalle } o { error }. Cualquier PATCH bueno borra el pendiente de ese
 * destino. Quitar la marca lo borra antes de salir: el ✓ solo se ofrece cuando el servidor ya la tiene, así que
 * no se pierde nada, y si el PATCH falla la marca sigue en el servidor pero un reintento no la vuelve a mandar.
 */
async function pedirMarca(id, destino, marcado, version, aMano = false) {
  if (!marcado) quitarPendiente(id, destino);
  const cuerpo = { destino: { nombre: destino, marcado } };
  // "Marcar como enviado": el servidor guarda que la marca se puso a mano, sin compartir nada.
  if (marcado && aMano) cuerpo.destino.a_mano = true;
  // Quitar una marca nunca lleva versión (el servidor responde 400).
  if (marcado && versionValida(version)) cuerpo.version_archivos = version;
  try {
    const detalle = await pedir(`/cards/${encodeURIComponent(id)}`, { metodo: "PATCH", cuerpo });
    quitarPendiente(id, destino);
    quitarPartes(id, destino); // marcado o desmarcado: lo apuntado de las dos hojas ya no hace falta
    globalThis.dispatchEvent(new CustomEvent("chasep:tarjeta", { detail: detalle }));
    return { detalle };
  } catch (error) {
    // La tarjeta ya no existe o ya no tiene ese destino: esa marca nunca se va a poder guardar.
    // Un 409 de versión: lo compartido era una versión vieja de los archivos, esa marca no se guarda.
    if (marcado && error instanceof ErrorApi && (error.estado === 404 || error.estado === 400 || esCambioDeVersion(error))) quitarPendiente(id, destino);
    return { error };
  }
}

// --- Marcas pendientes: el envío ya salió, pero el PATCH no (sin señal al volver de WhatsApp, un 5xx, la sesión
// vencida). Se guardan en localStorage (id, destino y la versión de archivos que se compartió) y se reintentan al
// volver la red, al volver a la app y al desbloquear. Sin sesión (solo lectura) no se reintenta: esperan a que la haya.

const CLAVE_PENDIENTES = "chasep.marcas-pendientes";
let pendientes = null; // [{ id, destino, version_archivos? }]: copia de la última lectura de localStorage

// La lista que manda es la de localStorage, no la copia de esta página: otra pestaña de la Mac puede haber guardado
// o borrado pendientes (por ejemplo al quitar la marca). Por eso cada consulta vuelve a leerla (una lista de unos
// pocos elementos) y no hace falta vigilar el evento `storage`. Sin almacenamiento, o si no acepta escrituras
// (cuota llena), vale la copia en memoria: releerlo tiraría un pendiente que solo existe en esta página.
let soloMemoria = false;

function listaPendientes() {
  if (soloMemoria) return (pendientes ??= []);
  let crudo;
  try {
    crudo = globalThis.localStorage?.getItem(CLAVE_PENDIENTES);
  } catch { /* sin almacenamiento */ }
  if (crudo === undefined) return (pendientes ??= []);
  pendientes = [];
  try {
    const guardadas = JSON.parse(crudo ?? "[]");
    if (Array.isArray(guardadas)) {
      // La versión solo vale si es un entero ≥ 1; si no, se descarta ese campo y el pendiente sigue (sin versión).
      pendientes = guardadas.filter((p) => typeof p?.id === "string" && typeof p?.destino === "string").map((p) => {
        const version = versionValida(p.version_archivos);
        return version === undefined ? { id: p.id, destino: p.destino } : { id: p.id, destino: p.destino, version_archivos: version };
      });
    }
  } catch { /* dañado: se empieza sin pendientes */ }
  return pendientes;
}

function guardarPendientes(lista) {
  pendientes = lista;
  try {
    if (lista.length) globalThis.localStorage.setItem(CLAVE_PENDIENTES, JSON.stringify(lista));
    else globalThis.localStorage.removeItem(CLAVE_PENDIENTES);
    soloMemoria = false;
  } catch { soloMemoria = true; /* sin almacenamiento: dura lo que la página */ }
}

function quitarPendiente(id, destino) {
  if (marcaPendiente(id, destino)) guardarPendientes(listaPendientes().filter((p) => p.id !== id || p.destino !== destino));
}

/** ¿Este envío ya se compartió y falta guardar su marca ✓? */
export function marcaPendiente(id, destino) {
  return listaPendientes().some((p) => p.id === id && p.destino === destino);
}

/** Tras compartir: queda pendiente desde antes del PATCH (si la página se cierra a medias, igual se reintenta). */
function marcarEnviado(id, destino, version) {
  quitarPartes(id, destino);
  if (!marcaPendiente(id, destino)) {
    guardarPendientes([...listaPendientes(), version === undefined ? { id, destino } : { id, destino, version_archivos: version }]);
  }
  const envio = claveEnvio(id, destino);
  cambiarEnvio(envio, true);
  return marcar(id, destino, true, version).finally(() => cambiarEnvio(envio, false));
}

/** "Guardar marca" de un envío ya compartido: solo el PATCH, sin abrir otra hoja. */
export function guardarMarcaPendiente(id, destino) {
  const envio = claveEnvio(id, destino);
  // Sin pendiente no hay nada que guardar: un ✓ sin versión valdría para archivos que nadie compartió.
  if (marcandoEnvio.has(envio) || !marcaPendiente(id, destino)) return Promise.resolve(null);
  cambiarEnvio(envio, true);
  return marcar(id, destino, true, versionPendiente(id, destino)).finally(() => cambiarEnvio(envio, false));
}

const versionPendiente = (id, destino) => listaPendientes().find((p) => p.id === id && p.destino === destino)?.version_archivos;

let reintento = null;

/** Reintenta, una por una, las marcas pendientes. Sin sesión no hace nada. Devuelve la vuelta en curso. */
export function reintentarMarcas() {
  if (reintento) return reintento;
  reintento = (async () => {
    const refrescadas = new Set(); // tarjetas con 409 de versión: se pide su detalle una sola vez por vuelta
    for (const { id, destino, version_archivos: version } of [...listaPendientes()]) {
      if (!obtener()) return; // solo lectura, o la app se bloqueó (401) a media vuelta
      const envio = claveEnvio(id, destino);
      if (marcandoEnvio.has(envio) || !marcaPendiente(id, destino)) continue;
      cambiarEnvio(envio, true);
      const { detalle, error } = await pedirMarca(id, destino, true, version);
      cambiarEnvio(envio, false);
      if (detalle) aviso("✓ Marca guardada");
      else if (esCambioDeVersion(error)) {
        aviso(TEXTO_CAMBIO);
        if (!refrescadas.has(id)) {
          refrescadas.add(id);
          await traerTarjetaNueva(id);
        }
      }
    }
  })().finally(() => { reintento = null; });
  return reintento;
}

let vigilando = false;

/** app.js, una vez: reintentar al volver la red (`online`) y al volver a la app (`visibilitychange`). */
export function vigilarMarcasPendientes() {
  if (vigilando) return;
  vigilando = true;
  globalThis.addEventListener("online", () => { reintentarMarcas(); });
  globalThis.document.addEventListener("visibilitychange", () => { if (!globalThis.document.hidden) reintentarMarcas(); });
}

let hojaAbierta = null; // { id, destino, quitar } de la hoja de respaldo que se ve

/**
 * Sin hoja de compartir: descarga cada archivo (`url?descargar=1`), copia el pie y ofrece marcar a mano.
 * `copia`: el copiado que `reenviar` ya hizo dentro del toque (si falló, se intenta otra vez).
 * Con la hoja de esa tarjeta y destino abierta, otro toque no vuelve a descargar: devuelve null.
 * Si no, resuelve cuando ya se pidieron las descargas y la hoja dice si el pie quedó copiado.
 */
export function respaldo(card, destino, copia = null, parte = null) {
  if (hojaAbierta?.id === card.id && hojaAbierta.destino === destino) return null;
  const lista = card.lista_archivos ?? [];
  // Con las imágenes no va el pie (va con el PDF): ni se copia ni se dice que quedó copiado.
  const copiado = parte === "imagenes" ? Promise.resolve(null)
    : copia ? copia.then((ok) => ok || copiarTexto(card.pie)) : copiarTexto(card.pie);
  // Solo los archivos precargados de estos mismos archivos (misma clave); si no, se bajan de nuevo.
  const previa = memoria.get(card.id);
  const listos = previa?.clave === claveDe(lista) ? previa.archivos : undefined;
  const elegidos = new Set(archivosDeParte(lista, card.excluir, parte));
  const descargas = lista.flatMap((a, i) => (elegidos.has(a) ? [descargar(a, listos?.[i])] : []));
  const texto = mostrarHoja(card, destino, descargas.length);
  const avisado = copiado.then((ok) => { texto.textContent = textoRespaldo(descargas.length, ok); });
  return Promise.all([avisado, ...descargas]).then(() => undefined);
}

// Varios `<a href>` a otro origen en el mismo instante se cancelan entre sí (cada uno es una navegación):
// cada archivo se guarda desde un blob local, el precargado o el que baja de `url?descargar=1`.
async function descargar(a, precargado) {
  let blob = precargado;
  try {
    if (!blob) {
      const u = new URL(a.url);
      u.searchParams.set("descargar", "1");
      const r = await fetch(u.href);
      if (!r.ok) throw new Error(String(r.status));
      blob = await r.blob();
    }
  } catch {
    return aviso(`No se pudo descargar ${a.nombre}`);
  }
  const href = URL.createObjectURL(blob);
  const enlace = h("a", { href, download: a.nombre, hidden: true });
  document.body.append(enlace);
  enlace.click();
  enlace.remove();
  setTimeout(() => URL.revokeObjectURL(href), 60000);
}

/** Muestra la hoja (reemplaza la que hubiera) y devuelve su párrafo de texto, que se completa al saber si se copió. */
function mostrarHoja(card, destino, n) {
  hojaAbierta?.quitar();
  const quitar = () => {
    hoja.remove();
    globalThis.removeEventListener("hashchange", quitar);
    if (hojaAbierta?.quitar === quitar) hojaAbierta = null;
  };
  const version = versionDe(card); // la de la tarjeta para la que se abrió la hoja
  const botonMarcar = h("button", {
    class: "boton", type: "button",
    onclick: async () => {
      botonMarcar.disabled = true;
      const { detalle, cambio } = await marcarConResultado(card.id, destino, true, version);
      // Con un 409 lo descargado era de una versión vieja: la hoja se cierra, no queda un segundo toque posible.
      if (detalle || cambio) quitar();
      else botonMarcar.disabled = false;
    },
  }, "Marcar como reenviado");
  const texto = h("p", { class: "hoja-texto" }, textoRespaldo(n, null));
  const hoja = h("div", { class: "hoja-respaldo", role: "dialog", "aria-label": "Reenviar a mano" },
    texto,
    h("p", { class: "texto-suave" }, destino === SIN_DESTINO
      ? "Mándalo por WhatsApp al grupo que elijas y márcalo aquí."
      : `Mándalo por WhatsApp a ${destino} y márcalo aquí.`),
    h("div", { class: "hoja-botones" },
      botonMarcar,
      h("button", { class: "boton boton-claro", type: "button", onclick: () => copiarPie(card) }, "Copiar pie"),
      h("button", { class: "boton boton-claro", type: "button", onclick: quitar }, "Cerrar")));
  globalThis.addEventListener("hashchange", quitar);
  document.body.append(hoja);
  hojaAbierta = { id: card.id, destino, quitar };
  return texto;
}

// --- Guardar imágenes en Fotos: una app web no puede escribir en Fotos. Se abre la hoja de compartir solo con las
// imágenes (ahí está "Guardar N imágenes") y, si no hay hoja o falla, una galería para guardarlas una por una.

let galeriaAbierta = null; // quitar() de la galería que se ve

/** Dentro del toque. `archivos`: los precargados (o null: va directo a la galería). No marca nada ni copia el pie. */
export function guardarImagenes(card, archivos) {
  const { imagenes } = partesReenvio(archivos ?? []);
  const datos = { files: paraCompartir(imagenes) };
  if (!imagenes.length || compartiendo || !navigator.canShare?.(datos)) return Promise.resolve(mostrarGaleria(card));
  const guarda = abrirGuarda();
  let hoja;
  try {
    hoja = navigator.share(datos);
  } catch (e) {
    hoja = Promise.reject(e);
  }
  return hoja.then(() => guarda.soltar(), (e) => {
    guarda.soltar();
    if (clasificarErrorCompartir(e) !== "cancelado") mostrarGaleria(card);
  });
}

function mostrarGaleria(card) {
  galeriaAbierta?.();
  const { imagenes } = partesReenvio(card.lista_archivos ?? []);
  const quitar = () => {
    galeria.remove();
    globalThis.removeEventListener("hashchange", quitar);
    if (galeriaAbierta === quitar) galeriaAbierta = null;
  };
  const galeria = h("div", { class: "hoja-galeria", role: "dialog", "aria-label": "Guardar imágenes en Fotos" },
    h("div", { class: "galeria-arriba" },
      h("p", { class: "hoja-texto" }, "Mantén presionada cada imagen y elige «Guardar en Fotos»."),
      h("button", { class: "boton boton-claro", type: "button", onclick: quitar }, "Cerrar")),
    imagenes.map((a) => h("img", { class: "galeria-imagen", src: a.url, alt: a.nombre })));
  globalThis.addEventListener("hashchange", quitar);
  document.body.append(galeria);
  galeriaAbierta = quitar;
}
