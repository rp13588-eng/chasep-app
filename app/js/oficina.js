// CHASEP Oficina en la app de Alejandro (Tarea 10; docs/oficina/contrato.md):
// - #/oficina: la quincena que mandó la administradora, por grupos, con "Aprobar" y "Pedir ajuste", y los cargos que pidió quitar.
// - tarjetaInicio(): la tarjeta de arriba del Inicio (solo si hay algo que revisar) y la fila del tema Finanzas.
// - panelOficina(): Ajustes › Oficina (nombre, administradora, días, correo, iCloud, ensayo, código de equipo y equipos).
import { pedir, SinConexion, ErrorApi } from "./api.js";
import { textoErrorCarga } from "./logica.js";
import { h, icono, aviso } from "./ui.js";
import { mensajePanel, esqueleto } from "./lista.js";
import { pesos, nombreQuincena, tarjetaOficina, gruposRevision, LINEAS_AJUSTE, URL_OFICINA, mensajeLink, mensajeCodigo } from "./oficina-logica.js";

/** Copia sin esperar; true o false (sin permiso, sin foco), nunca rechaza. */
function copiar(texto, que) {
  let p;
  try { p = navigator.clipboard.writeText(texto); } catch { p = Promise.reject(); }
  return p.then(() => aviso(`${que} copiado`), () => aviso("No se pudo copiar"));
}

/** Abre la hoja de compartir (Alejandro elige WhatsApp); sin hoja, copia. La app no manda nada sola. */
function compartir(texto, que) {
  if (!navigator.share) return copiar(texto, que);
  return navigator.share({ text: texto }).catch((e) => { if (e?.name !== "AbortError") copiar(texto, que); });
}

const dosBotones = (texto, que) =>
  h("div", { class: "oficina-compartir" },
    h("button", { class: "boton", type: "button", onclick: () => compartir(texto, que) }, "Compartir"),
    h("button", { class: "boton boton-claro", type: "button", onclick: () => copiar(texto, que) }, "Copiar"));

const REGRESAR = ["M15 6l-6 6 6 6"];
const ESTADO = {
  borrador: "Todavía no la manda",
  enviada: "Por revisar",
  ajustes: "Pediste un ajuste: espera que la vuelva a mandar",
  aprobada: "Aprobada",
};
const TIPO_CARGO = { recargo: "Recargo", multa: "Multa", renta: "Renta" };

const fechaCorta = (iso) => (iso ? new Date(iso).toLocaleDateString("es-MX", { day: "numeric", month: "short", timeZone: "America/Mexico_City" }) : "");

/** La tarjeta de arriba del Inicio; null si no hay nada que revisar. */
export function tarjetaInicio(resumen) {
  const t = tarjetaOficina(resumen);
  if (!t) return null;
  return h("a", { class: "oficina-tarjeta", href: t.href },
    h("span", { class: "oficina-tarjeta-cab" }, h("b", {}, "CHASEP Oficina"), t.ensayo ? h("span", { class: "oficina-ensayo-chip" }, "Ensayo") : null),
    h("span", { class: "oficina-tarjeta-titulo" }, t.titulo),
    t.total ? h("strong", { class: "oficina-tarjeta-total" }, t.total) : null,
    t.cambios.length ? h("ul", { class: "oficina-tarjeta-cambios" }, t.cambios.map((c) => h("li", {}, c))) : null,
    t.total && t.quitar ? h("span", { class: "oficina-tarjeta-extra" }, t.quitar === 1 ? "Y 1 cargo por quitar" : `Y ${t.quitar} cargos por quitar`) : null,
    h("span", { class: "oficina-tarjeta-ir" }, "Revisar ›"));
}

/** La fila del tema Finanzas: siempre, con lo que haya que revisar o el nombre de la oficina. */
export function filaFinanzas(resumen) {
  const t = tarjetaOficina(resumen);
  const sub = t ? t.titulo : resumen?.quincena ? `${nombreQuincena(resumen.quincena.id)} · ${ESTADO[resumen.quincena.estado] ?? ""}` : "Quincena y rentas de la oficina";
  return h("a", { class: "inicio-fila inicio-financiero", href: "#/oficina" },
    h("span", { class: "inicio-fila-icono-fin", "aria-hidden": "true" }, "$"),
    h("span", { class: "inicio-fila-textos" }, h("b", {}, resumen?.oficina?.nombre ? `Oficina ${resumen.oficina.nombre}` : "CHASEP Oficina"), h("small", {}, sub)),
    h("span", { class: "inicio-lado", "aria-hidden": "true" }, "›"));
}

export function vistaOficina({ soloLectura = false } = {}) {
  let r = null;
  let cargos = [];
  let error = null;
  let reintentos = 0;
  let ocupado = false;
  let pidiendo = false; // el formulario de "Pedir ajuste" abierto

  const subtitulo = h("span", { class: "subtitulo" });
  const titulo = h("h1", { class: "titulo" }, "Oficina");
  const contenido = h("div", { class: "oficina-contenido" });
  const vista = h("section", { class: "vista oficina" },
    h("a", { class: "regresar", href: "#/inicio", "aria-label": "Regresar al inicio" }, icono(REGRESAR, 18), "Inicio"),
    h("header", { class: "encabezado" }, h("span", { class: "marca" }, "CHASEP OFICINA"), titulo, subtitulo),
    contenido);

  async function cargar() {
    try {
      const [res, q] = await Promise.all([pedir("/oficina/admin/resumen"), pedir("/oficina/admin/quitar-pendientes")]);
      r = res;
      cargos = q.cargos;
      error = null;
      reintentos = 0;
    } catch (e) {
      error = e;
    }
    pintar();
  }

  async function accion(ruta, cuerpo, textoOk) {
    if (ocupado || soloLectura) return;
    ocupado = true;
    pintar();
    try {
      await pedir(ruta, { metodo: "POST", cuerpo });
      aviso(textoOk);
      pidiendo = false;
    } catch (e) {
      aviso(e instanceof SinConexion ? "Sin conexión: no se guardó" : e instanceof ErrorApi && e.estado === 409 ? "Ya cambió: recargué la quincena" : "No se pudo guardar");
    } finally {
      ocupado = false;
      await cargar();
    }
  }

  function grupo(g) {
    return h("section", { class: `panel oficina-grupo${g.entrada ? " oficina-entradas" : ""}`, "aria-label": g.titulo },
      h("div", { class: "oficina-grupo-cab" }, h("h2", { class: "seccion-titulo" }, g.titulo), h("strong", {}, g.total)),
      g.filas.length
        ? h("ul", { class: "oficina-filas" }, g.filas.map((f) => h("li", {},
          h("span", { class: "oficina-fila-textos" }, h("span", {}, f.nombre), f.nota ? h("small", {}, f.nota) : null),
          h("span", { class: `oficina-monto${f.monto === "Sin monto" ? " vacio" : ""}` }, f.monto))))
        : h("p", { class: "texto-suave" }, "Nada esta quincena."));
  }

  function formularioAjuste(q) {
    const linea = h("select", { "aria-label": "Línea" }, LINEAS_AJUSTE.map((l) => h("option", { value: l }, l)));
    const nota = h("textarea", { class: "entrada oficina-nota", rows: 3, maxlength: 500, placeholder: "¿Qué hay que corregir?", "aria-label": "Nota" });
    const error = h("p", { class: "mensaje-error", role: "alert", hidden: true });
    const enviar = () => {
      if (!nota.value.trim()) {
        error.textContent = "Escribe qué hay que corregir.";
        error.hidden = false;
        return nota.focus();
      }
      accion(`/oficina/admin/quincenas/${q.id}/ajuste`, { linea: linea.value, nota: nota.value.trim() }, "Le avisé que hay un ajuste");
    };
    return h("section", { class: "panel oficina-ajuste", "aria-label": "Pedir ajuste" },
      h("h2", { class: "seccion-titulo" }, "Pedir ajuste"),
      h("label", { class: "campo" }, "Línea", linea),
      h("label", { class: "campo" }, "Nota", nota),
      error,
      h("div", { class: "oficina-botones" },
        h("button", { class: "boton boton-claro", type: "button", onclick: () => { pidiendo = false; pintar(); } }, "Cancelar"),
        h("button", { class: "boton", type: "button", disabled: ocupado, onclick: enviar }, "Mandar ajuste")));
  }

  function panelCargos() {
    if (!cargos.length) return null;
    return h("section", { class: "panel oficina-grupo", "aria-label": "Cargos por quitar" },
      h("div", { class: "oficina-grupo-cab" }, h("h2", { class: "seccion-titulo" }, "Pidió quitar"), h("strong", {}, String(cargos.length))),
      h("ul", { class: "oficina-filas" }, cargos.map((c) => h("li", { class: "oficina-cargo" },
        h("span", { class: "oficina-fila-textos" },
          h("span", {}, `${c.numero} · ${c.nombre}`),
          h("small", {}, `${TIPO_CARGO[c.tipo] ?? c.tipo} ${pesos(c.monto)}${c.motivo_quitar ? ` · “${c.motivo_quitar}”` : ""}`)),
        h("span", { class: "oficina-cargo-botones" },
          h("button", { class: "boton boton-chico boton-claro", type: "button", disabled: ocupado || soloLectura,
            onclick: () => accion(`/oficina/admin/cargos/${c.id}/quitar`, { aprobar: false }, "Se queda el cargo") }, "Dejar"),
          h("button", { class: "boton boton-chico", type: "button", disabled: ocupado || soloLectura,
            onclick: () => accion(`/oficina/admin/cargos/${c.id}/quitar`, { aprobar: true }, "Cargo quitado") }, "Quitar"))))));
  }

  function pintar() {
    if (!r) {
      contenido.replaceChildren(error
        ? mensajePanel(textoErrorCarga("la oficina", error instanceof SinConexion, reintentos, false), { alReintentar: () => { reintentos += 1; cargar(); } })
        : esqueleto());
      return;
    }
    titulo.textContent = r.quincena ? nombreQuincena(r.quincena.id) : `Oficina ${r.oficina.nombre}`;
    const q = r.quincena;
    subtitulo.textContent = q ? `${r.oficina.nombre} · ${ESTADO[q.estado] ?? q.estado}${q.estado === "aprobada" && q.aprobada_en ? ` el ${fechaCorta(q.aprobada_en)}` : ""}` : r.oficina.nombre;
    const partes = [
      r.oficina.ensayo ? h("p", { class: "oficina-banda-ensayo" }, "Modo ensayo: lo capturado se borra al apagarlo en Ajustes › Oficina.") : null,
      panelCargos(),
    ];
    if (!q) {
      partes.push(h("section", { class: "panel" }, h("p", { class: "texto-suave" }, "Todavía no hay quincenas capturadas.")));
    } else {
      const t = tarjetaOficina({ ...r, quitar_pendientes: 0 });
      partes.push(
        h("section", { class: "panel oficina-total" },
          h("small", {}, `Total · se paga el ${fechaCorta(`${q.fechas.pago}T12:00:00`)}`),
          h("strong", {}, pesos(q.totales.total)),
          t?.cambios.length ? h("ul", { class: "oficina-tarjeta-cambios" }, t.cambios.map((c) => h("li", {}, c))) : null),
        ...gruposRevision(q, r.cobros).map(grupo));
      if (r.pedidos?.length) {
        partes.push(h("section", { class: "panel oficina-grupo", "aria-label": "Ajustes pedidos" },
          h("h2", { class: "seccion-titulo" }, "Ajustes que pediste"),
          h("ul", { class: "oficina-filas" }, r.pedidos.map((p) => h("li", {},
            h("span", { class: "oficina-fila-textos" }, h("span", {}, p.linea), h("small", {}, p.nota)),
            h("span", { class: "oficina-monto" }, p.resuelto ? "Atendido" : "Pendiente"))))));
      }
      if (q.estado === "enviada") {
        partes.push(pidiendo
          ? formularioAjuste(q)
          : h("div", { class: "oficina-botones oficina-acciones" },
            h("button", { class: "boton boton-claro", type: "button", disabled: ocupado || soloLectura, onclick: () => { pidiendo = true; pintar(); } }, "Pedir ajuste"),
            h("button", { class: "boton", type: "button", disabled: ocupado || soloLectura,
              onclick: () => accion(`/oficina/admin/quincenas/${q.id}/aprobar`, undefined, "Quincena aprobada") }, ocupado ? "Guardando…" : "Aprobar")));
      }
    }
    contenido.replaceChildren(...partes.filter(Boolean));
  }

  pintar();
  cargar();
  return vista;
}

// --- Ajustes › Oficina ---

function interruptor(texto, activo, alCambiar, desactivado) {
  const caja = h("input", { class: "interruptor", type: "checkbox", role: "switch", checked: activo, disabled: desactivado,
    onchange: () => alCambiar(caja.checked) });
  return h("label", { class: "fila-interruptor" }, h("span", {}, texto), caja);
}

/** El panel se crea una vez; Ajustes lo vuelve a poner en cada repintado. */
export function panelOficina({ soloLectura = false } = {}) {
  let aj = null;
  let equipos = null;
  let codigo = null; // { codigo, vence }
  let error = null;
  let ocupado = false;

  const cuerpo = h("div", { class: "oficina-ajustes" });
  const panel = h("section", { class: "panel panel-oficina", "aria-label": "Oficina" }, h("h2", { class: "seccion-titulo" }, "CHASEP Oficina"), cuerpo);

  async function cargar() {
    try {
      const [a, e] = await Promise.all([pedir("/oficina/admin/ajustes"), pedir("/oficina/admin/equipos")]);
      aj = a;
      equipos = e.equipos;
      error = null;
    } catch (e) {
      error = e instanceof SinConexion ? "Sin conexión." : "No se pudieron cargar los ajustes de la oficina.";
    }
    pintar();
  }

  async function hacer(fn, textoOk, textoMal) {
    ocupado = true;
    pintar();
    try {
      await fn();
      if (textoOk) aviso(textoOk);
    } catch {
      aviso(textoMal);
    } finally {
      ocupado = false;
      await cargar();
    }
  }

  function formulario() {
    const b = structuredClone(aj);
    const msg = h("p", { class: "mensaje-error", role: "alert", hidden: true });
    const texto = (etiqueta, clave, extra = {}) => h("label", { class: "campo" }, etiqueta,
      h("input", { class: "entrada", value: b[clave] ?? "", disabled: soloLectura, ...extra, oninput: (ev) => { b[clave] = ev.target.value; } }));
    const numero = (etiqueta, clave, min, max) => h("label", { class: "campo" }, etiqueta,
      h("input", { class: "entrada", type: "number", inputmode: "numeric", min, max, value: b[clave], disabled: soloLectura, oninput: (ev) => { b[clave] = Number(ev.target.value); } }));
    const guardar = async () => {
      msg.hidden = true;
      if (aj.ensayo && !b.ensayo && !globalThis.confirm("Al apagar el ensayo se borra todo lo que se capturó para probar (quincenas, pagos y cargos). El catálogo se queda. ¿Apagarlo?")) return;
      ocupado = true;
      try {
        aj = await pedir("/oficina/admin/ajustes", { metodo: "PUT", cuerpo: b });
        aviso("Ajustes de la oficina guardados");
      } catch (e) {
        msg.textContent = e instanceof ErrorApi && e.estado === 400
          ? "Revisa los datos: nombre de 1 a 40 letras, correo válido, límite de 1 a 4 días y aviso de 2 a 10, mayor que el límite."
          : "No se pudo guardar.";
        msg.hidden = false;
      } finally {
        ocupado = false;
        if (msg.hidden) pintar();
      }
    };
    return [
      texto("Nombre de la oficina", "nombre", { maxlength: 40 }),
      texto("Administradora", "admin_nombre", { maxlength: 60 }),
      texto("Su correo", "admin_correo", { type: "email", autocomplete: "off", placeholder: "Para el aviso de 5 días" }),
      h("div", { class: "filas-hora" },
        numero("Fecha límite (días antes del pago)", "dias_limite", 1, 4),
        numero("Aviso (días antes del pago)", "dias_aviso", 2, 10)),
      interruptor("Avisarle también por correo", b.correo_activo, (v) => { b.correo_activo = v; }, soloLectura),
      interruptor("Recordatorio en mis Recordatorios de iCloud", b.icloud_activo, (v) => { b.icloud_activo = v; }, soloLectura),
      interruptor("Modo ensayo", b.ensayo, (v) => { b.ensayo = v; }, soloLectura),
      h("p", { class: "ayuda-pie" }, "En ensayo no sale ningún aviso ni correo y lo capturado se borra al apagarlo."),
      msg,
      h("button", { class: "boton", type: "button", disabled: soloLectura || ocupado, onclick: guardar }, "Guardar"),
    ];
  }

  function seccionEquipos() {
    const filas = (equipos ?? []).map((e) => h("li", { class: "fila-equipo" },
      h("span", { class: "equipo-nombre" }, `${e.nombre}${e.bloqueado ? " · bloqueado" : ""}${e.ultimo_uso ? ` · ${fechaCorta(e.ultimo_uso)}` : ""}`),
      h("span", { class: "oficina-cargo-botones" },
        e.bloqueado ? h("button", { class: "boton boton-chico", type: "button", disabled: soloLectura || ocupado,
          onclick: () => hacer(() => pedir(`/oficina/admin/equipos/${encodeURIComponent(e.id)}/desbloquear`, { metodo: "POST" }), `Desbloqueaste ${e.nombre}`, "No se pudo desbloquear") }, "Desbloquear") : null,
        h("button", { class: "boton boton-chico boton-claro", type: "button", disabled: soloLectura || ocupado,
          onclick: () => {
            if (!globalThis.confirm(`¿Cerrar ${e.nombre}? Tendrá que darse de alta otra vez con un código nuevo.`)) return;
            hacer(() => pedir(`/oficina/admin/equipos/${encodeURIComponent(e.id)}`, { metodo: "DELETE" }), `Cerraste ${e.nombre}`, "No se pudo cerrar");
          } }, "Cerrar"))));
    const vigente = codigo && codigo.vence > Date.now();
    return [
      h("h3", { class: "oficina-subtitulo" }, "Equipos de la oficina"),
      filas.length ? h("ul", { class: "lista-equipos" }, filas) : h("p", { class: "texto-suave" }, "Ningún equipo dado de alta."),
      vigente
        ? h("div", { class: "oficina-codigo" }, h("small", {}, "Código para el equipo nuevo"), h("strong", {}, codigo.codigo),
          h("small", {}, `Vence a las ${new Date(codigo.vence).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "America/Mexico_City" })}. Escríbelo en la app de la oficina.`),
          dosBotones(mensajeCodigo(codigo.codigo, codigo.vence), "Código"))
        : null,
      h("button", { class: "boton boton-claro", type: "button", disabled: soloLectura || ocupado,
        onclick: () => hacer(async () => {
          const c = await pedir("/oficina/admin/codigo", { metodo: "POST" });
          codigo = { codigo: c.codigo, vence: Date.now() + c.vence_min * 60000 };
        }, null, "No se pudo crear el código") }, vigente ? "Otro código" : "Código para equipo nuevo"),
    ];
  }

  function pintar() {
    if (!aj) return cuerpo.replaceChildren(h("p", { class: "texto-suave" }, error ?? "Cargando…"));
    cuerpo.replaceChildren(
      h("a", { class: "inicio-fila", href: "#/oficina" },
        h("span", { class: "inicio-fila-textos" }, h("b", {}, aj.nombre), h("small", {}, "Ver cómo va todo: quincena, gastos y rentas")),
        h("span", { class: "inicio-lado", "aria-hidden": "true" }, "›")),
      h("div", { class: "oficina-app" },
        h("small", {}, "App de la oficina (para la administradora)"),
        h("a", { href: URL_OFICINA, target: "_blank", rel: "noopener" }, URL_OFICINA),
        dosBotones(mensajeLink(aj.admin_nombre), "Link")),
      ...formulario(),
      ...seccionEquipos().filter(Boolean),
      error ? h("p", { class: "texto-suave" }, error) : "");
  }

  pintar();
  cargar();
  return panel;
}
