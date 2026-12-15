// Catálogo: personas (sueldo mensual), conceptos de gasto y distribuidores. Nada se borra: las bajas llevan fecha.
import { cerrarSesion, pedir } from "./api.js";
import { activarAvisos, puedeActivarAvisos } from "./avisos.js";
import { aCentavos, formatoPesos } from "./logica.js";
import { aviso, campo, h, hoja, textoError, pintar } from "./ui.js";

const hoy = () => new Date(Date.now() - 6 * 3_600_000).toISOString().slice(0, 10);
const BLOQUE = { fijo: "Fijo", variable: "Variable", imss: "IMSS", impuestos: "Impuestos", honorarios: "Honorarios" };
const dma = (f) => f.split("-").reverse().join("/");
const pesosEnCampo = (c) => (c === null || c === undefined ? "" : String(c / 100));

async function enviar(ruta, metodo, cuerpo, cerrar, texto) {
  try { await pedir(ruta, { metodo, cuerpo }); cerrar(); aviso(texto); pantallaCatalogo(); } catch (e) { aviso(e.estado === 409 ? "Ese número ya existe" : textoError(e)); }
}

export async function pantallaCatalogo() {
  pintar(h("div", { class: "carga" }, h("p", null, "Cargando…")));
  let c;
  try { c = await pedir("/oficina/catalogo"); } catch (e) { return pintar(h("div", { class: "card centro" }, h("p", null, textoError(e)), h("button", { class: "btn plata", onclick: pantallaCatalogo }, "Reintentar"))); }
  const activo = (x) => !x.baja || x.baja >= hoy();
  pintar(
    h("h2", { class: "t" }, "Catálogo"),
    h("p", { class: "sub" }, "Altas, bajas y cambios. Una baja guarda su fecha: las quincenas anteriores no cambian."),
    h("div", { class: "card" }, h("h3", null, "Personas"),
      c.personas.map((p) => h("button", { class: "fila", type: "button", onclick: () => hojaPersona(p) },
        h("div", null, h("div", { class: `n${activo(p) ? "" : " apagado"}` }, p.nombre), h("div", { class: "d" }, p.baja ? `Baja el ${dma(p.baja)}` : `Desde ${dma(p.alta)}`)),
        h("div", { class: "m num" }, `${formatoPesos(p.mensual)}/mes`))),
      h("button", { class: "btn plata", onclick: () => hojaPersona(null) }, "Agregar persona")),
    h("div", { class: "card" }, h("h3", null, "Conceptos de gasto"),
      c.conceptos.map((k) => h("button", { class: "fila", type: "button", onclick: () => hojaConcepto(k) },
        h("div", null, h("div", { class: `n${activo(k) ? "" : " apagado"}` }, k.nombre), h("div", { class: "d" }, BLOQUE[k.bloque], k.bloque === "fijo" ? ` · ${k.quincena}ª quincena` : "", k.baja ? ` · baja el ${dma(k.baja)}` : "")),
        k.monto_fijo !== null ? h("div", { class: "m num" }, formatoPesos(k.monto_fijo)) : null)),
      h("button", { class: "btn plata", onclick: () => hojaConcepto(null) }, "Agregar concepto")),
    h("div", { class: "card" }, h("h3", null, "Distribuidores"),
      c.distribuidores.map((d) => h("button", { class: "fila", type: "button", onclick: () => hojaDistribuidor(d) },
        h("div", null, h("div", { class: `n${activo(d) ? "" : " apagado"}` }, `${d.numero} · ${d.nombre}`), h("div", { class: "d" }, d.baja ? `Baja el ${dma(d.baja)}` : `Desde ${dma(d.alta)}`)),
        h("div", { class: "m num" }, `${formatoPesos(d.renta)}/mes`))),
      h("button", { class: "btn plata", onclick: () => hojaDistribuidor(null) }, "Agregar distribuidor")),
    puedeActivarAvisos() ? h("button", { class: "btn plata", onclick: activarAvisos }, "Activar avisos en este equipo") : null,
    h("button", { class: "btn rojo", onclick: async () => { try { await pedir("/oficina/salir", { metodo: "POST" }); } catch { /* sin red: igual se cierra aquí */ } cerrarSesion(); location.hash = "#/"; location.reload(); } }, "Salir"),
  );
}

function hojaPersona(p) {
  const nombre = h("input", { maxlength: 80, value: p?.nombre ?? "" });
  const mensual = h("input", { inputmode: "decimal", value: pesosEnCampo(p?.mensual), placeholder: "$0" });
  const fecha = h("input", { type: "date", value: hoy() });
  const baja = h("input", { type: "date", value: hoy() });
  if (!p) {
    const cerrarNueva = hoja("Persona nueva", campo("Nombre", nombre), campo("Sueldo mensual", mensual), campo("Fecha de alta", fecha),
      h("p", { class: "sub" }, "Cada quincena cobra la mitad; si entra a media quincena, solo sus días."),
      h("button", { class: "btn", onclick: () => {
        const m = aCentavos(mensual.value);
        if (!nombre.value.trim() || !m) return aviso("Escribe nombre y sueldo");
        enviar("/oficina/personas", "POST", { nombre: nombre.value.trim(), mensual: m, alta: fecha.value }, cerrarNueva, "Persona agregada");
      } }, "Agregar"));
    return;
  }
  const cerrar = hoja(p.nombre, campo("Nombre", nombre), campo("Sueldo mensual", mensual), campo("El sueldo nuevo cuenta desde", fecha),
    h("button", { class: "btn", onclick: () => {
      const cuerpo = {};
      if (nombre.value.trim() !== p.nombre) cuerpo.nombre = nombre.value.trim();
      const m = aCentavos(mensual.value);
      if (m === null) return aviso("Revisa el sueldo");
      if (m !== p.mensual) { cuerpo.mensual = m; cuerpo.desde = fecha.value; }
      if (!Object.keys(cuerpo).length) return cerrar();
      enviar(`/oficina/personas/${p.id}`, "PATCH", cuerpo, cerrar, "Guardado");
    } }, "Guardar"),
    p.baja ? h("button", { class: "btn plata", onclick: () => enviar(`/oficina/personas/${p.id}`, "PATCH", { baja: null }, cerrar, "Reactivada") }, "Quitar la baja")
      : h("div", { class: "card" }, h("h3", null, "Dar de baja"), campo("Último día", baja), h("button", { class: "btn rojo", onclick: () => enviar(`/oficina/personas/${p.id}`, "PATCH", { baja: baja.value }, cerrar, "Baja guardada") }, "Dar de baja")));
}

function hojaConcepto(k) {
  let bloque = k?.bloque ?? "variable";
  const nombre = h("input", { maxlength: 80, value: k?.nombre ?? "" });
  const monto = h("input", { inputmode: "decimal", value: pesosEnCampo(k?.monto_fijo), placeholder: "$0" });
  const quincena = h("select", null, h("option", { value: "2" }, "2ª quincena"), h("option", { value: "1" }, "1ª quincena"));
  quincena.value = String(k?.quincena ?? 2);
  const deFijo = h("div", null, campo("Monto mensual", monto), campo("Se paga en", quincena));
  const pintarChips = () => { deFijo.hidden = bloque !== "fijo"; chips.forEach((c) => c.setAttribute("aria-pressed", String(c.dataset.b === bloque))); };
  const chips = Object.entries(BLOQUE).map(([b, n]) => h("button", { type: "button", class: "chip", "data-b": b, onclick: () => { bloque = b; pintarChips(); } }, n));
  const datos = () => {
    const m = aCentavos(monto.value);
    if (!nombre.value.trim() || (bloque === "fijo" && !m)) { aviso(bloque === "fijo" ? "Escribe nombre y monto" : "Escribe el nombre"); return null; }
    return { nombre: nombre.value.trim(), bloque, monto_fijo: bloque === "fijo" ? m : null, quincena: bloque === "fijo" ? Number(quincena.value) : null };
  };
  const cerrar = hoja(k ? k.nombre : "Concepto nuevo", campo("Nombre", nombre), h("div", { class: "chips" }, chips), deFijo,
    h("button", { class: "btn", onclick: () => { const d = datos(); if (d) enviar(k ? `/oficina/conceptos/${k.id}` : "/oficina/conceptos", k ? "PATCH" : "POST", d, cerrar, "Guardado"); } }, k ? "Guardar" : "Agregar"),
    k ? h("button", { class: k.baja ? "btn plata" : "btn rojo", onclick: () => enviar(`/oficina/conceptos/${k.id}`, "PATCH", { baja: k.baja ? null : hoy() }, cerrar, k.baja ? "Reactivado" : "Dado de baja") }, k.baja ? "Reactivar" : "Dar de baja") : null);
  pintarChips();
}

function hojaDistribuidor(d) {
  const numero = h("input", { inputmode: "numeric", maxlength: 20, value: d?.numero ?? "" });
  const nombre = h("input", { maxlength: 80, value: d?.nombre ?? "" });
  const renta = h("input", { inputmode: "decimal", value: pesosEnCampo(d?.renta), placeholder: "$0" });
  const alta = h("input", { type: "date", value: hoy() });
  const cerrar = hoja(d ? `${d.numero} · ${d.nombre}` : "Distribuidor nuevo",
    d ? null : campo("Número de distribuidor", numero), campo("Nombre", nombre), campo("Renta mensual", renta), d ? null : campo("Desde", alta),
    h("button", { class: "btn", onclick: () => {
      const r = aCentavos(renta.value);
      if (!nombre.value.trim() || !r || (!d && !numero.value.trim())) return aviso("Completa los datos");
      if (d) enviar(`/oficina/distribuidores/${d.id}`, "PATCH", { nombre: nombre.value.trim(), renta: r }, cerrar, "Guardado");
      else enviar("/oficina/distribuidores", "POST", { numero: numero.value.trim(), nombre: nombre.value.trim(), renta: r, alta: alta.value }, cerrar, "Distribuidor agregado");
    } }, d ? "Guardar" : "Agregar"),
    d ? h("button", { class: d.baja ? "btn plata" : "btn rojo", onclick: () => enviar(`/oficina/distribuidores/${d.id}`, "PATCH", { baja: d.baja ? null : hoy() }, cerrar, d.baja ? "Reactivado" : "Dado de baja") }, d.baja ? "Reactivar" : "Dar de baja") : null);
}
