// Teclado de la contraseña de Mis bonos (21-dic-2026). Alejandro: "En mi sección de bonos necesito que la app me pida
// una contraseña de 4 dígitos". La revisa el Worker (`POST /bonos/abrir`, que da una llave de 15 min; bonos-llave.js):
// sin ella no salen las cifras de Mis bonos ni de su tarjeta. La primera vez se crea (dos veces); en Ajustes se cambia.
import { pedir, ErrorApi, SinConexion } from "./api.js";
import { llaveBonos, olvidarLlave, ponerLlave } from "./bonos-llave.js";
import { DIGITOS, ayudaPaso, pasosPin, textoFallo, tituloPaso } from "./bonos-pin-logica.js";
import { mensajePanel, esqueleto } from "./lista.js";
import { aviso, h } from "./ui.js";

const FONDO_MAX_MS = 60_000; // más de un minuto en el fondo: la próxima vez la pide otra vez

/**
 * El teclado. `modo`: abrir | crear | cambiar. `alListo()` cuando el Worker la aceptó (en abrir y crear, ya con llave).
 * Se usa solo desde `conLlaveBonos` y desde Ajustes.
 */
export function tecladoPin({ modo, alListo }) {
  const pasos = pasosPin(modo);
  let paso = 0;
  let digitos = "";
  let nuevo = "";
  let actual = "";
  let ocupado = false;

  const titulo = h("h2", { class: "pin-titulo" });
  const ayuda = h("p", { class: "pin-ayuda" });
  const puntos = h("div", { class: "pin-puntos", role: "img" }, Array.from({ length: DIGITOS }, () => h("i")));
  const mensaje = h("p", { class: "pin-mensaje", role: "alert" }, " ");

  const pintar = () => {
    titulo.textContent = tituloPaso(pasos[paso], modo);
    ayuda.textContent = ayudaPaso(pasos[paso], modo);
    [...puntos.children].forEach((p, i) => p.classList.toggle("on", i < digitos.length));
    puntos.setAttribute("aria-label", `${digitos.length} de ${DIGITOS} dígitos`);
  };
  const fallar = (texto) => {
    mensaje.textContent = texto;
    puntos.classList.remove("error");
    void puntos.offsetWidth; // reinicia la animación
    puntos.classList.add("error");
    digitos = "";
    pintar();
  };

  async function abrirCon(pin) {
    const r = await pedir("/bonos/abrir", { metodo: "POST", cuerpo: { pin } });
    ponerLlave(r.llave, r.vence);
  }

  async function terminar() {
    ocupado = true;
    try {
      if (modo === "abrir") await abrirCon(actual);
      else if (modo === "crear") {
        await pedir("/bonos/pin", { metodo: "POST", cuerpo: { pin: nuevo } });
        await abrirCon(nuevo);
      } else {
        await pedir("/bonos/pin", { metodo: "POST", cuerpo: { pin: nuevo, actual } });
        aviso("Contraseña de Mis bonos cambiada");
      }
      teclado.remove();
      alListo();
    } catch (err) {
      const texto = err instanceof ErrorApi ? textoFallo(err) : null;
      paso = 0; // se empieza otra vez desde el primer paso
      fallar(texto ?? (err instanceof SinConexion ? "Sin conexión. Inténtalo de nuevo." : "No se pudo. Inténtalo de nuevo."));
    } finally {
      ocupado = false;
    }
  }

  function completo() {
    const p = pasos[paso];
    if (p === "actual") actual = digitos;
    if (p === "nuevo") nuevo = digitos;
    if (p === "repetir" && digitos !== nuevo) {
      paso = pasos.indexOf("nuevo");
      return fallar("No coinciden. Escríbela otra vez.");
    }
    if (paso < pasos.length - 1) {
      paso += 1;
      digitos = "";
      mensaje.textContent = " ";
      return pintar();
    }
    terminar();
  }

  function tecla(t) {
    if (ocupado) return;
    if (t === "borrar") digitos = digitos.slice(0, -1);
    else if (digitos.length < DIGITOS) digitos += t;
    pintar();
    if (digitos.length === DIGITOS) completo();
  }

  // Teclado de la Mac: solo mientras este teclado esté en pantalla.
  const alTeclear = (ev) => {
    if (!teclado.isConnected) return document.removeEventListener("keydown", alTeclear);
    if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
    if (/^\d$/.test(ev.key)) { ev.preventDefault(); tecla(ev.key); }
    else if (ev.key === "Backspace") { ev.preventDefault(); tecla("borrar"); }
  };
  document.addEventListener("keydown", alTeclear);

  const teclas = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "borrar"].map((t) =>
    t === ""
      ? h("span")
      : h("button", { type: "button", class: t === "borrar" ? "pin-borrar" : null, "aria-label": t === "borrar" ? "Borrar" : t, onclick: () => tecla(t) }, t === "borrar" ? "Borrar" : t));
  const teclado = h("div", { class: "pin-bonos" }, titulo, ayuda, puntos, h("div", { class: "pin-teclado" }, teclas), mensaje);
  pintar();
  return teclado;
}

/**
 * Con llave vigente, `alListo()` en el acto; si no, pinta en `cuerpo` el teclado (crear la primera vez, abrir las
 * demás) y llama a `alListo()` cuando ya hay llave.
 */
export function conLlaveBonos(cuerpo, alListo) {
  if (llaveBonos()) return alListo();
  let reintentos = 0;
  const preguntar = async () => {
    cuerpo.replaceChildren(esqueleto(1));
    try {
      const { configurado } = await pedir("/bonos/pin");
      cuerpo.replaceChildren(tecladoPin({ modo: configurado ? "abrir" : "crear", alListo }));
    } catch (err) {
      cuerpo.replaceChildren(mensajePanel(err instanceof SinConexion
        ? "Sin conexión. Mis bonos necesita red para revisar tu contraseña."
        : `No se pudo revisar la contraseña${reintentos ? " otra vez" : ""}.`, { alReintentar: () => { reintentos += 1; preguntar(); } }));
    }
  };
  preguntar();
}

/** La cierra en el Worker (si había) y la olvida aquí. */
export function cerrarBonos() {
  if (!llaveBonos()) return olvidarLlave();
  pedir("/bonos/cerrar", { metodo: "POST", keepalive: true }).catch(() => {});
  olvidarLlave(); // `pedir` ya armó la petición con la llave
}

// Más de un minuto en el fondo (o al cerrar la app): la llave se cierra y, si se veía algo de Mis bonos, se vuelve a
// pedir la contraseña al regresar.
let ocultaEn = null;
function alCambiarVisibilidad() {
  if (document.visibilityState === "hidden") { ocultaEn = Date.now(); return; }
  if (ocultaEn === null || Date.now() - ocultaEn < FONDO_MAX_MS) { ocultaEn = null; return; }
  ocultaEn = null;
  if (!llaveBonos()) return;
  cerrarBonos();
  if (/^#\/(bonos|tarjeta\/bonos-)/.test(location.hash)) globalThis.dispatchEvent(new HashChangeEvent("hashchange"));
}
// En las pruebas (node) no hay `document` de verdad.
if (typeof globalThis.document?.addEventListener === "function") {
  document.addEventListener("visibilitychange", alCambiarVisibilidad);
  globalThis.addEventListener("pagehide", () => cerrarBonos());
}
