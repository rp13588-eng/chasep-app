// Organigrama (13-dic-2026, fase 2 de Pregúntale a Claude): en Ajustes, un cuadro donde Alejandro escribe con sus
// palabras sus redes, subterritorios y líderes. Claude lo lee para entender "dame el reporte de Damaro". Se guarda en
// el Worker (GET/PUT /organigrama), nunca en el repo.
// Desde el 20-dic-2026 el organigrama sale además del archivo de distribuidores de Drive (cada lunes y con "Actualizar
// ahora"); lo que él escribe queda como sus notas, que mandan sobre el archivo.
import { pedir, SinConexion } from "./api.js";
import { h, aviso } from "./ui.js";
import { textoUso, estadoOrganigramaDrive } from "./pregunta-logica.js";

const MAX = 4000;
const EJEMPLO = "Por ejemplo:\nCHASEP Global = CHASEP + MEJAB. CHASEP directo = CHASEP sin MEJAB.\nCHASEP: DAMARO (líder …), …\nMEJAB: …";

export function panelOrganigrama({ soloLectura = false } = {}) {
  let guardado = "";
  const campo = h("textarea", { class: "organigrama-campo", rows: 8, maxlength: MAX, placeholder: EJEMPLO, "aria-label": "Tus notas del organigrama", disabled: true });
  const nota = h("p", { class: "ayuda-pie" }, "Cargando…");
  const uso = h("p", { class: "pregunta-uso" });
  const boton = h("button", { class: "boton", type: "button", disabled: true, onclick: guardar }, "Guardar notas");
  const driveLinea = h("p", { class: "ayuda-pie" }, "Cargando…");
  const driveError = h("p", { class: "ayuda-pie organigrama-error", hidden: true });
  const driveTexto = h("pre", { class: "organigrama-drive-texto" });
  const driveVer = h("details", { class: "organigrama-drive", hidden: true }, h("summary", {}, "Ver lo que lee Claude"), driveTexto);
  const botonDrive = h("button", { class: "boton boton-suave", type: "button", disabled: true, onclick: actualizarDrive }, "Actualizar ahora");

  function pintarDrive(drive) {
    const e = estadoOrganigramaDrive(drive);
    driveLinea.textContent = e.linea;
    driveError.textContent = e.error;
    driveError.hidden = !e.error;
    driveTexto.textContent = drive?.texto ?? "";
    driveVer.hidden = !drive?.texto;
    botonDrive.disabled = soloLectura;
  }

  async function actualizarDrive() {
    botonDrive.disabled = true;
    botonDrive.textContent = "Leyendo el archivo…";
    try {
      const d = await pedir("/organigrama/actualizar", { metodo: "POST" });
      pintarDrive(d);
      aviso(d.error ? "No se pudo leer el archivo" : "Organigrama actualizado");
    } catch (err) {
      aviso(err instanceof SinConexion ? "Sin conexión" : "No se pudo actualizar el organigrama");
      botonDrive.disabled = soloLectura;
    }
    botonDrive.textContent = "Actualizar ahora";
  }

  function actualizar() {
    boton.disabled = soloLectura || campo.value.trim() === guardado.trim();
  }
  campo.addEventListener("input", actualizar);

  async function cargar() {
    try {
      const o = await pedir("/organigrama");
      guardado = o.texto ?? "";
      campo.value = guardado;
      campo.disabled = soloLectura;
      pintarDrive(o.drive ?? null);
      nota.textContent = "Lo que quieras aclararle a Claude (otros nombres, quién es quién). Si choca con el archivo, mandan tus notas.";
    } catch (err) {
      const t = err instanceof SinConexion ? "Sin conexión: no se pudo cargar el organigrama." : "No se pudo cargar el organigrama.";
      nota.textContent = t;
      driveLinea.textContent = t;
    }
    actualizar();
  }

  async function guardar() {
    boton.disabled = true;
    try {
      guardado = (await pedir("/organigrama", { metodo: "PUT", cuerpo: { texto: campo.value } })).texto ?? "";
      campo.value = guardado;
      aviso("Notas guardadas");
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
    h("h3", { class: "pregunta-subtitulo" }, "Organigrama del archivo de Drive"),
    driveLinea, driveError, driveVer, botonDrive,
    h("h3", { class: "pregunta-subtitulo" }, "Tus notas"),
    campo, nota, boton);
}
