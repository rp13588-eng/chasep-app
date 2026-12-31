// Mis avisos (#/mis-avisos, 15-dic-2026; docs/superpowers/specs/2026-12-15-avisos-inteligentes-design.md): lo que pide
// Alejandro. Arriba escribe de qué quiere aviso y Claude dice cómo lo entendió: una regla con cifra exacta ("ALFA abajo de
// 70 % del budget") o un aviso libre ("si ALFA baja de lugar"); él lo confirma. Abajo, la lista con interruptor, Cambiar,
// Quitar y, en un libre que ya avisó, "No era esto". El Worker revisa y manda el push. Aquí no se envía nada.
// La caja se arma una vez y la lista se recarga aparte, para no borrar lo que está escribiendo.
import { pedir, SinConexion } from "./api.js";
import { textoErrorCarga } from "./logica.js";
import { h, icono, aviso } from "./ui.js";
import { mensajePanel, esqueleto } from "./lista.js";
import { LIMITE_PREGUNTA_MS } from "./pregunta-logica.js";
import { seccionSeguimientos } from "./seguimientos.js";
import {
  CONCEPTOS, MAX_TEXTO, textoRegla, textoActual, textoAviso, estadoLibre, ultimoLibre, textoListo, notaVigilancia, validarCifra,
  textoErrorEntender, textoErrorGuardar,
} from "./mis-avisos-logica.js";

const REGRESAR = ["M15 6l-6 6 6 6"];
const POR = { red: "Red", subterritorio: "Subterritorio", compania: "Compañía" };

export function vistaMisAvisos({ soloLectura = false } = {}) {
  let avisos = null;
  let vigilancia = null;
  let error = null;
  let reintentos = 0;
  let cargas = 0; // solo la última carga pinta
  let ocupado = false;

  const contenido = h("div", { class: "mis-avisos-contenido" });
  const caja = soloLectura ? null : cajaAviso();
  // Seguir correos (30-dic-2026): su propia sección, arriba de la caja de avisos (seguimientos.js).
  const seguir = seccionSeguimientos({ soloLectura });
  const vista = h("section", { class: "vista mis-avisos" },
    h("a", { class: "regresar", href: "#/ajustes", "aria-label": "Regresar a Ajustes" }, icono(REGRESAR, 18), "Ajustes"),
    h("header", { class: "encabezado" }, h("span", { class: "marca" }, "CHASEP REPORTES"), h("h1", { class: "titulo" }, "Mis avisos"),
      h("span", { class: "subtitulo" }, "Te aviso cuando se cumpla, sin repetirte lo mismo.")),
    seguir.panel,
    caja?.panel,
    contenido);

  async function cargar() {
    const n = ++cargas;
    if (!avisos) contenido.replaceChildren(esqueleto(3));
    try {
      const d = await pedir("/mis-avisos");
      if (n !== cargas) return;
      avisos = d.avisos;
      vigilancia = d.vigilancia;
      error = null;
      reintentos = 0;
    } catch (err) {
      if (n !== cargas) return;
      error = err;
    }
    pintar();
  }

  /** true si se guardó. Mientras guarda, otro toque no hace nada; la lista se recarga aparte. */
  async function guardar(metodo, ruta, cuerpo, ok) {
    if (ocupado) return false;
    ocupado = true;
    try {
      await pedir(ruta, { metodo, cuerpo });
      aviso(ok);
      if (vista.isConnected) cargar();
      return true;
    } catch (err) {
      aviso(textoErrorGuardar(err, err instanceof SinConexion));
      return false;
    } finally {
      ocupado = false;
    }
  }

  /** "¿De qué te aviso?": el texto, lo que entendió Claude y, plegado, el formulario con cifra exacta. */
  function cajaAviso() {
    let turno = 0; // sube al editar, cancelar o cambiar de aviso: una respuesta de un turno viejo no se pinta
    let editando = null; // el aviso de la lista que se cambia, o null si es nuevo

    const campo = h("textarea", { id: "mis-avisos-texto", class: "mis-avisos-campo", rows: 3, maxlength: MAX_TEXTO, enterkeyhint: "go",
      placeholder: "Por ejemplo: avísame si CHASEP baja de lugar en HyCite México" });
    const boton = h("button", { type: "submit", class: "boton" }, "Entender");
    const cambiando = h("div", { class: "mis-avisos-cambiando", hidden: true });
    const propuesta = h("div", { class: "mis-avisos-propuesta", "aria-live": "polite" });
    const exacto = h("details", { class: "mis-avisos-exacto", ontoggle: () => exactoCuerpo.replaceChildren(...(exacto.open ? [formulario()] : [])) },
      h("summary", {}, "Con cifra exacta"));
    const exactoCuerpo = h("div", {});
    exacto.append(exactoCuerpo);

    const panel = h("section", { class: "panel mis-avisos-caja", "aria-label": "Pedir un aviso" },
      cambiando,
      h("form", { class: "mis-avisos-pedir", onsubmit: (ev) => { ev.preventDefault(); entender(); } },
        h("label", { class: "mis-avisos-pregunta", for: "mis-avisos-texto" }, "¿De qué te aviso?"), campo, boton),
      propuesta,
      exacto);

    campo.addEventListener("input", olvidar);
    campo.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
        ev.preventDefault();
        entender();
      }
    });

    /** Lo entendido ya no vale (cambió el texto o el aviso): se quita, y lo que venga en camino no se pinta. */
    function olvidar() {
      turno++;
      boton.disabled = false;
      propuesta.replaceChildren();
    }

    /** Deja la caja para un aviso nuevo (`a` = null) o para cambiar `a`, con su texto ya escrito. */
    function abrir(a) {
      olvidar();
      editando = a;
      campo.value = !a ? "" : a.clase === "libre" ? a.texto : textoRegla(a);
      exacto.open = false;
      cambiando.hidden = !a;
      cambiando.replaceChildren(...(a ? [
        h("p", {}, "Cambiando: ", h("b", {}, textoAviso(a))),
        h("button", { class: "boton boton-claro boton-chico", type: "button", onclick: () => { if (!ocupado) abrir(null); } }, "Cancelar"),
      ] : []));
    }

    async function entender() {
      if (boton.disabled || ocupado) return;
      const texto = textoListo(campo.value);
      if (!texto) {
        propuesta.replaceChildren(h("p", { class: "pregunta-nota" }, "Escribe un poco más: ¿de qué te aviso?"));
        campo.focus();
        return;
      }
      olvidar();
      const t = turno;
      boton.disabled = true;
      propuesta.replaceChildren(h("p", { class: "pregunta-nota" }, h("span", { class: "pregunta-pensando", "aria-hidden": "true" }), "Claude lo está leyendo…"));
      try {
        const { propuesta: p } = await pedir("/mis-avisos/entender", { metodo: "POST", cuerpo: { texto }, limiteMs: LIMITE_PREGUNTA_MS });
        if (t !== turno) return;
        propuesta.replaceChildren(...entendido(p));
      } catch (err) {
        if (t !== turno) return;
        propuesta.replaceChildren(h("p", { class: "pregunta-nota error" }, textoErrorEntender(err)));
      }
      boton.disabled = false;
    }

    function entendido(p) {
      if (p.clase === "no") return [h("p", { class: "mis-avisos-entendido" }, p.razon)];
      const crear = h("button", { class: "boton", type: "button", onclick: () => confirmar(p, [crear, cambiar]) }, editando ? "Guardar" : "Crear aviso");
      const cambiar = h("button", { class: "boton boton-claro", type: "button", onclick: () => campo.focus() }, "Cambiar");
      return [h("p", { class: "mis-avisos-entendido" }, "Lo entendí así: ", h("b", {}, textoAviso(p))), h("div", { class: "hoja-botones" }, crear, cambiar)];
    }

    /** Crea el aviso o reemplaza el que se cambia. Mientras guarda, la caja no se edita; si se guardó, queda limpia. */
    async function confirmar(cuerpo, botones) {
      if (ocupado) return;
      const controles = [campo, boton, ...botones];
      for (const c of controles) c.disabled = true;
      const listo = editando
        ? await guardar("PATCH", `/mis-avisos/${editando.id}`, cuerpo, "Aviso cambiado")
        : await guardar("POST", "/mis-avisos", cuerpo, "Aviso creado");
      for (const c of controles) c.disabled = false;
      if (listo) abrir(null);
    }

    /** Una regla a mano, sin Claude: nueva, o la que reemplaza al aviso que se cambia. */
    function formulario() {
      const a = editando?.clase === "regla" ? editando : null;
      const concepto = h("select", { "aria-label": "Concepto" }, CONCEPTOS.map((c) => h("option", { value: c.id, selected: a?.concepto === c.id }, c.nombre)));
      const equipo = h("select", { "aria-label": "Equipo" });
      const condicion = h("select", { "aria-label": "Condición" },
        h("option", { value: "abajo", selected: a?.condicion !== "arriba" }, "Abajo de"),
        h("option", { value: "arriba", selected: a?.condicion === "arriba" }, "Arriba de"));
      const cifra = h("input", { class: "entrada", inputmode: "decimal", placeholder: "70", value: a ? String(a.cifra) : "", "aria-label": "Cifra en %" });

      async function llenarEquipos() {
        const pedido = concepto.value;
        equipo.replaceChildren(h("option", { value: "" }, "Cargando…"));
        let equipos = [];
        try {
          equipos = (await pedir(`/mis-avisos/equipos?concepto=${pedido}`)).equipos;
        } catch { /* sin equipos: lo dice la opción */ }
        if (pedido !== concepto.value) return;
        equipo.replaceChildren(...(equipos.length ? [] : [h("option", { value: "" }, "Sin equipos en los datos")]),
          ...Object.keys(POR).flatMap((por) => {
            const suyos = equipos.filter((e) => e.por === por);
            return suyos.length ? [h("optgroup", { label: POR[por] }, suyos.map((e) => h("option", { value: `${e.por}|${e.equipo}`, selected: a?.por === e.por && a?.equipo === e.equipo }, e.equipo)))] : [];
          }));
      }
      concepto.addEventListener("change", llenarEquipos);
      llenarEquipos();

      const enviar = h("button", { class: "boton", type: "button", onclick: () => {
        const n = validarCifra(cifra.value);
        if (n === null) return aviso("Escribe la cifra en % (por ejemplo 70).");
        const [por, ...resto] = equipo.value.split("|");
        if (!resto.length) return aviso("Elige un equipo.");
        confirmar({ clase: "regla", concepto: concepto.value, por, equipo: resto.join("|"), condicion: condicion.value, cifra: n }, [enviar]);
      } }, editando ? "Guardar" : "Crear aviso");

      return h("div", { class: "mis-avisos-form" },
        h("label", { class: "campo" }, "Concepto", concepto),
        h("label", { class: "campo" }, "Equipo", equipo),
        h("div", { class: "mis-avisos-regla" },
          h("label", { class: "campo" }, "Cuando vaya", condicion),
          h("label", { class: "campo" }, "%", cifra)),
        enviar);
    }

    return {
      panel,
      cambiar(a) {
        if (ocupado) return;
        abrir(a);
        panel.scrollIntoView({ block: "start" });
        campo.focus({ preventScroll: true });
      },
      alQuitar(id) { if (editando?.id === id) abrir(null); },
    };
  }

  async function quitar(a) {
    if (!globalThis.confirm(`¿Quitar el aviso «${textoAviso(a)}»?`)) return;
    if (await guardar("DELETE", `/mis-avisos/${a.id}`, undefined, "Aviso quitado")) caja.alQuitar(a.id);
  }

  function fila(a) {
    const interruptor = h("input", { class: "interruptor", type: "checkbox", role: "switch", checked: a.activo, disabled: soloLectura, "aria-label": `Activo: ${textoAviso(a)}`,
      // Si no se guardó, el interruptor regresa a como estaba.
      onchange: async () => {
        const activo = interruptor.checked;
        if (!(await guardar("PATCH", `/mis-avisos/${a.id}`, { activo }, activo ? "Aviso activo" : "Aviso en pausa"))) interruptor.checked = !activo;
      } });
    const lineas = a.clase === "libre" ? [estadoLibre(a), ultimoLibre(a)] : [textoActual(a)];
    const chico = (texto, alTocar) => h("button", { class: "boton boton-claro boton-chico", type: "button", onclick: alTocar }, texto);
    return h("li", { class: `mis-avisos-fila${a.activo ? "" : " pausado"}` },
      h("div", { class: "mis-avisos-textos" }, h("b", {}, textoAviso(a)), lineas.filter(Boolean).map((l) => h("small", {}, l))),
      interruptor,
      soloLectura ? null : h("div", { class: "mis-avisos-botones" },
        a.opinable ? chico("No era esto", () => guardar("PATCH", `/mis-avisos/${a.id}`, { opinion: "no" }, "Anotado: no te vuelvo a avisar por esto")) : null,
        chico("Cambiar", () => caja.cambiar(a)),
        chico("Quitar", () => quitar(a))));
  }

  function pintar() {
    if (error && !avisos) {
      contenido.replaceChildren(mensajePanel(textoErrorCarga("tus avisos", error instanceof SinConexion, reintentos, false), { alReintentar: () => { reintentos += 1; cargar(); } }));
      return;
    }
    if (!avisos) return;
    const nota = notaVigilancia(vigilancia);
    contenido.replaceChildren(
      ...(nota ? [h("p", { class: "pendientes-nota" }, nota)] : []),
      h("section", { class: "panel", "aria-label": "Tus avisos" },
        avisos.length
          ? h("ul", { class: "mis-avisos-lista" }, avisos.map(fila))
          : h("p", { class: "texto-suave" }, soloLectura ? "Aún no tienes avisos." : "Aún no tienes avisos. Escribe arriba de qué te aviso, por ejemplo: «avísame si ALFA baja de lugar».")));
  }

  cargar();
  seguir.cargar();
  requestAnimationFrame(() => seguir.enfocar());
  return vista;
}
