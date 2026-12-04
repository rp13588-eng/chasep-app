// Reenviar: la hoja de compartir del sistema con los archivos ya precargados y el pie en el portapapeles.
// Safari solo abre la hoja dentro del toque, así que `reenviar` no espera nada antes de `share`.
// La app no envía nada: el usuario elige el chat en la hoja. Nunca links wa.me.
import { pedir, SinConexion } from "./api.js";
import { clasificarErrorCompartir, SIN_DESTINO, textoRespaldo } from "./logica.js";
import { h, aviso } from "./ui.js";

const MAX_EN_MEMORIA = 4; // tarjetas con archivos en memoria (el panel navy, el detalle abierto y las últimas vistas)
const memoria = new Map(); // id de tarjeta → { clave, promesa, archivos }, de la usada hace más tiempo a la última

/** Descarga los archivos de una DetalleCard como `File` y los guarda en memoria por id de tarjeta. */
export function precargar(card) {
  const lista = card.lista_archivos ?? [];
  const clave = lista.map((a) => a.url).join("\n");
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
  }));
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

/** "Copiar pie": copia y lo avisa. */
export function copiarPie(card) {
  return copiarTexto(card.pie).then((ok) => aviso(ok ? "Pie copiado" : "No se pudo copiar el pie"));
}

// Con la hoja de compartir abierta, un segundo `share` se rechaza (InvalidStateError) y caería en el respaldo.
let compartiendo = false;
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

/** Se llama dentro del toque, con los archivos de `precargar` ya listos. Un doble toque se ignora. */
export function reenviar(card, destino, archivos) {
  const envio = claveEnvio(card.id, destino);
  if (compartiendo || marcandoEnvio.has(envio)) return null;
  const copia = copiarTexto(card.pie); // no se espera
  const datos = archivos.length ? { files: archivos } : { text: card.pie };
  if (!navigator.canShare?.(datos)) return respaldo(card, destino, copia);
  compartiendo = true;
  let hoja;
  try {
    hoja = navigator.share(datos);
  } catch (e) {
    hoja = Promise.reject(e); // un navegador que lanza en vez de rechazar no deja Reenviar bloqueado
  }
  const terminar = () => { compartiendo = false; };
  return hoja.then(() => {
    terminar();
    cambiarEnvio(envio, true);
    return marcar(card.id, destino, true).finally(() => cambiarEnvio(envio, false));
  }, (e) => { terminar(); return clasificarErrorCompartir(e) === "cancelado" ? null : respaldo(card, destino, copia); });
}

/** PATCH de la marca ✓ de un destino. Avisa a las vistas con `chasep:tarjeta` (detalle: la DetalleCard nueva). */
export async function marcar(id, destino, marcado) {
  try {
    const detalle = await pedir(`/cards/${encodeURIComponent(id)}`, { metodo: "PATCH", cuerpo: { destino: { nombre: destino, marcado } } });
    globalThis.dispatchEvent(new CustomEvent("chasep:tarjeta", { detail: detalle }));
    aviso(marcado ? "✓ Marcado como reenviado" : "Marca quitada");
    return detalle;
  } catch (err) {
    aviso(err instanceof SinConexion ? "Sin conexión: no se guardó la marca" : "No se pudo guardar la marca");
    return null;
  }
}

let hojaAbierta = null; // { id, destino, quitar } de la hoja de respaldo que se ve

/**
 * Sin hoja de compartir: descarga cada archivo (`url?descargar=1`), copia el pie y ofrece marcar a mano.
 * `copia`: el copiado que `reenviar` ya hizo dentro del toque (si falló, se intenta otra vez).
 * Con la hoja de esa tarjeta y destino abierta, otro toque no vuelve a descargar: devuelve null.
 * Si no, resuelve cuando ya se pidieron las descargas y la hoja dice si el pie quedó copiado.
 */
export function respaldo(card, destino, copia = null) {
  if (hojaAbierta?.id === card.id && hojaAbierta.destino === destino) return null;
  const lista = card.lista_archivos ?? [];
  const copiado = copia ? copia.then((ok) => ok || copiarTexto(card.pie)) : copiarTexto(card.pie);
  const listos = memoria.get(card.id)?.archivos;
  const descargas = lista.map((a, i) => descargar(a, listos?.[i]));
  const texto = mostrarHoja(card, destino, lista.length);
  const avisado = copiado.then((ok) => { texto.textContent = textoRespaldo(lista.length, ok); });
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
  const botonMarcar = h("button", {
    class: "boton", type: "button",
    onclick: async () => {
      botonMarcar.disabled = true;
      if (await marcar(card.id, destino, true)) quitar();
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
