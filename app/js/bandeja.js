// Bandeja: mosaico (diseño A) o lista por día (diseño B), filtros, contador, badge y "Cargar más".
// Se recarga al volver a la app, cada 60 s mientras se ve y cuando una tarjeta cambia (`chasep:tarjeta`).
// En ≥1024 px vive en el panel izquierdo y la tarjeta elegida se marca con aria-current.
import { pedir, SinConexion } from "./api.js";
import { analizar, ir } from "./rutas.js";
import { obtener } from "./sesion.js";
import {
  agruparPorDia, diaCDMX, mensajeFiltro, progresoDestinos, resumenArchivos, textoFecha, tarjetaPanel, textoEncabezado,
  textoHora, pieTarjeta, textoDestinos, nombreTipo, partirKpi, textoAvisos, limiteRecarga, precargaTras, accionReenviar,
} from "./logica.js";
import { h, icono } from "./ui.js";
import { precargar, reenviar, respaldo, copiarPie } from "./reenviar.js";

const CLAVE_VISTA = "chasep.vista";
const RECARGA_MS = 60000;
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
  campana: ["M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z", "M10 20a2 2 0 0 0 4 0"],
  documento: ["M7 3h7l5 5v13H7z", "M14 3v5h5"],
  flecha: ["M9 6l6 6-6 6"],
  check: ["M5 12.5l4.5 4.5L19 7.5"],
};

const rutaTarjeta = (id) => `#/tarjeta/${encodeURIComponent(id)}`;

// El botón de buscar lleva a Historial con el foco en el texto: Historial (7.5) lo consulta al montarse.
let focoBusqueda = false;
export function tomarFocoBusqueda() {
  const v = focoBusqueda;
  focoBusqueda = false;
  return v;
}

function leerModo() {
  try { return localStorage.getItem(CLAVE_VISTA) === "lista" ? "lista" : "mosaico"; } catch { return "mosaico"; }
}

function ponerBadge(n) {
  // Sin permiso de avisos (llega en la Fase 2) falla: se ignora.
  try { navigator.setAppBadge?.(n)?.catch(() => {}); } catch { /* sin Badging API */ }
}

function miniatura(c, tamano) {
  return h("img", { class: `mini mini-${tamano}`, src: c.miniatura, alt: "", loading: "lazy", width: tamano, height: tamano });
}

/** Lista por día (diseño B); Historial (7.5) la reutiliza. */
export function listaPorDia(cards, { tipos = null, ahora = new Date() } = {}) {
  return h("div", { class: "lista" }, agruparPorDia(cards, ahora).map((g) =>
    h("section", { class: "grupo-dia" },
      h("h2", { class: "grupo-titulo" }, g.etiqueta),
      g.cards.map((c) => filaLista(c, tipos)))));
}

function filaLista(c, tipos) {
  const p = progresoDestinos(c);
  const parcial = p.hechos > 0 && p.hechos < p.total ? p.texto : "";
  const sub = [parcial, textoDestinos(c, "Para")].filter(Boolean).join(" · ");
  const pendiente = c.estado === "por_reenviar";
  return h("a", { class: `fila${pendiente ? " pendiente" : ""}${c.roja ? " roja" : ""}`, href: rutaTarjeta(c.id), "data-id": c.id },
    c.miniatura ? miniatura(c, 48)
      : h("span", { class: "mini mini-48 mini-icono", "aria-hidden": "true" }, icono(c.estado === "aviso" ? TRAZOS.campana : TRAZOS.documento)),
    h("span", { class: "fila-textos" },
      h("span", { class: "tipo" }, nombreTipo(c.tipo, tipos)),
      h("span", { class: "fila-titulo" }, c.titulo),
      sub ? h("span", { class: "fila-sub" }, sub) : null,
      c.kpi ? h("span", { class: "fila-kpi" }, c.kpi) : null),
    h("span", { class: "fila-lado" },
      h("span", { class: "fila-hora" }, textoHora(c.fecha)),
      c.estado === "reenviada" ? [h("span", { class: "verde" }, icono(TRAZOS.check, 16)), h("span", { class: "sr" }, "Reenviado")] : null,
      pendiente ? [h("span", { class: "punto" }), h("span", { class: "sr" }, c.roja ? "Atrasada, por reenviar" : "Por reenviar")] : null));
}

/** ctx: { soloLectura } — sin conexión no hay sesión: nada que modifique datos queda activo. */
export function vistaBandeja({ soloLectura = false } = {}) {
  let filtro = "todo";
  let modo = leerModo();
  let cards = [];
  let siguiente = null;
  let porReenviar = null;
  let avisos = null; // { n, hayMas, ultimo }
  let panelExtra = null; // la por_reenviar más reciente cuando no vino en la primera página
  let tipos = null;
  let cargando = true;
  let cargandoMas = false;
  let error = null;
  let turno = 0;
  let firma = "";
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
        h("button", { class: "boton-redondo", type: "button", "aria-label": "Buscar", onclick: buscar }, icono(TRAZOS.buscar, 20)))),
    h("div", { class: "filtros", role: "group", "aria-label": "Filtro" }, chips),
    contenido);

  // Con filtro Todo, los avisos van en su propia fila; el panel navy solo en Todo y Por reenviar.
  const visiblesMosaico = () => (filtro === "todo" ? cards.filter((c) => c.estado !== "aviso") : cards);
  function panelActual() {
    if (modo !== "mosaico" || (filtro !== "todo" && filtro !== "por_reenviar")) return null;
    return tarjetaPanel([...visiblesMosaico(), ...(panelExtra ? [panelExtra] : [])]);
  }

  async function cargar({ mas = false } = {}) {
    if (mas && (!siguiente || cargandoMas)) return;
    const t = ++turno;
    const f = filtro;
    cargandoMas = mas;
    if (mas) pintar();
    const extras = !mas && modo === "mosaico" && f === "todo";
    try {
      const ruta = mas
        ? `/cards?vista=bandeja&filtro=${f}&limite=30&cursor=${encodeURIComponent(siguiente)}`
        : `/cards?vista=bandeja&filtro=${f}&limite=${limiteRecarga(cards.length)}`;
      const [r, av, config] = await Promise.all([
        pedir(ruta),
        extras ? pedir("/cards?vista=bandeja&filtro=avisos&limite=100").catch(() => null) : null,
        tipos ? null : pedir("/config").catch(() => null),
      ]);
      if (t !== turno) return;
      cards = mas ? cards.concat(r.cards) : r.cards;
      siguiente = r.siguiente;
      porReenviar = r.por_reenviar;
      if (av) avisos = { n: av.cards.length, hayMas: Boolean(av.siguiente), ultimo: av.cards[0] ?? null };
      if (config?.tipos) tipos = config.tipos;
      // La por_reenviar más reciente puede estar más allá de lo cargado ("Cargar más" la conserva).
      if (!mas) panelExtra = null;
      if (extras && porReenviar > 0 && siguiente && tarjetaPanel(visiblesMosaico())?.estado !== "por_reenviar") {
        const r2 = await pedir("/cards?vista=bandeja&filtro=por_reenviar&limite=1").catch(() => null);
        if (t !== turno) return;
        panelExtra = r2?.cards[0] ?? null;
      }
      error = null;
      ponerBadge(porReenviar);
    } catch (err) {
      if (t !== turno) return;
      error = err;
    }
    cargando = false;
    cargandoMas = false;
    const nueva = JSON.stringify([diaCDMX(new Date()), filtro, modo, cards, siguiente, porReenviar, avisos, panelExtra, tipos, error?.name]);
    if (mas || nueva !== firma) pintar();
    firma = nueva;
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
    if (!soloLectura && d.destinos.length === 1) {
      const clave = d.lista_archivos.map((a) => a.url).join("\n");
      if (archivosPanel?.id !== id || archivosPanel.clave !== clave) archivosPanel = { id, clave, archivos: null, fallo: false };
      precargar(d).then((archivos) => archivos, () => null).then((archivos) => {
        // Solo si sigue siendo la misma tarjeta con los mismos archivos.
        if (archivosPanel?.id !== id || archivosPanel.clave !== clave) return;
        archivosPanel = { id, clave, ...precargaTras(archivosPanel, archivos) };
        actualizarBotones();
      });
    }
    actualizarBotones();
  }

  /** Lo que hace hoy el Reenviar del panel (la máquina de estados está en `accionReenviar`). */
  function accionPanel(c) {
    const mismo = detallePanel?.id === c.id;
    return accionReenviar({
      destinos: c.destinos.length,
      detalle: !mismo ? "cargando" : detallePanel.fallo ? "fallo" : "listo",
      precarga: archivosPanel?.id === c.id ? archivosPanel : null,
    });
  }

  function actualizarBotones() {
    if (!botonesPanel) return;
    const { card: c, reenviar: br, etiqueta, copiar } = botonesPanel;
    copiar.disabled = !(detallePanel?.id === c.id && !detallePanel.fallo);
    if (soloLectura) return;
    const esperar = accionPanel(c) === "esperar";
    br.disabled = esperar;
    etiqueta.textContent = esperar ? "Preparando archivos…" : "Reenviar";
  }

  function tocarReenviar() {
    const c = botonesPanel?.card;
    if (!c || soloLectura) return;
    const accion = accionPanel(c);
    // Con varios destinos (o sin detalle) se reenvía desde el detalle, destino por destino.
    if (accion === "detalle") return ir(rutaTarjeta(c.id));
    const destino = detallePanel.destinos[0].destino;
    if (accion === "respaldo") return respaldo(detallePanel, destino);
    // Dentro del toque y sin esperar nada: Safari solo abre la hoja de compartir así.
    if (accion === "compartir") reenviar(detallePanel, destino, archivosPanel.archivos);
  }

  function dibujarPanel(c, ahora) {
    const kpi = partirKpi(c.kpi);
    const etiqueta = h("span", {}, "Reenviar");
    const reenviarBoton = h("button", { class: "boton", type: "button", onclick: tocarReenviar, disabled: soloLectura },
      icono(TRAZOS.reenviar, 18), etiqueta);
    if (soloLectura) reenviarBoton.title = "Sin conexión: solo lectura";
    const copiar = h("button", { class: "boton boton-borde", type: "button", disabled: true,
      onclick: () => { if (detallePanel?.id === c.id && !detallePanel.fallo) copiarPie(detallePanel); } },
    icono(TRAZOS.copiar, 18), "Copiar pie");
    botonesPanel = { card: c, reenviar: reenviarBoton, etiqueta, copiar };
    return h("section", { class: "panel-navy", "aria-label": "Envío más reciente", "data-id": c.id },
      h("div", { class: "panel-navy-arriba" },
        h("span", { class: "panel-etiqueta" },
          c.nuevo ? h("span", { class: "punto punto-claro", "aria-hidden": "true" }) : null,
          c.nuevo ? "Nuevo · " : null, nombreTipo(c.tipo, tipos)),
        h("span", { class: "panel-hora" }, textoFecha(c.fecha, ahora))),
      h("div", { class: "panel-navy-medio" },
        h("div", { class: "panel-navy-textos" },
          h("h2", { class: "panel-titulo" }, h("a", { href: rutaTarjeta(c.id) }, c.titulo)),
          h("p", { class: "panel-para" }, textoDestinos(c, "Va para"))),
        c.miniatura ? h("img", { class: "panel-mini", src: c.miniatura, alt: "", width: 52, height: 68 }) : null),
      h("div", { class: "panel-cifras" },
        kpi ? h("span", { class: `kpi-grande${kpi.principal.length > 8 ? " kpi-largo" : ""}` }, kpi.principal) : null,
        kpi?.resto ? h("span", { class: "kpi-claro" }, kpi.resto) : null,
        h("span", { class: "panel-archivos" }, resumenArchivos(c.archivos?.por_tipo))),
      h("div", { class: "panel-botones" }, reenviarBoton, copiar));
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
      kpi ? h("span", { class: "tarjeta-kpi" },
        h("span", { class: "kpi-principal" }, kpi.principal),
        kpi.resto ? h("span", { class: "kpi-resto" }, kpi.resto) : null) : null,
      h("span", { class: `pie-tarjeta pie-${pie.estado}` },
        pie.estado === "reenviado" ? icono(TRAZOS.check, 14) : null,
        c.roja ? h("span", { class: "sr" }, "Atrasada: ") : null,
        pie.texto ? h("span", { class: "pie-texto" }, pie.texto) : null,
        h("span", { class: "pie-cuando" }, pie.texto ? ` · ${pie.cuando}` : pie.cuando)));
  }

  function filaAvisos() {
    return h("button", { class: "fila-avisos", type: "button", onclick: () => elegirFiltro("avisos") },
      h("span", { class: "fila-avisos-icono", "aria-hidden": "true" }, icono(TRAZOS.campana, 18)),
      h("span", { class: "fila-avisos-textos" },
        h("span", { class: "fila-avisos-titulo" }, avisos ? textoAvisos(avisos.n, avisos.hayMas) : "Avisos para mí"),
        h("span", { class: "fila-avisos-ultimo" }, avisos?.ultimo?.titulo ?? mensajeFiltro("avisos"))),
      icono(TRAZOS.flecha, 18));
  }

  function mensaje(texto, reintentar = false) {
    return h("div", { class: "panel panel-mensaje" },
      h("p", { class: "texto-suave" }, texto),
      reintentar ? h("button", { class: "boton", type: "button", onclick: () => cargar() }, "Reintentar") : null);
  }

  function dibujarContenido(ahora) {
    if (!cards.length && cargando) return [mensaje("Cargando…")];
    if (!cards.length && error) {
      return [mensaje(error instanceof SinConexion ? "Sin conexión y sin copia guardada de la bandeja." : "No se pudo cargar la bandeja.", true)];
    }
    const partes = [];
    if (error) partes.push(h("p", { class: "nota" }, error instanceof SinConexion ? "Sin conexión: se ve lo último que se cargó." : "No se pudo actualizar la bandeja."));
    if (modo === "mosaico") {
      const p = panelActual();
      const resto = visiblesMosaico().filter((c) => c.id !== p?.id);
      if (p) partes.push(dibujarPanel(p, ahora));
      if (resto.length) partes.push(h("div", { class: "mosaico" }, resto.map((c) => dibujarTarjeta(c, ahora))));
      if (!p && !resto.length) partes.push(mensaje(mensajeFiltro(filtro)));
      if (filtro === "todo") partes.push(filaAvisos());
    } else {
      partes.push(cards.length ? listaPorDia(cards, { tipos, ahora }) : mensaje(mensajeFiltro(filtro)));
    }
    if (siguiente) {
      partes.push(h("button", { class: "boton-mas", type: "button", disabled: cargandoMas, onclick: () => cargar({ mas: true }) },
        cargandoMas ? "Cargando…" : "Cargar más"));
    }
    return partes;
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
    panelExtra = null;
    cargando = true;
    error = null;
    firma = "";
    pintar();
    cargar();
  }

  function alternarModo() {
    modo = modo === "mosaico" ? "lista" : "mosaico";
    try { localStorage.setItem(CLAVE_VISTA, modo); } catch { /* sin almacenamiento */ }
    firma = "";
    pintar();
    cargar();
  }

  function buscar() {
    focoBusqueda = true;
    ir("#/historial");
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
    if (e.detail?.id && e.detail.id === detallePanel?.id) detallePanel = e.detail;
    cargar();
  }
  function limpiar() {
    clearInterval(reloj);
    turno++;
    document.removeEventListener("visibilitychange", alVolver);
    globalThis.removeEventListener("hashchange", alCambiarRuta);
    globalThis.removeEventListener("chasep:tarjeta", alCambiarTarjeta);
  }
  document.addEventListener("visibilitychange", alVolver);
  globalThis.addEventListener("hashchange", alCambiarRuta);
  globalThis.addEventListener("chasep:tarjeta", alCambiarTarjeta);

  pintar();
  cargar();
  return vista;
}
