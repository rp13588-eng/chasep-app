// Mis avisos (#/mis-avisos, 15-dic-2026; docs/superpowers/specs/2026-12-15-mis-avisos-design.md): las reglas que pone
// Alejandro ("avísame si ALFA va abajo de 70 % del budget"). Lista con interruptor, Cambiar y Quitar, y "Nuevo aviso".
// El Worker revisa cada 10 min y manda un push una vez por corte o mes en que se cumple. Aquí no se envía nada.
import { pedir, SinConexion } from "./api.js";
import { textoErrorCarga } from "./logica.js";
import { h, icono, aviso } from "./ui.js";
import { mensajePanel, esqueleto } from "./lista.js";
import { CONCEPTOS, textoRegla, textoActual, validarCifra } from "./mis-avisos-logica.js";

const REGRESAR = ["M15 6l-6 6 6 6"];
const POR = { red: "Red", subterritorio: "Subterritorio", compania: "Compañía" };

export function vistaMisAvisos({ soloLectura = false } = {}) {
  let avisos = null;
  let error = null;
  let reintentos = 0;
  let editando = null; // null, "nuevo" o el id del aviso que se cambia
  let ocupado = false;

  const contenido = h("div", { class: "mis-avisos-contenido" });
  const vista = h("section", { class: "vista mis-avisos" },
    h("a", { class: "regresar", href: "#/ajustes", "aria-label": "Regresar a Ajustes" }, icono(REGRESAR, 18), "Ajustes"),
    h("header", { class: "encabezado" }, h("span", { class: "marca" }, "CHASEP REPORTES"), h("h1", { class: "titulo" }, "Mis avisos"),
      h("span", { class: "subtitulo" }, "Te aviso una vez por corte o por mes cuando se cumpla.")),
    contenido);

  async function cargar() {
    if (!avisos) contenido.replaceChildren(esqueleto(3));
    try {
      avisos = (await pedir("/mis-avisos")).avisos;
      error = null;
      reintentos = 0;
    } catch (err) {
      error = err;
    }
    pintar();
  }

  /** true si se guardó. */
  async function guardar(metodo, ruta, cuerpo, ok) {
    if (ocupado) return false;
    ocupado = true;
    try {
      await pedir(ruta, { metodo, cuerpo });
      editando = null;
      if (ok) aviso(ok);
      await cargar();
      return true;
    } catch (err) {
      aviso(err?.cuerpo?.error === "equipo" ? "No encuentro ese equipo en los datos." : err?.cuerpo?.error === "limite" ? "Llegaste a 30 avisos: quita uno primero." : err instanceof SinConexion ? "Sin conexión: no se guardó." : "No se pudo guardar.");
      return false;
    } finally {
      ocupado = false;
    }
  }

  function formulario(a) {
    const concepto = h("select", { "aria-label": "Concepto", disabled: Boolean(a) },
      CONCEPTOS.map((c) => h("option", { value: c.id, selected: a?.concepto === c.id }, c.nombre)));
    const equipo = h("select", { "aria-label": "Equipo" }, h("option", { value: "" }, "Cargando…"));
    const condicion = h("select", { "aria-label": "Condición" },
      h("option", { value: "abajo", selected: a?.condicion !== "arriba" }, "Abajo de"),
      h("option", { value: "arriba", selected: a?.condicion === "arriba" }, "Arriba de"));
    const cifra = h("input", { class: "entrada", inputmode: "decimal", placeholder: "70", value: a ? String(a.cifra) : "", "aria-label": "Cifra en %" });
    let equipos = [];

    async function llenarEquipos() {
      equipo.replaceChildren(h("option", { value: "" }, "Cargando…"));
      try {
        equipos = (await pedir(`/mis-avisos/equipos?concepto=${concepto.value}`)).equipos;
      } catch {
        equipos = [];
      }
      equipo.replaceChildren(
        equipos.length ? null : h("option", { value: "" }, "Sin equipos en los datos"),
        ...Object.keys(POR).flatMap((por) => {
          const suyos = equipos.filter((e) => e.por === por);
          return suyos.length ? [h("optgroup", { label: POR[por] }, suyos.map((e) => h("option", { value: `${e.por}|${e.equipo}`, selected: a?.por === e.por && a?.equipo === e.equipo }, e.equipo)))] : [];
        }));
    }
    concepto.addEventListener("change", llenarEquipos);
    llenarEquipos();

    function enviar() {
      const n = validarCifra(cifra.value);
      if (n === null) return aviso("Escribe la cifra en % (por ejemplo 70).");
      const [por, ...resto] = equipo.value.split("|");
      if (!resto.length) return aviso("Elige un equipo.");
      const datos = { por, equipo: resto.join("|"), condicion: condicion.value, cifra: n };
      if (a) guardar("PATCH", `/mis-avisos/${a.id}`, datos, "Aviso cambiado");
      else guardar("POST", "/mis-avisos", { concepto: concepto.value, ...datos }, "Aviso creado");
    }

    return h("div", { class: "mis-avisos-form" },
      h("label", { class: "campo" }, "Concepto", concepto),
      h("label", { class: "campo" }, "Equipo", equipo),
      h("div", { class: "mis-avisos-regla" },
        h("label", { class: "campo" }, "Cuando vaya", condicion),
        h("label", { class: "campo" }, "%", cifra)),
      h("div", { class: "hoja-botones" },
        h("button", { class: "boton", type: "button", onclick: enviar }, a ? "Guardar" : "Crear aviso"),
        h("button", { class: "boton boton-claro", type: "button", onclick: () => { editando = null; pintar(); } }, "Cancelar")));
  }

  function fila(a) {
    const caja = h("input", { class: "interruptor", type: "checkbox", role: "switch", checked: a.activo, disabled: soloLectura, "aria-label": `Activo: ${textoRegla(a)}`,
      // Si no se guardó, el interruptor regresa a como estaba.
      onchange: async () => { if (!(await guardar("PATCH", `/mis-avisos/${a.id}`, { activo: caja.checked }, caja.checked ? "Aviso activo" : "Aviso en pausa"))) caja.checked = a.activo; } });
    if (editando === a.id) return h("li", { class: "mis-avisos-fila" }, formulario(a));
    return h("li", { class: `mis-avisos-fila${a.activo ? "" : " pausado"}` },
      h("div", { class: "mis-avisos-textos" }, h("b", {}, textoRegla(a)), h("small", {}, textoActual(a))),
      caja,
      soloLectura ? null : h("div", { class: "mis-avisos-botones" },
        h("button", { class: "boton boton-claro boton-chico", type: "button", onclick: () => { editando = a.id; pintar(); } }, "Cambiar"),
        h("button", { class: "boton boton-claro boton-chico", type: "button",
          onclick: () => { if (globalThis.confirm(`¿Quitar el aviso «${textoRegla(a)}»?`)) guardar("DELETE", `/mis-avisos/${a.id}`, undefined, "Aviso quitado"); } }, "Quitar")));
  }

  function pintar() {
    if (error && !avisos) {
      contenido.replaceChildren(mensajePanel(textoErrorCarga("tus avisos", error instanceof SinConexion, reintentos, false), { alReintentar: () => { reintentos += 1; cargar(); } }));
      return;
    }
    if (!avisos) return;
    contenido.replaceChildren(
      h("section", { class: "panel" },
        avisos.length
          ? h("ul", { class: "mis-avisos-lista" }, avisos.map(fila))
          : h("p", { class: "texto-suave" }, "Aún no tienes avisos. Crea uno aquí o pídeselo a Claude: «avísame si ALFA va abajo de 70 % del budget»."),
        soloLectura ? null : editando === "nuevo" ? formulario(null)
          : h("button", { class: "boton", type: "button", onclick: () => { editando = "nuevo"; pintar(); } }, "Nuevo aviso")));
  }

  cargar();
  return vista;
}
