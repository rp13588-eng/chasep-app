// Gastos: fijos (se ponen solos), variables (con su promedio), IMSS, impuestos y honorarios, y caja chica.
import { pedir } from "./api.js";
import { aCentavos, formatoPesos, nombreQuincena } from "./logica.js";
import { quincenaActual } from "./quincena.js";
import { aviso, campo, h, hoja, textoError, pintar } from "./ui.js";

const BLOQUES = [
  ["fijo", "Fijos · se ponen solos"],
  ["variable", "Variables"],
  ["especial", "IMSS, impuestos y honorarios"],
];
const especial = (b) => b === "imss" || b === "impuestos" || b === "honorarios";

function detalle(g) {
  if (g.bloque === "fijo") return g.auto ? "Se puso solo" : "Cambiado a mano";
  if (g.previo) return "Igual que la vez anterior · confírmalo";
  if (g.bloque === "variable" && g.variacion.promedio !== null) {
    const p = g.variacion.pct;
    return [`Promedio ${formatoPesos(g.variacion.promedio)}`, p !== null && Math.abs(p) >= 1 ? h("span", { class: g.variacion.pideNota ? "cambio" : null }, ` · ${p > 0 ? "+" : ""}${p} %`) : null];
  }
  return g.nota ?? "";
}

export async function pantallaGastos() {
  pintar(h("div", { class: "carga" }, h("p", null, "Cargando…")));
  let d;
  try { d = await quincenaActual(); } catch (e) { return pintar(h("div", { class: "card centro" }, h("p", null, textoError(e)), h("button", { class: "btn plata", onclick: pantallaGastos }, "Reintentar"))); }
  const q = d.quincena;
  const editable = q.estado !== "aprobada";
  const fila = (g) => h("button", { class: "fila", type: "button", disabled: !editable, onclick: () => hojaGasto(q, g) },
    h("div", null, h("div", { class: `n${g.monto === null ? " apagado" : ""}` }, g.nombre), h("div", { class: "d" }, detalle(g))),
    g.monto === null ? h("span", { class: "pill gris" }, q.faltan.includes(g.nombre) ? "Falta" : "Sin monto") : h("div", { class: "m num" }, formatoPesos(g.monto)));
  const c = q.caja;
  pintar(
    h("h2", { class: "t" }, "Gastos"),
    h("p", { class: "sub" }, `${nombreQuincena(q.id)} · ${d.nombre}`),
    BLOQUES.map(([b, titulo]) => {
      const gs = q.gastos.filter((g) => (b === "especial" ? especial(g.bloque) : g.bloque === b));
      return gs.length ? h("div", { class: "card" }, h("h3", null, titulo), gs.map(fila)) : null;
    }),
    h("div", { class: "card" }, h("h3", null, "Caja chica"),
      h("div", { class: "fila" }, h("div", { class: "n" }, "Saldo al empezar"), h("div", { class: "m num" }, formatoPesos(c.inicial))),
      c.movs.map((m) => h("button", { class: "fila", type: "button", disabled: !editable, onclick: () => quitarMov(m) },
        h("div", null, h("div", { class: "n" }, m.concepto), h("div", { class: "d" }, `${m.tipo === "deposito" ? "Depósito" : "Gasto"} · ${m.fecha.slice(8)}/${m.fecha.slice(5, 7)}`)),
        h("div", { class: "m num" }, `${m.tipo === "deposito" ? "+" : "−"}${formatoPesos(m.monto)}`))),
      h("div", { class: "total" }, h("span", null, "Saldo"), h("span", { class: "num" }, formatoPesos(c.saldo))),
      c.reponer > 0 ? h("div", { class: "nota ambar" }, `Queda poco en caja. Para reponerla, deposita ${formatoPesos(c.reponer)}.`) : null,
      editable ? h("div", { class: "dos" },
        h("button", { class: "btn plata", onclick: () => hojaCaja(q, "gasto") }, "Anotar gasto"),
        h("button", { class: "btn plata", onclick: () => hojaCaja(q, "deposito") }, "Anotar depósito")) : null),
  );
}

function hojaGasto(q, g) {
  const monto = h("input", { inputmode: "decimal", value: g.monto !== null ? String(g.monto / 100) : "", placeholder: "$0" });
  const nota = h("textarea", { maxlength: 200, placeholder: g.variacion?.pideNota ? "¿Por qué cambió tanto?" : "Opcional" });
  nota.value = g.nota ?? "";
  const guardar = async (cuerpo) => {
    try { await pedir(`/oficina/quincenas/${q.id}/gastos/${g.concepto_id}`, { metodo: "PUT", cuerpo }); cerrar(); aviso("Guardado"); pantallaGastos(); } catch (e) { aviso(textoError(e)); }
  };
  const cerrar = hoja(g.nombre,
    g.previo ? h("div", { class: "nota" }, "Viene con el monto de la vez anterior. Confírmalo o corrígelo.") : null,
    g.variacion?.promedio ? h("div", { class: "nota" }, `Su promedio de los últimos meses: ${formatoPesos(g.variacion.promedio)}. Si cambia más de lo normal, agrega una nota.`) : null,
    campo("Monto", monto), campo("Nota", nota),
    h("button", { class: "btn", onclick: () => {
      const c = aCentavos(monto.value);
      if (c === null) return aviso("Revisa el monto");
      guardar({ monto: c, nota: nota.value.trim() || null });
    } }, g.previo ? "Confirmar" : "Guardar"),
    g.monto !== null && !g.auto && !g.previo ? h("button", { class: "btn rojo", onclick: () => guardar({ monto: null, nota: null }) }, "Quitar monto") : null);
}

function hojaCaja(q, tipo) {
  const concepto = h("input", { maxlength: 120, placeholder: tipo === "gasto" ? "Papelería, garrafones…" : "Reposición" });
  const monto = h("input", { inputmode: "decimal", placeholder: "$0" });
  const cerrar = hoja(tipo === "gasto" ? "Gasto de caja chica" : "Depósito a caja chica", campo("Concepto", concepto), campo("Monto", monto),
    h("button", { class: "btn", onclick: async (ev) => {
      const c = aCentavos(monto.value);
      if (!concepto.value.trim() || !c) return aviso("Escribe concepto y monto");
      ev.target.disabled = true;
      try { await pedir(`/oficina/quincenas/${q.id}/caja`, { metodo: "POST", cuerpo: { tipo, concepto: concepto.value.trim(), monto: c } }); cerrar(); aviso("Anotado"); pantallaGastos(); } catch (e) { ev.target.disabled = false; aviso(textoError(e)); }
    } }, "Guardar"));
}

function quitarMov(m) {
  const cerrar = hoja(`¿Quitar "${m.concepto}"?`, h("p", { class: "sub" }, `${m.tipo === "deposito" ? "Depósito" : "Gasto"} de ${formatoPesos(m.monto)}`),
    h("button", { class: "btn rojo", onclick: async () => {
      try { await pedir(`/oficina/caja/${m.id}`, { metodo: "DELETE" }); cerrar(); aviso("Quitado"); pantallaGastos(); } catch (e) { aviso(textoError(e)); }
    } }, "Quitar"),
    h("button", { class: "btn plata", onclick: () => cerrar() }, "Cancelar"));
}
