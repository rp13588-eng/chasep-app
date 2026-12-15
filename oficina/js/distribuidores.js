// Distribuidores: renta del mes, pagos, multas y recargos (quitar uno lo aprueba Alejandro).
import { pedir } from "./api.js";
import { aCentavos, fechaCorta, formatoPesos, nombreMes } from "./logica.js";
import { aviso, campo, h, hoja, textoError, pintar } from "./ui.js";

const ESTADO = { pagado: ["pill verde", "Pagado"], parcial: ["pill", "Parcial"], pendiente: ["pill gris", "Pendiente"], vencido: ["pill rojo", "Vencido"] };
const TIPO = { renta: "Renta", recargo: "Recargo", multa: "Multa", adicional: "Ingreso adicional" };
const FORMAS = [["transferencia", "Transferencia"], ["efectivo", "Efectivo"], ["deposito", "Depósito"]];
let mesVisto = null;

const moverMes = (mes, n) => {
  const d = new Date(Date.UTC(+mes.slice(0, 4), +mes.slice(5, 7) - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};
const hoyMes = () => new Date(Date.now() - 6 * 3_600_000).toISOString().slice(0, 7);

export async function pantallaDistribuidores() {
  mesVisto ??= hoyMes();
  pintar(h("div", { class: "carga" }, h("p", null, "Cargando…")));
  let m;
  try { m = await pedir(`/oficina/distribuidores/mes/${mesVisto}`); } catch (e) { return pintar(h("div", { class: "card centro" }, h("p", null, textoError(e)), h("button", { class: "btn plata", onclick: pantallaDistribuidores }, "Reintentar"))); }
  const ir = (n) => { mesVisto = moverMes(mesVisto, n); pantallaDistribuidores(); };
  pintar(
    h("h2", { class: "t" }, "Distribuidores"),
    h("div", { class: "mes-nav" },
      h("button", { class: "enlace", onclick: () => ir(-1), "aria-label": "Mes anterior" }, "‹ Anterior"),
      h("span", { class: "sub" }, `Renta de ${nombreMes(m.mes)} · vence el ${fechaCorta(m.vence)}`),
      mesVisto < hoyMes() ? h("button", { class: "enlace", onclick: () => ir(1), "aria-label": "Mes siguiente" }, "Siguiente ›") : h("span")),
    h("div", { class: "navy" }, h("div", { class: "dos" },
      h("div", null, h("div", { class: "s" }, "Cobrado"), h("div", { class: "k chico num" }, formatoPesos(m.cobrado))),
      h("div", null, h("div", { class: "s" }, "Por cobrar"), h("div", { class: "k chico num" }, formatoPesos(m.por_cobrar))))),
    h("div", { class: "card" },
      m.distribuidores.length ? null : h("p", { class: "sub" }, "Aún no hay distribuidores: agrégalos en Catálogo."),
      m.distribuidores.map((d) => h("button", { class: "fila", type: "button", onclick: () => hojaDistribuidor(d) },
        h("div", null, h("div", { class: "n" }, `${d.numero} · ${d.nombre}`),
          h("div", { class: "d" }, d.saldo ? `Debe ${formatoPesos(d.saldo)}` : d.a_favor ? `A favor ${formatoPesos(d.a_favor)}` : `Renta ${formatoPesos(d.renta)}`)),
        h("span", { class: ESTADO[d.estado][0] }, ESTADO[d.estado][1])))),
  );
}

function hojaDistribuidor(d) {
  const cargo = (c) => h("div", { class: "fila" },
    h("div", null, h("div", { class: "n" }, `${TIPO[c.tipo]} · ${nombreMes(c.mes)}`),
      h("div", { class: "d" }, c.motivo ?? "", c.estado === "quitar_pendiente" ? " · esperando a Alejandro para quitarlo" : c.estado === "quitado" ? " · quitado" : "")),
    h("div", null,
      h("div", { class: "m num" }, c.saldo ? formatoPesos(c.saldo) : h("span", { class: "pill verde" }, "Pagado")),
      (c.tipo !== "renta" && c.estado === "activo") ? h("button", { class: "enlace", onclick: () => { cerrar(); pedirQuitar(c); } }, "Pedir quitar") : null));
  const cerrar = hoja(`${d.numero} · ${d.nombre}`,
    d.cargos.length ? d.cargos.map(cargo) : h("p", { class: "sub" }, "Sin cargos este mes."),
    d.pagos.length ? h("div", { class: "card" }, h("h3", null, "Pagos del mes"),
      d.pagos.map((p) => h("div", { class: "fila" }, h("div", null, h("div", { class: "n" }, FORMAS.find((f) => f[0] === p.forma)?.[1] ?? p.forma), h("div", { class: "d" }, `${p.fecha.slice(8)}/${p.fecha.slice(5, 7)}${p.referencia ? ` · ${p.referencia}` : ""}`)), h("div", { class: "m num" }, formatoPesos(p.monto))))) : null,
    h("div", { class: "dos" },
      h("button", { class: "btn", onclick: () => { cerrar(); hojaPago(d); } }, "Registrar pago"),
      h("button", { class: "btn plata", onclick: () => { cerrar(); hojaMulta(d); } }, "Poner multa")),
    h("button", { class: "btn plata", onclick: () => { cerrar(); hojaMulta(d, "adicional"); } }, "Cobrar un adicional"));
}

function hojaPago(d) {
  let forma = "transferencia";
  const monto = h("input", { inputmode: "decimal", value: d.saldo ? String(d.saldo / 100) : "", placeholder: "$0" });
  const fecha = h("input", { type: "date", value: new Date(Date.now() - 6 * 3_600_000).toISOString().slice(0, 10) });
  const referencia = h("input", { maxlength: 60, placeholder: "Opcional" });
  const chips = FORMAS.map(([f, n]) => h("button", { type: "button", class: "chip", "aria-pressed": String(f === forma), onclick: (ev) => { forma = f; chips.forEach((c) => c.setAttribute("aria-pressed", String(c === ev.target))); } }, n));
  const cerrar = hoja(`Pago de ${d.nombre}`, h("div", { class: "chips" }, chips), campo("Monto", monto), campo("Fecha", fecha), campo("Referencia", referencia),
    h("p", { class: "sub" }, "Se aplica a lo más viejo que deba; si sobra, queda a favor para el mes siguiente."),
    h("button", { class: "btn", onclick: async (ev) => {
      const c = aCentavos(monto.value);
      if (!c) return aviso("Revisa el monto");
      ev.target.disabled = true;
      try { await pedir("/oficina/pagos", { metodo: "POST", cuerpo: { distribuidor_id: d.id, monto: c, fecha: fecha.value, forma, referencia: referencia.value.trim() || null } }); cerrar(); aviso("Pago registrado"); pantallaDistribuidores(); } catch (e) { ev.target.disabled = false; aviso(textoError(e)); }
    } }, "Guardar pago"));
}

// Multa, o un ingreso adicional (aparte de la renta, que no cambia).
function hojaMulta(d, tipo = "multa") {
  const adicional = tipo === "adicional";
  const monto = h("input", { inputmode: "decimal", placeholder: "$0" });
  const motivo = h("input", { maxlength: 120, placeholder: adicional ? "Qué se cobra" : "Por qué" });
  const cerrar = hoja(adicional ? `Adicional a ${d.nombre}` : `Multa a ${d.nombre}`, adicional ? h("p", { class: "sub" }, "Un cobro aparte de la renta; la renta no cambia.") : null, campo("Monto", monto), campo("Motivo", motivo),
    h("button", { class: "btn", onclick: async (ev) => {
      const c = aCentavos(monto.value);
      if (!c || !motivo.value.trim()) return aviso("Escribe monto y motivo");
      ev.target.disabled = true;
      try { await pedir("/oficina/multas", { metodo: "POST", cuerpo: { distribuidor_id: d.id, tipo, monto: c, motivo: motivo.value.trim(), mes: mesVisto } }); cerrar(); aviso(adicional ? "Adicional registrado" : "Multa registrada"); pantallaDistribuidores(); } catch (e) { ev.target.disabled = false; aviso(textoError(e)); }
    } }, adicional ? "Guardar adicional" : "Guardar multa"));
}

function pedirQuitar(c) {
  const motivo = h("textarea", { maxlength: 200, placeholder: "Por qué se quita" });
  const cerrar = hoja(`Quitar ${TIPO[c.tipo].toLowerCase()} de ${formatoPesos(c.monto)}`, h("p", { class: "sub" }, "Alejandro lo aprueba desde su app; mientras, sigue contando."), campo("Motivo", motivo),
    h("button", { class: "btn", onclick: async () => {
      if (!motivo.value.trim()) return aviso("Escribe el motivo");
      try { await pedir(`/oficina/cargos/${c.id}/quitar`, { metodo: "POST", cuerpo: { motivo: motivo.value.trim() } }); cerrar(); aviso("Se lo pediste a Alejandro"); pantallaDistribuidores(); } catch (e) { aviso(textoError(e)); }
    } }, "Pedir a Alejandro"));
}
