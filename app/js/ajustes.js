// Ajustes: por tipo (nombre, destinos, pie y aviso), horario de silencio, dispositivos y cerrar sesión.
// Lee `GET /config` y guarda con `PUT /config`; el servidor valida y, si algo no cuadra, responde 400 con el `campo`.
// Los tipos no se agregan ni se quitan. Sin conexión (solo lectura) se ven los valores y nada se puede cambiar.
import { pedir, SinConexion, ErrorApi } from "./api.js";
import { cerrar, marcarSalidaManual } from "./sesion.js";
import { ir } from "./rutas.js";
import {
  agregarDestino, quitarDestino, cuerpoConfig, hayCambiosConfig, ubicarErrorConfig, textoErrorCarga, textoErrorConfig, salirDeSesion, VARIABLES_PIE, MAX_DESTINO,
  MAX_NOMBRE_TIPO,
} from "./logica.js";
import { h, icono, aviso } from "./ui.js";
import { mensajePanel } from "./lista.js";
import { panelDispositivos } from "./dispositivos.js";

const SOLO_LECTURA = "Sin conexión: solo lectura";
const CERRAR = ["M6 6l12 12", "M18 6L6 18"];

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
  const dispositivos = panelDispositivos({ soloLectura });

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

  function interruptor(texto, activo, alCambiar) {
    const caja = h("input", { class: "interruptor", type: "checkbox", role: "switch", checked: activo, disabled: soloLectura,
      onchange: () => alCambiar(caja.checked) });
    return h("label", { class: "fila-interruptor" }, h("span", {}, texto), caja);
  }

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
    const detalle = h("details", { class: "panel panel-tipo", "data-tipo": tipo.id },
      h("summary", { class: "tipo-resumen" }, resumen, h("span", { class: "tipo-sub" }, tipo.solo_lectura ? "Aviso para ti" : "Se reenvía")),
      h("div", { class: "tipo-cuerpo" },
        h("div", { class: "campo-bloque" }, h("span", { class: "campo-titulo" }, "Nombre"), nombre, errorCampo(`${tipo.id}.nombre`)),
        tipo.solo_lectura
          ? h("p", { class: "texto-suave" }, "Este tipo solo te avisa a ti: no tiene destinos.")
          : chipsDestinos(tipo, `${tipo.id}.destinos`),
        h("div", { class: "campo-bloque" },
          h("span", { class: "campo-titulo" }, "Pie"),
          pie,
          h("p", { class: "ayuda-pie" }, "Variables: ", VARIABLES_PIE.map((v) => h("code", { class: "variable" }, v))),
          errorCampo(`${tipo.id}.pie`)),
        interruptor("Avisarme cuando llegue", tipo.aviso, (v) => { tipo.aviso = v; alEditar(`${tipo.id}.aviso`); }),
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
      interruptor("No avisar en este horario", s.activo, (v) => { s.activo = v; alEditar("silencio"); }),
      h("div", { class: "filas-hora" },
        h("label", { class: "campo" }, "Desde", inicio),
        h("label", { class: "campo" }, "Hasta", fin)),
      errorCampo("silencio"));
  }

  function pintar() {
    // Al repintar (p. ej. tras guardar) los tipos que se veían abiertos siguen abiertos.
    const abiertos = new Set([...tarjetas].filter(([, d]) => d.open).map(([id]) => id));
    errores = new Map();
    tarjetas = new Map();
    botonGuardar = null;
    const sesion = h("button", { class: "boton boton-salir", type: "button", onclick: salir }, "Cerrar sesión");
    if (cargando) return contenido.replaceChildren(mensajePanel("Cargando…"));
    if (error) {
      // El texto cambia con cada Reintentar (también en solo lectura): así se nota que volvió a intentar.
      return contenido.replaceChildren(
        mensajePanel(textoErrorCarga("los ajustes", error instanceof SinConexion, reintentos), { alReintentar: reintentar }),
        sesion);
    }
    botonGuardar = h("button", { class: "boton", type: "button", onclick: guardar });
    contenido.replaceChildren(...[
      soloLectura ? h("p", { class: "nota" }, "Sin conexión · solo lectura. Los ajustes se ven, pero no se pueden cambiar.") : null,
      h("h2", { class: "seccion-titulo seccion-fuera" }, "Tipos de envío"),
      borrador.tipos.map(panelTipo),
      panelSilencio(borrador.silencio),
      h("div", { class: "barra-guardar" }, errorCampo("general"), botonGuardar),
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
