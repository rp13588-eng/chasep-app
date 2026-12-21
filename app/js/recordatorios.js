// Recordatorios de iCloud (14-dic-2026; maqueta docs/diseno/recordatorios.html): #/recordatorios.
// Lo que tiene fecha en la app Recordatorios (vencidos, hoy y los próximos 3 días), por día, y "Nuevo recordatorio".
// La Mac mini lee Recordatorios cada 10 min; palomear aquí lo completa allá en menos de un minuto. Nada aquí envía nada.
import { pedir, SinConexion } from "./api.js";
import { textoErrorCarga } from "./logica.js";
import { mensajePanel, esqueleto } from "./lista.js";
import { avisoDeshacer } from "./pendientes.js";
import { diaHoy, etiquetaOrigen, fechaValida, textoVence } from "./pendientes-logica.js";
import { gruposRecordatorios, textoLeido } from "./recordatorios-logica.js";
import { h, aviso } from "./ui.js";

const MAX_TEXTO = 200;

export function vistaRecordatorios({ soloLectura = false } = {}) {
  let datos = null; // { recordatorios, leido }
  let error = null;
  let reintentos = 0;
  let turno = 0;
  const palomeados = new Set(); // ids palomeados aquí que la siguiente carga aún podría traer

  const subtitulo = h("p", { class: "inicio-fecha" }, "De tu app Recordatorios · todas las listas");
  const texto = h("input", {
    class: "pendientes-texto", type: "text", maxlength: MAX_TEXTO, placeholder: "Nuevo recordatorio", "aria-label": "Nuevo recordatorio",
    enterkeyhint: "done", autocomplete: "off", disabled: soloLectura,
  });
  const fecha = h("input", { class: "pendientes-fecha", type: "date", "aria-label": "Fecha", value: diaHoy(), min: diaHoy(), disabled: soloLectura });
  const agregar = h("button", { class: "boton pendientes-agregar", type: "submit", disabled: soloLectura }, "Agregar");
  const form = h("form", { class: "inicio-tema pendientes-form", onsubmit: alAgregar },
    texto,
    h("div", { class: "pendientes-form-abajo" }, h("label", { class: "pendientes-fecha-campo" }, h("span", {}, "Fecha"), fecha), agregar));
  const cuerpo = h("div", { class: "pendientes-cuerpo" });
  const vista = h("section", { class: "vista inicio pendientes recordatorios" },
    h("header", { class: "inicio-saludo" }, h("div", {}, h("h1", { class: "inicio-titulo" }, "Recordatorios"), subtitulo)),
    form,
    cuerpo);

  async function cargar() {
    const t = ++turno;
    try {
      const d = await pedir("/recordatorios");
      if (t !== turno) return;
      datos = { recordatorios: (d.recordatorios ?? []).filter((p) => !palomeados.has(p.id)), leido: d.leido ?? null };
      error = null;
      reintentos = 0;
    } catch (err) {
      if (t !== turno) return;
      error = err;
    }
    pintar();
  }

  async function alAgregar(e) {
    e.preventDefault();
    const t = texto.value.trim();
    if (!t) return texto.focus();
    if (!fechaValida(fecha.value)) return aviso("Elige una fecha");
    agregar.disabled = true;
    try {
      await pedir("/recordatorios", { metodo: "POST", cuerpo: { titulo: t.slice(0, MAX_TEXTO), fecha: fecha.value } });
      texto.value = "";
      aviso("Listo: la Mac mini lo crea en Recordatorios y sale aquí en un par de minutos");
    } catch (err) {
      aviso(err instanceof SinConexion ? "Sin conexión: no se agregó" : err.message || "No se pudo agregar");
    } finally {
      agregar.disabled = soloLectura;
    }
  }

  async function palomear(p, hecho) {
    if (hecho) {
      palomeados.add(p.id);
      datos.recordatorios = datos.recordatorios.filter((x) => x.id !== p.id);
      avisoDeshacer("Hecho · se completa en Recordatorios", () => palomear(p, false));
    } else {
      palomeados.delete(p.id);
      datos.recordatorios = [...datos.recordatorios, p].sort((a, b) => (a.fecha_limite < b.fecha_limite ? -1 : a.fecha_limite > b.fecha_limite ? 1 : 0));
    }
    pintar();
    try {
      await pedir(`/pendientes/${encodeURIComponent(p.id)}`, { metodo: "PATCH", cuerpo: { hecho } });
    } catch (err) {
      aviso(err instanceof SinConexion ? "Sin conexión: no se guardó" : "No se pudo guardar");
      palomeados.delete(p.id);
    }
    if (vista.isConnected) cargar();
  }

  function fila(p, hoy) {
    const vence = textoVence(p, hoy);
    return h("div", { class: "pendiente" },
      h("div", { class: "pendiente-frente" },
        h("button", { class: "pendiente-circulo", type: "button", "aria-pressed": "false", "aria-label": `Marcar como hecho: ${p.texto}`, disabled: soloLectura, onclick: () => palomear(p, true) }),
        h("span", { class: "pendiente-textos" }, h("b", {}, p.texto),
          h("small", {},
            vence ? h("span", { class: `pendiente-vence${p.vence === "vencido" ? " vencido" : p.vence === "hoy" ? " hoy" : ""}` }, vence) : null,
            h("span", { class: "pendiente-origen" }, etiquetaOrigen(p))))));
  }

  function pintar() {
    if (!datos) {
      cuerpo.replaceChildren(error
        ? mensajePanel(textoErrorCarga("los recordatorios", error instanceof SinConexion, reintentos, false), { alReintentar: () => { reintentos += 1; cargar(); } })
        : esqueleto());
      return;
    }
    const hoy = diaHoy();
    const grupos = gruposRecordatorios(datos.recordatorios, hoy);
    const leido = textoLeido(datos.leido);
    cuerpo.replaceChildren(
      ...(grupos.length
        ? grupos.map((g) => h("section", { class: "inicio-tema pendientes-abiertos", "aria-label": g.titulo },
          h("h2", { class: "pendientes-seccion" }, g.titulo),
          h("div", { class: "pendientes-lista" }, g.items.map((p) => fila(p, hoy)))))
        : [h("p", { class: "inicio-vacio pendientes-vacio" }, "Nada vencido ni en los próximos 3 días.")]),
      h("p", { class: `pendientes-ayuda${leido.alerta ? " alerta" : ""}`, role: leido.alerta ? "status" : null }, leido.texto));
  }

  pintar();
  cargar();
  return vista;
}
