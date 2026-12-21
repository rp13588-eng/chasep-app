// Pendientes del día (13-dic-2026; docs/superpowers/specs/2026-12-13-pendientes-del-dia-design.md): #/pendientes.
// Los que anota Alejandro, los de su WhatsApp y los correos que le piden algo. Agregar (texto y fecha opcional),
// palomear, y deslizar a la izquierda para "Borrar" (en los de correo, "Ya no": el correo no se toca, solo sale de la
// lista). Tocar uno de correo lo abre. Los de correo no llevan círculo (llevaCirculo). Nada aquí envía nada.
import { pedir, SinConexion } from "./api.js";
import { textoErrorCarga } from "./logica.js";
import { mensajePanel, esqueleto } from "./lista.js";
import { etiquetaOrigen, textoFila, cuentasFila, textoVence, fechaValida, diaHoy, textoDeslizar, llevaCirculo, colaQuitar, esRecordatorio } from "./pendientes-logica.js";
import { notaLecturaVieja } from "./recordatorios-logica.js";
import { h, aviso } from "./ui.js";

const MAX_TEXTO = 200;
const ANCHO_ACCION = 88; // lo que se abre al deslizar: el ancho del botón de atrás
const UMBRAL = 44;

/** El desmontaje de la vista de Pendientes que está montada (una sola a la vez). */
let desmontarVistaActual = null;

/** Aviso abajo con un botón (Deshacer), uno a la vez; se quita solo a los 5 s o al tocar el botón. */
export function avisoDeshacer(texto, alPulsar) {
  document.querySelector(".aviso")?.remove();
  const quitar = () => el.remove();
  const el = h("div", { class: "aviso aviso-accion", role: "status" }, h("span", {}, texto),
    h("button", { class: "aviso-boton", type: "button", onclick: () => { quitar(); alPulsar(); } }, "Deshacer"));
  document.body.append(el);
  setTimeout(quitar, 5000);
}

export function vistaPendientes({ soloLectura = false } = {}) {
  let datos = null; // { abiertos, por_venir, hechos, correo }
  let error = null;
  let reintentos = 0;
  let turno = 0;
  let hechosAbierto = false;
  let abierta = null; // la fila deslizada que muestra su botón

  const subtitulo = h("p", { class: "inicio-fecha" }, "Cargando…");
  const texto = h("input", {
    class: "pendientes-texto", type: "text", maxlength: MAX_TEXTO, placeholder: "Anota un pendiente", "aria-label": "Pendiente",
    enterkeyhint: "done", autocomplete: "off", disabled: soloLectura,
  });
  const fecha = h("input", { class: "pendientes-fecha", type: "date", "aria-label": "Fecha límite (opcional)", disabled: soloLectura });
  const agregar = h("button", { class: "boton pendientes-agregar", type: "submit", disabled: soloLectura }, "Agregar");
  const form = h("form", { class: "inicio-tema pendientes-form", onsubmit: alAgregar },
    texto,
    h("div", { class: "pendientes-form-abajo" },
      h("label", { class: "pendientes-fecha-campo" }, h("span", {}, "Fecha"), fecha),
      agregar));
  const cuerpo = h("div", { class: "pendientes-cuerpo" });
  const vista = h("section", { class: "vista inicio pendientes" },
    h("header", { class: "inicio-saludo" },
      h("div", {}, h("h1", { class: "inicio-titulo" }, "Pendientes"), subtitulo)),
    form,
    cuerpo);

  async function cargar() {
    const t = ++turno;
    try {
      const d = await pedir("/pendientes");
      if (t !== turno) return;
      datos = { abiertos: (d.abiertos ?? []).filter((x) => !quitados.has(x.id)), por_venir: d.por_venir ?? [], hechos: d.hechos ?? [], correo: d.correo, recordatorios: d.recordatorios ?? null };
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
    const f = fecha.value || null;
    if (f && !fechaValida(f)) return aviso("Esa fecha no es válida");
    agregar.disabled = true;
    try {
      await pedir("/pendientes", { metodo: "POST", cuerpo: { texto: t.slice(0, MAX_TEXTO), ...(f ? { fecha_limite: f } : {}) } });
      texto.value = "";
      fecha.value = "";
      await cargar();
    } catch (err) {
      aviso(err instanceof SinConexion ? "Sin conexión: no se agregó" : err.message || "No se pudo agregar");
    } finally {
      agregar.disabled = soloLectura;
    }
  }

  /** Cambia la lista al momento y luego lo guarda; si falla, avisa y vuelve a lo del Worker. */
  async function cambiar(local, peticion, fallo) {
    local();
    pintar();
    try {
      await peticion();
    } catch (err) {
      aviso(err instanceof SinConexion ? "Sin conexión: no se guardó" : fallo);
    }
    cargar();
  }

  // Los PATCH de palomear salen en fila: un Deshacer inmediato no puede adelantarse al PATCH que aún va en camino.
  let enVuelo = Promise.resolve();
  function enFila(peticion) {
    const esta = enVuelo.then(peticion);
    enVuelo = esta.catch(() => {});
    return esta;
  }

  function palomear(p, hecho) {
    // Los de Recordatorios los completa la Mac mini en menos de un minuto.
    if (hecho) avisoDeshacer(esRecordatorio(p) ? "Hecho · se completa en Recordatorios" : "Hecho", () => palomear(p, false));
    cambiar(() => {
      if (hecho) {
        datos.abiertos = datos.abiertos.filter((x) => x.id !== p.id);
        datos.por_venir = datos.por_venir.filter((x) => x.id !== p.id);
        datos.hechos = [{ ...p, hecho: new Date().toISOString() }, ...datos.hechos];
      } else {
        datos.hechos = datos.hechos.filter((x) => x.id !== p.id);
        if (esRecordatorio(p) && p.vence === "pronto") datos.por_venir = [{ ...p, hecho: null }, ...datos.por_venir];
        else datos.abiertos = [{ ...p, hecho: null }, ...datos.abiertos];
      }
    }, () => enFila(() => pedir(`/pendientes/${encodeURIComponent(p.id)}`, { metodo: "PATCH", cuerpo: { hecho } })), "No se pudo guardar");
  }

  // Quitar: la fila se oculta al instante y el DELETE sale a los 5 s, para poder deshacer.
  const quitados = new Map(); // id -> { p, i }
  const cola = colaQuitar({
    enviar: async (id) => {
      const q = quitados.get(id);
      quitados.delete(id);
      try {
        await pedir(`/pendientes/${encodeURIComponent(id)}`, { metodo: "DELETE", keepalive: true });
      } catch (err) {
        aviso(err instanceof SinConexion ? "Sin conexión: no se guardó" : q?.p.origen === "correo" ? "No se pudo quitar" : "No se pudo borrar");
      }
      if (vista.isConnected) cargar();
    },
  });

  function quitar(p) {
    const i = Math.max(0, datos.abiertos.findIndex((x) => x.id === p.id));
    quitados.set(p.id, { p, i });
    datos.abiertos = datos.abiertos.filter((x) => x.id !== p.id);
    pintar();
    cola.quitar(p.id);
    avisoDeshacer("Quitado", () => {
      if (!cola.deshacer(p.id)) return aviso("Ya se quitó");
      quitados.delete(p.id);
      datos.abiertos.splice(Math.min(i, datos.abiertos.length), 0, p);
      pintar();
    });
  }

  function circulo(p, hecho) {
    return h("button", {
      class: `pendiente-circulo${hecho ? " hecho" : ""}`, type: "button", "aria-pressed": String(hecho),
      "aria-label": hecho ? "Desmarcar" : "Marcar como hecho",
      disabled: soloLectura, onclick: () => palomear(p, !hecho),
    });
  }

  /** Ocupa la columna del círculo, pero no es un botón: solo dice "correo". */
  function marcaCorreo() {
    return h("span", { class: "pendiente-marca", "aria-hidden": "true" }, "\u2709\uFE0E");
  }

  function textos(p, hoy) {
    const vence = textoVence(p, hoy);
    const origen = etiquetaOrigen(p);
    const sub = vence || origen
      ? h("small", {},
        vence ? h("span", { class: `pendiente-vence${p.vence === "vencido" ? " vencido" : p.vence === "hoy" ? " hoy" : ""}` }, vence) : null,
        origen ? h("span", { class: "pendiente-origen" }, origen) : null)
      : null;
    const partes = [h("b", {}, p.texto), sub];
    return p.ruta
      ? h("a", { class: "pendiente-textos", href: p.ruta, draggable: "false" }, partes)
      : h("span", { class: "pendiente-textos" }, partes);
  }

  function cerrarAbierta() {
    if (!abierta) return;
    abierta.classList.remove("abierta");
    abierta.querySelector(".pendiente-frente")?.style.removeProperty("transform");
    abierta = null;
  }

  /** Deslizar a la izquierda abre el botón de atrás; a la derecha (o tocar otra fila) lo cierra. Vertical: scroll. */
  function deslizable(fila, frente) {
    let inicio = null;
    let movida = false;
    let dx = 0;
    const base = () => (fila.classList.contains("abierta") ? -ANCHO_ACCION : 0);
    frente.addEventListener("dragstart", (e) => e.preventDefault());
    frente.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || soloLectura) return;
      if (abierta && abierta !== fila) cerrarAbierta();
      inicio = { x: e.clientX, y: e.clientY, id: e.pointerId, desde: base() };
      movida = false;
      dx = 0;
    });
    frente.addEventListener("pointermove", (e) => {
      if (!inicio || e.pointerId !== inicio.id) return;
      const x = e.clientX - inicio.x;
      if (!movida) {
        if (Math.abs(e.clientY - inicio.y) > 10 && Math.abs(e.clientY - inicio.y) > Math.abs(x)) { inicio = null; return; }
        if (Math.abs(x) < 10) return;
        movida = true;
        fila.classList.add("deslizando");
        try { frente.setPointerCapture?.(e.pointerId); } catch { /* eventos simulados: sin captura */ }
      }
      dx = Math.min(0, Math.max(-ANCHO_ACCION - 24, inicio.desde + x));
      frente.style.setProperty("transform", `translateX(${dx}px)`);
    });
    const soltar = () => {
      if (!inicio) return;
      inicio = null;
      fila.classList.remove("deslizando");
      if (!movida) return;
      if (dx <= -UMBRAL) {
        fila.classList.add("abierta");
        frente.style.setProperty("transform", `translateX(${-ANCHO_ACCION}px)`);
        abierta = fila;
      } else {
        fila.classList.remove("abierta");
        frente.style.removeProperty("transform");
        if (abierta === fila) abierta = null;
      }
    };
    frente.addEventListener("pointerup", soltar);
    frente.addEventListener("pointercancel", () => { movida = false; soltar(); });
    // Un deslizado no es un toque: no abre el correo ni palomea. Tocar una fila abierta solo la cierra.
    frente.addEventListener("click", (e) => {
      if (movida) { e.preventDefault(); e.stopPropagation(); movida = false; return; }
      if (fila.classList.contains("abierta")) { e.preventDefault(); e.stopPropagation(); cerrarAbierta(); }
    }, true);
  }

  function filaAbierta(p, hoy) {
    // Los de Recordatorios no se borran desde aquí (se borran en Recordatorios): solo el círculo.
    if (esRecordatorio(p)) return h("div", { class: "pendiente" }, h("div", { class: "pendiente-frente" }, circulo(p, false), textos(p, hoy)));
    const accion = textoDeslizar(p);
    const frente = h("div", { class: "pendiente-frente" }, llevaCirculo(p) ? circulo(p, false) : marcaCorreo(), textos(p, hoy));
    const fila = h("div", { class: "pendiente" },
      h("button", {
        class: `pendiente-accion${p.origen === "correo" ? " ya-no" : ""}`, type: "button", tabindex: "-1",
        "aria-label": `${accion}: ${p.texto}`, disabled: soloLectura, onclick: () => quitar(p),
      }, accion),
      frente);
    deslizable(fila, frente);
    return fila;
  }

  function filaHecha(p) {
    return h("div", { class: "pendiente hecho" },
      h("div", { class: "pendiente-frente" }, circulo(p, true),
        h("span", { class: "pendiente-textos" }, h("b", {}, p.texto), etiquetaOrigen(p) ? h("small", {}, h("span", { class: "pendiente-origen" }, etiquetaOrigen(p))) : null)));
  }

  function pintar() {
    abierta = null;
    if (!datos) {
      subtitulo.textContent = "";
      cuerpo.replaceChildren(error
        ? mensajePanel(textoErrorCarga("los pendientes", error instanceof SinConexion, reintentos, false), { alReintentar: () => { reintentos += 1; cargar(); } })
        : esqueleto());
      return;
    }
    const hoy = diaHoy();
    const c = cuentasFila(datos);
    const recViejos = notaLecturaVieja(datos.recordatorios);
    subtitulo.textContent = textoFila(c.abiertos, c.hoy, c.vencidos);
    const hechos = h("details", { class: "pendientes-hechos", open: hechosAbierto, ontoggle: (e) => { hechosAbierto = e.currentTarget.open; } },
      h("summary", {}, `Hechos (${datos.hechos.length})`),
      datos.hechos.length
        ? h("div", { class: "pendientes-lista" }, datos.hechos.map(filaHecha))
        : h("p", { class: "inicio-vacio" }, "Lo que palomees en los últimos 7 días sale aquí."));
    cuerpo.replaceChildren(...[
      datos.correo === "sin_conexion" ? h("p", { class: "pendientes-nota", role: "status" }, "No pude revisar si ya contestaste algunos correos.") : null,
      recViejos ? h("p", { class: "pendientes-nota", role: "status" }, recViejos) : null,
      h("section", { class: "inicio-tema pendientes-abiertos", "aria-label": "Abiertos" },
        datos.abiertos.length
          ? h("div", { class: "pendientes-lista" }, datos.abiertos.map((p) => filaAbierta(p, hoy)))
          : h("p", { class: "inicio-vacio pendientes-vacio" }, "Nada pendiente.")),
      datos.abiertos.length ? h("p", { class: "pendientes-ayuda" }, "Desliza uno a la izquierda para quitarlo.") : null,
      datos.por_venir.length
        ? h("section", { class: "inicio-tema pendientes-abiertos pendientes-por-venir", "aria-label": "Por venir" },
          h("h2", { class: "pendientes-seccion" }, h("a", { href: "#/recordatorios" }, "Por venir · 3 días")),
          h("div", { class: "pendientes-lista" }, datos.por_venir.map((p) => filaAbierta(p, hoy))))
        : null,
      hechos,
    ].filter(Boolean));
  }

  // Tocar fuera de la fila deslizada la cierra.
  vista.addEventListener("pointerdown", (e) => { if (abierta && !abierta.contains(e.target)) cerrarAbierta(); });

  // Al salir de la vista (otra ruta) o al ocultarse la página, lo que esté por quitarse se manda ya.
  function alOcultarse() {
    cola.vaciar();
    document.querySelector(".aviso-accion")?.remove(); // ya no hay nada que deshacer
  }
  function desmontar() {
    cola.vaciar();
    document.querySelector(".aviso-accion")?.remove();
    globalThis.removeEventListener("hashchange", alCambiarRuta);
    globalThis.removeEventListener("pagehide", alOcultarse);
    document.removeEventListener("visibilitychange", alVisibilidad);
    if (desmontarVistaActual === desmontar) desmontarVistaActual = null;
  }
  function alCambiarRuta() {
    if (globalThis.location.hash.startsWith("#/pendientes")) return;
    desmontar();
  }
  function alVisibilidad() { if (document.visibilityState === "hidden") alOcultarse(); }
  // Si ya había una vista de Pendientes (se repintó en la misma ruta), la anterior suelta sus oyentes antes de que entre esta.
  desmontarVistaActual?.();
  desmontarVistaActual = desmontar;
  globalThis.addEventListener("hashchange", alCambiarRuta);
  globalThis.addEventListener("pagehide", alOcultarse);
  document.addEventListener("visibilitychange", alVisibilidad);

  pintar();
  cargar();
  return vista;
}
