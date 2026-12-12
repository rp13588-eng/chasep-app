// Bandeja: mosaico (diseño A) o lista por día (diseño B), filtros, contador, badge y "Cargar más".
// En Todo y mosaico (12-dic-2026): el panel navy, las por reenviar sueltas y un botón por reporte (grupo de tipos).
// Se recarga al volver a la app, cada 60 s mientras se ve y cuando una tarjeta cambia (`chasep:tarjeta`).
// En ≥1024 px vive en el panel izquierdo y la tarjeta elegida se marca con aria-current.
import { pedir, pedirPortal, SinConexion } from "./api.js";
import { analizar, ir, irABuscar } from "./rutas.js";
import { obtener } from "./sesion.js";
import {
  diaCDMX, mensajeFiltro, resumenArchivos, textoFecha, tarjetaPanel, textoEncabezado, pieTarjeta, textoDestinos, nombreTipo,
  partirKpi, limiteRecarga, precargaTras, accionReenviar, partesReenvio, controlPintado, panelYaMarcado, textoErrorCarga,
  TEXTO_FALTA_MARCA, TEXTO_PORTAL, cambioTrasReenvio, enlaceDeApp, esPortal, gruposBandeja, textoCuentaGrupo, textoMarcaGrupo,
} from "./logica.js";
import { h, icono } from "./ui.js";
import { precargar, reenviar, respaldo, copiarPie, envioEnCurso, guardarMarcaPendiente, marcaPendiente } from "./reenviar.js";
import {
  listaPorDia, botonCargarMas, mensajePanel, miniatura, rutaTarjeta, rutaReporte, etiquetaCambio, avisoCambiadas, TRAZOS_LISTA,
} from "./lista.js";

const CLAVE_VISTA = "chasep.vista";
const RECARGA_MS = 60000;
const FALLO = Symbol("fallo"); // la petición falló: no es lo mismo que "no hay nada"
const FILTROS = [
  { id: "todo", etiqueta: "Todo" },
  { id: "por_reenviar", etiqueta: "Por reenviar" },
  { id: "reenviadas", etiqueta: "Reenviados" },
  { id: "avisos", etiqueta: "Avisos" },
];
const TRAZOS = {
  buscar: ["M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14", "M20 20l-3.5-3.5"],
  lista: ["M9 6h11", "M9 12h11", "M9 18h11", "M4 6h.01", "M4 12h.01", "M4 18h.01"],
  mosaico: ["M4 4h7v7H4z", "M13 4h7v7h-7z", "M4 13h7v7H4z", "M13 13h7v7h-7z"],
  reenviar: ["M12 3v12", "M7 8l5-5 5 5", "M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"],
  copiar: ["M11 9h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z", "M5 15V5a2 2 0 0 1 2-2h10"],
  flecha: ["M9 6l6 6-6 6"],
  abrir: ["M14 4h6v6", "M20 4l-9 9", "M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"],
  ...TRAZOS_LISTA,
};

function leerModo() {
  try { return localStorage.getItem(CLAVE_VISTA) === "lista" ? "lista" : "mosaico"; } catch { return "mosaico"; }
}

function ponerBadge(n) {
  // Sin permiso de avisos (llega en la Fase 2) falla: se ignora.
  try { navigator.setAppBadge?.(n)?.catch(() => {}); } catch { /* sin Badging API */ }
}

/** ctx: { soloLectura } — sin conexión no hay sesión: nada que modifique datos queda activo. */
export function vistaBandeja({ soloLectura = false } = {}) {
  let filtro = "todo";
  let modo = leerModo();
  let cards = [];
  let siguiente = null;
  let porReenviar = null;
  let resumen = null; // GET /bandeja/resumen: una fila por tipo (para los botones de los reportes)
  let resumenFallo = false; // la última petición del resumen falló (los botones nunca dicen "sin tarjetas" por eso)
  let pendientes = []; // todas las por reenviar (hasta 100): van sueltas arriba de los botones
  let cambiadas = []; // las por reenviar que cambiaron (solo viene en la primera página)
  let tipos = null;
  let cargando = true;
  let cargandoMas = false;
  let error = null;
  let turno = 0;
  let reintentos = 0; // veces que se tocó Reintentar sin lograr cargar
  const pintado = controlPintado();
  let detallePanel = null; // DetalleCard del panel navy, o { id, fallo: true }
  let archivosPanel = null; // { id, clave, archivos: File[] | null, fallo }
  let botonesPanel = null; // { card, reenviar, etiqueta, copiar } del último dibujo

  const subtitulo = h("span", { class: "subtitulo" }, " ");
  const botonModo = h("button", { class: "boton-redondo", type: "button", onclick: alternarModo });
  const chips = FILTROS.map((f) => h("button", { class: "chip", type: "button", onclick: () => elegirFiltro(f.id) }, f.etiqueta));
  const contenido = h("div", { class: "bandeja-contenido" });
  const vista = h("section", { class: "vista bandeja" },
    h("header", { class: "encabezado encabezado-bandeja" },
      h("div", { class: "encabezado-textos" },
        h("span", { class: "marca" }, "CHASEP REPORTES"),
        h("h1", { class: "titulo" }, "Bandeja"),
        subtitulo),
      h("div", { class: "encabezado-acciones" },
        botonModo,
        h("button", { class: "boton-redondo", type: "button", "aria-label": "Buscar", onclick: irABuscar }, icono(TRAZOS.buscar, 20)))),
    h("div", { class: "filtros", role: "group", "aria-label": "Filtro" }, chips),
    contenido);

  // Todo en mosaico va agrupado: panel navy, las por reenviar sueltas y los botones de los reportes. Los avisos
  // no van en el panel (tienen su botón). El panel navy, solo en Todo y Por reenviar.
  const agrupada = () => modo === "mosaico" && filtro === "todo";
  const visiblesMosaico = () => (filtro === "todo" ? cards.filter((c) => c.estado !== "aviso") : cards);
  function panelActual() {
    if (modo !== "mosaico" || (filtro !== "todo" && filtro !== "por_reenviar")) return null;
    return tarjetaPanel(agrupada() ? [...visiblesMosaico(), ...pendientes] : visiblesMosaico());
  }

  async function cargar({ mas = false } = {}) {
    if (mas && (!siguiente || cargandoMas)) return;
    const t = ++turno;
    const f = filtro;
    cargandoMas = mas;
    // El estado transitorio invalida la firma: la llamada que sobreviva repinta y el botón no se queda en "Cargando…".
    if (mas) { pintado.alEmpezarMas(); pintar(); }
    const extras = !mas && agrupada();
    try {
      const ruta = mas
        ? `/cards?vista=bandeja&filtro=${f}&limite=30&cursor=${encodeURIComponent(siguiente)}`
        : `/cards?vista=bandeja&filtro=${f}&limite=${limiteRecarga(cards.length)}`;
      const [r, res, pend, config] = await Promise.all([
        pedir(ruta),
        extras ? pedir("/bandeja/resumen").catch(() => FALLO) : null,
        extras ? pedir("/cards?vista=bandeja&filtro=por_reenviar&limite=100").catch(() => null) : null,
        tipos ? null : pedir("/config").catch(() => null),
      ]);
      if (t !== turno) return;
      cards = mas ? cards.concat(r.cards) : r.cards;
      siguiente = r.siguiente;
      porReenviar = r.por_reenviar;
      if (!mas) cambiadas = Array.isArray(r.cambiadas) ? r.cambiadas : []; // una respuesta vieja, sin el campo, cuenta como []
      if (res === FALLO) resumenFallo = true;
      else if (res) {
        resumen = Array.isArray(res.tipos) ? res.tipos : [];
        resumenFallo = false;
      }
      if (pend) pendientes = pend.cards; // si falla, se quedan las de antes
      if (config?.tipos) tipos = config.tipos;
      error = null;
      reintentos = 0;
      ponerBadge(porReenviar);
    } catch (err) {
      if (t !== turno) return;
      error = err;
      if (extras) resumenFallo = true; // tampoco se sabe de los reportes
    }
    cargando = false;
    cargandoMas = false;
    const nueva = JSON.stringify([diaCDMX(new Date()), filtro, modo, cards, siguiente, porReenviar, cambiadas, resumen, resumenFallo, pendientes,
      tipos, error?.name, reintentos]);
    if (pintado.alTerminar(nueva)) pintar();
    const p = panelActual();
    if (p && !error) cargarDetallePanel(p.id, t);
  }

  // Detalle del panel (pie y archivos) y precarga, si comparte directo a un solo destino.
  async function cargarDetallePanel(id, t) {
    let d;
    try {
      d = await pedir(`/cards/${encodeURIComponent(id)}`);
    } catch {
      if (t === turno && detallePanel?.id !== id) detallePanel = { id, fallo: true };
      return actualizarBotones();
    }
    if (t !== turno || panelActual()?.id !== id) return;
    detallePanel = d;
    iniciarPrecarga(d);
    actualizarBotones();
  }

  // La clave de los archivos de un detalle: si cambia (llegó un archivo nuevo), lo precargado ya no vale.
  const claveArchivos = (d) => (d?.lista_archivos ?? []).map((a) => a.url).join("\n");

  /** Precarga los archivos del detalle si el panel comparte directo a un solo destino. No llama a `actualizarBotones`. */
  function iniciarPrecarga(d) {
    if (soloLectura || esPortal(d) || d.destinos.length !== 1) return;
    const id = d.id;
    const clave = claveArchivos(d);
    if (archivosPanel?.id !== id || archivosPanel.clave !== clave) archivosPanel = { id, clave, archivos: null, fallo: false };
    precargar(d).then((archivos) => archivos, () => null).then((archivos) => {
      // Solo si sigue siendo la misma tarjeta con los mismos archivos.
      if (archivosPanel?.id !== id || archivosPanel.clave !== clave) return;
      archivosPanel = { id, clave, ...precargaTras(archivosPanel, archivos) };
      actualizarBotones();
    });
  }

  /** Lo que hace hoy el Reenviar del panel (la máquina de estados está en `accionReenviar`). */
  function accionPanel(c) {
    const mismo = detallePanel?.id === c.id;
    return accionReenviar({
      destinos: c.destinos.length,
      detalle: !mismo ? "cargando" : detallePanel.fallo ? "fallo" : "listo",
      // Con imágenes y PDF se reenvía desde el detalle, con sus dos botones.
      separado: mismo && !detallePanel.fallo && partesReenvio(detallePanel.lista_archivos).separado,
      // Solo si son los archivos del detalle que se ve (tras un 409 el detalle es otro y la precarga aún es la vieja).
      precarga: mismo && archivosPanel?.id === c.id && archivosPanel.clave === claveArchivos(detallePanel) ? archivosPanel : null,
    });
  }

  /** ¿Va en camino la marca del destino al que comparte el panel? (solo con un destino se comparte directo) */
  // También cuenta la marca ya guardada: el detalle nuevo llega antes de que la recarga repinte la tarjeta.
  const enEnvio = (c) => panelYaMarcado(detallePanel, c) || (c.destinos.length === 1 && envioEnCurso(c.id, c.destinos[0].destino));
  /** ¿Ya se compartió el envío del panel y falta guardar su marca? Entonces el botón solo hace el PATCH. */
  const faltaMarca = (c) => c.destinos.length === 1 && !c.destinos[0].marcado_en && marcaPendiente(c.id, c.destinos[0].destino);

  function actualizarBotones() {
    if (!botonesPanel) return;
    const { card: c, reenviar: br, etiqueta, copiar, entrar } = botonesPanel;
    if (entrar) {
      // El link del atajo viene en el detalle: mientras llega (o si falla), el botón lleva a la tarjeta.
      const app = detallePanel?.id === c.id && !detallePanel.fallo ? enlaceDeApp(detallePanel.link) : null;
      entrar.href = app?.href ?? rutaTarjeta(c.id);
      return;
    }
    copiar.disabled = !(detallePanel?.id === c.id && !detallePanel.fallo);
    const falta = faltaMarca(c);
    // Sin sesión no se guarda nada: el botón sigue apagado, pero dice que el envío ya salió.
    if (soloLectura) {
      if (falta) etiqueta.textContent = TEXTO_FALTA_MARCA;
      return;
    }
    const esperar = accionPanel(c) === "esperar";
    // Con la marca en camino la tarjeta aún dice "por reenviar": el botón se ve ocupado y no abre otra hoja.
    const enviando = enEnvio(c);
    br.disabled = (esperar && !falta) || enviando;
    etiqueta.textContent = enviando ? "Guardando marca…" : falta ? TEXTO_FALTA_MARCA : esperar ? "Preparando archivos…" : "Reenviar";
  }

  function tocarReenviar() {
    const c = botonesPanel?.card;
    if (!c || soloLectura || enEnvio(c)) return;
    // Ya se compartió: solo se guarda la marca, sin abrir otra hoja.
    if (faltaMarca(c)) return guardarMarcaPendiente(c.id, c.destinos[0].destino);
    const accion = accionPanel(c);
    // Con varios destinos (o sin detalle) se reenvía desde el detalle, destino por destino.
    if (accion === "detalle") return ir(rutaTarjeta(c.id));
    const destino = detallePanel.destinos[0].destino;
    if (accion === "respaldo") return respaldo(detallePanel, destino);
    // Dentro del toque y sin esperar nada: Safari solo abre la hoja de compartir así.
    if (accion === "compartir") reenviar(detallePanel, destino, archivosPanel.archivos);
  }

  /** La tarjeta del portal en el panel: no se reenvía, lleva el botón para entrar (sin target: abre otra app). */
  function botonesPortal(c) {
    // Solo cuando el botón ya abre Jump (trae el link del detalle) se le avisa a la Mac mini; si todavía lleva a la tarjeta, no.
    const entrar = h("a", { class: "boton boton-enlace", href: rutaTarjeta(c.id),
      onclick: () => { if (entrar.getAttribute("href") !== rutaTarjeta(c.id)) pedirPortal(); } },
    icono(TRAZOS.abrir, 18), h("span", {}, TEXTO_PORTAL));
    botonesPanel = { card: c, entrar };
    return h("div", { class: "panel-botones" }, entrar);
  }

  function dibujarPanel(c, ahora) {
    const kpi = partirKpi(c.kpi);
    const portal = esPortal(c) && c.estado === "por_reenviar";
    const etiqueta = h("span", {}, "Reenviar");
    const reenviarBoton = h("button", { class: "boton", type: "button", onclick: tocarReenviar, disabled: soloLectura },
      icono(TRAZOS.reenviar, 18), etiqueta);
    if (soloLectura) reenviarBoton.title = "Sin conexión: solo lectura";
    const copiar = h("button", { class: "boton boton-borde", type: "button", disabled: true,
      onclick: () => { if (detallePanel?.id === c.id && !detallePanel.fallo) copiarPie(detallePanel); } },
    icono(TRAZOS.copiar, 18), "Copiar pie");
    botonesPanel = { card: c, reenviar: reenviarBoton, etiqueta, copiar };
    return h("section", { class: "panel-navy", "aria-label": portal ? "Pendiente" : "Envío más reciente", "data-id": c.id },
      h("div", { class: "panel-navy-arriba" },
        h("span", { class: "panel-etiqueta" },
          c.nuevo ? h("span", { class: "punto punto-claro", "aria-hidden": "true" }) : null,
          c.nuevo ? "Nuevo · " : null, nombreTipo(c.tipo, tipos)),
        h("span", { class: "panel-hora" }, textoFecha(c.fecha, ahora))),
      h("div", { class: "panel-navy-medio" },
        h("div", { class: "panel-navy-textos" },
          h("h2", { class: "panel-titulo" }, h("a", { href: rutaTarjeta(c.id) }, c.titulo)),
          cambioTrasReenvio(c) ? etiquetaCambio() : null,
          h("p", { class: "panel-para" }, textoDestinos(c, "Va para"))),
        c.miniatura ? h("img", { class: "panel-mini", src: c.miniatura, alt: "", width: 52, height: 68 }) : null),
      h("div", { class: "panel-cifras" },
        kpi ? h("span", { class: `kpi-grande${kpi.principal.length > 8 ? " kpi-largo" : ""}` }, kpi.principal) : null,
        kpi?.resto ? h("span", { class: "kpi-claro" }, kpi.resto) : null,
        h("span", { class: "panel-archivos" }, resumenArchivos(c.archivos?.por_tipo))),
      portal ? botonesPortal(c) : h("div", { class: "panel-botones" }, reenviarBoton, copiar));
  }

  function dibujarTarjeta(c, ahora) {
    const kpi = partirKpi(c.kpi);
    const pie = pieTarjeta(c, ahora);
    return h("a", { class: `tarjeta${c.roja ? " roja" : ""}`, href: rutaTarjeta(c.id), "data-id": c.id },
      h("span", { class: "tarjeta-arriba" },
        h("span", { class: "tipo" }, nombreTipo(c.tipo, tipos)),
        c.nuevo ? [h("span", { class: "punto" }), h("span", { class: "sr" }, "Nuevo")] : null,
        c.miniatura ? miniatura(c, 40) : null),
      h("h3", { class: "tarjeta-titulo" }, c.titulo),
      cambioTrasReenvio(c) ? etiquetaCambio() : null,
      kpi ? h("span", { class: "tarjeta-kpi" },
        h("span", { class: "kpi-principal" }, kpi.principal),
        kpi.resto ? h("span", { class: "kpi-resto" }, kpi.resto) : null) : null,
      c.resumen ? h("span", { class: "resumen-aviso" }, c.resumen) : null,
      h("span", { class: `pie-tarjeta pie-${pie.estado}` },
        pie.estado === "reenviado" ? icono(TRAZOS.check, 14) : null,
        c.roja ? h("span", { class: "sr" }, "Atrasada: ") : null,
        pie.texto ? h("span", { class: "pie-texto" }, pie.texto) : null,
        h("span", { class: "pie-cuando" }, pie.texto ? ` · ${pie.cuando}` : pie.cuando)));
  }

  /** El botón de un reporte: nombre, cuántas tarjetas, la última y, si hay, cuántas por reenviar o nuevas. */
  function botonGrupo(g, ahora) {
    const marca = textoMarcaGrupo(g);
    return h("a", { class: "boton-grupo", href: rutaReporte(g.nombre) },
      h("span", { class: "boton-grupo-arriba" },
        h("span", { class: "boton-grupo-nombre" }, g.nombre),
        icono(TRAZOS.flecha, 16)),
      h("span", { class: "boton-grupo-cuenta" }, textoCuentaGrupo(g, ahora)),
      g.ultima ? h("span", { class: "boton-grupo-ultima" }, g.ultima.titulo) : null,
      marca ? h("span", { class: `boton-grupo-marca${g.por_reenviar > 0 ? " marca-pendiente" : ""}` },
        h("span", { class: "punto", "aria-hidden": "true" }), marca) : null);
  }

  function seccionGrupos(ahora) {
    const grupos = resumen ? gruposBandeja(resumen, tipos) : null;
    let cuerpo;
    if (!grupos) cuerpo = mensaje(resumenFallo ? "No se pudieron cargar los reportes." : "Cargando reportes…", resumenFallo);
    else if (!grupos.length) cuerpo = mensaje(mensajeFiltro("todo"));
    else cuerpo = h("div", { class: "grupos" }, grupos.map((g) => botonGrupo(g, ahora)));
    return h("section", { class: "seccion-grupos", "aria-label": "Reportes" },
      h("h2", { class: "seccion-titulo" }, "Reportes"),
      cuerpo);
  }

  const mensaje = (texto, conReintento = false) => mensajePanel(texto, { alReintentar: conReintento ? reintentar : null });

  // Reintentar pasa a "Cargando…" y, si vuelve a fallar, el texto lo dice (textoErrorCarga).
  function reintentar() {
    reintentos++;
    cargando = true;
    error = null;
    pintado.invalidar();
    pintar();
    cargar();
  }

  function dibujarContenido(ahora) {
    if (!cards.length && cargando) return [mensaje("Cargando…")];
    if (!cards.length && error) return [mensaje(textoErrorCarga("la bandeja", error instanceof SinConexion, reintentos), true)];
    const partes = [];
    if (error) partes.push(h("p", { class: "nota" }, error instanceof SinConexion ? "Sin conexión: se ve lo último que se cargó." : "No se pudo actualizar la bandeja."));
    const cambio = avisoCambiadas(cambiadas, ahora);
    if (cambio) partes.push(cambio);
    // "Cargar más" va al final de la lista que pagina (agrupada no pagina: cada reporte tiene su pantalla).
    const mas = siguiente ? botonCargarMas({ cargando: cargandoMas, alPulsar: () => cargar({ mas: true }) }) : null;
    if (agrupada()) {
      // Las por reenviar, sueltas (además de en su reporte): nada pendiente queda escondido en un botón.
      const p = panelActual();
      const sueltas = pendientes.filter((c) => c.id !== p?.id);
      if (p) partes.push(dibujarPanel(p, ahora));
      if (sueltas.length) partes.push(h("div", { class: "mosaico" }, sueltas.map((c) => dibujarTarjeta(c, ahora))));
      partes.push(seccionGrupos(ahora));
    } else if (modo === "mosaico") {
      const p = panelActual();
      const resto = visiblesMosaico().filter((c) => c.id !== p?.id);
      if (p) partes.push(dibujarPanel(p, ahora));
      if (resto.length) partes.push(h("div", { class: "mosaico" }, resto.map((c) => dibujarTarjeta(c, ahora))));
      if (!p && !resto.length) partes.push(mensaje(mensajeFiltro(filtro)));
      partes.push(mas);
    } else {
      partes.push(cards.length ? listaPorDia(cards, { tipos, ahora }) : mensaje(mensajeFiltro(filtro)), mas);
    }
    return partes.filter(Boolean); // replaceChildren escribiría "null" por cada hueco
  }

  function pintar() {
    const ahora = new Date();
    subtitulo.textContent = porReenviar === null ? " " : textoEncabezado(ahora, porReenviar);
    botonModo.replaceChildren(icono(modo === "mosaico" ? TRAZOS.lista : TRAZOS.mosaico, 20));
    botonModo.setAttribute("aria-label", modo === "mosaico" ? "Ver como lista" : "Ver como mosaico");
    chips.forEach((b, i) => b.setAttribute("aria-pressed", String(FILTROS[i].id === filtro)));
    botonesPanel = null;
    contenido.replaceChildren(...dibujarContenido(ahora));
    actualizarBotones();
    marcarSeleccion();
  }

  function marcarSeleccion() {
    const r = analizar(globalThis.location.hash);
    const id = r.nombre === "tarjeta" ? r.id : null;
    for (const el of contenido.querySelectorAll("[data-id]")) {
      if (el.dataset.id === id) el.setAttribute("aria-current", "true");
      else el.removeAttribute("aria-current");
    }
  }

  function elegirFiltro(id) {
    if (id === filtro) return;
    filtro = id;
    cards = [];
    siguiente = null;
    cargando = true;
    error = null;
    reintentos = 0;
    pintado.invalidar();
    pintar();
    cargar();
  }

  function alternarModo() {
    modo = modo === "mosaico" ? "lista" : "mosaico";
    try { localStorage.setItem(CLAVE_VISTA, modo); } catch { /* sin almacenamiento */ }
    pintado.invalidar();
    pintar();
    cargar();
  }

  // Recargas: al volver a la app, cada 60 s mientras se ve, al regresar del detalle y cuando cambia una tarjeta.
  const seVe = () => !document.hidden && vista.offsetParent !== null;
  const reloj = setInterval(() => {
    if (!vista.isConnected) return limpiar();
    if (seVe() && !cargandoMas) cargar();
  }, RECARGA_MS);
  function alVolver() {
    if (!vista.isConnected) return limpiar();
    // Si al volver la app se bloqueó (5 min), ya no hay sesión: no se pide nada.
    if (seVe() && !cargandoMas && (soloLectura || obtener())) cargar();
  }
  function alCambiarRuta() {
    if (!vista.isConnected) return limpiar();
    marcarSeleccion();
    if (analizar(globalThis.location.hash).nombre === "bandeja" && !cargandoMas) cargar();
  }
  function alCambiarTarjeta(e) {
    if (!vista.isConnected) return limpiar();
    if (e.detail?.id && e.detail.id === detallePanel?.id) {
      detallePanel = e.detail;
      iniciarPrecarga(detallePanel); // si cambiaron los archivos, la precarga de antes ya no sirve
      actualizarBotones();
    }
    cargar();
  }
  function alCambiarEnvio() {
    if (!vista.isConnected) return limpiar();
    actualizarBotones();
  }
  function limpiar() {
    clearInterval(reloj);
    globalThis.removeEventListener("chasep:envio", alCambiarEnvio);
    turno++;
    document.removeEventListener("visibilitychange", alVolver);
    globalThis.removeEventListener("hashchange", alCambiarRuta);
    globalThis.removeEventListener("chasep:tarjeta", alCambiarTarjeta);
  }
  document.addEventListener("visibilitychange", alVolver);
  globalThis.addEventListener("hashchange", alCambiarRuta);
  globalThis.addEventListener("chasep:tarjeta", alCambiarTarjeta);
  globalThis.addEventListener("chasep:envio", alCambiarEnvio);

  pintar();
  cargar();
  return vista;
}
