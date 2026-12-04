// Alta de un equipo con el código de un solo uso (scripts/alta-equipo.sh). Igual que en el bloqueo,
// las opciones se piden antes del toque: en cuanto el código y el nombre son válidos.
import { startRegistration } from "../vendor/simplewebauthn-browser/index.js";
import { pedir } from "./api.js";
import { guardar } from "./sesion.js";
import { codigoCompleto, formatearCodigo, mensajeErrorPasskey, nombreEquipo } from "./logica.js";
import { h } from "./ui.js";

const VIDA_OPCIONES_MS = 4 * 60 * 1000;

/** alEntrar(): passkey creada y sesión ya guardada. */
export function vistaAlta({ alEntrar }) {
  let opciones = null;
  let clave = null; // "código|equipo" al que pertenecen las opciones
  let opcionesEn = 0;
  let pidiendoClave = null;
  let ocupado = false;

  const campoCodigo = h("input", {
    id: "codigo", type: "text", inputmode: "text", autocomplete: "off", autocapitalize: "characters",
    autocorrect: "off", spellcheck: "false", maxlength: 12, placeholder: "XXXX-XXXX", oninput: alEscribir,
  });
  const campoEquipo = h("input", {
    id: "equipo", type: "text", autocomplete: "off", maxlength: 80, value: nombreEquipo(globalThis.navigator?.userAgent), oninput: alEscribir,
  });
  const mensaje = h("p", { class: "mensaje-error", role: "alert", hidden: true });
  const boton = h("button", { class: "boton", type: "button", onclick: tocar, disabled: true }, "Dar de alta");

  const codigo = () => formatearCodigo(campoCodigo.value);
  const equipo = () => campoEquipo.value.trim();
  const valido = () => codigoCompleto(campoCodigo.value) && equipo().length >= 1;
  const claveActual = () => `${codigo()}|${equipo()}`;
  const listo = () => opciones !== null && clave === claveActual() && Date.now() - opcionesEn <= VIDA_OPCIONES_MS;

  function decir(texto) {
    mensaje.textContent = texto ?? "";
    mensaje.hidden = !texto;
  }

  function pintar() {
    boton.disabled = ocupado || !listo();
    boton.textContent = ocupado ? "Verificando…" : "Dar de alta";
  }

  function alEscribir() {
    const f = formatearCodigo(campoCodigo.value);
    if (campoCodigo.value !== f) campoCodigo.value = f;
    decir("");
    if (valido()) cargarOpciones();
    pintar();
  }

  async function cargarOpciones() {
    const k = claveActual();
    if (pidiendoClave === k || (clave === k && listo())) return;
    pidiendoClave = k;
    try {
      const o = await pedir("/auth/registro/opciones", { metodo: "POST", cuerpo: { codigo: codigo(), equipo: equipo() } });
      if (k !== claveActual()) return; // el usuario siguió escribiendo
      opciones = o;
      clave = k;
      opcionesEn = Date.now();
    } catch (err) {
      if (k === claveActual()) {
        opciones = null;
        decir(mensajeErrorPasskey(err, "alta"));
      }
    } finally {
      if (pidiendoClave === k) pidiendoClave = null;
      pintar();
    }
  }

  async function tocar() {
    if (ocupado || !listo()) return;
    decir("");
    ocupado = true;
    pintar();
    const enviado = { codigo: codigo(), equipo: equipo() };
    let respuesta;
    try {
      respuesta = await startRegistration({ optionsJSON: opciones });
    } catch (err) {
      return fallar(err, false);
    }
    try {
      guardar(await pedir("/auth/registro/verificar", { metodo: "POST", cuerpo: { ...enviado, respuesta } }));
      alEntrar();
    } catch (err) {
      fallar(err, true);
    }
  }

  function fallar(err, retoGastado) {
    ocupado = false;
    decir(mensajeErrorPasskey(err, "alta"));
    if (retoGastado) {
      opciones = null;
      if (valido()) cargarOpciones();
    }
    pintar();
  }

  return h("section", { class: "vista vista-centrada" },
    h("header", { class: "encabezado" },
      h("span", { class: "marca" }, "CHASEP REPORTES"),
      h("h1", { class: "titulo" }, "Alta de este equipo")),
    h("div", { class: "panel panel-acceso" },
      h("p", { class: "texto-suave" }, "Escribe el código de alta y confirma con Face ID o Touch ID para crear la passkey."),
      h("label", { class: "campo", for: "codigo" }, h("span", null, "Código"), campoCodigo),
      h("label", { class: "campo", for: "equipo" }, h("span", null, "Nombre del equipo"), campoEquipo),
      boton,
      mensaje,
      h("a", { class: "enlace-aparte", href: "#/bloqueo" }, "Ya tengo la passkey: Desbloquear")));
}
