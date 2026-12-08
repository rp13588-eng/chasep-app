// Pantalla de bloqueo. Safari exige que la passkey se pida dentro de un toque, así que las opciones
// se piden al mostrar la pantalla (y se renuevan cada ~4 min): el toque nunca espera a la red.
// Además, la pantalla intenta Face ID / Touch ID sola (una vez al mostrarse y una por cada regreso a la app).
// Si Safari lo rechaza sin un toque, no dice nada y queda el botón.
import { startAuthentication } from "../vendor/simplewebauthn-browser/index.js";
import { pedir, SinConexion } from "./api.js";
import { guardar, ponerSoloLectura, yaEntro, tomarSalidaManual } from "./sesion.js";
import { RP_ID } from "./config.js";
import { mensajeErrorPasskey, opcionesVigentes } from "./logica.js";
import { h, icono } from "./ui.js";

const MIN_OCULTA_MS = 10 * 1000;
const VIDA_OPCIONES_MS = 4 * 60 * 1000; // el reto del Worker dura 5 min

const TRAZOS_HUELLA = [
  "M12 11v3a4 4 0 0 1-1 2.6",
  "M8 11a4 4 0 0 1 8 0v1.5",
  "M5 11a7 7 0 0 1 14 0v2",
  "M5 16c0 2 .6 3.4 1.5 4.5",
  "M9 20c1-1.4 1.6-2.6 1.8-4",
  "M15 20c.8-1.2 1.4-2.8 1.5-4.5",
];

/**
 * alEntrar(): sesión nueva ya guardada. alSoloLectura(): entró sin red con la passkey local.
 * autenticar: la llamada a WebAuthn (se inyecta en las pruebas).
 */
export function vistaBloqueo({ alEntrar, alSoloLectura, autenticar = startAuthentication }) {
  let opciones = null;
  let opcionesEn = 0;
  let estado = "cargando"; // cargando | listo | sin-red | error
  let ocupado = false;
  let pidiendo = false;
  // Un intento automático por aparición. Sin entrada previa en este equipo, o justo tras "Salir", no hay.
  let intentoPendiente = !tomarSalidaManual() && yaEntro();
  let ocultaEn = null; // cuándo se ocultó esta ventana: un regreso muy corto no cuenta como "volver"

  const mensaje = h("p", { class: "mensaje-error", role: "alert", hidden: true });
  const boton = h("button", { class: "boton", type: "button", onclick: () => tocar() }, "Preparando…");

  function pintar() {
    boton.disabled = ocupado || estado === "cargando";
    boton.textContent = ocupado ? "Verificando…" : estado === "cargando" ? "Preparando…" : "Desbloquear con Face ID / Touch ID";
  }

  function decir(texto) {
    mensaje.textContent = texto ?? "";
    mensaje.hidden = !texto;
  }

  const vigentes = () => opcionesVigentes(opcionesEn, Date.now(), VIDA_OPCIONES_MS);

  // Renueva las opciones si faltan o vencieron (iOS pausa los temporizadores en segundo plano).
  function refrescar() {
    if (ocupado || pidiendo) return;
    if (estado === "listo" && vigentes()) return;
    if (estado === "listo" || estado === "error") {
      opciones = null;
      estado = "cargando";
      pintar();
    }
    cargarOpciones();
  }

  async function cargarOpciones() {
    if (pidiendo) return;
    pidiendo = true;
    try {
      opciones = await pedir("/auth/entrada/opciones", { metodo: "POST", sinBloqueo: true });
      opcionesEn = Date.now();
      estado = "listo";
    } catch (err) {
      opciones = null;
      estado = err instanceof SinConexion ? "sin-red" : "error";
    } finally {
      pidiendo = false;
      pintar();
      intentarSola();
    }
  }

  // Misma llamada que el botón, sin mostrar errores. Safari puede exigir un toque: entonces queda el botón.
  function intentarSola() {
    if (!intentoPendiente || ocupado || pidiendo || document.hidden || !vista.isConnected) return;
    if (!(estado === "sin-red" || (estado === "listo" && vigentes()))) return;
    intentoPendiente = false;
    tocar(true);
  }

  async function tocar(sola = false) {
    if (ocupado) return;
    if (!sola) intentoPendiente = false; // el toque ya es el intento: nada lo pisa después
    decir("");
    if (estado === "sin-red") return entrarSinConexion(sola);
    if (estado === "error" || !opciones || !vigentes()) {
      // Nunca se llama a WebAuthn con opciones vencidas ni se espera la red dentro del toque.
      if (estado === "error") decir("No se pudo preparar el desbloqueo. Intenta de nuevo.");
      estado = "cargando";
      opciones = null;
      pintar();
      cargarOpciones();
      return;
    }
    ocupado = true;
    pintar();
    const usadas = opciones;
    let respuesta;
    try {
      respuesta = await autenticar({ optionsJSON: usadas });
    } catch (err) {
      return terminarConError(err, false, sola);
    }
    try {
      guardar(await pedir("/auth/entrada/verificar", { metodo: "POST", cuerpo: { respuesta }, sinBloqueo: true }));
      alEntrar();
    } catch (err) {
      terminarConError(err, true, sola);
    }
  }

  async function entrarSinConexion(sola) {
    ocupado = true;
    pintar();
    try {
      await navigator.credentials.get({
        publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)), rpId: RP_ID, userVerification: "required", timeout: 60000 },
      });
      ponerSoloLectura();
      alSoloLectura();
    } catch (err) {
      terminarConError(err, false, sola);
    }
  }

  // `reto gastado`: el reto ya se usó en el Worker, así que hay que pedir opciones nuevas.
  function terminarConError(err, retoGastado, sola) {
    ocupado = false;
    if (!sola) decir(mensajeErrorPasskey(err, "entrada"));
    if (retoGastado) {
      estado = "cargando";
      cargarOpciones();
    }
    pintar();
  }

  function limpiar() {
    clearInterval(reloj);
    document.removeEventListener("visibilitychange", alVolver);
    globalThis.removeEventListener("hashchange", revisarPresencia);
  }
  function revisarPresencia() {
    if (!vista.isConnected) limpiar();
  }
  function alVolver() {
    if (!vista.isConnected) return limpiar();
    if (document.hidden) {
      ocultaEn = Date.now();
      return;
    }
    // Volver con el bloqueo en pantalla: un intento más, salvo un regreso de menos de 10 s (la hoja de Face ID
    // podría disparar visibilitychange y se pediría una y otra vez).
    if (ocultaEn === null || Date.now() - ocultaEn >= MIN_OCULTA_MS) intentoPendiente = yaEntro();
    ocultaEn = null;
    refrescar();
    intentarSola();
  }
  const reloj = setInterval(() => {
    if (!vista.isConnected) return limpiar();
    refrescar();
  }, 30000);
  document.addEventListener("visibilitychange", alVolver);
  globalThis.addEventListener("hashchange", revisarPresencia);

  const vista = h("section", { class: "vista vista-centrada" },
    h("header", { class: "encabezado" },
      h("span", { class: "marca" }, "CHASEP REPORTES"),
      h("h1", { class: "titulo" }, "Desbloquear")),
    h("div", { class: "panel panel-acceso" },
      h("div", { class: "insignia" }, icono(TRAZOS_HUELLA, 30)),
      h("p", { class: "texto-suave" }, "Confirma una vez con Face ID o Touch ID. Este equipo queda recordado y la app entra directo."),
      boton,
      mensaje,
      h("a", { class: "enlace-aparte", href: "#/alta" }, "¿Equipo nuevo? Darlo de alta")));

  pintar();
  cargarOpciones();
  return vista;
}
