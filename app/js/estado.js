// Estado: ¿llegó cada reporte a su hora? Una fila por tipo, con su semáforo (lo calcula el Worker), la última
// tarjeta y la próxima corrida. Pide `GET /estado` y no modifica nada: los horarios se editan en Ajustes › Horarios.
import { pedir, SinConexion } from "./api.js";
import { obtener } from "./sesion.js";
import { ordenarEstado, resumenEstado, textoSemaforo, textoHorario, cuandoProxima, cuandoLlego, textoErrorCarga } from "./logica.js";
import { h, icono } from "./ui.js";
import { mensajePanel, rutaTarjeta } from "./lista.js";

const RECARGA_MS = 60000; // el semáforo cambia con la hora: mientras se ve, se vuelve a pedir cada minuto
const COPIA_VIEJA_MS = 5 * 60000; // una respuesta más vieja que esto es la copia sin conexión (sw.js)
const COLORES = new Set(["rojo", "amarillo", "verde", "gris"]);
const FLECHA = ["M9 6l6 6-6 6"];

/** "a · b · c" en trozos que no se parten a media hora: si uno no cabe en el renglón, baja entero (.junto). */
function trozos(texto) {
  const partes = texto.split(" · ");
  return partes.flatMap((p, i) => (i < partes.length - 1 ? [h("span", { class: "junto" }, `${p} ·`), " "] : [h("span", { class: "junto" }, p)]));
}

function filaEstado(f, ahora) {
  const color = COLORES.has(f.semaforo) ? f.semaforo : "gris";
  const proxima = cuandoProxima(f.proxima, ahora);
  const horario = textoHorario(f.horario);
  const contenido = [
    // El color nunca va solo: el punto es adorno y el texto de al lado dice lo mismo.
    h("span", { class: `semaforo semaforo-${color}`, "aria-hidden": "true" }),
    h("span", { class: "estado-textos" },
      h("span", { class: "estado-nombre" }, f.nombre),
      h("span", { class: "estado-texto" }, trozos(textoSemaforo(f, ahora))),
      f.ultima
        // El espacio duro deja el punto pegado al título: un renglón nunca empieza con "·".
        ? h("span", { class: "estado-linea" }, "Última: ", h("span", { class: "estado-ultima" }, f.ultima.titulo), "\u00A0· ",
          h("span", { class: "junto" }, cuandoLlego(f.ultima.en, ahora)))
        : h("span", { class: "estado-linea" }, "Sin tarjetas todavía"),
      // El horario va junto: "Día 14 y penúltimo · 16:56" no deja la hora sola en otro renglón.
      horario
        ? h("span", { class: "estado-linea" }, proxima ? [h("span", { class: "junto" }, `Próxima: ${proxima} ·`), " "] : null, h("span", { class: "junto" }, horario))
        : null),
    f.ultima ? icono(FLECHA, 18) : null,
  ];
  // Con última tarjeta, toda la fila es el enlace (como las filas de la bandeja): se toca fácil en el iPhone.
  return h("li", { class: `estado-item estado-${color}`, "data-tipo": f.tipo },
    f.ultima ? h("a", { class: "fila-estado", href: rutaTarjeta(f.ultima.id) }, contenido) : h("div", { class: "fila-estado" }, contenido));
}

/** ctx: { soloLectura } — sin sesión del Worker se ve la copia guardada; Estado no cambia nada. */
export function vistaEstado({ soloLectura = false } = {}) {
  let datos = null; // { ahora, filas }: la última respuesta buena
  let cargando = true;
  let error = null;
  let reintentos = 0;
  let turno = 0;

  const contenido = h("div", { class: "estado-contenido" });
  const vista = h("section", { class: "vista estado" },
    h("header", { class: "encabezado" },
      h("span", { class: "marca" }, "CHASEP REPORTES"),
      h("h1", { class: "titulo" }, "Estado")),
    contenido);

  async function cargar() {
    const t = ++turno;
    cargando = true;
    if (!datos) pintar(); // con filas a la vista, la recarga no las quita
    try {
      const r = await pedir("/estado");
      if (t !== turno) return;
      if (!Array.isArray(r?.filas)) throw new Error("respuesta sin filas");
      datos = r;
      error = null;
      reintentos = 0;
    } catch (err) {
      if (t !== turno) return;
      error = err;
    }
    cargando = false;
    pintar();
  }

  function reintentar() {
    reintentos++;
    cargar();
  }

  /** Lo que se ve no es de ahora: falló la recarga o llegó la copia guardada. Dice de cuándo es. */
  function notaAtraso(ahora) {
    const vieja = ahora - Date.parse(datos.ahora) > COPIA_VIEJA_MS;
    if (!error && !vieja) return null;
    const motivo = !error ? "Copia guardada" : error instanceof SinConexion ? "Sin conexión" : "No se pudo actualizar";
    return h("p", { class: "nota" }, `${motivo} · datos de ${cuandoLlego(datos.ahora, ahora)}`);
  }

  function pintar() {
    if (!datos) {
      if (cargando) return contenido.replaceChildren(mensajePanel("Cargando…"));
      return contenido.replaceChildren(
        mensajePanel(textoErrorCarga("el estado", error instanceof SinConexion, reintentos, false), { alReintentar: reintentar }));
    }
    if (!datos.filas.length) return contenido.replaceChildren(mensajePanel("Todavía no hay tipos de envío"));
    // Los textos ("hoy", "mañana") van con el reloj de este equipo: así una copia de ayer no dice "hoy".
    const ahora = Date.now();
    contenido.replaceChildren(...[
      h("p", { class: "estado-resumen" }, resumenEstado(datos.filas)),
      notaAtraso(ahora),
      // role="list": con `list-style: none`, Safari deja de anunciar la lista.
      h("ul", { class: "panel estado-lista", role: "list" }, ordenarEstado(datos.filas).map((f) => filaEstado(f, ahora))),
    ].filter(Boolean)); // replaceChildren escribiría "null" por cada hueco
  }

  // Recargas: al volver a la app y cada minuto mientras se ve. Si al volver la app se bloqueó, ya no hay sesión
  // y no se pide nada.
  const seVe = () => !document.hidden && vista.isConnected;
  const puedePedir = () => soloLectura || Boolean(obtener());
  const reloj = setInterval(() => {
    if (!vista.isConnected) return limpiar();
    if (seVe() && puedePedir()) cargar();
  }, RECARGA_MS);
  function alVolver() {
    if (!vista.isConnected) return limpiar();
    if (seVe() && puedePedir()) cargar();
  }
  function revisarPresencia() {
    if (!vista.isConnected) limpiar();
  }
  function limpiar() {
    clearInterval(reloj);
    turno++; // una respuesta que llegue después ya no pinta
    document.removeEventListener("visibilitychange", alVolver);
    globalThis.removeEventListener("hashchange", revisarPresencia);
  }
  document.addEventListener("visibilitychange", alVolver);
  globalThis.addEventListener("hashchange", revisarPresencia);

  cargar();
  return vista;
}
