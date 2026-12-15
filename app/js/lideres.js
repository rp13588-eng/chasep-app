// Líderes (#/lideres, 14-dic-2026; maqueta aprobada). Inicio › Equipo › Líderes: una fila por subterritorio del último
// corte de budget, del más avanzado al más atrasado, con su portal del año. Al tocar una fila se abre su ficha con el
// mensaje ya escrito (se puede editar) y "Preparar mensaje", que abre la hoja de compartir: la app no envía nada.
// Con "Adjuntar el corte" van también las imágenes de la última tarjeta de budget. Los nombres de los líderes viven en
// el Worker (GET/PUT /lideres/nombres), nunca en el repo; aquí se escriben con "Editar líderes".
import { pedir, SinConexion } from "./api.js";
import { textoErrorCarga, clasificarArchivo } from "./logica.js";
import { h, icono, aviso } from "./ui.js";
import { mensajePanel, esqueleto } from "./lista.js";
import { precargar, copiarTexto } from "./reenviar.js";
import { dinero } from "./ventas-logica.js";
import { barra } from "./encabezado.js";
import { ESTADOS, textoBudget, textoPortal, textoMensaje, cuentas } from "./lideres-logica.js";

const REGRESAR = ["M15 6l-6 6 6 6"];

export function vistaLideres({ soloLectura = false } = {}) {
  let datos = null;
  let error = null;
  let reintentos = 0;
  let abierta = null; // sub de la ficha abierta
  let editando = false;
  const borradores = new Map(); // sub -> texto editado
  let adjuntar = false;
  let corteCard = null; // la última tarjeta de budget (con sus archivos), al pedir adjuntar

  const subtitulo = h("span", { class: "subtitulo" }, " ");
  const contenido = h("div", { class: "lideres-contenido" });
  const vista = h("section", { class: "vista lideres" },
    h("a", { class: "regresar", href: "#/inicio", "aria-label": "Regresar al inicio" }, icono(REGRESAR, 18), "Inicio"),
    h("header", { class: "encabezado" }, h("span", { class: "marca" }, "CHASEP REPORTES"), h("h1", { class: "titulo" }, "Líderes"), subtitulo),
    contenido);

  async function cargar() {
    contenido.replaceChildren(esqueleto(6));
    try {
      datos = await pedir("/lideres");
      error = null;
      reintentos = 0;
    } catch (err) {
      error = err;
    }
    pintar();
  }

  function pintar() {
    if (error || !datos) {
      subtitulo.textContent = " ";
      contenido.replaceChildren(mensajePanel(textoErrorCarga("los líderes", error instanceof SinConexion, reintentos, false),
        { alReintentar: () => { reintentos += 1; cargar(); } }));
      return;
    }
    if (!datos.filas.length) {
      subtitulo.textContent = " ";
      contenido.replaceChildren(mensajePanel("Aún no hay un corte de budget."));
      return;
    }
    const c = cuentas(datos.filas);
    subtitulo.textContent = `Corte ${datos.corte} · ${c.ritmo} en ritmo · ${c.cerca} cerca · ${c.atrasado} atrasados`;
    if (editando) return contenido.replaceChildren(formularioNombres());
    contenido.replaceChildren(
      h("p", { class: "nota" }, `Del más avanzado al más atrasado contra su budget. En ritmo: lleva al menos el ${Math.round(datos.esperado ?? 0)}% del mes que ya pasó.`),
      h("div", { class: "lista lideres-lista" }, datos.filas.map(fila)),
      soloLectura ? null : h("button", { class: "boton boton-secundario", type: "button", onclick: () => { editando = true; pintar(); } }, "Editar líderes"));
  }

  function fila(f) {
    const est = ESTADOS[f.estado];
    const abiertaAqui = abierta === f.sub;
    const cabeza = h("button", { class: "lider-cabeza", type: "button", "aria-expanded": String(abiertaAqui),
      onclick: () => { abierta = abiertaAqui ? null : f.sub; pintar(); } },
    h("span", { class: "lider-nombres" }, h("b", {}, f.nombre), f.lideres ? h("small", {}, f.lideres) : null),
    est ? h("span", { class: `chip-estado ${est.clase}` }, est.texto) : null,
    h("span", { class: "lider-cifras" },
      h("span", {}, "Budget ", h("b", { class: "num" }, textoBudget(f)), f.archivado !== null ? ` · archivado ${dinero(f.archivado)}` : ""),
      textoPortal(f) ? h("span", {}, textoPortal(f)) : null),
    barra(Math.min(100, Math.max(0, f.pct ?? 0)), `lider-barra ${est?.clase ?? ""}`.trim()));
    return h("div", { class: `lider${abiertaAqui ? " abierta" : ""}` }, cabeza, abiertaAqui ? ficha(f) : null);
  }

  function ficha(f) {
    const texto = h("textarea", { class: "lider-mensaje", rows: 9, "aria-label": `Mensaje para ${f.nombre}` });
    texto.value = borradores.get(f.sub) ?? textoMensaje(f, { corte: datos.corte });
    texto.addEventListener("input", () => borradores.set(f.sub, texto.value));
    const casilla = h("input", { class: "interruptor", type: "checkbox", role: "switch", checked: adjuntar, onchange: (e) => { adjuntar = e.target.checked; } });
    return h("div", { class: "lider-ficha" },
      f.falta > 0 ? h("p", { class: "nota" }, `Le faltan ${dinero(f.falta)} para la meta.`) : h("p", { class: "nota" }, "Ya llegó a su meta."),
      texto,
      h("label", { class: "fila-interruptor" }, h("span", {}, "Adjuntar las imágenes del último corte"), casilla),
      h("div", { class: "hoja-botones" },
        h("button", { class: "boton", type: "button", onclick: () => preparar(f, texto.value) }, "Preparar mensaje"),
        h("button", { class: "boton boton-secundario", type: "button", onclick: () => { borradores.delete(f.sub); pintar(); } }, "Volver a escribirlo")),
      h("p", { class: "ayuda-pie" }, "Abre la hoja de compartir; tú eliges a quién. El texto también queda copiado."));
  }

  async function imagenesDelCorte() {
    if (!corteCard) {
      const r = await pedir("/cards?vista=historial&tipo=budget&limite=1");
      const id = r?.cards?.[0]?.id;
      if (!id) return [];
      corteCard = await pedir(`/cards/${encodeURIComponent(id)}`);
    }
    const archivos = await precargar(corteCard);
    return archivos.filter((a) => clasificarArchivo({ nombre: a.name, mime: a.type }) === "imagen");
  }

  async function preparar(f, texto) {
    const copia = copiarTexto(texto); // dentro del toque
    let files = [];
    if (adjuntar) {
      try {
        files = await imagenesDelCorte();
      } catch {
        aviso("No se pudieron bajar las imágenes del corte: va solo el texto");
      }
    }
    const datosHoja = files.length ? { text: texto, files } : { text: texto };
    if (!navigator.share || (files.length && !navigator.canShare?.(datosHoja))) {
      aviso((await copia) ? `Mensaje para ${f.nombre} copiado` : "No se pudo copiar el mensaje");
      return;
    }
    try {
      await navigator.share(datosHoja);
    } catch (e) {
      if (e?.name !== "AbortError") aviso((await copia) ? "No se abrió la hoja de compartir: el mensaje quedó copiado" : "No se abrió la hoja de compartir");
    }
  }

  function formularioNombres() {
    const campos = datos.filas.map((f) => {
      const input = h("input", { type: "text", maxlength: 120, value: f.lideres, placeholder: "Nombre · Nombre", "aria-label": `Líderes de ${f.nombre}` });
      return { f, input, nodo: h("label", { class: "campo" }, f.nombre, input) };
    });
    const guardar = h("button", { class: "boton", type: "button", onclick: async () => {
      guardar.disabled = true;
      const nombres = Object.fromEntries(campos.map(({ f, input }) => [f.sub, input.value]));
      try {
        await pedir("/lideres/nombres", { metodo: "PUT", cuerpo: { nombres } });
        editando = false;
        borradores.clear();
        aviso("Líderes guardados");
        await cargar();
      } catch (err) {
        guardar.disabled = false;
        aviso(err instanceof SinConexion ? "Sin conexión: no se guardó" : "No se pudo guardar");
      }
    } }, "Guardar");
    return h("div", { class: "lideres-editar" },
      h("p", { class: "nota" }, "Quién lleva cada subterritorio. Se guarda en tu servidor, no en el código. Varios: sepáralos con ·"),
      campos.map((c) => c.nodo),
      h("div", { class: "hoja-botones" }, guardar,
        h("button", { class: "boton boton-secundario", type: "button", onclick: () => { editando = false; pintar(); } }, "Cancelar")));
  }

  cargar();
  return vista;
}
