// Organigrama (13-dic-2026, fase 2 de Pregúntale a Claude): en Ajustes, un cuadro donde Alejandro escribe con sus
// palabras sus redes, subterritorios y líderes. Claude lo lee para entender "dame el reporte de Damaro". Se guarda en
// el Worker (GET/PUT /organigrama), nunca en el repo.
import { pedir, SinConexion } from "./api.js";
import { h, aviso } from "./ui.js";
import { textoUso } from "./pregunta-logica.js";

const MAX = 4000;
const EJEMPLO = "Por ejemplo:\nCHASEP Global = CHASEP + MEJAB. CHASEP directo = CHASEP sin MEJAB.\nCHASEP: DAMARO (líder …), …\nMEJAB: …";

export function panelOrganigrama({ soloLectura = false } = {}) {
  let guardado = "";
  const campo = h("textarea", { class: "organigrama-campo", rows: 8, maxlength: MAX, placeholder: EJEMPLO, "aria-label": "Tu organigrama", disabled: true });
  const nota = h("p", { class: "ayuda-pie" }, "Cargando…");
  const uso = h("p", { class: "pregunta-uso" });
  const boton = h("button", { class: "boton", type: "button", disabled: true, onclick: guardar }, "Guardar organigrama");

  function actualizar() {
    boton.disabled = soloLectura || campo.value.trim() === guardado.trim();
  }
  campo.addEventListener("input", actualizar);

  async function cargar() {
    try {
      guardado = (await pedir("/organigrama")).texto ?? "";
      campo.value = guardado;
      campo.disabled = soloLectura;
      nota.textContent = "Claude lo usa para saber de quién es cada subterritorio y entregarte su reporte. Escríbelo como se lo dirías a alguien.";
    } catch (err) {
      nota.textContent = err instanceof SinConexion ? "Sin conexión: no se pudo cargar el organigrama." : "No se pudo cargar el organigrama.";
    }
    actualizar();
  }

  async function guardar() {
    boton.disabled = true;
    try {
      guardado = (await pedir("/organigrama", { metodo: "PUT", cuerpo: { texto: campo.value } })).texto ?? "";
      campo.value = guardado;
      aviso("Organigrama guardado");
    } catch (err) {
      aviso(err?.cuerpo?.error || "No se pudo guardar el organigrama");
    }
    actualizar();
  }

  /** Cuánto se ha usado Claude (GET /pregunta/uso); si falla, la línea se queda vacía. */
  async function cargarUso() {
    try {
      const u = await pedir("/pregunta/uso");
      const t = textoUso(u);
      uso.textContent = t ? `${t} (tope ${u.tope} al día)` : "";
    } catch {
      uso.textContent = "";
    }
  }

  cargar();
  cargarUso();
  return h("section", { class: "panel panel-organigrama", "aria-label": "Pregúntale a Claude" },
    h("h2", { class: "seccion-titulo" }, "Pregúntale a Claude"),
    uso,
    h("h3", { class: "pregunta-subtitulo" }, "Organigrama"),
    campo, nota, boton);
}
