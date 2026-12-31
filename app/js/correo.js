// Correo (12-dic-2026). Pestaña aparte de los reportes. Importantes (13-dic): lo que Claude marcó, primero, y en el
// lector "¿Era importante? Sí era / No era". Parte 1: conectar Gmail y cuatro secciones (Trabajo,
// Pendientes, Publicidad, Avisos) con filtros de 7 / 30 días y "Solo no leídos". Parte 2: abrir un correo (#/correo/<id>)
// sin marcarlo leído, con Abrir en Gmail, Marcar leído, Pendiente (estrella) y Archivar (pregunta antes, con Deshacer).
// Parte 3: en Publicidad y Avisos, "Seleccionar" varias para archivarlas o mandarlas a la papelera (pregunta antes, con
// Deshacer), y "Darme de baja", que abre el correo en Gmail. Parte 4: "Responder", con "Para" y "Cc" a la vista (los
// arma el Worker). Desde el 14-dic-2026 "Enviar" no pregunta: la app vuelve a la bandeja sin esa conversación y la
// respuesta sale a los 5 s, con "Deshacer" mientras tanto (si la app se va al fondo, sale en ese momento).
// El cuerpo va en un iframe que sirve el Worker con su propia CSP: sin scripts y sin imágenes de internet hasta pedirlas.
// La sección y los filtros se recuerdan mientras la app esté abierta. Se recarga al volver a la app y cada 2 min mientras se ve.
import { pedir, ErrorApi, SinConexion } from "./api.js";
import { API } from "./config.js";
import { ir } from "./rutas.js";
import { obtener } from "./sesion.js";
import { textoFecha, textoFechaHora, textoErrorCarga, controlPintado } from "./logica.js";
import { colaQuitar } from "./pendientes-logica.js";
import {
  SECCIONES_CORREO, rutaMensajes, textoVacioCorreo, textoDominios, textoRemitentes, listaTrabajoDeTexto, enlaceGmail, textoTamano, rutaCorreo, textoEnviando,
  seccionConLote, trozos, textoConfirmarLote, textoLote, opinionNueva, accionDeslizar, textoDeslizar,
  CUENTAS_CORREO, seccionesDe, cuentaDeId, rutaDetalleCorreo, rutaMarcarLeido, enlaceMail, ENLACE_SPARK, ENLACE_MAIL,
  textoPermisosGoogle, filtroCon, filtroCompleto, entraCorreo, dominioDeCorreo, entradaFiltro,
} from "./correo-logica.js";
import { h, icono, aviso } from "./ui.js";
import { seguirCorreo } from "./seguimientos.js";
import { borradorSeguir } from "./seguimientos-logica.js";
import { botonCargarMas, mensajePanel, esqueleto } from "./lista.js";

const RECARGA_MS = 120000;
const VIDA_LINK_MS = 9 * 60000; // el state de Google vale 10 min
const ESTRELLA = ["M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"];
const SOBRE = ["M3 6h18v12H3z", "M3 7l9 6 9-6"];
const REGRESAR = ["M15 6l-6 6 6 6"];
const ABRIR = ["M14 4h6v6", "M20 4l-9 9", "M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"];
const ARCHIVAR = ["M3 5h18v4H3z", "M5 9v10h14V9", "M10 13h4"];
const RESPONDER = ["M9 14L4 9l5-5", "M4 9h11a5 5 0 0 1 5 5v5"];
const PALOMITA = ["M5 12l5 5 9-10"];
const PAPELERA = ["M4 7h16", "M9 7V4h6v3", "M6 7l1 13h10l1-13"];
const BAJA = ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M6 6l12 12"];
const CLIP = ["M21 11l-8.5 8.5a5 5 0 0 1-7-7L14 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L15 7"];

// Se conservan al cambiar de pestaña (la vista se vuelve a crear).
// Importantes (lo que Claude marcó) es la primera sección y la que abre.
// iCloud (13-dic-2026): la cuenta es la pestaña de arriba; cada cuenta recuerda su sección.
const filtros = { cuenta: "gmail", seccion: "importantes", dias: 7, noLeidos: false };
const seccionPorCuenta = { gmail: "importantes", icloud: "importantes" };

/** El inicio abre el Correo de Gmail en una sección (Importantes o Trabajo): se fija antes de ir a #/correo. */
export function abrirSeccionCorreo(seccion) {
  if (SECCIONES_CORREO.some((s) => s.id === seccion)) {
    filtros.cuenta = "gmail";
    filtros.seccion = seccionPorCuenta.gmail = seccion;
  }
}

/** Pide el link de "Conectar Gmail" y lo pone en `enlace` (un <a>): así el toque abre Google sin bloqueo de ventanas. */
function prepararConexion(enlace, nota) {
  let pedido = 0;
  async function renovar() {
    enlace.removeAttribute("href");
    enlace.setAttribute("aria-disabled", "true");
    try {
      const { url } = await pedir("/correo/conectar", { metodo: "POST" });
      enlace.href = url;
      enlace.removeAttribute("aria-disabled");
      pedido = Date.now();
    } catch (err) {
      nota.textContent = err instanceof SinConexion ? "Sin conexión: no se puede conectar ahora." : "No se pudo preparar la conexión con Google.";
    }
  }
  enlace.addEventListener("click", (e) => {
    if (!enlace.href || Date.now() - pedido > VIDA_LINK_MS) {
      e.preventDefault();
      renovar();
      aviso("Preparando la conexión, vuelve a tocar");
      return;
    }
    // El link es de un solo uso: el siguiente toque pide uno nuevo.
    setTimeout(renovar, 1000);
  });
  renovar();
}

function panelConectar({ configurado, soloLectura }) {
  if (!configurado) {
    return h("div", { class: "panel panel-mensaje" },
      h("p", { class: "texto-suave" }, "Falta configurar Google en el Worker. Cuando termines los pasos de Google Cloud, aquí aparece «Conectar Gmail»."));
  }
  if (soloLectura) return mensajePanel("Sin conexión: conecta Gmail cuando vuelva la red.");
  const nota = h("p", { class: "ayuda-pie" },
    "Google te pedirá permiso. Después de darlo, cierra esa ventana y vuelve aquí. La app solo envía, archiva o borra cuando tú lo confirmas.");
  const enlace = h("a", { class: "boton boton-icono boton-enlace", target: "_blank", rel: "noopener" }, icono(SOBRE, 20), "Conectar Gmail");
  prepararConexion(enlace, nota);
  return h("div", { class: "panel panel-mensaje panel-conectar" },
    h("p", { class: "hoja-texto" }, "Conecta tu Gmail para ver aquí tu correo de trabajo, pendientes, publicidad y avisos."),
    enlace,
    nota);
}

function filaCorreo(m, { seccion, ahora, eligiendo = false, elegido = false, alTocar = null }) {
  const partes = [
    eligiendo ? h("span", { class: `correo-check${elegido ? " elegido" : ""}`, "aria-hidden": "true" }, elegido ? icono(PALOMITA, 14) : null) : null,
    h("div", { class: "fila-textos" },
      h("div", { class: "fila-arriba" },
        h("span", { class: "fila-titulo", title: m.de.correo }, m.de.nombre),
        m.estrella && seccion !== "pendientes" ? h("span", { class: "correo-estrella", "aria-label": "Pendiente" }, icono(ESTRELLA, 14)) : null),
      h("span", { class: "correo-asunto" }, m.asunto),
      // En Importantes, en vez del extracto va la razón de Claude; "No era" la deja en gris.
      seccion === "importantes"
        ? h("span", { class: "fila-sub correo-razon" }, m.opinion === "no" ? `No era · ${m.razon ?? ""}` : m.razon ?? "")
        : m.extracto ? h("span", { class: "fila-sub" }, m.extracto) : null),
    h("div", { class: "fila-lado" },
      h("span", { class: "fila-hora" }, textoFecha(m.fecha, ahora)),
      m.no_leido ? h("span", { class: "punto", "aria-label": "Sin leer" }) : null),
  ];
  const clase = `fila fila-correo${m.no_leido ? " no-leido" : ""}${m.opinion === "no" ? " descartado" : ""}`;
  // Al seleccionar, tocar la fila la marca o desmarca (no abre el correo).
  if (eligiendo) return h("button", { class: `${clase} eligiendo`, type: "button", "aria-pressed": String(elegido), "data-id": m.id, onclick: alTocar }, partes);
  return h("a", { class: clase, href: rutaCorreo(m.id), "data-id": m.id }, partes);
}

/**
 * Deslizar la fila a la derecha (dedo o mouse): pasado el umbral, `alSoltar(accion)` marca leído o no leído. El
 * desplazamiento vertical sigue siendo del navegador (touch-action: pan-y); un deslizado no abre el correo.
 */
function hacerDeslizable(fila, m, alSoltar) {
  let inicio = null; // { x, y, id }
  let dx = 0;
  let movida = false;
  const mover = (x) => {
    dx = Math.max(0, x);
    fila.style.setProperty("transform", dx ? `translateX(${dx}px)` : "");
    fila.classList.toggle("deslizando", dx > 0);
    fila.classList.toggle("listo", accionDeslizar(dx, m.no_leido) !== null);
  };
  fila.dataset.accion = textoDeslizar(m.no_leido);
  // Con mouse, arrastrar un link lo saca como "link arrastrado" y corta el gesto.
  fila.setAttribute("draggable", "false");
  fila.addEventListener("dragstart", (e) => e.preventDefault());
  fila.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    inicio = { x: e.clientX, y: e.clientY, id: e.pointerId };
    dx = 0;
    movida = false;
  });
  fila.addEventListener("pointermove", (e) => {
    if (!inicio || e.pointerId !== inicio.id) return;
    const x = e.clientX - inicio.x;
    if (!movida) {
      if (Math.abs(e.clientY - inicio.y) > 10 && Math.abs(e.clientY - inicio.y) > Math.abs(x)) { inicio = null; return; }
      if (x < 10) return;
      movida = true;
      try { fila.setPointerCapture?.(e.pointerId); } catch { /* sin puntero activo (eventos simulados): sigue sin captura */ }
    }
    mover(x);
  });
  const soltar = () => {
    if (!inicio) return;
    inicio = null;
    const accion = movida ? accionDeslizar(dx, m.no_leido) : null;
    fila.classList.add("regresando");
    mover(0);
    setTimeout(() => fila.classList.remove("regresando"), 200);
    if (accion) alSoltar(accion);
  };
  fila.addEventListener("pointerup", soltar);
  fila.addEventListener("pointercancel", () => { movida = false; soltar(); });
  // Un deslizado no es un toque: no abre el correo.
  fila.addEventListener("click", (e) => { if (movida) { e.preventDefault(); movida = false; } });
  fila.classList.add("deslizable");
  return fila;
}

const CLAVE_ICLOUD_CERRADO = "chasep.icloud-sin-conexion";
const TEXTO_ICLOUD_CERRADO = "iCloud no está conectado: desde el 22-dic ya no acepta la contraseña de app. Aquí ves la lista, pero el correo se abre en Spark o en Mail.";

/** Recuerda en este equipo que iCloud rechazó la contraseña (se borra en cuanto un correo de iCloud abre bien). */
function marcarIcloudSinConexion(si) {
  try { if (si) localStorage.setItem(CLAVE_ICLOUD_CERRADO, "1"); else localStorage.removeItem(CLAVE_ICLOUD_CERRADO); } catch { /* sin almacenamiento */ }
}
function icloudSinConexion() {
  try { return localStorage.getItem(CLAVE_ICLOUD_CERRADO) === "1"; } catch { return false; }
}

/** Un correo de iCloud que no se puede abrir: de quién y qué asunto (para buscarlo) y botones a Spark y Mail. */
function panelIcloudCerrado(m) {
  return h("section", { class: "panel correo-conectar" },
    h("h2", { class: "correo-subtitulo" }, "Este correo se abre en Spark o en Mail"),
    h("p", { class: "texto-suave" }, "iCloud no está conectado a la app desde el 22-dic: ya no acepta la contraseña de app, así que el correo no se puede leer aquí."),
    m ? h("p", { class: "correo-para" }, h("strong", {}, m.de?.nombre || m.de?.correo || ""), m.asunto ? ` · ${m.asunto}` : null) : null,
    h("div", { class: "correo-acciones" },
      h("a", { class: "boton-chico", href: ENLACE_SPARK }, icono(ABRIR, 16), "Abrir en Spark"),
      h("a", { class: "boton-chico", href: ENLACE_MAIL }, icono(ABRIR, 16), "Abrir en Mail")));
}

/** iCloud sin secretos (o con una contraseña de app que ya no vale): qué falta, sin botón (los secretos los pone Alejandro). */
function panelIcloud({ rechazado }) {
  return h("section", { class: "panel correo-conectar" },
    h("h2", { class: "correo-subtitulo" }, rechazado ? "iCloud no aceptó la contraseña" : "iCloud no está conectado"),
    h("p", { class: "texto-suave" }, rechazado
      ? "La contraseña de app ya no vale (desde el 22-dic). Mientras, tus correos de iCloud se abren en Spark o en Mail. Para volver a verlos aquí: una contraseña de app nueva de account.apple.com, guardada en el Worker como ICLOUD_CLAVE_APP."
      : "Faltan ICLOUD_USUARIO e ICLOUD_CLAVE_APP en el Worker."));
}

/** Aviso abajo con un botón (Deshacer). Se quita solo a los `duraMs` (8 s) o al tocar el botón. */
function avisoConAccion(texto, boton, alPulsar, duraMs = 8000) {
  document.querySelector(".aviso")?.remove();
  const el = h("div", { class: "aviso aviso-accion", role: "status" }, h("span", {}, texto),
    h("button", { class: "aviso-boton", type: "button", onclick: () => { el.remove(); alPulsar(); } }, boton));
  document.body.append(el);
  setTimeout(() => el.remove(), duraMs);
  return el;
}

const ESPERA_ENVIO_MS = 5000;

export function vistaCorreo({ soloLectura = false, id = null } = {}) {
  let estado = null; // GET /correo/estado
  let mensajes = [];
  let siguiente = null;
  let sinLista = false;
  let sinClaude = false; // Importantes: el Worker todavía no tiene la llave de Claude
  let cargando = true;
  let cargandoMas = false;
  let error = null;
  let reintentos = 0;
  let turno = 0;
  // Parte 3: seleccionar varias conversaciones (Publicidad y Avisos) para archivarlas o mandarlas a la papelera.
  let eligiendo = false;
  let elegidos = new Set(); // hilos
  let confirmandoLote = null; // "archivar" | "papelera"
  let ocupadoLote = false;
  let scrollLista = 0;
  let listaVieja = false; // algo cambió desde el lector: al regresar, la lista se recarga
  const pintado = controlPintado();

  // El correo abierto (lector).
  let abierto = null; // id
  let detalle = null;
  let errorLector = null;
  let imagenes = false;
  let confirmandoArchivar = false;
  let confirmandoFiltro = false; // "No ver más": solo este remitente o todo su dominio
  let ocupado = false;
  let turnoLector = 0;
  // Parte 4: responder. "Para" y "Cc" siempre a la vista; desde el 14-dic-2026 "Enviar" no pregunta: la app
  // regresa a la bandeja (sin esa conversación) y la respuesta sale a los 5 s, con "Deshacer" mientras tanto.
  let respuesta = null; // { abierta, texto, todos }
  let cajaRespuesta = null;
  let borrador = null; // { id, texto, todos }: vuelve a la caja al abrir ese correo (Deshacer o un envío que falló)
  const ocultos = new Set(); // hilos respondidos (o saliendo) en esta visita: no se pintan en la lista
  const porEnviar = new Map(); // hilo -> { cuerpo, id, texto, todos }
  const colaEnvio = colaQuitar({ esperarMs: ESPERA_ENVIO_MS, enviar: (hilo) => salirRespuesta(hilo) });

  const subtitulo = h("span", { class: "subtitulo" }, " ");
  // Las dos cuentas, como pestañas.
  const pestanas = CUENTAS_CORREO.map((x) =>
    h("button", { class: "correo-cuenta", type: "button", role: "tab", onclick: () => elegirCuenta(x.id) }, x.etiqueta));
  const barraCuentas = h("div", { class: "correo-cuentas", role: "tablist", "aria-label": "Cuenta" }, pestanas);
  const grupoSecciones = h("div", { class: "filtros", role: "group", "aria-label": "Sección" });
  const chip7 = h("button", { class: "chip", type: "button", onclick: () => elegir({ dias: 7 }) }, "7 días");
  const chip30 = h("button", { class: "chip", type: "button", onclick: () => elegir({ dias: 30 }) }, "30 días");
  const chipNoLeidos = h("button", { class: "chip", type: "button", onclick: () => elegir({ noLeidos: !filtros.noLeidos }) }, "Solo no leídos");
  const controles = h("div", { class: "correo-controles" },
    grupoSecciones,
    h("div", { class: "filtros filtros-correo", role: "group", "aria-label": "Filtros" }, chip7, chip30, chipNoLeidos));
  const contenido = h("div", { class: "correo-contenido" });
  const lista = h("div", { class: "correo-lista" },
    h("header", { class: "encabezado" },
      h("span", { class: "marca" }, "CHASEP REPORTES"),
      h("h1", { class: "titulo" }, "Correo"),
      subtitulo),
    barraCuentas,
    controles,
    contenido);
  const lector = h("div", { class: "correo-lector", hidden: true });
  const vista = h("section", { class: "vista correo" }, lista, lector);

  async function cargar({ mas = false } = {}) {
    if (mas && (!siguiente || cargandoMas)) return;
    const t = ++turno;
    cargandoMas = mas;
    if (mas) { pintado.alEmpezarMas(); pintar(); }
    try {
      if (!estado?.conectado || !mas) {
        const icloud = filtros.cuenta === "icloud";
        const e = await pedir(icloud ? "/correo/icloud/estado" : "/correo/estado");
        if (t !== turno) return;
        estado = icloud ? { configurado: e.configurado, conectado: e.configurado, correo: e.correo, cuenta: "icloud" } : { ...e, cuenta: "gmail" };
        if (icloud && e.desde_mac) marcarIcloudSinConexion(false); // ya se lee desde la Mac mini: la nota de Spark sobra
      }
      if (estado.conectado) {
        const r = await pedir(rutaMensajes({ ...filtros, pagina: mas ? siguiente : null }));
        if (t !== turno) return;
        const nuevos = r.mensajes.filter((m) => !ocultos.has(m.hilo));
        mensajes = mas ? mensajes.concat(nuevos) : nuevos;
        siguiente = r.siguiente ?? null;
        sinLista = Boolean(r.sin_lista);
        sinClaude = r.activo === false;
      }
      error = null;
      reintentos = 0;
    } catch (err) {
      if (t !== turno) return;
      // 409: Google ya no acepta el permiso (se quitó en la cuenta): la app vuelve a ofrecer "Conectar Gmail".
      // En iCloud: la contraseña de app ya no vale.
      if (err instanceof ErrorApi && err.estado === 409) estado = { ...estado, conectado: false, correo: null, rechazado: true };
      else error = err;
    }
    cargando = false;
    cargandoMas = false;
    if (pintado.alTerminar(JSON.stringify([estado, filtros, mensajes, siguiente, sinLista, sinClaude, error?.name, reintentos]))) pintar();
  }

  function elegir(cambio) {
    const antes = JSON.stringify(filtros);
    Object.assign(filtros, cambio);
    if (JSON.stringify(filtros) === antes) return;
    salirDeSeleccion();
    mensajes = [];
    siguiente = null;
    cargando = true;
    pintado.invalidar();
    pintar();
    cargar();
  }

  function reintentar() {
    reintentos++;
    cargando = true;
    error = null;
    pintado.invalidar();
    pintar();
    cargar();
  }

  function elegirCuenta(cuenta) {
    if (cuenta === filtros.cuenta) return;
    seccionPorCuenta[filtros.cuenta] = filtros.seccion;
    filtros.cuenta = cuenta;
    filtros.seccion = seccionPorCuenta[cuenta];
    estado = null;
    salirDeSeleccion();
    mensajes = [];
    siguiente = null;
    error = null;
    cargando = true;
    pintado.invalidar();
    pintar();
    cargar();
  }

  function salirDeSeleccion() {
    eligiendo = false;
    elegidos = new Set();
    confirmandoLote = null;
  }

  function repintarLista() {
    pintado.invalidar();
    pintar();
  }

  async function aplicarLote(accion) {
    const hilos = [...elegidos];
    ocupadoLote = true;
    repintarLista();
    const hechos = [];
    const fallidos = [];
    let fallo = null;
    try {
      for (const parte of trozos(hilos)) {
        const r = await pedir("/correo/lote", { metodo: "POST", cuerpo: { hilos: parte, accion } });
        hechos.push(...r.hechos);
        fallidos.push(...r.fallidos);
      }
    } catch (err) {
      fallo = err;
    }
    ocupadoLote = false;
    if (fallo instanceof ErrorApi && fallo.estado === 409) {
      salirDeSeleccion();
      estado = { ...estado, conectado: false, correo: null };
      return repintarLista();
    }
    const listos = new Set(hechos);
    mensajes = mensajes.filter((m) => !listos.has(m.hilo));
    // Lo que no se pudo queda seleccionado, para reintentarlo.
    const pendientes = hilos.filter((x) => !listos.has(x));
    elegidos = new Set(pendientes);
    eligiendo = pendientes.length > 0;
    confirmandoLote = null;
    repintarLista();
    if (!hechos.length) {
      aviso(fallo instanceof SinConexion ? "Sin conexión: no se cambió nada" : "Gmail no respondió: no se cambió nada");
      return;
    }
    const reverso = accion === "papelera" ? "sacar_papelera" : "recibidos";
    avisoConAccion(textoLote(accion, hechos.length, pendientes.length), "Deshacer", async () => {
      try {
        for (const parte of trozos(hechos)) await pedir("/correo/lote", { metodo: "POST", cuerpo: { hilos: parte, accion: reverso } });
        aviso("Regresaron al Recibidos");
      } catch {
        aviso(accion === "papelera" ? "No se pudo deshacer: búscalas en Gmail, en la Papelera" : "No se pudo deshacer: búscalas en Gmail, en Todos");
      }
      cargar();
    });
  }

  // Deslizar: marca leído (o no leído) la conversación en Gmail. Se ve al momento; si Gmail falla, regresa como estaba.
  async function marcarDeslizado(m, accion) {
    const leido = accion === "leido";
    const antes = m.no_leido;
    const delHilo = mensajes.filter((x) => x.hilo === m.hilo); // en iCloud, hilo = id
    for (const x of delHilo) x.no_leido = !leido;
    repintarLista();
    try {
      await pedir(rutaMarcarLeido(m), { metodo: "PATCH", cuerpo: { leido } });
      aviso(leido ? "Marcado como leído" : "Marcado como no leído");
    } catch (err) {
      for (const x of delHilo) x.no_leido = antes;
      repintarLista();
      if (err instanceof ErrorApi && err.estado === 409) {
        estado = { ...estado, conectado: false, correo: null };
        return repintarLista();
      }
      const donde = filtros.cuenta === "icloud" ? "iCloud" : "Gmail";
      aviso(err instanceof SinConexion ? "Sin conexión: no se cambió nada" : err instanceof ErrorApi && err.estado === 404 ? `Ese correo ya no existe en ${donde}` : `${donde} no respondió: no se cambió nada`);
    }
  }

  function barraLote() {
    if (soloLectura || !seccionConLote(filtros.seccion)) return null;
    if (!eligiendo) {
      return h("div", { class: "correo-lote" },
        h("button", { class: "boton-chico", type: "button", onclick: () => { eligiendo = true; repintarLista(); } }, icono(PALOMITA, 16), "Seleccionar"));
    }
    const n = elegidos.size;
    const todos = mensajes.length > 0 && mensajes.every((m) => elegidos.has(m.hilo));
    const sinNada = n === 0 || ocupadoLote;
    const barra = h("div", { class: "correo-lote", role: "group", "aria-label": "Seleccionados" },
      h("span", { class: "correo-lote-cuenta", "aria-live": "polite" }, n === 1 ? "1 seleccionada" : `${n} seleccionadas`),
      h("button", { class: "boton-chico", type: "button", disabled: ocupadoLote,
        onclick: () => { elegidos = todos ? new Set() : new Set(mensajes.map((m) => m.hilo)); confirmandoLote = null; repintarLista(); } },
      todos ? "Ninguna" : "Todas"),
      h("button", { class: "boton-chico", type: "button", disabled: sinNada, onclick: () => { confirmandoLote = "archivar"; repintarLista(); } }, icono(ARCHIVAR, 16), "Archivar"),
      h("button", { class: "boton-chico", type: "button", disabled: sinNada, onclick: () => { confirmandoLote = "papelera"; repintarLista(); } }, icono(PAPELERA, 16), "Papelera"),
      h("button", { class: "boton-chico", type: "button", disabled: ocupadoLote, onclick: () => { salirDeSeleccion(); repintarLista(); } }, "Cancelar"));
    if (!confirmandoLote || !n) return barra;
    return [barra, h("div", { class: "fila-destino confirmar", role: "group", "aria-label": "Confirmar" },
      h("p", { class: "hoja-texto" }, textoConfirmarLote(confirmandoLote, n)),
      h("div", { class: "hoja-botones" },
        h("button", { class: "boton", type: "button", disabled: ocupadoLote, onclick: () => aplicarLote(confirmandoLote) },
          ocupadoLote ? "Un momento…" : confirmandoLote === "papelera" ? "Sí, a la papelera" : "Sí, archivar"),
        h("button", { class: "boton boton-claro", type: "button", disabled: ocupadoLote, onclick: () => { confirmandoLote = null; repintarLista(); } }, "Cancelar")))];
  }

  function dibujarContenido(ahora) {
    if (!estado && error) {
      return [mensajePanel(textoErrorCarga("el correo", error instanceof SinConexion, reintentos, false), { alReintentar: reintentar })];
    }
    if (!estado) return [esqueleto()];
    if (!estado.conectado) {
      return [estado.cuenta === "icloud" ? panelIcloud({ rechazado: Boolean(estado.rechazado) }) : panelConectar({ configurado: estado.configurado, soloLectura })];
    }
    if (!mensajes.length && cargando) return [esqueleto()];
    if (!mensajes.length && error) {
      return [mensajePanel(textoErrorCarga("el correo", error instanceof SinConexion, reintentos, false), { alReintentar: reintentar })];
    }
    const notaIcloud = filtros.cuenta === "icloud" && icloudSinConexion() ? h("p", { class: "nota fin-aviso" }, TEXTO_ICLOUD_CERRADO) : null;
    if (!mensajes.length) return [notaIcloud, mensajePanel(textoVacioCorreo(filtros.seccion, { ...filtros, sinLista, sinClaude }))].filter(Boolean);
    const partes = [];
    if (error) partes.push(h("p", { class: "nota" }, error instanceof SinConexion ? "Sin conexión: se ve lo último que se cargó." : "No se pudo actualizar el correo."));
    if (filtros.seccion === "pendientes") partes.push(h("p", { class: "nota" }, "Pendientes: los de estrella, de cualquier fecha."));
    if (filtros.seccion === "importantes") partes.push(h("p", { class: "nota" }, "Claude revisa el correo nuevo cada 10 minutos."));
    if (notaIcloud) partes.push(notaIcloud);
    if (filtros.cuenta === "icloud" && filtros.seccion !== "importantes") partes.push(h("p", { class: "nota" }, "Todas tus carpetas de iCloud. Desliza un correo a la derecha para marcarlo leído."));
    partes.push(...[barraLote()].flat().filter(Boolean));
    const conLote = eligiendo && seccionConLote(filtros.seccion);
    partes.push(h("div", { class: "lista lista-correo" }, mensajes.map((m) => {
      const fila = filaCorreo(m, {
        seccion: filtros.seccion,
        ahora,
        eligiendo: conLote,
        elegido: elegidos.has(m.hilo),
        alTocar: () => {
          if (ocupadoLote) return;
          if (elegidos.has(m.hilo)) elegidos.delete(m.hilo); else elegidos.add(m.hilo);
          confirmandoLote = null;
          repintarLista();
        },
      });
      return conLote || soloLectura ? fila : hacerDeslizable(fila, m, (accion) => marcarDeslizado(m, accion));
    })));
    if (siguiente) partes.push(botonCargarMas({ cargando: cargandoMas, alPulsar: () => cargar({ mas: true }) }));
    return partes;
  }

  function pintar() {
    const conectado = Boolean(estado?.conectado);
    subtitulo.textContent = conectado ? estado.correo : " ";
    controles.hidden = !conectado;
    pestanas.forEach((b, i) => b.setAttribute("aria-selected", String(CUENTAS_CORREO[i].id === filtros.cuenta)));
    grupoSecciones.replaceChildren(...seccionesDe(filtros.cuenta).map((x) => h("button", {
      class: "chip", type: "button", "aria-pressed": String(x.id === filtros.seccion), onclick: () => elegir({ seccion: x.id }),
    }, x.etiqueta)));
    chip7.setAttribute("aria-pressed", String(filtros.dias === 7));
    chip30.setAttribute("aria-pressed", String(filtros.dias === 30));
    // Pendientes no tiene límite de días: los botones de días se apagan ahí.
    chip7.disabled = chip30.disabled = filtros.seccion === "pendientes";
    chipNoLeidos.setAttribute("aria-pressed", String(filtros.noLeidos));
    contenido.replaceChildren(...dibujarContenido(new Date()));
  }

  // --- Lector: un correo abierto. Leerlo no lo marca como leído; los botones sí cambian Gmail.

  function actualizarEnLista(cambio) {
    const m = mensajes.find((x) => x.hilo === detalle?.hilo);
    if (m) Object.assign(m, cambio);
    listaVieja = true;
  }

  async function abrir(idCorreo, { conImagenes = false } = {}) {
    const t = ++turnoLector;
    // Un aviso de iCloud abre el correo en su cuenta: al regresar, la lista es la de iCloud.
    if (cuentaDeId(idCorreo) !== filtros.cuenta) elegirCuenta(cuentaDeId(idCorreo));
    if (abierto !== idCorreo) {
      if (lector.hidden) scrollLista = window.scrollY;
      abierto = idCorreo;
      detalle = null;
      imagenes = false;
      confirmandoArchivar = false;
      confirmandoFiltro = false;
      respuesta = null;
      lista.hidden = true;
      lector.hidden = false;
      window.scrollTo(0, 0);
    }
    errorLector = null;
    pintarLector();
    try {
      const d = await pedir(rutaDetalleCorreo(idCorreo));
      if (t !== turnoLector) return;
      detalle = d;
      if (cuentaDeId(idCorreo) === "icloud") marcarIcloudSinConexion(false);
      imagenes = conImagenes;
      if (borrador?.id === idCorreo && d.respuesta) {
        respuesta = { abierta: true, texto: borrador.texto, todos: borrador.todos };
        borrador = null;
      }
    } catch (err) {
      if (t !== turnoLector) return;
      if (err instanceof ErrorApi && err.estado === 409 && cuentaDeId(idCorreo) === "icloud") {
        // iCloud ya no acepta la contraseña de app: se dice claro y se ofrece abrirlo en Spark o en Mail.
        marcarIcloudSinConexion(true);
        errorLector = err;
        pintarLector();
        listaVieja = true; // al regresar, la lista se pinta con la nota de arriba
        return;
      }
      if (err instanceof ErrorApi && err.estado === 409) {
        estado = { ...estado, conectado: false, correo: null };
        ir("#/correo");
        return;
      }
      errorLector = err;
    }
    pintarLector();
  }

  function cerrar() {
    turnoLector++;
    abierto = null;
    detalle = null;
    lector.hidden = true;
    lista.hidden = false;
    lector.replaceChildren();
    window.scrollTo(0, scrollLista);
    if (listaVieja) { listaVieja = false; pintar(); cargar(); }
  }

  async function cambiar(cuerpo, alTerminar) {
    if (ocupado || !detalle) return false;
    ocupado = true;
    pintarLector();
    try {
      await pedir(rutaMarcarLeido(detalle), { metodo: "PATCH", cuerpo });
      alTerminar();
      return true;
    } catch (err) {
      const donde = cuentaDeId(detalle.id) === "icloud" ? "iCloud" : "Gmail";
      aviso(err instanceof SinConexion ? "Sin conexión: no se cambió nada" : err instanceof ErrorApi && err.estado === 404 ? `Ese correo ya no existe en ${donde}` : `${donde} no respondió: no se cambió nada`);
      return false;
    } finally {
      ocupado = false;
      pintarLector();
    }
  }

  const alternarLeido = () => {
    const leido = detalle.no_leido;
    cambiar({ leido }, () => {
      detalle.no_leido = !leido;
      actualizarEnLista({ no_leido: !leido });
      aviso(leido ? "Marcado como leído" : "Marcado como no leído");
    });
  };

  const alternarPendiente = () => {
    const poner = !detalle.estrella;
    cambiar(poner ? { estrella: true, mensaje: detalle.id } : { estrella: false }, () => {
      detalle.estrella = poner;
      actualizarEnLista({ estrella: poner });
      aviso(poner ? "Agregado a Pendientes" : "Quitado de Pendientes");
    });
  };

  async function archivar() {
    const hilo = detalle.hilo;
    const ok = await cambiar({ recibidos: false }, () => {});
    if (!ok) return;
    if (filtros.seccion !== "pendientes") mensajes = mensajes.filter((m) => m.hilo !== hilo);
    listaVieja = true;
    ir("#/correo");
    avisoConAccion("Conversación archivada", "Deshacer", async () => {
      try {
        await pedir(`/correo/hilos/${encodeURIComponent(hilo)}`, { metodo: "PATCH", cuerpo: { recibidos: true } });
        aviso("Regresó al Recibidos");
      } catch {
        aviso("No se pudo deshacer: búscalo en Gmail, en Todos");
      }
      cargar();
    });
  }

  // "¿Era importante?": la razón de Claude y Sí era / No era. Lo que diga Alejandro viaja como ejemplo a Claude.
  let opinando = false;
  async function opinar(tocada) {
    const imp = detalle?.importancia;
    if (!imp || opinando) return;
    const nueva = opinionNueva(imp.opinion, tocada);
    opinando = true;
    pintarLector();
    try {
      await pedir(`/correo/importantes/${encodeURIComponent(detalle.id)}`, { metodo: "PATCH", cuerpo: { opinion: nueva } });
      imp.opinion = nueva;
      const m = mensajes.find((x) => x.id === detalle.id);
      if (m) m.opinion = nueva;
      if (filtros.seccion === "importantes") listaVieja = true;
      aviso(nueva === null ? "Quité tu respuesta" : "Anotado: Claude lo toma en cuenta");
    } catch (err) {
      aviso(err instanceof SinConexion ? "Sin conexión: no se guardó" : "No se pudo guardar tu respuesta");
    } finally {
      opinando = false;
      pintarLector();
    }
  }

  function panelImportancia() {
    const imp = detalle?.importancia;
    if (!imp) return null;
    const boton = (valor, texto) => h("button", {
      class: `boton-chico${imp.opinion === valor ? " activo" : ""}`, type: "button", "aria-pressed": String(imp.opinion === valor),
      disabled: soloLectura || opinando, onclick: () => opinar(valor),
    }, texto);
    return h("div", { class: "correo-importancia", role: "group", "aria-label": "¿Era importante?" },
      h("p", { class: "correo-importancia-texto" }, h("strong", {}, imp.importante ? "Importante" : "No importante"), imp.razon ? ` · ${imp.razon}` : null),
      h("div", { class: "correo-importancia-botones" },
        h("span", { class: "correo-importancia-pregunta" }, "¿Era importante?"),
        boton("si", "Sí era"),
        boton("no", "No era")));
  }

  /** "Seguir" (30-dic-2026): abre Mis avisos con "<remitente>: <asunto>" en el cuadro de Seguir correos. */
  function botonSeguir(d) {
    return soloLectura ? null : h("button", { class: "boton-chico", type: "button", onclick: () => seguirCorreo(borradorSeguir(d.de, d.asunto)) }, "Seguir");
  }

  function botonesLector() {
    const d = detalle;
    const sinCambios = soloLectura || ocupado;
    if (cuentaDeId(d.id) === "icloud") {
      // iCloud: solo lectura más leído / no leído. "Abrir en Mail" lleva al correo en la app Mail.
      const mail = enlaceMail(d.message_id);
      return h("div", { class: "correo-acciones" },
        mail ? h("a", { class: "boton-chico", href: mail }, icono(ABRIR, 16), "Abrir en Mail") : null,
        h("button", { class: "boton-chico", type: "button", disabled: sinCambios, onclick: alternarLeido }, d.no_leido ? "Marcar leído" : "Marcar no leído"),
        botonSeguir(d));
    }
    const botones = h("div", { class: "correo-acciones" },
      d.respuesta?.para.length && !respuesta?.abierta
        ? h("button", { class: "boton-chico", type: "button", disabled: soloLectura, onclick: abrirRespuesta }, icono(RESPONDER, 16), "Responder")
        : null,
      h("a", { class: "boton-chico", href: enlaceGmail(estado?.correo, d.hilo), target: "_blank", rel: "noopener" }, icono(ABRIR, 16), "Abrir en Gmail"),
      // Darme de baja: Gmail muestra "Anular suscripción" junto al remitente; la app no se da de baja por su cuenta.
      d.baja || seccionConLote(filtros.seccion)
        ? h("a", { class: "boton-chico", href: enlaceGmail(estado?.correo, d.hilo), target: "_blank", rel: "noopener",
          onclick: () => aviso("En Gmail, toca “Anular suscripción” junto al remitente") }, icono(BAJA, 16), "Darme de baja")
        : null,
      h("button", { class: "boton-chico", type: "button", disabled: sinCambios, onclick: alternarLeido }, d.no_leido ? "Marcar leído" : "Marcar no leído"),
      h("button", { class: `boton-chico${d.estrella ? " activo" : ""}`, type: "button", disabled: sinCambios, "aria-pressed": String(d.estrella), onclick: alternarPendiente },
        icono(ESTRELLA, 16), d.estrella ? "Quitar de Pendientes" : "Pendiente"),
      d.en_recibidos
        ? h("button", { class: "boton-chico", type: "button", disabled: sinCambios, onclick: () => { confirmandoArchivar = true; pintarLector(); } }, icono(ARCHIVAR, 16), "Archivar")
        : null,
      d.de?.correo
        ? h("button", { class: "boton-chico", type: "button", disabled: sinCambios, onclick: () => { confirmandoFiltro = true; confirmandoArchivar = false; pintarLector(); } }, "No ver más")
        : null,
      botonSeguir(d));
    if (confirmandoFiltro) {
      const correoDe = d.de.correo;
      const dominio = dominioDeCorreo(correoDe);
      return [botones, h("div", { class: "fila-destino confirmar", role: "group", "aria-label": "No ver más" },
        h("p", { class: "hoja-texto" }, "¿Qué ya no quieres ver en la app? En Gmail no cambia nada; lo vuelves a prender en Ajustes › Correo."),
        h("div", { class: "hoja-botones" },
          h("button", { class: "boton", type: "button", disabled: ocupado, onclick: () => noVerMas({ tipo: "remitente", valor: correoDe }) }, `Solo ${correoDe}`),
          h("button", { class: "boton", type: "button", disabled: ocupado, onclick: () => noVerMas({ tipo: "dominio", valor: dominio }) }, `Todo de ${dominio}`),
          h("button", { class: "boton boton-claro", type: "button", onclick: () => { confirmandoFiltro = false; pintarLector(); } }, "Cancelar")))];
    }
    if (!confirmandoArchivar) return botones;
    return [botones, h("div", { class: "fila-destino confirmar", role: "group", "aria-label": "Archivar" },
      h("p", { class: "hoja-texto" }, "¿Archivar esta conversación? Sale del Recibidos; sigue en Gmail, en Todos."),
      h("div", { class: "hoja-botones" },
        h("button", { class: "boton", type: "button", disabled: ocupado, onclick: archivar }, "Sí, archivar"),
        h("button", { class: "boton boton-claro", type: "button", onclick: () => { confirmandoArchivar = false; pintarLector(); } }, "Cancelar")))];
  }

  /** "No ver más": guarda el filtro, regresa a la bandeja sin lo que ya no entra y deja Deshacer. */
  async function noVerMas(cambio) {
    if (ocupado) return;
    ocupado = true;
    pintarLector();
    try {
      const antes = await pedir("/correo/filtro");
      const nuevo = await pedir("/correo/filtro", { metodo: "PUT", cuerpo: filtroCon(antes, { ...cambio, entra: false }) });
      confirmandoFiltro = false;
      if (filtros.seccion !== "pendientes") mensajes = mensajes.filter((m) => entraCorreo(m.de?.correo ?? "", nuevo));
      pintado.invalidar();
      listaVieja = true;
      ir("#/correo");
      avisoConAccion(`Ya no verás correos de ${cambio.valor}`, "Deshacer", async () => {
        try {
          await pedir("/correo/filtro", { metodo: "PUT", cuerpo: antes });
          listaVieja = true;
          if (!abierto && vista.isConnected) { pintado.invalidar(); pintar(); cargar(); }
          aviso(`Vuelven a entrar los de ${cambio.valor}`);
        } catch {
          aviso("No se pudo deshacer: hazlo en Ajustes › Correo");
        }
      });
    } catch (err) {
      aviso(err instanceof SinConexion ? "Sin conexión: no se guardó" : "No se pudo guardar");
    } finally {
      ocupado = false;
      if (abierto) pintarLector();
    }
  }

  function abrirRespuesta() {
    // Si ya había escrito algo en este correo y canceló, lo recupera.
    respuesta = { texto: "", todos: false, ...respuesta, abierta: true };
    pintarLector();
    cajaRespuesta?.querySelector("textarea")?.focus();
  }

  const destinatariosDe = () => ({ para: detalle.respuesta.para, cc: respuesta.todos ? detalle.respuesta.cc_todos : [] });

  /** "Enviar": guarda lo que saldría, regresa a la bandeja sin esa conversación y deja 5 s para Deshacer. */
  function programarRespuesta() {
    if (!respuesta?.texto.trim() || !detalle) return;
    const { para, cc } = destinatariosDe();
    const hilo = detalle.hilo;
    porEnviar.set(hilo, {
      id: detalle.id, texto: respuesta.texto, todos: respuesta.todos,
      cuerpo: { id: detalle.id, texto: respuesta.texto, todos: respuesta.todos, para, cc },
    });
    ocultos.add(hilo);
    mensajes = mensajes.filter((m) => m.hilo !== hilo);
    respuesta = null;
    pintado.invalidar();
    listaVieja = true; // al regresar se repinta (y se recarga) ya sin esa conversación
    colaEnvio.quitar(hilo);
    ir("#/correo");
    avisoConAccion(textoEnviando(para, cc), "Deshacer", () => deshacerRespuesta(hilo), ESPERA_ENVIO_MS);
  }

  /** Deshacer: no sale nada; se vuelve a abrir el correo con la respuesta escrita. */
  function deshacerRespuesta(hilo) {
    if (!colaEnvio.deshacer(hilo)) return;
    const p = porEnviar.get(hilo);
    porEnviar.delete(hilo);
    ocultos.delete(hilo);
    listaVieja = true;
    if (!p) return;
    borrador = { id: p.id, texto: p.texto, todos: p.todos };
    ir(rutaCorreo(p.id));
  }

  async function salirRespuesta(hilo) {
    const p = porEnviar.get(hilo);
    porEnviar.delete(hilo);
    if (!p) return;
    const { para, cc } = p.cuerpo;
    const devolver = (texto) => {
      ocultos.delete(hilo);
      listaVieja = true;
      if (!abierto && vista.isConnected) { pintado.invalidar(); pintar(); cargar(); }
      avisoConAccion(texto, "Abrir", () => { borrador = { id: p.id, texto: p.texto, todos: p.todos }; ir(rutaCorreo(p.id)); });
    };
    try {
      await pedir("/correo/responder", { metodo: "POST", cuerpo: p.cuerpo, keepalive: true });
      aviso(`Respuesta enviada a ${para.join(", ")}${cc.length ? ` y ${cc.length} en copia` : ""}`);
    } catch (err) {
      if (err instanceof ErrorApi && err.estado === 409 && err.cuerpo?.campo === "para") return devolver("No se envió: los destinatarios cambiaron. Ábrelo para revisarlos");
      if (err instanceof ErrorApi && err.estado === 409) { estado = { ...estado, conectado: false, correo: null }; return devolver("No se envió: Gmail no está conectado"); }
      devolver(err instanceof SinConexion ? "Sin conexión: no se envió"
        : err instanceof ErrorApi && err.estado === 404 ? "No se envió: ese correo ya no existe en Gmail" : "Gmail no respondió: no se envió");
    }
  }

  // Si la app se va al fondo o se cierra, lo que esperaba sale ya (con keepalive): nada se queda sin enviar.
  function alOcultar() { if (document.hidden) colaEnvio.vaciar(); }
  function alSalir() { colaEnvio.vaciar(); }

  function pintarRespuesta() {
    if (!cajaRespuesta) return;
    if (!respuesta?.abierta || !detalle) return cajaRespuesta.replaceChildren();
    const d = detalle;
    const r = respuesta;
    const { para, cc } = destinatariosDe();
    const lineaPara = h("p", { class: "correo-para" }, h("strong", {}, "Para: "), para.join(", "));
    const lineaCc = cc.length ? h("p", { class: "correo-para" }, h("strong", {}, "Cc: "), cc.join(", ")) : null;
    const revisar = h("button", { class: "boton", type: "button", disabled: !r.texto.trim(), onclick: programarRespuesta }, "Enviar");
    const area = h("textarea", { class: "pie-area", rows: 8, "aria-label": "Tu respuesta", maxlength: 20000,
      oninput: (e) => { r.texto = e.target.value; revisar.disabled = !r.texto.trim(); } });
    area.value = r.texto;
    cajaRespuesta.replaceChildren(h("section", { class: "panel correo-responder", "aria-label": "Responder" },
      h("h2", { class: "correo-subtitulo" }, "Responder"),
      lineaPara,
      d.respuesta.cc_todos.length
        ? h("button", { class: "chip", type: "button", "aria-pressed": String(r.todos), onclick: () => { r.todos = !r.todos; pintarRespuesta(); } },
          r.todos ? "Responder a todos (sí)" : `Responder a todos (+${d.respuesta.cc_todos.length})`)
        : null,
      lineaCc,
      area,
      h("p", { class: "nota" }, `Sale desde ${estado?.correo ?? "tu Gmail"}, en esta conversación. Después de Enviar tienes 5 s para Deshacer.`),
      h("div", { class: "hoja-botones" },
        revisar,
        h("button", { class: "boton boton-claro", type: "button", onclick: () => { r.abierta = false; pintarLector(); } }, "Cancelar"))));
  }

  function pintarLector() {
    if (lector.hidden) return;
    const regresar = h("a", { class: "regresar", href: "#/correo", "aria-label": "Regresar al correo" }, icono(REGRESAR, 18), "Correo");
    if (!detalle && errorLector instanceof ErrorApi && errorLector.estado === 409 && cuentaDeId(abierto) === "icloud") {
      const m = mensajes.find((x) => x.id === abierto);
      return lector.replaceChildren(regresar, panelIcloudCerrado(m));
    }
    if (!detalle) {
      const texto = !errorLector ? "Cargando…"
        : errorLector instanceof SinConexion ? "Sin conexión: no se pudo abrir el correo."
          : errorLector instanceof ErrorApi && errorLector.estado === 404 ? `Ese correo ya no existe en ${cuentaDeId(abierto) === "icloud" ? "iCloud" : "Gmail"}.` : "No se pudo abrir el correo.";
      return lector.replaceChildren(regresar, mensajePanel(texto, errorLector ? { alReintentar: () => abrir(abierto) } : {}));
    }
    const d = detalle;
    // El aislamiento va en la respuesta del Worker (CSP con `sandbox`, sin scripts ni formularios); con el atributo
    // `sandbox` en el iframe, el navegador de la vista previa ni siquiera pedía la página.
    cajaRespuesta = h("div", { class: "correo-responder-caja" });
    const cuerpo = h("iframe", {
      class: "correo-cuerpo",
      src: `${API}${d.ver}${imagenes ? "&imagenes=1" : ""}`,
      referrerpolicy: "no-referrer",
      title: "Contenido del correo",
    });
    lector.replaceChildren(
      regresar,
      h("article", { class: "panel correo-detalle" },
        h("h1", { class: "correo-titulo" }, d.asunto),
        h("p", { class: "correo-de" }, h("strong", {}, d.de.nombre), d.de.nombre !== d.de.correo ? ` <${d.de.correo}>` : null),
        d.para ? h("p", { class: "correo-para" }, `Para: ${d.para}`) : null,
        d.cc ? h("p", { class: "correo-para" }, `Cc: ${d.cc}`) : null,
        h("p", { class: "correo-para" }, textoFechaHora(d.fecha)),
        panelImportancia(),
        botonesLector(),
        d.adjuntos.length
          ? h("ul", { class: "correo-adjuntos", "aria-label": "Adjuntos" },
            d.adjuntos.map((a) => h("li", {}, icono(CLIP, 14), h("span", { class: "correo-adjunto-nombre" }, a.nombre), h("span", { class: "correo-adjunto-tamano" }, textoTamano(a.tamano)))),
            h("li", { class: "correo-adjuntos-nota" }, d.desde_mac ? "Los adjuntos se abren en Spark o en Mail." : "Los adjuntos se abren en Gmail."))
          : null,
        // De la Mac mini (26-dic-2026): sin HTML va solo el texto; con imágenes y formato, en Spark o Mail.
        // Con su HTML (28-dic-2026) se ve con su diseño, como los de Gmail.
        d.desde_mac && !d.html
          ? h("div", { class: "correo-imagenes" },
            h("span", {}, "Solo el texto. Con imágenes y formato:"),
            h("a", { class: "boton-chico", href: ENLACE_SPARK }, "Spark"),
            h("a", { class: "boton-chico", href: ENLACE_MAIL }, "Mail"))
          : null,
        d.imagenes_remotas && !imagenes
          ? h("div", { class: "correo-imagenes" },
            h("span", {}, "Imágenes bloqueadas: así el remitente no sabe que lo abriste."),
            h("button", { class: "boton-chico", type: "button", onclick: () => abrir(d.id, { conImagenes: true }) }, "Mostrar imágenes"))
          : null),
      cajaRespuesta,
      cuerpo);
    pintarRespuesta();
  }

  vista.mostrarRuta = (idCorreo) => {
    if (idCorreo) abrir(idCorreo);
    else if (abierto) cerrar();
  };

  const seVe = () => !document.hidden && vista.isConnected;
  const reloj = setInterval(() => {
    if (!vista.isConnected) return limpiar();
    if (seVe() && !cargandoMas && !abierto && !eligiendo) cargar();
  }, RECARGA_MS);
  // Al volver de la ventana de Google (o de otra app) se revisa el estado: así aparece la bandeja recién conectada.
  function alVolver() {
    if (!vista.isConnected) return limpiar();
    if (seVe() && !cargandoMas && !abierto && !eligiendo && obtener()) cargar();
  }
  function limpiar() {
    clearInterval(reloj);
    turno++;
    turnoLector++;
    document.removeEventListener("visibilitychange", alVolver);
    globalThis.removeEventListener("focus", alVolver);
  }
  document.addEventListener("visibilitychange", alVolver);
  globalThis.addEventListener("focus", alVolver);
  document.addEventListener("visibilitychange", alOcultar);
  globalThis.addEventListener("pagehide", alSalir);

  pintar();
  cargar();
  if (id) abrir(id);
  return vista;
}

/**
 * Ajustes › Correo: con qué cuenta está conectado, "Desconectar Gmail" (pregunta antes) y la lista de Trabajo
 * (dominios y remitentes). Se carga y se guarda aparte del resto de Ajustes.
 */
export function panelCorreo({ soloLectura = false } = {}) {
  let estado = null;
  let lista = null;
  let filtro = null; // GET /correo/filtro: lo que no entra a la app
  let cambiandoFiltro = false;
  const gruposAbiertos = new Set(); // los grupos del filtro siguen abiertos al repintar
  let error = null;
  let guardando = false;
  let preguntando = false;

  const cuerpo = h("div", { class: "correo-ajustes" }, h("p", { class: "texto-suave" }, "Cargando…"));
  const panel = h("section", { class: "panel panel-correo", "aria-label": "Correo" },
    h("h2", { class: "seccion-titulo" }, "Correo"),
    cuerpo);

  async function cargar() {
    try {
      [estado, lista, filtro] = await Promise.all([pedir("/correo/estado"), pedir("/correo/trabajo"), pedir("/correo/filtro")]);
      error = null;
    } catch (err) {
      error = err;
    }
    pintar();
  }

  async function desconectar() {
    try {
      await pedir("/correo/desconectar", { metodo: "POST" });
      aviso("Gmail desconectado");
    } catch {
      aviso("No se pudo desconectar Gmail");
    }
    preguntando = false;
    cargar();
  }

  function filaCuenta() {
    if (!estado.configurado) return h("p", { class: "ayuda-pie" }, "Falta configurar Google en el Worker (pasos de Google Cloud).");
    if (!estado.conectado) return h("p", { class: "ayuda-pie" }, "Gmail no está conectado. Conéctalo desde la pestaña Correo.");
    const texto = h("p", { class: "correo-cuenta" }, "Conectado: ", h("strong", {}, estado.correo));
    if (preguntando) {
      return h("div", { class: "correo-cuenta-fila" }, texto,
        h("div", { class: "fila-destino confirmar", role: "group", "aria-label": "Desconectar Gmail" },
          h("p", { class: "hoja-texto" }, "¿Desconectar Gmail? La app dejará de leer tu correo hasta que lo vuelvas a conectar."),
          h("div", { class: "hoja-botones" },
            h("button", { class: "boton", type: "button", onclick: desconectar }, "Sí, desconectar"),
            h("button", { class: "boton boton-claro", type: "button", onclick: () => { preguntando = false; pintar(); } }, "Cancelar"))));
    }
    return h("div", { class: "correo-cuenta-fila" }, texto,
      h("button", { class: "boton boton-claro boton-chico", type: "button", disabled: soloLectura, onclick: () => { preguntando = true; pintar(); } }, "Desconectar Gmail"),
      textoPermisosGoogle(estado) ? filaAgenda(textoPermisosGoogle(estado)) : h("p", { class: "ayuda-pie" }, "Agenda y hojas: conectadas."));
  }

  /** Una conexión de antes sin el permiso de la agenda o de las hojas: se vuelve a conectar una vez. */
  function filaAgenda(texto) {
    const nota = h("p", { class: "ayuda-pie" }, texto);
    if (soloLectura) return nota;
    const enlace = h("a", { class: "boton boton-claro boton-chico boton-enlace", target: "_blank", rel: "noopener" }, "Conectar de nuevo");
    prepararConexion(enlace, nota);
    return h("div", { class: "correo-agenda" }, nota, enlace);
  }

  /** Guarda un cambio del filtro (prender uno o agregar otro) y repinta. */
  async function cambiarFiltro(cambio) {
    if (cambiandoFiltro || soloLectura) return;
    cambiandoFiltro = true;
    try {
      filtro = await pedir("/correo/filtro", { metodo: "PUT", cuerpo: filtroCon(filtro, cambio) });
      aviso(cambio.entra ? `Ya entran los de ${cambio.valor}` : `Ya no entran los de ${cambio.valor}`);
    } catch (err) {
      aviso(err instanceof ErrorApi && err.cuerpo?.error ? err.cuerpo.error : "No se pudo guardar. Revisa la conexión.");
    } finally {
      cambiandoFiltro = false;
      pintar();
    }
  }

  /** "Correos que no entran": remitentes y dominios apagados, cada uno con "Que entre", y un campo para agregar. */
  function seccionFiltro() {
    const f = filtroCompleto(filtro);
    const fila = (tipo, valor) => h("li", { class: "filtro-fila" },
      h("span", { class: "filtro-valor" }, valor),
      h("button", { class: "boton boton-claro boton-chico", type: "button", disabled: soloLectura, onclick: () => cambiarFiltro({ tipo, valor, entra: true }) }, "Que entre"));
    const grupo = (titulo, tipo, valores) => valores.length
      ? h("details", { class: "filtro-grupo", open: gruposAbiertos.has(tipo),
        ontoggle: (ev) => { if (ev.currentTarget.open) gruposAbiertos.add(tipo); else gruposAbiertos.delete(tipo); } },
        h("summary", {}, `${titulo} (${valores.length})`),
        h("ul", { class: "filtro-lista" }, [...valores].sort().map((v) => fila(tipo, v))))
      : null;
    const entrada = h("input", { class: "entrada", type: "text", placeholder: "correo@dominio.com o dominio.com", disabled: soloLectura,
      "aria-label": "Remitente o dominio que no entra", spellcheck: "false", autocapitalize: "off", autocomplete: "off" });
    const agregar = () => {
      const e = entradaFiltro(entrada.value);
      if (e) cambiarFiltro({ ...e, entra: false });
    };
    entrada.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); agregar(); } });
    const excepciones = f.remitentes_si.length
      ? h("p", { class: "ayuda-pie" }, `Sí entran, aunque su dominio no: ${f.remitentes_si.join(", ")}.`)
      : null;
    return [
      h("h3", { class: "correo-subtitulo" }, "Correos que no entran"),
      h("p", { class: "ayuda-pie" }, f.dominios_no.length || f.remitentes_no.length
        ? "Lo de Gmail que viene de aquí no sale en la app ni pasa por Importantes. En Gmail no cambia nada. Un remitente nuevo entra hasta que lo apagues."
        : "Todo entra. Apaga un remitente o un dominio aquí o con “No ver más” en un correo. En Gmail no cambia nada."),
      grupo("Remitentes", "remitente", f.remitentes_no),
      grupo("Dominios", "dominio", f.dominios_no),
      excepciones,
      h("div", { class: "filtro-agregar" }, entrada,
        h("button", { class: "boton boton-chico", type: "button", disabled: soloLectura, onclick: agregar }, "No dejar entrar")),
    ];
  }

  function pintar() {
    if (error) {
      cuerpo.replaceChildren(h("p", { class: "texto-suave" }, error instanceof SinConexion ? "Sin conexión: no se pudo cargar el correo." : "No se pudo cargar el correo."),
        h("button", { class: "boton boton-claro boton-chico", type: "button", onclick: cargar }, "Reintentar"));
      return;
    }
    const dominios = h("textarea", { class: "pie-area", rows: 3, disabled: soloLectura, "aria-label": "Dominios de Trabajo", spellcheck: "false", autocapitalize: "off" });
    dominios.value = textoDominios(lista);
    const remitentes = h("textarea", { class: "pie-area", rows: 6, disabled: soloLectura, "aria-label": "Remitentes de Trabajo", spellcheck: "false", autocapitalize: "off" });
    remitentes.value = textoRemitentes(lista);
    const msg = h("p", { class: "mensaje-error", hidden: true });
    const guardar = h("button", { class: "boton", type: "button", disabled: soloLectura }, "Guardar lista de Trabajo");
    guardar.onclick = async () => {
      if (guardando) return;
      guardando = true;
      guardar.disabled = true;
      guardar.textContent = "Guardando…";
      msg.hidden = true;
      try {
        lista = await pedir("/correo/trabajo", { metodo: "PUT", cuerpo: listaTrabajoDeTexto(dominios.value, remitentes.value) });
        aviso("Lista de Trabajo guardada");
        guardando = false;
        pintar();
      } catch (err) {
        guardando = false;
        guardar.disabled = false;
        guardar.textContent = "Guardar lista de Trabajo";
        msg.textContent = err instanceof ErrorApi && err.cuerpo?.error ? err.cuerpo.error : "No se pudo guardar. Revisa la conexión.";
        msg.hidden = false;
      }
    };
    cuerpo.replaceChildren(
      filaCuenta(),
      h("h3", { class: "correo-subtitulo" }, "Trabajo"),
      h("p", { class: "ayuda-pie" }, "Lo que llega de estos dominios y remitentes sale en la sección Trabajo (y no en Publicidad ni en Avisos)."),
      h("label", { class: "campo" }, "Dominios (uno por renglón)", dominios),
      h("label", { class: "campo" }, "Remitentes (uno por renglón: Nombre <correo> o solo el correo)", remitentes),
      msg,
      guardar,
      ...seccionFiltro().filter(Boolean));
  }

  cargar();
  return panel;
}
