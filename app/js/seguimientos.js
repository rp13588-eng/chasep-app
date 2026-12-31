// Seguir correos (30-dic-2026; docs/superpowers/specs/2026-12-30-seguir-correos-design.md): la sección de Mis avisos
// donde Alejandro pide seguir un tema de sus correos y ve lo que ya llegó. El Worker revisa cada correo nuevo y manda
// el push. El botón "Seguir" del lector de correo deja el texto en sessionStorage (BORRADOR) y abre Mis avisos.
import { pedir, ErrorApi, SinConexion } from "./api.js";
import { ir } from "./rutas.js";
import { textoErrorCarga } from "./logica.js";
import { h, aviso } from "./ui.js";
import { mensajePanel, esqueleto } from "./lista.js";
import { textoErrorGuardar } from "./mis-avisos-logica.js";
import { BORRADOR, MAX_TEXTO, textoEstado, textoHistorial } from "./seguimientos-logica.js";

/** El texto que dejó el botón "Seguir" (y lo borra), o "". */
export function tomarBorrador() {
  try {
    const t = sessionStorage.getItem(BORRADOR) ?? "";
    sessionStorage.removeItem(BORRADOR);
    return t;
  } catch {
    return "";
  }
}

/** Lo llama el botón "Seguir": deja el texto y va a Mis avisos. */
export function seguirCorreo(texto) {
  try { sessionStorage.setItem(BORRADOR, texto); } catch { /* sin sessionStorage: abre la sección vacía */ }
  ir("#/mis-avisos");
}

export function seccionSeguimientos({ soloLectura = false } = {}) {
  let lista = null;
  let error = null;
  let reintentos = 0;
  let cargas = 0;
  let ocupado = false;

  const campo = h("textarea", { id: "seguir-texto", class: "mis-avisos-campo", rows: 2, maxlength: MAX_TEXTO, enterkeyhint: "done",
    placeholder: "Por ejemplo: pedido de Apple, avísame del envío, retrasos y la entrega" });
  const borrador = tomarBorrador();
  if (borrador) campo.value = borrador;
  const boton = h("button", { type: "submit", class: "boton" }, "Seguir");
  const contenido = h("div", { class: "seguir-lista" });
  const panel = h("section", { class: "panel mis-avisos-caja seguir", "aria-label": "Seguir correos" },
    h("h2", { class: "mis-avisos-pregunta" }, "Seguir correos"),
    h("p", { class: "texto-suave" }, "Leo cada correo nuevo de Gmail e iCloud y te aviso cuando llegue algo de esto."),
    soloLectura ? null : h("form", { class: "mis-avisos-pedir", onsubmit: (ev) => { ev.preventDefault(); crear(); } },
      h("label", { class: "solo-lectores", for: "seguir-texto" }, "¿Qué correo sigo?"), campo, boton),
    contenido);

  async function cargar() {
    const n = ++cargas;
    if (!lista) contenido.replaceChildren(esqueleto(2));
    try {
      const d = await pedir("/seguimientos");
      if (n !== cargas) return;
      lista = d.seguimientos;
      error = null;
      reintentos = 0;
    } catch (err) {
      if (n !== cargas) return;
      error = err;
    }
    pintar();
  }

  async function guardar(metodo, ruta, cuerpo, ok) {
    if (ocupado) return false;
    ocupado = true;
    boton.disabled = true;
    try {
      await pedir(ruta, { metodo, cuerpo });
      aviso(ok);
      if (panel.isConnected) cargar();
      return true;
    } catch (err) {
      aviso(err instanceof ErrorApi && err.estado === 409 ? "Ya sigues 20 temas: apaga uno para seguir otro." : textoErrorGuardar(err, err instanceof SinConexion));
      return false;
    } finally {
      ocupado = false;
      boton.disabled = false;
    }
  }

  async function crear() {
    const texto = campo.value.trim();
    if (texto.length < 3) { aviso("Escribe qué correo sigo."); campo.focus(); return; }
    if (await guardar("POST", "/seguimientos", { texto }, "Listo: te aviso cuando llegue")) campo.value = "";
  }

  function fila(s) {
    const chico = (texto, alTocar) => h("button", { class: "boton boton-claro boton-chico", type: "button", disabled: soloLectura, onclick: alTocar }, texto);
    const siguiendo = s.estado === "siguiendo";
    return h("li", { class: `mis-avisos-fila seguir-fila${siguiendo ? "" : " pausado"}` },
      h("div", { class: "mis-avisos-textos" },
        h("b", {}, s.texto),
        h("small", {}, textoEstado(s)),
        s.historial.length
          ? h("ul", { class: "seguir-historial" }, s.historial.map((x) =>
            h("li", {}, h("a", { href: `#/correo/${encodeURIComponent(x.mensaje)}` }, textoHistorial(x)), x.que_paso ? h("small", {}, x.que_paso) : null)))
          : null),
      soloLectura ? null : h("div", { class: "mis-avisos-botones" },
        siguiendo
          ? chico("Apagar", () => guardar("PATCH", `/seguimientos/${s.id}`, { activo: false }, "Seguimiento apagado"))
          : chico("Volver a seguir", () => guardar("PATCH", `/seguimientos/${s.id}`, { activo: true }, "Lo sigo otra vez")),
        chico("Quitar", () => {
          if (globalThis.confirm(`¿Quitar «${s.texto}» y su historial?`)) guardar("DELETE", `/seguimientos/${s.id}`, undefined, "Seguimiento quitado");
        })));
  }

  function pintar() {
    if (error && !lista) {
      contenido.replaceChildren(mensajePanel(textoErrorCarga("tus seguimientos", error instanceof SinConexion, reintentos, false), { alReintentar: () => { reintentos += 1; cargar(); } }));
      return;
    }
    if (!lista) return;
    contenido.replaceChildren(lista.length
      ? h("ul", { class: "mis-avisos-lista" }, lista.map(fila))
      : h("p", { class: "texto-suave" }, "Aún no sigues ningún correo."));
  }

  return { panel, cargar, enfocar: () => { if (borrador) { panel.scrollIntoView({ block: "start" }); campo.focus({ preventScroll: true }); } } };
}
