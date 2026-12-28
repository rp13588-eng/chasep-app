// Detalle de una tarjeta: encabezado, visor de archivos, pie editable, texto aparte, link y Reenviar por destino.
// En ≥1024 px vive en el panel derecho (#detalle), junto a la bandeja; en el iPhone es una vista completa.
// Cada cambio guardado se avisa con `chasep:tarjeta`, y la bandeja se actualiza.
import { pedir, pedirPortal, SinConexion, ErrorApi } from "./api.js";
import { conLlaveBonos } from "./bonos-pin.js";
import { pideLlave } from "./bonos-pin-logica.js";
import { obtener } from "./sesion.js";
import {
  SIN_DESTINO, TEXTO_FALTA_MARCA, TEXTO_PORTAL, accionReenviar, enlaceDeApp, enlaceSeguro, esPortal, linkDeAviso, textoBotonLink, mismoPie, nombreTipo, partirKpi, precargaTras, seccionPortal,
  cambioTrasReenvio, etiquetaDocumentos, partesReenvio, pieConLinkVanessa, progresoDetalle, resumenArchivos, textoConfirmacion, textoDestinos, textoFechaHora, textosMarca, visorArchivos,
  esPrivado, NOTA_PRIVADO,
} from "./logica.js";
import { h, icono, aviso, cifras } from "./ui.js";
import { etiquetaCambio, esqueleto } from "./lista.js";
import { listaActual } from "./rutas.js";
import { seccionAcciones } from "./plaud.js";
import { avisoDeshacer } from "./pendientes.js";
import { estadoVigia } from "./vigia-logica.js";
import { hojaBudget, esBudget } from "./budget-hoja.js";
import { panelTablero } from "./budget-tablero.js";
import {
  precargar, reenviar, respaldo, marcar, copiarPie, copiarTexto, copiarTextoDiferido, envioEnCurso, guardarMarcaPendiente, marcaPendiente,
  guardarImagenes, marcarReenviado, marcarAMano, marcarTodoAMano, partesEnviadas,
} from "./reenviar.js";

const ESPERA_PIE_MS = 1000;
const MAX_TEXTO = 20000; // caracteres de un .txt que se muestran en el visor
const SOLO_LECTURA = "Sin conexión: solo lectura";
const TRAZOS = {
  regresar: ["M15 6l-6 6 6 6"],
  reenviar: ["M12 3v12", "M7 8l5-5 5 5", "M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"],
  copiar: ["M11 9h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z", "M5 15V5a2 2 0 0 1 2-2h10"],
  abrir: ["M14 4h6v6", "M20 4l-9 9", "M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"],
  documento: ["M7 3h7l5 5v13H7z", "M14 3v5h5"],
  check: ["M5 12.5l4.5 4.5L19 7.5"],
  imagen: ["M5 5h14a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z", "M4 16l4.5-4.5 4 4 2.5-2.5L20 18", "M15.5 9.5h.01"],
  guardar: ["M12 4v11", "M7 10l5 5 5-5", "M5 20h14"],
  candado: ["M6 11h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1z", "M8 11V8a4 4 0 0 1 8 0v3"],
};

/**
 * Guardado del pie: manda `enviar(texto)` 1 s después de la última tecla y solo si cambió respecto a lo
 * guardado (en NFC), una petición a la vez; lo escrito mientras viaja se manda al terminar.
 * `ahora()` lo manda sin esperar (al salir de la vista o al pasar a segundo plano).
 * `enviar` resuelve con el pie que guardó el servidor.
 * `alEstado(estado, error)`: "pendiente" | "limpio" | "guardando" | "guardado" | "error".
 */
export function guardadoPie({ guardado, enviar, alEstado = () => {}, esperaMs = ESPERA_PIE_MS }) {
  let base = guardado ?? ""; // lo último que tiene el servidor
  let texto = base; // lo que hay en el cuadro
  let temporizador = null;
  let enVuelo = null;
  const cambio = () => !mismoPie(texto, base);
  const soltar = () => {
    clearTimeout(temporizador);
    temporizador = null;
  };

  function escribir(nuevo) {
    texto = nuevo;
    soltar();
    if (cambio()) {
      temporizador = setTimeout(ahora, esperaMs);
      alEstado("pendiente");
    } else if (!enVuelo) alEstado("limpio");
  }

  function ahora() {
    soltar();
    if (enVuelo) return enVuelo; // al terminar se revisa si quedó algo por mandar
    if (!cambio()) return Promise.resolve();
    const mandado = texto;
    alEstado("guardando");
    enVuelo = enviar(mandado).then(
      (pie) => {
        enVuelo = null;
        base = typeof pie === "string" ? pie : mandado;
        // Si el servidor guardó otro texto, mandar lo mismo otra vez sería un bucle: solo cuenta lo escrito después.
        if (mismoPie(texto, mandado)) texto = base;
        if (!cambio()) alEstado("guardado");
        else if (!temporizador) ahora();
      },
      (err) => {
        enVuelo = null;
        alEstado("error", err);
      },
    );
    return enVuelo;
  }

  /** El pie del servidor reemplaza al del cuadro solo si no hay nada sin guardar: devuelve el texto o null. */
  function servidor(pie) {
    if (enVuelo || cambio()) return null;
    base = pie ?? "";
    texto = base;
    return base;
  }

  return { escribir, ahora, servidor, soltar, pendiente: () => Boolean(enVuelo) || cambio() };
}

/**
 * De dónde sale la tarjeta que se ve: `cargar()` la pide (GET) y `cambio(d)` aplica la que devolvió un PATCH
 * (`chasep:tarjeta`). `alLlegar(d, primera)` la pinta; `alFallar(err)` solo si todavía no hay tarjeta.
 * La respuesta de un GET solo se aplica si nada salió ni se aplicó después: un GET en camino al llegar un
 * PATCH trae la tarjeta de antes (el pie viejo, la marca sin poner) y se descarta.
 */
export function fuenteTarjeta({ pedirTarjeta, alLlegar, alFallar }) {
  let turno = 0;
  let hay = false;
  let viva = true;

  async function cargar() {
    const t = ++turno;
    let d;
    try {
      d = await pedirTarjeta();
    } catch (err) {
      // Si ya se ve la tarjeta, un fallo al actualizarla no la quita.
      if (viva && t === turno && !hay) alFallar(err);
      return;
    }
    if (!viva || t !== turno) return;
    const primera = !hay;
    hay = true;
    alLlegar(d, primera);
  }

  function cambio(d) {
    if (!viva || !hay) return;
    turno++; // descarta el GET que ya iba en camino
    alLlegar(d, false);
  }

  return { cargar, cambio, soltar: () => { viva = false; } };
}

/**
 * Reenviar a un destino: `iniciar()` llama a `reenviar` o `respaldo` en el acto (dentro del toque) y devuelve
 * su promesa, o null si no hubo envío. Mientras corre (la hoja abierta y la marca en camino), el destino queda
 * en `ocupados` y su fila desactivada: con la red lenta la fila seguiría diciendo "Reenviar a …" e invitaría a
 * mandarlo dos veces. `alCambiar()` repinta al ocuparse y al liberarse.
 */
export function envioOcupado(ocupados, destino, iniciar, alCambiar) {
  if (ocupados.has(destino)) return null;
  const envio = iniciar();
  if (!envio) return null;
  ocupados.add(destino);
  alCambiar();
  const liberar = () => {
    ocupados.delete(destino);
    alCambiar();
  };
  return Promise.resolve(envio).then(liberar, liberar);
}

const abrir = (url) => window.open(url, "_blank", "noopener");
/** replaceChildren con listas y huecos (null), como los hijos de `h()`: el DOM pondría "null" o "[object …]". */
const poner = (el, ...hijos) => el.replaceChildren(...hijos.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false));
const emitir = (detalle) => globalThis.dispatchEvent(new CustomEvent("chasep:tarjeta", { detail: detalle }));
const claveArchivos = (c) => (c.lista_archivos ?? []).map((a) => a.url).join("\n");
const extension = (nombre) => (nombre.includes(".") ? nombre.slice(nombre.lastIndexOf(".") + 1).toUpperCase() : "");

/** ctx: { id, soloLectura } — sin conexión no hay sesión: todo lo que modifica queda desactivado. */
export function vistaDetalle({ id, soloLectura = false }) {
  const ruta = `/cards/${encodeURIComponent(id)}`;
  let card = null; // DetalleCard
  let tipos = null;
  let pie = null; // guardadoPie (sin él en solo lectura)
  let precarga = null; // { archivos, fallo }; null mientras baja
  let clavePrecarga = null;
  let precargando = false;
  let confirmando = null; // destino con "¿Quitar la marca?" abierto
  let confirmandoTodo = false; // "¿Marcar los N destinos que faltan…?" abierto
  let marcandoTodo = false; // "Marcar todo como enviado" en curso
  const marcando = new Set(); // destinos con un PATCH en curso
  const excluir = new Set(); // los .html con "Incluir al reenviar" apagado (al abrir la tarjeta van todos)
  let vivo = true;
  let vanessa = null; // "Nuevo link para Vanessa": null | "preguntar" | "generando"

  const cabecera = h("header", { class: "detalle-cabecera" });
  const zonaExplicacion = h("section", { class: "panel detalle-seccion detalle-explicacion", "aria-label": "Qué cambió" });
  let opinando = false; // PATCH de "No es correcto" en curso
  const visor = h("section", { class: "panel detalle-seccion", "aria-label": "Archivos" });
  const zonaAcciones = h("div", { class: "detalle-acciones" }); // Acciones Plaud: "Lo que te pidieron"
  const zonaVigia = h("section", { class: "panel detalle-seccion detalle-vigia", "aria-label": "Pregunta del vigía" });
  let contestando = false; // POST de Sí / No / Deshacer en curso
  // Budget (26-dic-2026): la hoja estilo Wallet arriba; sus imágenes van ahí y no en la tira de Archivos.
  let tablero = null; // Dashboard del Budget (26-dic-2026), solo en tarjetas budget
  const hoja = hojaBudget({ abrir, alExplicacion: () => zonaExplicacion.scrollIntoView({ behavior: "smooth", block: "start" }) });
  const areaPie = h("textarea", { class: "pie-area", rows: 6, maxlength: 4000, "aria-label": "Pie", readonly: soloLectura });
  const estadoPie = h("span", { class: "pie-estado", role: "status" });
  const zonaVanessa = h("div", { class: "pie-vanessa" });
  const extra = h("div", { class: "detalle-extra" });
  const destinos = h("section", { class: "panel detalle-seccion", "aria-label": "Destinos" });
  const zonaHecho = h("div", { class: "detalle-hecho" }); // avisos: "Marcar como hecho" (28-dic-2026)
  let guardandoHecho = false;
  const contenido = h("div", { class: "detalle-contenido" }, esqueleto());
  const vista = h("section", { class: "vista detalle" },
    h("a", { class: "regresar", href: listaActual().hash, "aria-label": `Regresar a ${listaActual().etiqueta}` },
      icono(TRAZOS.regresar, 18), listaActual().etiqueta),
    contenido);

  const fuente = fuenteTarjeta({
    pedirTarjeta: async () => {
      const [d, config] = await Promise.all([pedir(ruta), tipos ? null : pedir("/config").catch(() => null)]);
      if (config?.tipos) tipos = config.tipos;
      return d;
    },
    alLlegar: (d, primera) => (primera ? construir(d) : aplicar(d)),
    // Tarjeta de Mis bonos sin la contraseña: el teclado, y al abrir se vuelve a pedir.
    alFallar: (err) => (pideLlave(err) ? conLlaveBonos(contenido, cargar) : contenido.replaceChildren(mensajeError(err))),
  });
  const cargar = () => fuente.cargar();

  function construir(d) {
    card = d;
    areaPie.value = d.pie;
    if (!soloLectura) {
      pie = guardadoPie({ guardado: d.pie, enviar: enviarPie, alEstado: alEstadoPie });
      areaPie.addEventListener("input", () => pie.escribir(areaPie.value));
    }
    // La del portal no se reenvía: sin pie, y el botón para entrar va antes que lo demás.
    if (esPortal(d)) contenido.replaceChildren(cabecera, extra, destinos, visor);
    // La privada (Mis bonos y fondo NL) no se reenvía: una nota arriba y sin pie para copiar.
    else if (esPrivado(d)) contenido.replaceChildren(cabecera, notaPrivado(), zonaExplicacion, visor, extra);
    else if (esBudget(d)) {
      // El dashboard con filtros va hasta arriba, antes de las imágenes del corte (se arma una vez por vista).
      tablero ??= panelTablero();
      contenido.replaceChildren(cabecera, tablero.el, hoja.el, destinos, zonaExplicacion, visor, seccionPie(), extra);
    }
    else contenido.replaceChildren(cabecera, zonaHecho, zonaVigia, zonaAcciones, zonaExplicacion, visor, seccionPie(), extra, destinos);
    pintar();
    iniciarPrecarga();
    // Al abrir una tarjeta nueva se marca como vista; si falla, sigue como nueva.
    if (d.nuevo && !soloLectura) pedir(ruta, { metodo: "PATCH", cuerpo: { visto: true } }).then(emitir, () => {});
  }

  function notaPrivado() {
    return h("p", { class: "nota-privado", role: "note" }, icono(TRAZOS.candado, 16), NOTA_PRIVADO);
  }

  /** Lo nuevo del servidor (una marca, el pie guardado, otra vista): sin pisar lo que se está escribiendo. */
  function aplicar(d) {
    card = d;
    const texto = pie ? pie.servidor(d.pie) : d.pie;
    if (texto !== null && areaPie.value !== texto) areaPie.value = texto;
    if (confirmando && !d.destinos.some((x) => x.destino === confirmando && x.marcado_en)) confirmando = null;
    pintar();
    iniciarPrecarga();
  }

  function pintar() {
    pintarCabecera();
    if (esBudget(card) && !esPrivado(card)) hoja.actualizar(card);
    pintarVigia();
    pintarAcciones();
    pintarExplicacion();
    pintarVanessa();
    pintarVisor();
    pintarExtra();
    pintarDestinos();
    pintarHecho();
  }

  /** Avisos (no los privados ni la del portal): "Marcar como hecho" la saca de la bandeja; ya hecha, "Deshacer". */
  function pintarHecho() {
    const aplica = card.estado === "aviso" && !esPrivado(card) && !esPortal(card) && !soloLectura;
    repintar(zonaHecho, JSON.stringify([aplica, card.hecho_en ?? null, guardandoHecho]), () => {
      zonaHecho.hidden = !aplica;
      if (!aplica) return zonaHecho.replaceChildren();
      zonaHecho.replaceChildren(card.hecho_en
        ? h("div", { class: "hecho-listo" },
            h("span", { class: "hecho-texto" }, icono(TRAZOS.check, 18), `Hecho · ${textoFechaHora(card.hecho_en)}`),
            h("button", { class: "boton-chico", type: "button", disabled: guardandoHecho, onclick: () => marcarAvisoHecho(false) }, "Deshacer"))
        : h("button", { class: "boton boton-hecho", type: "button", disabled: guardandoHecho, onclick: () => marcarAvisoHecho(true) },
            icono(TRAZOS.check, 18), h("span", {}, guardandoHecho ? "Guardando…" : "Marcar como hecho")));
    });
  }

  async function marcarAvisoHecho(hecho) {
    if (guardandoHecho) return;
    guardandoHecho = true;
    pintarHecho();
    try {
      const d = await pedir(ruta, { metodo: "PATCH", cuerpo: { hecho } });
      emitir(d);
      if (hecho) {
        // Sale de la bandeja: de regreso a la lista, con Deshacer.
        const id = card.id;
        avisoDeshacer("Hecho · salió de la bandeja", () =>
          pedir(`/cards/${encodeURIComponent(id)}`, { metodo: "PATCH", cuerpo: { hecho: false } }).then(emitir, () => aviso("No se pudo deshacer")));
        if (vivo) location.hash = listaActual().hash;
      }
    } catch (err) {
      aviso(err instanceof SinConexion ? SOLO_LECTURA : "No se pudo guardar. Intenta de nuevo.");
    } finally {
      guardandoHecho = false;
      if (vivo) pintarHecho();
    }
  }

  /**
   * Vuelve a pintar `el` solo si `clave` cambió. Al volver a la app se recarga la tarjeta: sin cambios,
   * los botones no se reemplazan (no se pierde el foco ni un toque a medias) y las imágenes no se recargan.
   */
  const claves = new Map();
  function pintarAcciones() {
    repintar(zonaAcciones, JSON.stringify([card.acciones ?? null, (card.lista_archivos ?? []).map((a) => a.url)]), () => {
      const seccion = seccionAcciones(card, emitir);
      zonaAcciones.hidden = !seccion;
      zonaAcciones.replaceChildren(...(seccion ? [seccion] : []));
    });
  }
  function repintar(el, clave, pintarlo) {
    if (claves.get(el) === clave) return;
    claves.set(el, clave);
    pintarlo();
  }

  function pintarCabecera() {
    const kpi = partirKpi(card.kpi);
    const textos = [nombreTipo(card.tipo, tipos), card.titulo, textoFechaHora(card.fecha), textoDestinos(card, "Va para")];
    const cambio = cambioTrasReenvio(card);
    const confirmacion = textoConfirmacion(card);
    repintar(cabecera, JSON.stringify([textos, kpi, cambio, confirmacion]), () => poner(cabecera,
      h("span", { class: "tipo" }, textos[0]),
      h("h1", { class: "titulo detalle-titulo" }, textos[1]),
      cambio ? [etiquetaCambio(), h("p", { class: "detalle-sub detalle-cambio" },
        "Llegaron archivos nuevos después de que la reenviaste. Vuelve a reenviarla.")] : null,
      h("p", { class: "detalle-sub" }, textos[2]),
      textos[3] ? h("p", { class: "detalle-sub" }, textos[3]) : null,
      kpi ? h("p", { class: "detalle-kpi" },
        h("span", { class: "kpi-principal" }, cifras(kpi.principal)),
        kpi.resto ? h("span", { class: "kpi-resto" }, cifras(kpi.resto)) : null) : null,
      confirmacion ? h("p", { class: "detalle-sub detalle-confirmacion" }, confirmacion) : null));
  }

  // --- Qué cambió (Reportes con explicación): 2 o 3 líneas de Claude, solo para Alejandro ---

  function pintarExplicacion() {
    const e = card.explicacion;
    repintar(zonaExplicacion, JSON.stringify([e, opinando]), () => {
      zonaExplicacion.hidden = !e;
      if (!e) return poner(zonaExplicacion);
      if (e.opinion === "no") {
        return poner(zonaExplicacion,
          h("p", { class: "detalle-sub" }, "Marcaste la explicación de Claude como no correcta."),
          soloLectura ? null : h("button", { class: "boton-chico", type: "button", disabled: opinando, onclick: () => opinar(null) }, "Volver a mostrarla"));
      }
      poner(zonaExplicacion,
        h("div", { class: "detalle-seccion-arriba" },
          h("h2", { class: "detalle-seccion-titulo" }, "Qué cambió"),
          h("span", { class: "detalle-seccion-nota" }, "Claude, con las cifras del reporte")),
        h("ul", { class: "explicacion-lineas" }, e.lineas.map((l) => h("li", {}, cifras(l)))),
        soloLectura ? null : h("button", { class: "boton-chico", type: "button", disabled: opinando, onclick: () => opinar("no") }, "No es correcto"));
    });
  }

  // --- Vigía de WhatsApp: "¿Agendo esto?" ---

  function pintarVigia() {
    const e = estadoVigia(card.vigia);
    repintar(zonaVigia, JSON.stringify([e, contestando]), () => {
      zonaVigia.hidden = !e;
      if (!e) return poner(zonaVigia);
      const boton = (texto, respuesta, clase = "boton-chico") =>
        h("button", { class: clase, type: "button", disabled: contestando, onclick: () => contestar(respuesta) }, texto);
      poner(zonaVigia,
        h("div", { class: "detalle-seccion-arriba" }, h("h2", { class: "detalle-seccion-titulo" }, e.titulo)),
        h("p", { class: "detalle-sub" }, e.texto),
        soloLectura || e.botones === "ninguno" ? null : h("div", { class: "accion-botones" },
          e.botones === "si-no" ? [boton("Sí", "si", "boton"), boton("No", "no")] : boton("Deshacer", null)));
    });
  }

  async function contestar(respuesta) {
    contestando = true;
    pintarVigia();
    try {
      const r = await pedir(`/vigia/respuesta/${encodeURIComponent(card.id)}`, { metodo: "POST", cuerpo: { respuesta } });
      card = { ...card, nuevo: false, vigia: { respuesta: r.respuesta, aplicado: false } };
      emitir(card);
    } catch (err) {
      aviso(err instanceof SinConexion ? SOLO_LECTURA
        : err instanceof ErrorApi && err.estado === 409 ? "El vigía ya la aplicó: ya no se puede cambiar." : "No se pudo guardar. Intenta de nuevo.");
      fuente.cargar();
    } finally {
      contestando = false;
      pintarVigia();
    }
  }

  async function opinar(opinion) {
    opinando = true;
    pintarExplicacion();
    try {
      const d = await pedir(`${ruta}/explicacion`, { metodo: "PATCH", cuerpo: { opinion } });
      emitir(d);
    } catch (err) {
      aviso(err instanceof SinConexion ? SOLO_LECTURA : "No se pudo guardar. Intenta de nuevo.");
    } finally {
      opinando = false;
      pintarExplicacion();
    }
  }

  // --- Visor ---

  function pintarVisor() {
    repintar(visor, `${claveArchivos(card)}|${card.miniatura ?? ""}`, () => pintarArchivos());
  }

  function pintarArchivos() {
    const { imagenes, filas } = visorArchivos(card);
    visor.hidden = !imagenes.length && !filas.length;
    poner(visor,
      h("div", { class: "detalle-seccion-arriba" },
        h("h2", { class: "detalle-seccion-titulo" }, "Archivos"),
        h("span", { class: "detalle-seccion-nota" }, resumenArchivos(card.archivos?.por_tipo))),
      imagenes.length && !esBudget(card) ? h("div", { class: "tira-imagenes" }, imagenes.map((a) =>
        h("button", { class: "boton-imagen", type: "button", "aria-label": `Abrir ${a.nombre}`, onclick: () => abrir(a.url) },
          h("img", { src: a.url, alt: "", loading: "lazy" })))) : null,
      // Respaldo para WhatsApp: con las imágenes en Fotos se mandan desde su galería.
      imagenes.length && !esPrivado(card) ? h("button", {
        class: "boton-chico boton-guardar-fotos", type: "button",
        onclick: () => guardarImagenes(card, precarga?.archivos ?? null),
      }, icono(TRAZOS.guardar, 16), "Guardar imágenes en Fotos") : null,
      filas.map(filaArchivo));
  }

  function filaArchivo({ archivo: a, tipo, miniatura }) {
    const fila = h("div", { class: "fila-archivo" },
      miniatura ? h("img", { class: "archivo-mini", src: miniatura, alt: "", width: 52, height: 68 })
        : h("span", { class: "archivo-icono", "aria-hidden": "true" }, icono(TRAZOS.documento, 20)),
      h("span", { class: "archivo-textos" },
        h("span", { class: "archivo-nombre" }, a.nombre),
        h("span", { class: "archivo-tipo" }, extension(a.nombre))),
      h("button", { class: "boton-chico", type: "button", onclick: () => abrir(a.url) },
        icono(TRAZOS.abrir, 16), tipo === "pdf" ? "Abrir PDF" : "Abrir"));
    if (tipo === "html" && !esPrivado(card)) return [fila, casillaIncluir(a.nombre)];
    if (tipo !== "texto") return fila;
    const caja = h("pre", { class: "visor-texto" }, "Cargando el texto…");
    cargarTexto(a, caja);
    return [fila, caja];
  }

  /** El dashboard .html se reenvía con el PDF; aquí se puede apagar para ese envío. */
  function casillaIncluir(nombre) {
    const caja = h("input", {
      type: "checkbox", checked: !excluir.has(nombre),
      onchange: () => {
        if (caja.checked) excluir.delete(nombre); else excluir.add(nombre);
        pintarDestinos(); // sin el HTML, una tarjeta de imágenes y HTML vuelve a un solo botón
      },
    });
    return h("label", { class: "incluir-html" }, caja, "Incluir al reenviar");
  }

  async function cargarTexto(a, caja) {
    try {
      const r = await fetch(a.url);
      if (!r.ok) throw new Error(String(r.status));
      const t = await r.text();
      caja.textContent = t.length > MAX_TEXTO ? `${t.slice(0, MAX_TEXTO)}…` : t;
    } catch {
      caja.textContent = "No se pudo cargar el texto.";
    }
  }

  // --- Pie, texto aparte y link ---

  function seccionPie() {
    return h("section", { class: "panel detalle-seccion", "aria-label": "Pie" },
      h("div", { class: "detalle-seccion-arriba" }, h("h2", { class: "detalle-seccion-titulo" }, "Pie"), estadoPie),
      areaPie,
      h("button", { class: "boton boton-claro boton-icono", type: "button", onclick: () => copiarPie({ pie: areaPie.value }) },
        icono(TRAZOS.copiar, 18), "Copiar pie"),
      zonaVanessa);
  }

  // "Nuevo link para Vanessa" (solo tarjetas que piden confirmación). El segundo toque genera el link y copia
  // el pie: copiar tiene que salir de un toque, por eso la pregunta va en la vista y no en un `confirm`.
  function pintarVanessa() {
    const mostrar = Boolean(card.confirmacion) && !soloLectura;
    repintar(zonaVanessa, JSON.stringify([mostrar, vanessa]), () => {
      if (!mostrar) return poner(zonaVanessa);
      if (vanessa === null) {
        return poner(zonaVanessa,
          h("button", { class: "boton boton-claro", type: "button", onclick: () => { vanessa = "preguntar"; pintarVanessa(); } },
            "Nuevo link para Vanessa"));
      }
      const ocupado = vanessa === "generando";
      poner(zonaVanessa,
        h("p", { class: "texto-suave" }, "El link anterior dejará de servir. Se copia el pie con el link nuevo."),
        h("div", { class: "pie-vanessa-botones" },
          h("button", { class: "boton", type: "button", disabled: ocupado, onclick: nuevoLinkVanessa },
            ocupado ? "Generando…" : "Generar y copiar pie"),
          h("button", { class: "boton boton-claro", type: "button", disabled: ocupado, onclick: () => { vanessa = null; pintarVanessa(); } },
            "Cancelar")));
    });
  }

  function nuevoLinkVanessa() {
    vanessa = "generando";
    pintarVanessa();
    const texto = (async () => {
      if (pie) await pie.ahora(); // lo escrito llega antes al servidor: él cambia la línea del link en el pie guardado
      const d = await pedir(`${ruta}/vanessa`, { metodo: "POST" });
      emitir(d); // la vista la aplica (fuente.cambio) sin pisar lo que se está escribiendo
      // Si algo quedó sin guardar en el cuadro, el link se cambia aquí y se guarda.
      if (d.link_confirmacion && !areaPie.value.includes(d.link_confirmacion)) {
        areaPie.value = pieConLinkVanessa(areaPie.value, d.link_confirmacion);
        pie?.escribir(areaPie.value);
      }
      return areaPie.value;
    })();
    Promise.all([texto, copiarTextoDiferido(texto)]).then(
      ([, copiado]) => aviso(copiado ? "Link nuevo listo: pie copiado" : "Link nuevo listo: toca Copiar pie"),
      (err) => aviso(err instanceof SinConexion ? "Sin conexión: el link no cambió" : "No se pudo generar el link nuevo"),
    ).finally(() => {
      vanessa = null;
      if (vivo && card) pintarVanessa();
    });
  }

  function enviarPie(texto) {
    // Sin sesión (la app se bloqueó) no se manda: el 401 volvería a bloquear.
    if (!obtener()) return Promise.reject(new Error("sin sesión"));
    return pedir(ruta, { metodo: "PATCH", cuerpo: { pie: texto } }).then((d) => {
      emitir(d);
      return d.pie;
    });
  }

  function alEstadoPie(estado, err) {
    estadoPie.classList.toggle("error", estado === "error");
    if (estado !== "error") {
      estadoPie.textContent = estado === "guardando" ? "Guardando…" : estado === "guardado" ? "Guardado" : "";
      return;
    }
    const texto = err instanceof SinConexion ? "Sin conexión: el pie no se guardó" : "No se pudo guardar el pie";
    estadoPie.textContent = texto;
    if (!vivo) aviso(texto); // ya se salió de la vista: que se vea igual
  }

  function pintarExtra() {
    const link = enlaceSeguro(card.link);
    const app = enlaceDeApp(card.link);
    const textoApp = app && esPortal(card) ? TEXTO_PORTAL : app?.texto;
    // Un aviso sin `link` (Plaud): el link viene escrito en su pie; aquí sale como botón, no solo como texto.
    const linkAviso = linkDeAviso(card);
    const textoLink = textoBotonLink(card);
    repintar(extra, JSON.stringify([card.texto_extra ?? "", link, textoLink, app, textoApp, linkAviso]), () => {
      poner(extra,
        // Sin target: en el iPhone, un link de otra app abierto en pestaña nueva se queda en una página en blanco.
        // Un link de app (Jump o el atajo) es para entrar a la Mac mini: se le avisa además a la Mac, para que
        // Chrome ya esté al frente en el portal al llegar.
        app ? h("a", { class: "boton boton-icono enlace-app", href: app.href, onclick: () => pedirPortal() },
          icono(TRAZOS.abrir, 22), textoApp) : null,
        card.texto_extra ? h("section", { class: "panel detalle-seccion", "aria-label": "Texto aparte" },
          h("div", { class: "detalle-seccion-arriba" },
            h("h2", { class: "detalle-seccion-titulo" }, "Texto aparte"),
            h("button", { class: "boton-chico", type: "button", onclick: copiarExtra }, icono(TRAZOS.copiar, 16), "Copiar")),
          h("p", { class: "texto-aparte" }, card.texto_extra)) : null,
        link ? h("a", { class: "boton boton-claro boton-icono enlace-dashboard", href: link, target: "_blank", rel: "noopener" },
          icono(TRAZOS.abrir, 18), textoLink) : null,
        // En azul: un aviso no tiene Reenviar, así que abrir su link es lo principal de la tarjeta.
        linkAviso ? h("a", { class: "boton boton-icono enlace-dashboard", href: linkAviso, target: "_blank", rel: "noopener" },
          icono(TRAZOS.abrir, 18), "Abrir link") : null);
      extra.hidden = extra.childElementCount === 0;
    });
  }

  function copiarExtra() {
    copiarTexto(card.texto_extra).then((ok) => aviso(ok ? "Texto copiado" : "No se pudo copiar el texto"));
  }

  // --- Destinos y Reenviar ---

  function pintarDestinos() {
    // Los tipos de solo lectura (avisos) no tienen Reenviar ni destinos.
    const oculto = card.estado === "aviso" || !card.destinos.length;
    const progreso = progresoDetalle(card);
    const filas = card.destinos.map((d) => [d.destino, d.marcado_en && textoFechaHora(d.marcado_en), d.marcado_por,
      marcaPendiente(card.id, d.destino), envioEnCurso(card.id, d.destino), [...partesEnviadas(card.id, d.destino, card.version_archivos)]]);
    const partes = partesReenvio(card.lista_archivos, excluir);
    const portal = esPortal(card);
    const seccion = portal ? seccionPortal(card) : { titulo: "Destinos", nota: null };
    const titulo = seccion.titulo;
    const clave = JSON.stringify([oculto, progreso, filas, confirmando, confirmandoTodo, marcandoTodo, [...marcando], accionDestino(),
      partes.separado, partes.imagenes.length, etiquetaDocumentos(partes.documentos), titulo]);
    repintar(destinos, clave, () => {
      destinos.hidden = oculto;
      if (oculto) return destinos.replaceChildren();
      poner(destinos,
        h("div", { class: "detalle-seccion-arriba" },
          h("h2", { class: "detalle-seccion-titulo" }, titulo),
          progreso ? h("span", { class: "detalle-progreso" }, progreso) : null),
        seccion.nota ? h("p", { class: "texto-suave" }, seccion.nota) : null,
        card.destinos.map(filaDestino),
        filaTodo());
    });
  }

  /** El botón chico "Marcar como enviado" de un destino pendiente: pone el ✓ sin compartir nada. */
  function botonMarcarEnviado(d, ocupado, alPulsar = () => marcarSinCompartir(d.destino)) {
    const boton = h("button", {
      class: "boton-chico", type: "button", disabled: soloLectura || ocupado || marcandoTodo, onclick: alPulsar,
    }, icono(TRAZOS.check, 16), "Marcar como enviado");
    if (soloLectura) boton.title = SOLO_LECTURA;
    return boton;
  }

  function marcarSinCompartir(destino) {
    if (soloLectura || marcandoTodo || marcando.has(destino)) return;
    envioOcupado(marcando, destino, () => marcarAMano(card, destino), () => { if (vivo) pintarDestinos(); });
  }

  /** Con dos o más destinos por marcar: "Marcar todo como enviado", que pregunta antes (son varias marcas de un toque). */
  function filaTodo() {
    const faltan = card.destinos.filter((d) => !d.marcado_en && !marcaPendiente(card.id, d.destino)).length;
    if (esPortal(card) || faltan < 2) {
      confirmandoTodo = false;
      return null;
    }
    const ocupado = marcandoTodo || card.destinos.some((d) => marcando.has(d.destino) || envioEnCurso(card.id, d.destino));
    if (confirmandoTodo && !soloLectura) {
      return h("div", { class: "fila-destino confirmar", role: "group", "aria-label": "Marcar todo como enviado" },
        h("p", { class: "confirmar-texto" }, `¿Marcar los ${faltan} destinos que faltan como enviados? No se comparte nada.`),
        h("div", { class: "confirmar-botones" },
          h("button", { class: "boton", type: "button", disabled: ocupado, onclick: marcarTodo }, "Marcar todo"),
          h("button", { class: "boton boton-claro", type: "button", onclick: () => confirmarTodo(false) }, "Cancelar")));
    }
    const boton = h("button", {
      class: "boton-chico", type: "button", disabled: soloLectura || ocupado, onclick: () => confirmarTodo(true),
    }, icono(TRAZOS.check, 16), marcandoTodo ? "Guardando…" : "Marcar todo como enviado");
    if (soloLectura) boton.title = SOLO_LECTURA;
    return h("div", { class: "fila-destino fila-todo" }, boton);
  }

  function confirmarTodo(abrir) {
    if (soloLectura || marcandoTodo) return;
    confirmandoTodo = abrir;
    pintarDestinos();
    // Como en "Quitar marca": el foco va a "Cancelar" (lo seguro) y, al cancelar, regresa al botón.
    destinos.querySelectorAll(".fila-destino").item?.(card.destinos.length)?.querySelector(abrir ? ".boton-claro" : ".boton-chico")?.focus();
  }

  async function marcarTodo() {
    if (soloLectura || marcandoTodo) return;
    confirmandoTodo = false;
    marcandoTodo = true;
    pintarDestinos();
    await marcarTodoAMano(card); // cada marca guardada llega con `chasep:tarjeta`
    marcandoTodo = false;
    if (vivo) pintarDestinos();
  }

  /** La del portal no se reenvía: su fila pendiente solo ofrece marcarla a mano (por si el corte no llega). */
  function filaPortal(d, ocupado) {
    const boton = h("button", {
      class: "boton boton-claro boton-destino", type: "button", disabled: soloLectura || ocupado, onclick: () => marcarHecha(d.destino),
    }, icono(TRAZOS.check, 18), h("span", {}, ocupado ? "Guardando…" : "Marcar como hecha"));
    if (soloLectura) boton.title = SOLO_LECTURA;
    return h("div", { class: "fila-destino" }, boton);
  }

  async function marcarHecha(destino) {
    if (soloLectura || marcando.has(destino)) return;
    marcando.add(destino);
    pintarDestinos();
    await marcar(card.id, destino, true, undefined, "✓ Hecha"); // al salir bien, `chasep:tarjeta` trae la tarjeta nueva
    marcando.delete(destino);
    if (vivo) pintarDestinos();
  }

  function filaDestino(d) {
    // Mientras va un envío o reintento de este destino, ni el ✓ ni «Quitar marca» responden: se cruzarían.
    const ocupado = marcando.has(d.destino) || envioEnCurso(card.id, d.destino);
    const cuando = d.marcado_en ? textoFechaHora(d.marcado_en) : "";
    const aMano = d.marcado_por === "mano" && !esPortal(card);
    const textos = textosMarca(d.destino, cuando, esPortal(card), aMano);
    if (d.marcado_en && confirmando === d.destino) {
      return h("div", { class: "fila-destino confirmar", role: "group", "aria-label": "Quitar la marca" },
        h("p", { class: "confirmar-texto" }, textos.pregunta),
        h("div", { class: "confirmar-botones" },
          h("button", { class: "boton boton-quitar", type: "button", disabled: ocupado, onclick: () => quitarMarca(d.destino) }, "Quitar marca"),
          h("button", { class: "boton boton-claro", type: "button", onclick: () => confirmar(null) }, "Cancelar")));
    }
    if (d.marcado_en) {
      const boton = h("button", {
        class: "boton-marca", type: "button", disabled: soloLectura || ocupado,
        "aria-label": textos.etiqueta, onclick: () => confirmar(d.destino),
      }, icono(TRAZOS.check, 16), cuando);
      if (soloLectura) boton.title = SOLO_LECTURA;
      // Marcado a mano: debajo del grupo lo dice (sin grupo, el nombre ya es "Marcado a mano").
      const nombre = h("span", { class: "destino-nombre" }, textos.nombre);
      return h("div", { class: "fila-destino hecho" },
        aMano && d.destino !== SIN_DESTINO
          ? h("span", { class: "destino-textos" }, nombre, h("span", { class: "destino-estado" }, "Marcado a mano")) : nombre,
        boton);
    }
    if (esPortal(card)) return filaPortal(d, ocupado);
    if (marcaPendiente(card.id, d.destino)) return filaFaltaMarca(d, ocupado);
    const partes = partesReenvio(card.lista_archivos, excluir);
    if (partes.separado) return filaPartes(d, ocupado, partes);
    const preparando = !soloLectura && accionDestino() === "esperar";
    const boton = h("button", {
      class: "boton boton-destino", type: "button", disabled: soloLectura || preparando || ocupado,
      onclick: () => tocarReenviar(d.destino),
    }, icono(TRAZOS.reenviar, 18),
    h("span", {}, preparando ? "Preparando archivos…" : d.destino === SIN_DESTINO ? "Reenviar" : `Reenviar a ${d.destino}`));
    if (soloLectura) boton.title = SOLO_LECTURA;
    return h("div", { class: "fila-destino fila-partes" }, boton, botonMarcarEnviado(d, ocupado));
  }

  /**
   * Imágenes y PDF van en dos hojas de compartir: juntas, WhatsApp manda las imágenes como archivo y no como foto.
   * El destino se marca solo cuando ya salieron las dos. "Marcar como enviado" lo cierra antes: con una parte ya
   * compartida cuenta como reenviado desde la app; sin ninguna, como marcado a mano.
   */
  function filaPartes(d, ocupado, partes) {
    const preparando = !soloLectura && accionDestino() === "esperar";
    const hechas = partesEnviadas(card.id, d.destino, card.version_archivos);
    const boton = (parte, trazos, texto, hecho) => {
      const b = h("button", {
        class: `boton boton-destino${hechas.has(parte) ? " boton-claro" : ""}`, type: "button",
        disabled: soloLectura || preparando || ocupado, onclick: () => tocarReenviar(d.destino, parte),
      }, icono(hechas.has(parte) ? TRAZOS.check : trazos, 18), h("span", {}, preparando ? "Preparando archivos…" : hechas.has(parte) ? hecho : texto));
      if (soloLectura) b.title = SOLO_LECTURA;
      return b;
    };
    const n = partes.imagenes.length;
    return h("div", { class: "fila-destino fila-partes" },
      d.destino === SIN_DESTINO ? null : h("span", { class: "destino-nombre" }, d.destino),
      h("div", { class: "partes-botones" },
        boton("imagenes", TRAZOS.imagen, n === 1 ? "Reenviar imagen" : `Reenviar imágenes (${n})`, "Imágenes enviadas"),
        boton("documentos", TRAZOS.reenviar, etiquetaDocumentos(partes.documentos), "PDF enviado")),
      botonMarcarEnviado(d, ocupado, () => (hechas.size ? cerrarConUnaParte(d.destino) : marcarSinCompartir(d.destino))));
  }

  function cerrarConUnaParte(destino) {
    if (soloLectura || marcando.has(destino)) return;
    envioOcupado(marcando, destino, () => marcarReenviado(card, destino), () => { if (vivo) pintarDestinos(); });
  }

  /** Ya se compartió y falta guardar la marca: el botón solo hace el PATCH, sin abrir otra hoja. */
  function filaFaltaMarca(d, ocupado) {
    const guardando = envioEnCurso(card.id, d.destino);
    const boton = h("button", {
      class: "boton-chico", type: "button", disabled: soloLectura || ocupado || guardando,
      onclick: () => guardarMarcaPendiente(card.id, d.destino),
    }, guardando ? "Guardando…" : "Guardar marca");
    if (soloLectura) boton.title = SOLO_LECTURA;
    return h("div", { class: "fila-destino falta-marca" },
      h("span", { class: "destino-textos" },
        d.destino === SIN_DESTINO ? null : h("span", { class: "destino-nombre" }, d.destino),
        h("span", { class: "destino-estado" }, TEXTO_FALTA_MARCA)),
      boton);
  }

  /** "compartir" | "respaldo" | "esperar": la misma máquina de estados que el panel navy, destino por destino. */
  const accionDestino = () => accionReenviar({ destinos: 1, detalle: "listo", precarga });

  /** `parte`: "imagenes" | "documentos" en una tarjeta de dos botones; sin ella, todo en una hoja. */
  function tocarReenviar(destino, parte = null) {
    if (soloLectura || !card) return;
    const conPie = { ...card, pie: areaPie.value, excluir };
    const accion = accionDestino();
    // Dentro del toque y sin esperar nada: Safari solo abre la hoja de compartir así.
    envioOcupado(marcando, destino, () => (accion === "compartir" ? reenviar(conPie, destino, precarga.archivos, parte)
      : accion === "respaldo" ? respaldo(conPie, destino, null, parte) : null), () => { if (vivo) pintarDestinos(); });
    pie?.ahora(); // el pie editado también se guarda, ya con la hoja abierta
  }

  function confirmar(destino) {
    if (soloLectura) return;
    const fila = card.destinos.findIndex((d) => d.destino === (destino ?? confirmando));
    confirmando = destino;
    pintarDestinos();
    // El foco va a "Cancelar" (lo seguro) y, al cancelar, regresa al ✓ de ese destino.
    destinos.querySelectorAll(".fila-destino")[fila]?.querySelector(destino ? ".boton-claro" : ".boton-marca")?.focus();
  }

  async function quitarMarca(destino) {
    if (soloLectura || marcando.has(destino) || envioEnCurso(card.id, destino)) return;
    confirmando = null;
    marcando.add(destino);
    pintarDestinos();
    await marcar(card.id, destino, false); // al salir bien, `chasep:tarjeta` trae la tarjeta nueva
    marcando.delete(destino);
    if (vivo) pintarDestinos();
  }

  /** Precarga los archivos si queda algún destino por reenviar (y otra vez si la lista cambió o falló). */
  function iniciarPrecarga() {
    if (soloLectura || card.estado === "aviso" || esPortal(card) || !card.destinos.some((d) => !d.marcado_en)) return;
    const clave = claveArchivos(card);
    if (clave !== clavePrecarga) {
      clavePrecarga = clave;
      precarga = null;
    } else if (precargando || precarga?.archivos) return;
    precargando = true;
    precargar(card).then((archivos) => archivos, () => null).then((archivos) => {
      if (clavePrecarga !== clave) return; // la lista cambió mientras bajaba: manda la precarga nueva
      precargando = false;
      if (!vivo) return;
      precarga = precargaTras(precarga, archivos);
      pintarDestinos();
    });
  }

  // --- Mensajes ---

  function mensaje(texto, reintentar = false) {
    return h("div", { class: "panel panel-mensaje" },
      h("p", { class: "texto-suave" }, texto),
      reintentar ? h("button", {
        class: "boton", type: "button",
        onclick: () => { contenido.replaceChildren(esqueleto()); cargar(); },
      }, "Reintentar") : null);
  }

  function mensajeError(err) {
    if (err instanceof ErrorApi && err.estado === 404) return mensaje("Esta tarjeta ya no existe.");
    if (err instanceof SinConexion) return mensaje("Sin conexión y sin copia guardada de esta tarjeta.", true);
    return mensaje("No se pudo cargar la tarjeta.", true);
  }

  // --- Ciclo de vida: se sale de la vista con cualquier cambio de ruta ---

  function alCambiarTarjeta(e) {
    if (!vista.isConnected) return salir();
    if (e.detail?.id === id) fuente.cambio(e.detail);
  }
  function alCambiarRuta() {
    if (!vista.isConnected) salir();
  }
  // Una marca pendiente que se guardó, o que va en camino (reintento o "Guardar marca"): repintar sus filas.
  function alCambiarEnvio() {
    if (!vista.isConnected) return salir();
    if (card) pintarDestinos();
  }
  function alCambiarVisibilidad() {
    if (!vista.isConnected) return salir();
    // Al irse (p. ej. a WhatsApp) lo escrito se guarda ya: iOS puede suspender la página.
    if (document.hidden) return pie?.ahora();
    // Al volver: si la app se bloqueó ya no hay sesión y no se pide nada.
    if (!card || (!soloLectura && !obtener())) return;
    cargar();
    if (precarga?.fallo) iniciarPrecarga();
  }
  function alOcultarPagina() {
    pie?.ahora();
  }
  function salir() {
    if (!vivo) return;
    vivo = false;
    tablero?.detener();
    fuente.soltar();
    pie?.ahora(); // sin perder lo escrito: lo que falte se manda ya
    pie?.soltar();
    globalThis.removeEventListener("chasep:tarjeta", alCambiarTarjeta);
    globalThis.removeEventListener("chasep:envio", alCambiarEnvio);
    globalThis.removeEventListener("hashchange", alCambiarRuta);
    globalThis.removeEventListener("pagehide", alOcultarPagina);
    document.removeEventListener("visibilitychange", alCambiarVisibilidad);
  }
  globalThis.addEventListener("chasep:tarjeta", alCambiarTarjeta);
  globalThis.addEventListener("chasep:envio", alCambiarEnvio);
  globalThis.addEventListener("hashchange", alCambiarRuta);
  globalThis.addEventListener("pagehide", alOcultarPagina);
  document.addEventListener("visibilitychange", alCambiarVisibilidad);

  cargar();
  return vista;
}
