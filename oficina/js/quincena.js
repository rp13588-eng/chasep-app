// Inicio (la quincena de hoy) y Nómina.
import { pedir } from "./api.js";
import { activarAvisos, puedeActivarAvisos } from "./avisos.js";
import { aCentavos, cuentaRegresiva, fechaCorta, fechaLarga, formatoPesos, listaPendientes, nombreQuincena, textoFaltan } from "./logica.js";
import { aviso, campo, h, hoja, textoError, pintar } from "./ui.js";

const cargando = () => pintar(h("div", { class: "carga" }, h("p", null, "Cargando…")));
const fallo = (e, reintentar) => pintar(h("div", { class: "card centro" }, h("p", null, textoError(e)), h("button", { class: "btn plata", onclick: reintentar }, "Reintentar")));
export const quincenaActual = async () => pedir("/oficina/inicio");

const ESTADOS = {
  borrador: null,
  enviada: ["pill", "Enviada · Alejandro la revisa"],
  ajustes: ["pill ambar", "Alejandro pidió un ajuste"],
  aprobada: ["pill verde", "Aprobada"],
};
const RUTA_ITEM = { "Nómina": "#/nomina", "Gastos fijos": "#/gastos", "Gastos variables": "#/gastos", "IMSS, impuestos y honorarios": "#/gastos" };

export async function pantallaQuincena() {
  cargando();
  let d;
  try { d = await quincenaActual(); } catch (e) { return fallo(e, pantallaQuincena); }
  const q = d.quincena;
  const items = listaPendientes(q);
  const pct = Math.round((items.filter((i) => i.estado === "ok").length / items.length) * 4) * 25;
  const editable = q.estado === "borrador" || q.estado === "ajustes";
  const estado = ESTADOS[q.estado];
  const mandar = h("button", { class: "btn", disabled: !editable || q.faltan.length > 0 }, q.estado === "ajustes" ? "Mandar de nuevo a Alejandro" : "Mandar a Alejandro");
  mandar.addEventListener("click", () => confirmarEnvio(q));
  pintar(
    d.ensayo ? h("div", { class: "ensayo" }, "Modo ensayo: puedes probar todo; nada le llega a Alejandro y se borra el 1 de enero.") : null,
    h("h2", { class: "t" }, `Hola${d.admin_nombre ? `, ${d.admin_nombre}` : ""}`),
    h("p", { class: "sub" }, `${d.nombre} · ${fechaLarga(d.hoy)}`),
    h("div", { class: "navy" },
      h("div", { class: "s" }, `${nombreQuincena(q.id)} · se paga el `, h("b", null, fechaCorta(q.fechas.pago))),
      h("div", { class: "k num" }, formatoPesos(q.totales.total)),
      h("div", { class: "s" }, "Mándala antes del ", h("span", { class: "a" }, fechaCorta(q.fechas.limite)), " · ", h("span", { class: "a" }, cuentaRegresiva(q.fechas.limite, d.hoy))),
      h("div", { class: "barra-prog" }, h("i", { class: `p${pct}` }))),
    estado ? h("p", { class: "centro" }, h("span", { class: estado[0] }, estado[1])) : null,
    d.pedidos.length ? h("div", { class: "card" }, h("h3", null, "Alejandro pidió"), d.pedidos.map((p) => h("div", { class: "nota rojo" }, h("b", null, `${p.linea}: `), p.nota))) : null,
    h("div", { class: "card" }, h("h3", null, "Lo que falta"),
      items.map((i) => h("a", { class: "check", href: RUTA_ITEM[i.nombre] }, h("span", { class: `c ${i.estado}` }), h("div", { class: "tx" }, h("div", { class: "n" }, i.nombre), h("div", { class: "d" }, i.detalle))))),
    textoFaltan(q.faltan).map((t) => h("div", { class: "nota ambar" }, t)),
    editable ? mandar : null,
    editable && q.faltan.length ? h("p", { class: "sub centro" }, "Se activa al completar lo que falta") : null,
    puedeActivarAvisos() ? h("button", { class: "btn plata", onclick: activarAvisos }, "Activar avisos en este equipo") : null,
  );
}

function confirmarEnvio(q) {
  const cerrar = hoja(`¿Mandar la ${nombreQuincena(q.id)}?`,
    h("div", { class: "fila" }, h("div", { class: "n" }, "Nómina"), h("div", { class: "m num" }, formatoPesos(q.totales.sueldos))),
    h("div", { class: "fila" }, h("div", { class: "n" }, "Gastos"), h("div", { class: "m num" }, formatoPesos(q.totales.fijos + q.totales.variables + q.totales.caja))),
    h("div", { class: "fila" }, h("div", { class: "n" }, "IMSS, impuestos y honorarios"), h("div", { class: "m num" }, formatoPesos(q.totales.imss + q.totales.impuestos + q.totales.honorarios))),
    h("div", { class: "total" }, h("span", null, "Total"), h("span", { class: "num" }, formatoPesos(q.totales.total))),
    h("p", { class: "sub" }, "Alejandro la revisa y la aprueba en su app. Si cambias algo después, vuelve a quedar por mandar."),
    h("button", { class: "btn", onclick: async (ev) => {
      ev.target.disabled = true;
      try {
        await pedir(`/oficina/quincenas/${q.id}/enviar`, { metodo: "POST" });
        cerrar();
        aviso("Listo: se la mandaste a Alejandro");
        pantallaQuincena();
      } catch (e) {
        ev.target.disabled = false;
        aviso(e.cuerpo?.faltan ? textoFaltan(e.cuerpo.faltan)[0] : textoError(e));
      }
    } }, "Mandar"),
    h("button", { class: "btn plata", onclick: () => cerrar() }, "Cancelar"));
}

const TIPOS = [["bono", "Bono"], ["falta", "Falta"], ["descuento", "Descuento"], ["apoyo", "Apoyo extra"], ["prestamo", "Préstamo"]];
const NOMBRE_TIPO = Object.fromEntries(TIPOS);
const pillAjuste = (a) => h("span", { class: a.monto >= 0 ? "pill verde" : "pill rojo" },
  `${a.tipo === "falta" ? `${a.dias} ${a.dias === 1 ? "falta" : "faltas"}` : NOMBRE_TIPO[a.tipo]} ${a.monto >= 0 ? "+" : ""}${formatoPesos(a.monto)}`);

export async function pantallaNomina() {
  cargando();
  let d;
  try { d = await quincenaActual(); } catch (e) { return fallo(e, pantallaNomina); }
  const q = d.quincena;
  const editable = q.estado !== "aprobada";
  pintar(
    h("h2", { class: "t" }, "Nómina"),
    h("p", { class: "sub" }, `${nombreQuincena(q.id)} · ${+q.fechas.inicio.slice(8)} al ${+q.fechas.fin.slice(8)}`),
    h("div", { class: "card" },
      q.nomina.length ? null : h("p", { class: "sub" }, "Aún no hay personas: agrégalas en Catálogo."),
      q.nomina.map((p) => h("button", { class: "fila", type: "button", disabled: !editable, onclick: () => hojaAjuste(q, p) },
        h("div", null,
          h("div", { class: "n" }, p.nombre),
          h("div", { class: "d" }, p.dias < p.diasQuincena ? `${formatoPesos(p.mensual)} al mes · ${p.dias} de ${p.diasQuincena} días` : `${formatoPesos(p.mensual)} al mes ÷ 2`, " ", p.ajustes.map(pillAjuste))),
        h("div", { class: "m num" }, formatoPesos(p.total)))),
      h("div", { class: "total" }, h("span", null, "Total nómina"), h("span", { class: "num" }, formatoPesos(q.totales.sueldos)))),
    editable ? h("p", { class: "sub centro" }, "Toca a una persona para agregar un bono, falta, descuento, apoyo o préstamo.") : null,
  );
}

function hojaAjuste(q, p) {
  let tipo = "bono";
  const dias = h("input", { inputmode: "numeric", value: "1", maxlength: 2 });
  const monto = h("input", { inputmode: "decimal", placeholder: "$0" });
  const nota = h("input", { maxlength: 200, placeholder: "Opcional" });
  const campoDias = campo("Días", dias);
  const explicacion = h("div", { class: "nota" });
  const pintarChips = () => {
    campoDias.hidden = tipo !== "falta";
    explicacion.textContent = tipo === "falta" ? `Se calcula sola: sueldo ÷ 30 por día (${formatoPesos(Math.round(p.mensual / 30))} por día). Deja el monto vacío o cámbialo.` : tipo === "bono" || tipo === "apoyo" ? "Se suma a lo que cobra esta quincena." : "Se resta de lo que cobra esta quincena.";
    chips.forEach((c) => c.setAttribute("aria-pressed", String(c.dataset.tipo === tipo)));
  };
  const chips = TIPOS.map(([t, n]) => { const c = h("button", { type: "button", class: "chip", "data-tipo": t, onclick: () => { tipo = t; pintarChips(); } }, n); return c; });
  const actuales = p.ajustes.map((a) => h("div", { class: "fila" }, h("div", null, pillAjuste(a), a.nota ? h("div", { class: "d" }, a.nota) : null),
    h("button", { class: "enlace", onclick: async () => {
      try { await pedir(`/oficina/nomina/${a.id}`, { metodo: "DELETE" }); cerrar(); aviso("Quitado"); pantallaNomina(); } catch (e) { aviso(textoError(e)); }
    } }, "Quitar")));
  const cerrar = hoja(`Agregar a ${p.nombre}`,
    h("div", { class: "chips" }, chips), explicacion, campoDias, campo("Monto", monto), campo("Nota", nota),
    h("button", { class: "btn", onclick: async (ev) => {
      const cuerpo = { persona_id: p.persona_id, tipo, nota: nota.value.trim() || null };
      if (tipo === "falta") cuerpo.dias = Number(dias.value);
      if (monto.value.trim()) {
        const c = aCentavos(monto.value);
        if (c === null || c === 0) return aviso("Revisa el monto");
        cuerpo.monto = c;
      } else if (tipo !== "falta") return aviso("Escribe el monto");
      ev.target.disabled = true;
      try { await pedir(`/oficina/quincenas/${q.id}/nomina`, { metodo: "POST", cuerpo }); cerrar(); aviso("Guardado"); pantallaNomina(); } catch (e) { ev.target.disabled = false; aviso(textoError(e)); }
    } }, "Guardar"),
    actuales.length ? h("div", { class: "card" }, h("h3", null, "Ya tiene"), actuales) : null);
  pintarChips();
}
