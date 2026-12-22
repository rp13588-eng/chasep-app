// Ajustes: entrar al portal, por tipo (nombre, destinos, pie y aviso), horario de silencio, reenvío, apariencia, horarios, correo, oficina, dispositivos y cerrar sesión.
// Lee `GET /config` y guarda con `PUT /config`; el servidor valida y, si algo no cuadra, responde 400 con el `campo`.
// Los horarios van aparte: se leen de `GET /estado` y se guardan con `PUT /horarios` (panelHorarios).
// Los tipos no se agregan ni se quitan. Sin conexión (solo lectura) se ven los valores y nada se puede cambiar.
import { pedir, pedirPortal, SinConexion, ErrorApi } from "./api.js";
import { cerrar, marcarSalidaManual } from "./sesion.js";
import { ir } from "./rutas.js";
import {
  agregarDestino, quitarDestino, cuerpoConfig, hayCambiosConfig, ubicarErrorConfig, textoErrorCarga, textoErrorConfig, salirDeSesion, VARIABLES_PIE, MAX_DESTINO,
  MAX_NOMBRE_TIPO, borradorHorario, leerBorradorHorario, ubicarErrorHorarios, textoHorario, textoTolerancia, TOLERANCIAS, TOLERANCIA_MIN, TIPO_PORTAL,
  TEXTO_PORTAL, ATAJO_PORTAL,
} from "./logica.js";
import { h, icono, aviso } from "./ui.js";
import { mensajePanel, esqueleto } from "./lista.js";
import { panelDispositivos } from "./dispositivos.js";
import { panelCorreo } from "./correo.js";
import { panelOrganigrama } from "./organigrama.js";
import { panelOficina } from "./oficina.js";
import { panelEstadoPortal } from "./portal-estado.js";
import { imagenesJpeg, ponerImagenesJpeg } from "./reenviar.js";
import { leerTema, guardarTema, aplicarTema, OPCIONES_TEMA } from "./tema.js";
import { tecladoPin } from "./bonos-pin.js";

const SOLO_LECTURA = "Sin conexión: solo lectura";
const CERRAR = ["M6 6l12 12", "M18 6L6 18"];
const ABRIR = ["M14 4h6v6", "M20 4l-9 9", "M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"];
// Los botones de los días van de domingo (0) a sábado (6), como los guarda el Worker.
const DIAS = [["D", "Domingo"], ["L", "Lunes"], ["M", "Martes"], ["X", "Miércoles"], ["J", "Jueves"], ["V", "Viernes"], ["S", "Sábado"]];

function interruptor(texto, activo, alCambiar, desactivado) {
  const caja = h("input", { class: "interruptor", type: "checkbox", role: "switch", checked: activo, disabled: desactivado,
    onchange: () => alCambiar(caja.checked) });
  return h("label", { class: "fila-interruptor" }, h("span", {}, texto), caja);
}

/**
 * Ajustes › Apariencia: Automático (sigue al sistema), Claro u Oscuro. Se guarda en este equipo y cambia al instante
 * (no pasa por "Guardar"), así que también vale sin conexión.
 */
function panelApariencia() {
  const botones = OPCIONES_TEMA.map(([valor, texto]) =>
    h("button", { class: "chip", type: "button", "aria-pressed": String(valor === leerTema()), onclick: () => elegir(valor) }, texto));
  // Se marca lo que quedó guardado (no lo tocado): si el almacén falla, la marca y el tema no se contradicen.
  function elegir(valor) {
    guardarTema(valor);
    aplicarTema();
    const guardado = leerTema();
    botones.forEach((b, i) => b.setAttribute("aria-pressed", String(OPCIONES_TEMA[i][0] === guardado)));
    if (guardado !== valor) aviso("No se pudo guardar en este equipo");
  }
  return h("section", { class: "panel panel-apariencia", "aria-label": "Apariencia" },
    h("h2", { class: "seccion-titulo" }, "Apariencia"),
    h("div", { class: "filtros", role: "group", "aria-label": "Modo claro u oscuro" }, ...botones),
    h("p", { class: "ayuda-pie" }, "Solo en este equipo. Automático sigue el modo claro u oscuro del iPhone o la Mac."));
}

/**
 * Ajustes › Mis bonos: cambiar la contraseña de 4 dígitos (bonos-pin.js). Se crea la primera vez que se abre Mis bonos;
 * si se olvida, se borra desde la Mac con `scripts/bonos-pin-borrar.sh` y se crea otra. Se arma una vez.
 */
function panelBonos() {
  const cuerpo = h("div");
  const inicial = () => cuerpo.replaceChildren(
    h("button", { class: "boton boton-claro", type: "button", onclick: cambiar }, "Cambiar contraseña"),
    h("p", { class: "ayuda-pie" }, "La pide cada vez que abres Mis bonos. Si la olvidas, se borra desde la Mac mini y la creas otra vez."));
  async function cambiar() {
    try {
      const { configurado } = await pedir("/bonos/pin");
      if (!configurado) return aviso("Todavía no hay contraseña: se crea al abrir Mis bonos");
      cuerpo.replaceChildren(tecladoPin({ modo: "cambiar", alListo: inicial }),
        h("button", { class: "enlace-aparte", type: "button", onclick: inicial }, "Cancelar"));
    } catch (err) {
      aviso(err instanceof SinConexion ? "Sin conexión" : "No se pudo revisar la contraseña");
    }
  }
  inicial();
  return h("section", { class: "panel panel-bonos", "aria-label": "Mis bonos" },
    h("h2", { class: "seccion-titulo" }, "Contraseña de Mis bonos"), cuerpo);
}

/** Lo que dice la fila cerrada de un tipo: "Dom y mié · 17:05", "Lun · 9:28 · excepto día 1 · espera 2 h", "Sin horario" u "Horario incompleto". */
function resumenBorrador(b) {
  const r = leerBorradorHorario(b);
  if (r.error) return "Horario incompleto";
  if (!r.horario) return "Sin horario";
  const espera = r.horario.tolerancia ? ` · espera ${textoTolerancia(r.horario.tolerancia)}` : "";
  return `${textoHorario(r.horario)}${espera}${r.horario.vigilar ? "" : " · sin vigilar"}`;
}

/**
 * Ajustes › Horarios: cuándo se espera cada tipo; es lo que vigila la pantalla Estado. Lee los horarios de
 * `GET /estado` y guarda la lista completa con `PUT /horarios` (un tipo que no va en la lista queda sin horario).
 * Como Dispositivos, el panel se crea una vez y guarda su propio estado: si no carga, el resto de Ajustes sigue igual.
 */
function panelHorarios({ soloLectura = false } = {}) {
  let tipos = null; // [{ tipo, nombre }] en el orden de la config; null = todavía no cargan
  let guardados = new Map(); // tipo → Horario del servidor
  let borradores = []; // uno por tipo, en el mismo orden (logica.js: borradorHorario)
  let error = null; // error al cargar
  let guardando = false;
  let errores = new Map(); // "budget.horas" | "budget.general" | "general" → { nodo, marcar }
  let tarjetas = new Map(); // tipo → <details>
  let botonGuardar = null;

  const cuerpo = h("div", { class: "horarios-cuerpo" });
  const panel = h("section", { class: "panel panel-horarios", "aria-label": "Horarios" },
    h("div", { class: "horarios-cabecera" },
      h("h2", { class: "seccion-titulo" }, "Horarios"),
      h("p", { class: "texto-suave" }, "A qué hora se espera cada reporte (hora de CDMX). Con Vigilar encendido, si pasa su tolerancia (30 min, si no la cambias) y no llega, te aviso.")),
    cuerpo);

  function tomar(lista, horarios) {
    tipos = lista;
    guardados = new Map(horarios.map((x) => [x.tipo, x]));
    borradores = lista.map((t) => borradorHorario(t.tipo, guardados.get(t.tipo) ?? null));
  }

  async function cargar() {
    tipos = null;
    error = null;
    pintar();
    try {
      const r = await pedir("/estado");
      if (!Array.isArray(r?.filas)) throw new Error("respuesta sin filas");
      tomar(r.filas.map((f) => ({ tipo: f.tipo, nombre: f.nombre })), r.filas.map((f) => f.horario).filter(Boolean));
    } catch (err) {
      error = err;
    }
    pintar();
  }

  // --- Errores por campo ---

  /** `marcar(malo)` pinta el campo: aria-invalid en un texto, la clase en los botones de los días. */
  function errorCampo(clave, marcar = null) {
    const nodo = h("p", { class: "mensaje-error", role: "alert", hidden: true });
    errores.set(clave, { nodo, marcar });
    return nodo;
  }

  function ponerError(clave, texto) {
    const e = errores.get(clave);
    if (!e) return;
    e.nodo.textContent = texto ?? "";
    e.nodo.hidden = !texto;
    e.marcar?.(Boolean(texto));
  }

  function limpiarErrores() {
    for (const clave of errores.keys()) ponerError(clave, "");
  }

  /** Pone el error junto a su campo y abre su tipo; lo que no se ubica va al tipo o junto a "Guardar". → su nodo */
  function mostrarError(tipo, campo, texto) {
    let clave = tipo ? `${tipo}.${campo}` : "general";
    if (!errores.has(clave)) clave = tipo && errores.has(`${tipo}.general`) ? `${tipo}.general` : "general";
    ponerError(clave, texto);
    if (tipo && tarjetas.has(tipo)) tarjetas.get(tipo).open = true;
    return errores.get(clave)?.nodo;
  }

  const mostrar = (nodo) => nodo?.scrollIntoView?.({ block: "center", behavior: "smooth" });

  // --- Estado de "Guardar" ---

  // Se compara lo que saldría en el PUT: un campo a medias cuenta como cambio, para que "Guardar" diga qué falta.
  const igualQueGuardado = (b) =>
    JSON.stringify(leerBorradorHorario(b)) === JSON.stringify(leerBorradorHorario(borradorHorario(b.tipo, guardados.get(b.tipo) ?? null)));
  const sucio = () => borradores.some((b) => !igualQueGuardado(b));

  function actualizarGuardar() {
    if (!botonGuardar) return;
    botonGuardar.disabled = soloLectura || guardando || !sucio();
    botonGuardar.textContent = guardando ? "Guardando…" : sucio() ? "Guardar horarios" : "Guardado";
  }

  async function guardar() {
    if (soloLectura || guardando || !sucio()) return;
    limpiarErrores();
    // Primero se valida aquí: se marcan todos los campos que faltan y no sale nada.
    const lista = [];
    let primero = null;
    for (const b of borradores) {
      const r = leerBorradorHorario(b);
      if (r.error) {
        const nodo = mostrarError(b.tipo, r.campo, r.error);
        primero ??= nodo;
      } else if (r.horario) lista.push(r.horario);
    }
    if (primero) return mostrar(primero);
    guardando = true;
    actualizarGuardar();
    try {
      const r = await pedir("/horarios", { metodo: "PUT", cuerpo: { tipos: lista } });
      tomar(tipos, Array.isArray(r?.tipos) ? r.tipos : lista);
      aviso("Horarios guardados");
      guardando = false;
      return pintar();
    } catch (err) {
      if (err instanceof ErrorApi && err.estado === 400) {
        const lugar = ubicarErrorHorarios(err.cuerpo?.campo);
        mostrar(mostrarError(lugar.tipo, lugar.campo, textoErrorConfig(err.cuerpo?.error)));
      } else if (err instanceof SinConexion) ponerError("general", "Sin conexión: no se guardó. Tus cambios siguen aquí.");
      else if (err instanceof ErrorApi && err.estado === 401) { /* pedir ya bloqueó la app */ } else ponerError("general", "No se pudo guardar. Intenta de nuevo.");
    }
    guardando = false;
    actualizarGuardar();
  }

  // --- Piezas ---

  function filaTipo(b, nombre) {
    const sub = h("span", { class: "tipo-sub" }, resumenBorrador(b));
    const campos = h("div", { class: "horario-campos" });

    /** Un campo cambió: se quita su error, y el resumen y "Guardar" se ponen al día. */
    function alEditar(campo) {
      ponerError(`${b.tipo}.${campo}`, "");
      ponerError(`${b.tipo}.general`, "");
      ponerError("general", "");
      sub.textContent = resumenBorrador(b);
      actualizarGuardar();
    }

    function botonesSemana() {
      const grupo = h("div", { class: "dias-semana", role: "group", "aria-label": `Días de ${nombre}` },
        DIAS.map(([letra, dia], n) => {
          const boton = h("button", {
            class: "dia", type: "button", "aria-pressed": String(b.diasSemana.includes(n)), "aria-label": dia, title: dia, disabled: soloLectura,
            onclick: () => {
              const puesto = b.diasSemana.includes(n);
              b.diasSemana = puesto ? b.diasSemana.filter((x) => x !== n) : [...b.diasSemana, n];
              boton.setAttribute("aria-pressed", String(!puesto));
              alEditar("dias");
            },
          }, letra);
          return boton;
        }));
      return h("div", { class: "campo-bloque" },
        h("span", { class: "campo-titulo" }, "Días"),
        grupo,
        errorCampo(`${b.tipo}.dias`, (malo) => { grupo.className = malo ? "dias-semana invalido" : "dias-semana"; }));
    }

    function campoTexto({ campo, titulo, valor, ejemplo, ayuda, etiqueta, alCambiar }) {
      const entrada = h("input", {
        class: "entrada", type: "text", value: valor, placeholder: ejemplo, "aria-label": etiqueta, maxlength: 80,
        autocomplete: "off", autocapitalize: "none", spellcheck: "false", disabled: soloLectura,
        oninput: () => { alCambiar(entrada.value); alEditar(campo); },
      });
      return h("div", { class: "campo-bloque" },
        h("span", { class: "campo-titulo" }, titulo),
        entrada,
        h("p", { class: "texto-suave" }, ayuda),
        errorCampo(`${b.tipo}.${campo}`, (malo) => entrada.setAttribute("aria-invalid", String(malo))));
    }

    /** Cuánto se espera antes de avisar. Si el horario trae una tolerancia que no está en la lista, se agrega. */
    function campoTolerancia() {
      const opciones = [...new Set([...TOLERANCIAS, Number(b.tolerancia) || TOLERANCIA_MIN])].sort((x, y) => x - y);
      const lista = h("select", {
        class: "entrada", "aria-label": `Tolerancia de ${nombre}`, disabled: soloLectura,
        onchange: () => { b.tolerancia = Number(lista.value); alEditar("tolerancia"); },
      }, opciones.map((min) => h("option", { value: String(min) }, textoTolerancia(min))));
      lista.value = String(Number(b.tolerancia) || TOLERANCIA_MIN);
      return h("div", { class: "campo-bloque" },
        h("span", { class: "campo-titulo" }, "Tolerancia"),
        lista,
        h("p", { class: "texto-suave" }, "Cuánto se espera después de su hora antes de avisar que no llegó."));
    }

    /** Vigilar, días, horas, tolerancia y (por semana) los días del mes en que no corre: solo si el tipo tiene horario. */
    function dibujarCampos() {
      errores.delete(`${b.tipo}.dias`);
      errores.delete(`${b.tipo}.horas`);
      errores.delete(`${b.tipo}.excepto`);
      if (!b.cada) return campos.replaceChildren();
      // replaceChildren no descarta null: la lista se arma solo con lo que hay.
      campos.replaceChildren(...[
        interruptor("Vigilar", b.vigilar, (v) => { b.vigilar = v; alEditar("vigilar"); }, soloLectura),
        b.cada === "semana"
          ? botonesSemana()
          : campoTexto({
            campo: "dias", titulo: "Días del mes", valor: b.diasMes, ejemplo: "1, 10, 20, penúltimo", etiqueta: `Días del mes de ${nombre}`,
            ayuda: "Del 1 al 31, «último» o «penúltimo», separados por comas.", alCambiar: (v) => { b.diasMes = v; },
          }),
        campoTexto({
          campo: "horas", titulo: "Horas", valor: b.horas, ejemplo: "11:25, 19:25", etiqueta: `Horas de ${nombre}`,
          ayuda: "De 1 a 4 horas, separadas por comas.", alCambiar: (v) => { b.horas = v; },
        }),
        campoTolerancia(),
        b.cada === "semana"
          ? campoTexto({
            campo: "excepto", titulo: "No corre si cae en", valor: b.excepto, ejemplo: "1", etiqueta: `Días del mes en que no corre ${nombre}`,
            ayuda: "Opcional. Días del mes en que no se espera: del 1 al 31, «último» o «penúltimo».", alCambiar: (v) => { b.excepto = v; },
          })
          : null,
      ].filter(Boolean));
    }

    const selector = h("select", {
      class: "entrada", "aria-label": `Horario de ${nombre}`, disabled: soloLectura,
      onchange: () => { b.cada = selector.value; dibujarCampos(); alEditar("cada"); },
    },
      h("option", { value: "" }, "Sin horario"),
      h("option", { value: "semana" }, "Cada semana"),
      h("option", { value: "mes" }, "Cada mes"));
    selector.value = b.cada;
    dibujarCampos();
    const detalle = h("details", { class: "horario-tipo", "data-tipo": b.tipo },
      h("summary", { class: "tipo-resumen" }, h("span", { class: "tipo-nombre" }, nombre), sub),
      h("div", { class: "tipo-cuerpo" },
        h("label", { class: "campo" }, "Se espera", selector),
        campos,
        errorCampo(`${b.tipo}.general`)));
    tarjetas.set(b.tipo, detalle);
    return detalle;
  }

  function pintar() {
    // Al repintar (tras guardar) los tipos que se veían abiertos siguen abiertos.
    const abiertos = new Set([...tarjetas].filter(([, d]) => d.open).map(([id]) => id));
    errores = new Map();
    tarjetas = new Map();
    botonGuardar = null;
    if (!tipos) {
      if (!error) return cuerpo.replaceChildren(h("p", { class: "texto-suave horarios-mensaje" }, "Cargando…"));
      return cuerpo.replaceChildren(h("div", { class: "horarios-mensaje" },
        h("p", { class: "texto-suave" }, textoErrorCarga("los horarios", error instanceof SinConexion)),
        h("button", { class: "boton boton-claro", type: "button", onclick: cargar }, "Reintentar")));
    }
    botonGuardar = h("button", { class: "boton", type: "button", onclick: guardar });
    cuerpo.replaceChildren(
      ...tipos.map((t, i) => filaTipo(borradores[i], t.nombre)),
      h("div", { class: "barra-guardar horarios-guardar" }, errorCampo("general"), botonGuardar));
    for (const id of abiertos) if (tarjetas.has(id)) tarjetas.get(id).open = true;
    if (soloLectura) botonGuardar.title = SOLO_LECTURA;
    actualizarGuardar();
  }

  cargar();
  return panel;
}

/** ctx: { soloLectura } — sin sesión del Worker no hay con qué guardar: los campos y "Guardar" quedan desactivados. */
export function vistaAjustes({ soloLectura = false } = {}) {
  let guardada = null; // la Config del servidor
  let borrador = null; // lo que se edita
  let cargando = true;
  let error = null;
  let reintentos = 0;
  let guardando = false;
  let cerrandoSesion = false;
  let errores = new Map(); // "budget.nombre" | "silencio" | "general" → { nodo }
  let tarjetas = new Map(); // id del tipo → <details>

  const contenido = h("div", { class: "ajustes-contenido" });
  const vista = h("section", { class: "vista ajustes" },
    h("header", { class: "encabezado" },
      h("span", { class: "marca" }, "CHASEP REPORTES"),
      h("h1", { class: "titulo" }, "Ajustes")),
    contenido);

  let botonGuardar = null;
  // Se crea una vez: guarda su propio estado y la vista lo vuelve a poner en cada repintado.
  const dispositivos = panelDispositivos({ soloLectura, alCerrarEsta: () => salir() });
  const horarios = panelHorarios({ soloLectura });
  const correo = panelCorreo({ soloLectura });
  const organigrama = panelOrganigrama({ soloLectura });
  const bonos = soloLectura ? null : panelBonos();
  const oficina = panelOficina({ soloLectura });

  async function cargar() {
    cargando = true;
    error = null;
    pintar();
    try {
      guardada = await pedir("/config");
      borrador = structuredClone(guardada);
      reintentos = 0;
    } catch (err) {
      error = err;
    }
    cargando = false;
    pintar();
  }

  function reintentar() {
    reintentos++;
    cargar();
  }

  // --- Errores por campo ---

  function ponerError(clave, texto) {
    const nodo = errores.get(clave);
    if (!nodo) return false;
    nodo.textContent = texto ?? "";
    nodo.hidden = !texto;
    return true;
  }

  function limpiarErrores() {
    for (const clave of errores.keys()) ponerError(clave, "");
  }

  /** Muestra el 400 de `PUT /config` junto a su campo; lo que no se ubica va junto a "Guardar". */
  function mostrarErrorServidor(err) {
    const campo = err.cuerpo?.campo;
    const lugar = ubicarErrorConfig(campo);
    const texto = textoErrorConfig(err.cuerpo?.error);
    let clave = "general";
    if (lugar.tipo) clave = `${lugar.tipo}.${lugar.campo}`;
    else if (lugar.silencio !== undefined) clave = "silencio";
    if (!errores.has(clave)) clave = lugar.tipo && errores.has(`${lugar.tipo}.general`) ? `${lugar.tipo}.general` : "general";
    ponerError(clave, texto);
    if (lugar.tipo && tarjetas.has(lugar.tipo)) tarjetas.get(lugar.tipo).open = true;
    const nodo = errores.get(clave);
    nodo?.scrollIntoView?.({ block: "center", behavior: "smooth" });
  }

  function errorCampo(clave) {
    const nodo = h("p", { class: "mensaje-error", role: "alert", hidden: true });
    errores.set(clave, nodo);
    return nodo;
  }

  // --- Estado de "Guardar" ---

  const sucio = () => Boolean(guardada && borrador && hayCambiosConfig(guardada, borrador));

  function actualizarGuardar() {
    if (!botonGuardar) return;
    botonGuardar.disabled = soloLectura || guardando || !sucio();
    botonGuardar.textContent = guardando ? "Guardando…" : sucio() ? "Guardar cambios" : "Guardado";
  }

  /** Un campo cambió: se quita su error, y "Guardar" se activa si hay diferencias. */
  function alEditar(clave) {
    ponerError(clave, "");
    ponerError("general", "");
    actualizarGuardar();
  }

  async function guardar() {
    if (soloLectura || guardando || !sucio()) return;
    guardando = true;
    limpiarErrores();
    actualizarGuardar();
    try {
      const nueva = await pedir("/config", { metodo: "PUT", cuerpo: cuerpoConfig(borrador) });
      guardada = nueva;
      borrador = structuredClone(nueva);
      aviso("Ajustes guardados");
      guardando = false;
      return pintar();
    } catch (err) {
      if (err instanceof ErrorApi && err.estado === 400) mostrarErrorServidor(err);
      else if (err instanceof SinConexion) ponerError("general", "Sin conexión: no se guardó. Tus cambios siguen aquí.");
      else if (err instanceof ErrorApi && err.estado === 401) { /* pedir ya bloqueó la app */ } else ponerError("general", "No se pudo guardar. Intenta de nuevo.");
    }
    guardando = false;
    actualizarGuardar();
  }

  function salir() {
    if (cerrandoSesion) return Promise.resolve();
    cerrandoSesion = true;
    // Sin sesión del Worker (solo lectura) no hay a quién avisar; sin red, la sesión local se cierra igual.
    return salirDeSesion({
      llamarApi: soloLectura ? null : () => pedir("/auth/salir", { metodo: "POST", sinBloqueo: true }),
      cerrarLocal: cerrar,
      irABloqueo: () => { marcarSalidaManual(); ir("#/bloqueo"); }, // tras "Salir" el bloqueo no intenta entrar solo
    });
  }

  // --- Piezas ---

  function chipsDestinos(tipo, clave) {
    const lista = h("div", { class: "chips-destino" });
    const nuevo = h("input", {
      class: "entrada", type: "text", placeholder: "Agregar destino", "aria-label": "Nuevo destino", maxlength: MAX_DESTINO + 20,
      disabled: soloLectura,
      onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); agregar(); } },
    });
    const dibujar = () => lista.replaceChildren(...tipo.destinos.map((d) =>
      h("span", { class: "chip-destino" },
        h("span", { class: "chip-texto" }, d),
        h("button", { class: "chip-quitar", type: "button", "aria-label": `Quitar ${d}`, disabled: soloLectura, onclick: () => {
          tipo.destinos = quitarDestino(tipo.destinos, d);
          dibujar();
          alEditar(clave);
        } }, icono(CERRAR, 14)))));
    function agregar() {
      const r = agregarDestino(tipo.destinos, nuevo.value);
      if (r.error) return ponerError(clave, r.error);
      if (r.destinos === tipo.destinos) return;
      tipo.destinos = r.destinos;
      nuevo.value = "";
      dibujar();
      alEditar(clave);
    }
    dibujar();
    return h("div", { class: "campo-bloque" },
      h("span", { class: "campo-titulo" }, "Destinos"),
      lista,
      h("div", { class: "fila-agregar" }, nuevo,
        h("button", { class: "boton boton-claro", type: "button", disabled: soloLectura, onclick: agregar }, "Agregar")),
      errorCampo(clave));
  }

  function panelTipo(tipo) {
    const nombre = h("input", { class: "entrada", type: "text", value: tipo.nombre, maxlength: MAX_NOMBRE_TIPO, "aria-label": `Nombre de ${tipo.nombre}`,
      disabled: soloLectura, oninput: () => { tipo.nombre = nombre.value; resumen.textContent = nombre.value.trim() || "Sin nombre"; alEditar(`${tipo.id}.nombre`); } });
    const pie = h("textarea", { class: "pie-area ajustes-pie", rows: 4, disabled: soloLectura, "aria-label": `Pie de ${tipo.nombre}`,
      oninput: () => { tipo.pie = pie.value; alEditar(`${tipo.id}.pie`); } });
    pie.value = tipo.pie;
    const resumen = h("span", { class: "tipo-nombre" }, tipo.nombre);
    const portal = tipo.id === TIPO_PORTAL;
    const detalle = h("details", { class: "panel panel-tipo", "data-tipo": tipo.id },
      h("summary", { class: "tipo-resumen" }, resumen,
        h("span", { class: "tipo-sub" }, tipo.solo_lectura ? "Aviso para ti" : portal ? "Pendiente para ti" : "Se reenvía")),
      h("div", { class: "tipo-cuerpo" },
        h("div", { class: "campo-bloque" }, h("span", { class: "campo-titulo" }, "Nombre"), nombre, errorCampo(`${tipo.id}.nombre`)),
        tipo.solo_lectura
          ? h("p", { class: "texto-suave" }, "Este tipo solo te avisa a ti: no tiene destinos.")
          : portal
            ? h("p", { class: "texto-suave" }, "No se reenvía: queda pendiente hasta que entras al portal y se marca sola cuando llega el corte. Te la recuerda a la hora y a las 3 horas.")
            : chipsDestinos(tipo, `${tipo.id}.destinos`),
        portal ? null : h("div", { class: "campo-bloque" },
          h("span", { class: "campo-titulo" }, "Pie"),
          pie,
          h("p", { class: "ayuda-pie" }, "Variables: ", VARIABLES_PIE.map((v) => h("code", { class: "variable" }, v))),
          errorCampo(`${tipo.id}.pie`)),
        interruptor("Avisarme cuando llegue", tipo.aviso, (v) => { tipo.aviso = v; alEditar(`${tipo.id}.aviso`); }, soloLectura),
        errorCampo(`${tipo.id}.aviso`),
        errorCampo(`${tipo.id}.general`)));
    tarjetas.set(tipo.id, detalle);
    return detalle;
  }

  function panelSilencio(s) {
    const inicio = h("input", { class: "entrada", type: "time", value: s.inicio, required: true, disabled: soloLectura, "aria-label": "Inicio del silencio",
      oninput: () => { s.inicio = inicio.value; alEditar("silencio"); } });
    const fin = h("input", { class: "entrada", type: "time", value: s.fin, required: true, disabled: soloLectura, "aria-label": "Fin del silencio",
      oninput: () => { s.fin = fin.value; alEditar("silencio"); } });
    return h("section", { class: "panel panel-silencio", "aria-label": "Horario de silencio" },
      h("h2", { class: "seccion-titulo" }, "Horario de silencio"),
      interruptor("No avisar en este horario", s.activo, (v) => { s.activo = v; alEditar("silencio"); }, soloLectura),
      h("div", { class: "filas-hora" },
        h("label", { class: "campo" }, "Desde", inicio),
        h("label", { class: "campo" }, "Hasta", fin)),
      errorCampo("silencio"));
  }

  /** Mis avisos (15-dic-2026): lo de "avísame si…" vive en #/mis-avisos. */
  function filaMisAvisos() {
    return h("section", { class: "panel", "aria-label": "Mis avisos" },
      h("a", { class: "inicio-fila", href: "#/mis-avisos" },
        h("span", { class: "inicio-fila-textos" }, h("b", {}, "Mis avisos"), h("small", {}, "Te aviso de lo que me pidas")),
        h("span", { class: "inicio-lado", "aria-hidden": "true" }, "›")));
  }

  /** Estado ya no tiene pestaña: se abre desde aquí (la pestaña Ajustes queda marcada en `#/estado`). */
  function filaEstado() {
    return h("section", { class: "panel", "aria-label": "Estado de los reportes" },
      h("a", { class: "inicio-fila", href: "#/estado" },
        h("span", { class: "inicio-fila-textos" }, h("b", {}, "Estado de los reportes")),
        h("span", { class: "inicio-lado", "aria-hidden": "true" }, "›")));
  }

  /**
   * "Entrar al portal" sin depender de que haya tarjeta del portal: corre el atajo de iOS (sin target: abre otra
   * app) y le avisa a la Mac mini para que Chrome ya esté al frente en el portal. No guarda nada.
   */
  function panelPortal() {
    return h("section", { class: "panel panel-portal", "aria-label": "Portal Hycite" },
      h("h2", { class: "seccion-titulo" }, "Portal Hycite"),
      h("a", { class: "boton boton-icono enlace-app", href: ATAJO_PORTAL, onclick: () => pedirPortal() }, icono(ABRIR, 22), TEXTO_PORTAL),
      h("p", { class: "ayuda-pie" }, soloLectura
        ? "Sin conexión: el atajo sí abre, pero la Mac mini no recibe el aviso de poner Chrome al frente ni de sacar el corte."
        : "Abre la Mac mini con Chrome al frente en el portal y pide el corte: en cuanto inicies sesión, la tarea CHASEP interno lo saca (si ya está corriendo, no arranca otra)."),
      h("a", { class: "enlace-aparte enlace-app", href: ATAJO_PORTAL, onclick: () => pedirPortal({ corte: false }) }, "Solo abrir el portal, sin pedir el corte"),
      soloLectura ? null : panelEstadoPortal());
  }

  /** Se guarda en este equipo y al instante (no pasa por "Guardar"): por eso también vale sin conexión. */
  function panelReenvio() {
    return h("section", { class: "panel panel-reenvio", "aria-label": "Reenviar" },
      h("h2", { class: "seccion-titulo" }, "Reenviar"),
      interruptor("Mandar las imágenes como JPEG", imagenesJpeg(), (v) => {
        ponerImagenesJpeg(v);
        aviso(v ? "Las imágenes saldrán en JPEG" : "Las imágenes saldrán como llegaron");
      }, false),
      h("p", { class: "ayuda-pie" }, "Solo en este equipo. Enciéndelo si WhatsApp recibe las imágenes como archivo y no como foto."));
  }

  function pintar() {
    // Al repintar (p. ej. tras guardar) los tipos que se veían abiertos siguen abiertos.
    const abiertos = new Set([...tarjetas].filter(([, d]) => d.open).map(([id]) => id));
    errores = new Map();
    tarjetas = new Map();
    botonGuardar = null;
    const sesion = h("button", { class: "boton boton-salir", type: "button", onclick: salir }, "Cerrar sesión");
    if (cargando) return contenido.replaceChildren(esqueleto());
    if (error) {
      // El texto cambia con cada Reintentar (también en solo lectura): así se nota que volvió a intentar.
      return contenido.replaceChildren(
        filaEstado(),
        filaMisAvisos(),
        panelPortal(),
        mensajePanel(textoErrorCarga("los ajustes", error instanceof SinConexion, reintentos), { alReintentar: reintentar }),
        panelApariencia(),
        sesion);
    }
    botonGuardar = h("button", { class: "boton", type: "button", onclick: guardar });
    contenido.replaceChildren(...[
      soloLectura ? h("p", { class: "nota" }, "Sin conexión · solo lectura. Los ajustes se ven, pero no se pueden cambiar.") : null,
      filaEstado(),
      filaMisAvisos(),
      panelPortal(),
      h("h2", { class: "seccion-titulo seccion-fuera" }, "Tipos de envío"),
      borrador.tipos.map(panelTipo),
      panelSilencio(borrador.silencio),
      h("div", { class: "barra-guardar" }, errorCampo("general"), botonGuardar),
      panelReenvio(),
      panelApariencia(),
      horarios,
      correo,
      organigrama,
      bonos,
      oficina,
      dispositivos,
      sesion,
    ].flat().filter(Boolean)); // replaceChildren escribiría "null" por cada hueco
    for (const id of abiertos) if (tarjetas.has(id)) tarjetas.get(id).open = true;
    if (soloLectura) botonGuardar.title = SOLO_LECTURA;
    actualizarGuardar();
  }

  cargar();
  return vista;
}
