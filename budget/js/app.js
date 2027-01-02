// Budget de líderes · la página del líder: resumen del mes, captura del corte (lunes y jueves), detalle de cada
// distribuidor (compromisos, EMP y RP, baja) y alta. Los nombres se pintan como texto, nunca como HTML.
import { clave, pedir, ErrorApi, SinConexion } from "./api.js";
import { DIA_ENSAYO } from "./config.js";
import { resumen, leerPesos, pesos, porciento } from "./logica.js";

const principal = document.getElementById("principal");
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const MES_CORTO = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const DIAS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const SEMAFORO = { ritmo: "Al ritmo", cerca: "Cerca", atrasado: "Atrasado" };
const CAMPOS = [["vol_flujo", "Volumen flujo"], ["vol_arch", "Volumen archivado"], ["comp_flujo", "Compras flujo"], ["comp_arch", "Compras archivado"], ["prem", "Premiums"]];
const CONCEPTO = { comp: "Compras", vol: "Volumen" };

let estado = null;
let mesVisto = null;
let abiertas = new Set();
let captura = null; // mientras se captura: { valores, originales: { distId: {campo: texto} }, base: guardado del corte de hoy o null }

/** h("div", { class: "x", onclick }, "texto", otroNodo): crea elementos sin pasar nada por innerHTML. */
function h(tag, attrs = {}, ...hijos) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "style") el.style.cssText = v; // por CSSOM: la CSP (style-src 'self') bloquea el atributo style
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const x of hijos.flat()) if (x !== null && x !== undefined && x !== false) el.append(x instanceof Node ? x : String(x));
  return el;
}

const fechaCorta = (dia) => {
  if (!dia) return "";
  const [a, m, d] = dia.split("-").map(Number);
  return `${DIAS[new Date(Date.UTC(a, m - 1, d)).getUTCDay()]} ${d}-${MES_CORTO[m - 1]}`;
};
const nombreMes = (mes) => { const [a, m] = mes.split("-").map(Number); return `${MESES[m - 1]} ${a}`; };
const horaDe = (iso) => (iso ? new Date(iso).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "America/Mexico_City" }) : "");
const mesAntes = (mes, n) => { const [a, m] = mes.split("-").map(Number); const d = new Date(Date.UTC(a, m - 1 - n, 1)); return d.toISOString().slice(0, 7); };
/** La venta nueva: verde si suma, roja si es negativa (flujo que salió sin archivarse). */
const nuevoSpan = (n) => h("span", { class: n < 0 ? "baja cifra" : "nuevo cifra" }, pesos(n, true));
const hayActivos = () => estado.distribuidores.some((d) => d.activo !== 0);
const sinDecimales = (x) => (Number.isInteger(x) ? String(x) : x.toFixed(2));

function toast(texto) {
  const t = h("div", { class: "toast", role: "status" }, texto);
  document.body.append(t);
  setTimeout(() => t.remove(), 2600);
}

/** El logo del budget; con dos ("forza,arlissa"), van lado a lado. */
function logo(b) {
  const nombres = (b.logo ?? "").split(",").filter((x) => /^[a-z0-9-]+$/.test(x));
  if (!nombres.length) return h("div", { class: "logo sin" }, b.nombre.slice(0, 1));
  return h("div", { class: `logos n${Math.min(nombres.length, 2)}`, role: "img", "aria-label": b.nombre },
    nombres.slice(0, 2).map((n) => h("div", { class: "logo", style: `background-image:url("logos/${n}.png")` })));
}

function mensaje(texto) {
  principal.replaceChildren(h("div", { class: "mensaje" }, texto));
}

async function cargar(mes) {
  const q = mes && mes !== estado?.hoy?.slice(0, 7) ? `?mes=${mes}` : "";
  estado = await pedir(`/budget-lider/estado${q}`);
  // Ensayo abierto en otro equipo (sin día elegido): arranca en el día del último corte, no en el día real.
  const ultimo = estado.cortes.at(-1)?.dia;
  if (estado.ensayo && !q && !localStorage.getItem(DIA_ENSAYO) && ultimo && ultimo > estado.hoy) {
    localStorage.setItem(DIA_ENSAYO, ultimo);
    estado = await pedir("/budget-lider/estado");
  }
  mesVisto = estado.mes;
}

function error(e) {
  if (e instanceof ErrorApi && e.estado === 401) return mensaje("Esta liga ya no funciona. Pide a Alejandro una liga nueva.");
  if (e instanceof SinConexion) return toast("Sin conexión, intenta de nuevo");
  toast("No se pudo, intenta de nuevo");
  console.error(e);
}

// ---------- Resumen ----------
function barra(avance, esperado, sem, chica = false) {
  return h("div", { class: `barra${chica ? " chica" : ""}` },
    h("i", { class: sem ?? "", style: `width:${Math.min(100, Math.round((avance ?? 0) * 100))}%` }),
    h("b", { style: `left:${Math.round(esperado * 100)}%` }));
}

// ---------- Ensayo ----------
/** "AAAA-MM-DD" del próximo día de la semana `dow` (1 = lunes, 4 = jueves) desde hoy en este equipo. */
function proximo(dow) {
  const d = new Date();
  d.setDate(d.getDate() + ((dow - d.getDay() + 7) % 7 || 7));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

async function simular(dia) {
  if (dia) localStorage.setItem(DIA_ENSAYO, dia);
  else localStorage.removeItem(DIA_ENSAYO);
  try { await cargar(); pintar(); } catch (e) { error(e); }
}

/** Solo en el budget de ensayo: qué día se simula, y borrar lo capturado para empezar de nuevo. */
function panelEnsayo() {
  const lunes = proximo(1), jueves = proximo(4);
  const input = h("input", { type: "date", value: estado.hoy, "aria-label": "Día que se simula" });
  input.addEventListener("change", () => input.value && simular(input.value));
  const chip = (dia, texto) => h("button", { "aria-pressed": String(estado.hoy === dia), onclick: () => simular(dia) }, texto);
  return h("section", { class: "panel ensayo" },
    h("div", { class: "etiqueta" }, "Ensayo · nada de esto cuenta"),
    h("div", { class: "s" }, `Simulando el ${fechaCorta(estado.hoy)}. Elige el día del corte, captura y guarda.`),
    h("div", { class: "meses" }, chip(lunes, `Lunes ${fechaCorta(lunes).split(" ")[1]}`), chip(jueves, `Jueves ${fechaCorta(jueves).split(" ")[1]}`), input),
    h("button", { class: "boton rojo", onclick: async () => {
      if (!confirm("¿Borrar todos los cortes y compromisos del ensayo? Los distribuidores se quedan.")) return;
      try { await pedir("/budget-lider/ensayo", { metodo: "DELETE" }); toast("Ensayo borrado"); await simular(null); } catch (e) { error(e); }
    } }, "Borrar ensayo y empezar de nuevo"));
}

/** Compras o volumen del mes: cifra, compromiso, barra con la raya del esperado y semáforo. */
function panelAvance(t, c, esperado) {
  const sem = c === "comp" ? t.semaforo : t.semaforoVol;
  return h("section", { class: "panel" },
    h("div", { class: "etiqueta" }, c === "comp" ? "Compras del mes" : "Volumen del mes"),
    h("div", {}, h("span", { class: "cifra-grande cifra" }, pesos(t[c])), t.compromiso[c] ? h("span", { class: "de cifra" }, `de ${pesos(t.compromiso[c])}`) : h("span", { class: "de" }, "sin compromiso")),
    barra(t.avance[c], esperado, sem),
    h("div", { class: "fila linea" },
      h("span", {}, h("b", { class: "cifra" }, porciento(t.avance[c])), " lleva · debería ", h("b", { class: "cifra" }, porciento(esperado))),
      sem ? h("span", { class: `chip ${sem}` }, SEMAFORO[sem]) : null));
}

const mini = (etiqueta, n, s) => h("div", { class: "mini" }, h("div", { class: "etiqueta" }, etiqueta), h("div", { class: "n cifra" }, n), s ? h("div", { class: "s" }, s) : null);

/** El % con su color y una barra chica: para tablas y para la captura. */
const celdaAvance = (avance, esperado, sem) =>
  h("div", { class: "celda-avance" }, h("b", { class: `cifra ${sem ?? ""}` }, porciento(avance)), avance === null ? null : barra(avance, esperado, sem, true));

/** iPhone: compañías que se abren y cierran. */
function listaCompanias(r) {
  return h("section", { class: "panel solo-movil", style: "padding-top:4px;padding-bottom:4px" }, r.companias.map((c) => {
    const abierta = abiertas.has(c.nombre);
    return h("div", { class: "compania" },
      h("button", { "aria-expanded": String(abierta), onclick: () => { abierta ? abiertas.delete(c.nombre) : abiertas.add(c.nombre); pintar(); } },
        h("div", { class: "fila" },
          h("div", {}, h("div", { class: "nombre" }, `${abierta ? "▾" : "▸"} ${c.nombre}`),
            h("div", { class: "s cifra" }, `${c.personas.dist} dist · ${pesos(c.comp)}${c.compromiso.comp ? ` de ${pesos(c.compromiso.comp)}` : ""}`)),
          h("div", { style: "text-align:right" }, h("b", { class: `cifra ${c.semaforo ?? ""}` }, porciento(c.avance.comp)),
            h("div", { class: "s" }, "vol ", h("span", { class: `cifra ${c.semaforoVol ?? ""}` }, porciento(c.avance.vol)))))),
      abierta ? c.dist.map((d) => h("button", { class: "dist", onclick: () => ir(`#/d/${d.id}`) },
        h("div", { class: "fila" },
          h("div", {}, h("div", {}, `${d.numero ? `${d.numero} ` : ""}${d.nombre}`),
            h("div", { class: "s cifra" }, `${pesos(d.comp)}${d.compromiso.comp ? ` de ${pesos(d.compromiso.comp)}` : " · sin compromiso"} · EMP ${d.emp} · RP ${d.rp}`)),
          h("div", { style: "text-align:right" }, h("b", { class: `cifra ${d.semaforo ?? ""}` }, porciento(d.avance.comp)),
            h("div", { class: "s cifra" }, "vol ", h("span", { class: d.semaforoVol ?? "" }, porciento(d.avance.vol)), d.mov.avisos.length ? " ⚠" : ""))))) : null);
  }));
}

/** Mac: tabla completa, compañía por compañía, con compras y volumen lado a lado. */
/** Mac: tabla completa, grupo por grupo, con compras y volumen lado a lado; cabe sin moverse de lado. */
function tablaCompanias(r) {
  const cifraDe = (x, c) => [h("div", { class: "cifra" }, pesos(x[c])), h("div", { class: "s cifra" }, x.compromiso[c] ? `de ${pesos(x.compromiso[c])}` : "sin compromiso")];
  const fila = (x, clase, onclick) => h("tr", { class: clase, onclick },
    h("td", { class: "nom", title: x.titulo ?? null }, x.nombreFila),
    h("td", {}, cifraDe(x, "comp")), h("td", {}, celdaAvance(x.avance.comp, r.esperado, x.semaforo)),
    h("td", {}, cifraDe(x, "vol")), h("td", {}, celdaAvance(x.avance.vol, r.esperado, x.semaforoVol)),
    h("td", {}, h("div", { class: "cifra" }, nuevoSpan(x.mov.comp.nuevo)), h("div", { class: "cifra" }, nuevoSpan(x.mov.vol.nuevo))),
    h("td", { class: "cifra" }, pesos(x.prem)),
    h("td", { class: "cifra" }, `${x.emp ?? x.personas?.emp} · ${x.rp ?? x.personas?.rp}`));
  return h("section", { class: "panel solo-ancho tabla-panel" },
    h("table", { class: "tabla" },
      h("colgroup", {}, ["24%", "12%", "12%", "12%", "12%", "11%", "9%", "8%"].map((w) => h("col", { style: `width:${w}` }))),
      h("thead", {},
        h("tr", {}, h("th"), h("th", { colspan: "2", class: "grupo" }, "Compras"), h("th", { colspan: "2", class: "grupo" }, "Volumen (ventas)"), h("th", { colspan: "3" })),
        h("tr", {}, ["Distribuidor", "Lleva", "Avance", "Lleva", "Avance", "Nuevo (comp / vol)", "Prem", "EMP · RP"].map((t) => h("th", {}, t)))),
      r.companias.map((c) => h("tbody", {},
        fila({ ...c, nombreFila: [c.nombre, h("span", { class: "s" }, ` · ${c.personas.dist} dist`)] }, "subtotal"),
        c.dist.map((d) => fila({ ...d, titulo: `${d.numero ? `${d.numero} ` : ""}${d.nombre}`, nombreFila: [`${d.numero ? `${d.numero} ` : ""}${d.nombre}`, d.mov.avisos.length ? h("span", { class: "chip aviso", style: "margin-left:6px" }, "⚠") : null] }, "dist-fila", () => ir(`#/d/${d.id}`))))),
      h("tfoot", {}, fila({ ...r.total, nombreFila: "Total" }, "total"))));
}

// ---------- Grupos ----------
let arreglo = null; // mientras se acomodan los grupos: [{ nombre, dist: [{ id, numero, nombre }] }]

function nuevoArreglo() {
  const grupos = [];
  for (const d of estado.distribuidores.filter((x) => x.activo !== 0)) {
    const nombre = d.compania || "SIN GRUPO";
    let g = grupos.find((x) => x.nombre === nombre);
    if (!g) grupos.push((g = { nombre, dist: [] }));
    g.dist.push({ id: d.id, numero: d.numero, nombre: d.nombre });
  }
  return grupos;
}

/** El líder arma sus grupos: nombre, orden de los grupos y de sus distribuidores, y quién va en cuál. */
function vistaGrupos() {
  if (!arreglo) arreglo = nuevoArreglo();
  const mover = (lista, i, paso) => { const j = i + paso; if (j < 0 || j >= lista.length) return; [lista[i], lista[j]] = [lista[j], lista[i]]; vistaGrupos(); };
  const nodos = [
    h("button", { class: "volver", onclick: () => { arreglo = null; ir("#/"); } }, "‹ Resumen"),
    h("header", { class: "encabezado" }, logo(estado.budget), h("div", {}, h("h1", {}, "Acomodar grupos"),
      h("div", { class: "sub" }, "Ponle nombre a cada grupo, ordénalos y mueve a cada distribuidor al suyo. Cada grupo sale con su total de compras y de volumen."))),
  ];
  const rejilla = h("div", { class: "grupos" });
  arreglo.forEach((g, gi) => {
    const nombre = h("input", { value: g.nombre, maxlength: "60", "aria-label": "Nombre del grupo" });
    nombre.addEventListener("input", () => { g.nombre = nombre.value; });
    nombre.addEventListener("change", () => vistaGrupos());
    rejilla.append(h("section", { class: "panel grupo-edit" },
      h("div", { class: "grupo-cab" }, nombre,
        h("button", { class: "mini-boton", "aria-label": "Subir grupo", disabled: gi === 0, onclick: () => mover(arreglo, gi, -1) }, "↑"),
        h("button", { class: "mini-boton", "aria-label": "Bajar grupo", disabled: gi === arreglo.length - 1, onclick: () => mover(arreglo, gi, 1) }, "↓"),
        g.dist.length ? null : h("button", { class: "mini-boton rojo", "aria-label": "Quitar grupo vacío", onclick: () => { arreglo.splice(gi, 1); vistaGrupos(); } }, "✕")),
      h("div", { class: "s", style: "margin:2px 0 6px" }, g.dist.length ? `${g.dist.length} distribuidor${g.dist.length === 1 ? "" : "es"}` : "Vacío: mueve aquí a alguien o quítalo"),
      g.dist.map((d, di) => {
        const sel = h("select", { "aria-label": `Grupo de ${d.nombre}` }, arreglo.map((o, oi) => h("option", { value: String(oi), selected: oi === gi }, o.nombre.trim() || "(sin nombre)")));
        sel.addEventListener("change", () => { g.dist.splice(di, 1); arreglo[Number(sel.value)].dist.push(d); vistaGrupos(); });
        return h("div", { class: "grupo-dist" },
          h("span", { class: "n" }, `${d.numero ? `${d.numero} ` : ""}${d.nombre}`),
          h("button", { class: "mini-boton", "aria-label": `Subir a ${d.nombre}`, disabled: di === 0, onclick: () => mover(g.dist, di, -1) }, "↑"),
          h("button", { class: "mini-boton", "aria-label": `Bajar a ${d.nombre}`, disabled: di === g.dist.length - 1, onclick: () => mover(g.dist, di, 1) }, "↓"),
          sel);
      })));
  });
  nodos.push(rejilla,
    h("button", { class: "volver", style: "display:block;margin:4px auto 0", onclick: () => { arreglo.push({ nombre: `GRUPO ${arreglo.length + 1}`, dist: [] }); vistaGrupos(); } }, "+ Nuevo grupo"),
    h("div", { class: "pie-fijo" }, h("div", {}, h("button", { class: "boton", id: "guardar-grupos", onclick: guardarGrupos }, "Guardar grupos"))));
  principal.replaceChildren(...nodos);
}

async function guardarGrupos() {
  const llenos = arreglo.filter((g) => g.dist.length);
  if (llenos.some((g) => !g.nombre.trim())) return toast("Ponle nombre a cada grupo");
  const nombres = llenos.map((g) => g.nombre.trim().toUpperCase());
  if (new Set(nombres).size !== nombres.length) return toast("Hay dos grupos con el mismo nombre");
  const boton = document.getElementById("guardar-grupos");
  boton.disabled = true;
  try {
    await pedir("/budget-lider/grupos", { metodo: "PUT", cuerpo: { grupos: llenos.map((g) => ({ nombre: g.nombre.trim(), dist: g.dist.map((d) => d.id) })) } });
  } catch (e) { boton.disabled = false; return error(e); }
  try { await cargar(); } catch { /* ya se guardó */ }
  arreglo = null;
  toast("Grupos guardados");
  ir("#/");
}

function vistaResumen() {
  const r = resumen(estado);
  const t = r.total;
  const esMesActual = estado.mes === estado.hoy.slice(0, 7);
  const ultimo = estado.cortes.at(-1);
  const sub = ultimo ? `Budget ${nombreMes(estado.mes)} · Corte ${fechaCorta(ultimo.dia)}, ${horaDe(ultimo.guardado)}` : `Budget ${nombreMes(estado.mes)} · Sin cortes todavía`;
  const meses = [0, 1, 2].map((n) => mesAntes(estado.hoy.slice(0, 7), n));
  const nodos = [
    h("header", { class: "encabezado" }, logo(estado.budget), h("div", {}, h("h1", {}, estado.budget.nombre), h("div", { class: "sub" }, sub))),
    h("div", { class: "meses", role: "group", "aria-label": "Mes" }, meses.map((m) =>
      h("button", { "aria-pressed": String(m === estado.mes), onclick: () => irMes(m) }, m === meses[0] ? "Este mes" : MESES[Number(m.slice(5)) - 1]))),
  ];
  if (estado.ensayo) nodos.push(panelEnsayo());
  if (!estado.distribuidores.length) {
    nodos.push(h("div", { class: "mensaje" }, "Aún no hay distribuidores en este budget."));
  } else {
    nodos.push(
      h("div", { class: "tablero" },
        panelAvance(t, "comp", r.esperado),
        panelAvance(t, "vol", r.esperado),
        h("section", { class: "panel" },
          h("div", { class: "fila" }, h("div", { class: "etiqueta" }, r.anterior ? `Lo que sumó el corte (vs ${fechaCorta(r.anterior)})` : "Lo que sumó el primer corte del mes"),
            t.avisos ? h("span", { class: "chip aviso" }, `${t.avisos} por revisar`) : null),
          h("div", { class: "dos linea", style: "margin-top:6px" },
            ["comp", "vol"].map((c) => h("div", {}, CONCEPTO[c], h("br"),
              nuevoSpan(t.mov[c].nuevo), " nuevo", h("br"),
              h("span", { class: "archivo cifra" }, pesos(t.mov[c].archivado)), " se archivó")))),
        h("section", { class: "panel promedios" },
          h("div", { class: "etiqueta", style: "margin-bottom:6px" }, "Promedios"),
          h("div", { class: "dos linea" },
            h("div", {}, "Compras por dist.", h("br"), h("b", { class: "cifra" }, pesos(t.promedios.comp))),
            h("div", {}, "Volumen por dist.", h("br"), h("b", { class: "cifra" }, pesos(t.promedios.vol))),
            h("div", {}, "Personas por dist.", h("br"), h("b", { class: "cifra" }, t.promedios.personas.toFixed(1))),
            h("div", {}, "Compras por persona", h("br"), h("b", { class: "cifra" }, t.promedios.compPersona === null ? "—" : pesos(t.promedios.compPersona))))),
        h("div", { class: "minis" },
          mini("Premiums", pesos(t.prem), "del mes"),
          mini("Vol ÷ comp", t.relacion === null ? "—" : t.relacion.toFixed(1), "relación"),
          mini("Distrib.", t.personas.dist),
          mini("EMP", t.personas.emp),
          mini("RP", t.personas.rp))),
      listaCompanias(r),
      tablaCompanias(r),
    );
  }
  nodos.push(h("div", { class: "pie-fijo" }, h("div", {},
    esMesActual && hayActivos() ? h("button", { class: "boton", onclick: async (ev) => {
      // Antes de capturar, lo último guardado (otra persona pudo haber guardado, o ya cambió el día).
      ev.currentTarget.disabled = true;
      try { await cargar(); } catch (e) { ev.currentTarget.disabled = false; return error(e); }
      ir("#/capturar");
    } }, "Capturar corte de hoy") : null,
    esMesActual ? h("div", { class: "acciones-pie" },
      h("button", { class: "volver", onclick: () => ir("#/alta") }, "+ Agregar distribuidor"),
      hayActivos() ? h("button", { class: "volver", onclick: () => ir("#/grupos") }, "Acomodar grupos") : null) : null)));
  principal.replaceChildren(...nodos);
}

async function irMes(m) {
  try { await cargar(m); pintar(); } catch (e) { error(e); }
}

// ---------- Captura ----------
/** En la captura solo entran los activos (un dado de baja con cifras del mes sigue en el resumen, no aquí). */
const estadoCaptura = () => ({ ...estado, distribuidores: estado.distribuidores.filter((d) => d.activo !== 0) });

/** Arma la captura con lo último guardado; con `previa`, vuelve a poner lo que el líder ya había cambiado. */
function nuevaCaptura(previa = null) {
  const base = resumen(estadoCaptura(), { hoy: estado.hoy, valores: {} });
  const deHoy = estado.cortes.find((k) => k.dia === estado.hoy);
  const c = { valores: {}, originales: {}, base: deHoy?.guardado ?? null };
  for (const d of base.dist) {
    c.originales[d.id] = Object.fromEntries(CAMPOS.map(([k]) => [k, sinDecimales(d.v[k] ?? 0)]));
    c.valores[d.id] = { ...c.originales[d.id] };
  }
  for (const id of previa ? cambiados(previa) : []) if (c.valores[id]) c.valores[id] = { ...previa.valores[id] };
  return c;
}

/** Los distribuidores en los que el líder cambió algo. */
const cambiados = (c) => Object.keys(c.valores).filter((id) => CAMPOS.some(([k]) => c.valores[id][k] !== c.originales[id][k]));

function valoresCaptura() {
  const v = {};
  for (const [id, campos] of Object.entries(captura.valores)) {
    v[id] = Object.fromEntries(CAMPOS.map(([k]) => [k, leerPesos(campos[k])]));
  }
  return v;
}

function textoAvisos(avisos) {
  return avisos.map((a) => {
    const c = CONCEPTO[a.concepto];
    if (a.tipo === "sin_flujo") return `${c}: subieron ${pesos(a.monto)} más a archivado de lo que había en flujo.`;
    if (a.tipo === "no_archivado") return `${c}: bajaron ${pesos(a.monto)} de flujo que no aparecen en archivado.`;
    return `${c}: el archivado bajó ${pesos(a.monto)}.`;
  });
}

/** Un concepto (compras o volumen) de un distribuidor o una compañía, en vivo: lo que sumó y cómo va contra su compromiso. */
function avanceEnVivo(x, c, esperado) {
  const sem = c === "comp" ? x.semaforo : x.semaforoVol;
  const m = x.mov[c];
  return h("div", { class: "av" },
    h("div", { class: "fila" }, h("b", {}, CONCEPTO[c]),
      x.compromiso[c] ? h("span", { class: `cifra ${sem ?? ""}`, style: "font-weight:800" }, porciento(x.avance[c])) : h("span", { class: "s" }, "sin compromiso")),
    x.compromiso[c] ? barra(x.avance[c], esperado, sem, true) : null,
    h("div", { class: "s cifra" }, pesos(x[c]), x.compromiso[c] ? ` de ${pesos(x.compromiso[c])}` : ""),
    h("div", { class: "s cifra" }, nuevoSpan(m.nuevo), " nuevo · ", h("span", { class: "archivo" }, pesos(m.archivado)), " archivó"));
}

function resultadoDe(d, esperado) {
  const malo = CAMPOS.some(([k]) => Number.isNaN(leerPesos(captura.valores[d.id][k])));
  if (malo) return [h("div", { class: "avisos" }, "Revisa las cifras marcadas: solo números, sin signo de menos.")];
  const nodos = [h("div", { class: "avances" }, avanceEnVivo(d, "comp", esperado), avanceEnVivo(d, "vol", esperado))];
  if (d.mov.avisos.length) nodos.push(h("div", { class: "avisos" }, "⚠ ", textoAvisos(d.mov.avisos).join(" ")));
  return nodos;
}

/** Lo de la compañía en su encabezado, también en vivo. */
const cabeceraCompania = (c, esperado) => [
  h("span", { class: "nombre" }, c.nombre),
  h("span", { class: "s cifra" }, "Compras ", h("b", { class: c.semaforo ?? "" }, pesos(c.comp)), c.compromiso.comp ? ` · ${porciento(c.avance.comp)}` : "",
    "  ·  Volumen ", h("b", { class: c.semaforoVol ?? "" }, pesos(c.vol)), c.compromiso.vol ? ` · ${porciento(c.avance.vol)}` : ""),
];

function pieCaptura(r) {
  const t = r.total;
  const malos = r.dist.filter((d) => CAMPOS.some(([k]) => Number.isNaN(leerPesos(captura.valores[d.id][k])))).length;
  const parte = (c) => h("span", {}, CONCEPTO[c], " ", h("b", { class: `cifra ${(c === "comp" ? t.semaforo : t.semaforoVol) ?? ""}` }, pesos(t[c])),
    t.compromiso[c] ? h("span", { class: "cifra" }, ` (${porciento(t.avance[c])})`) : null, " · ", nuevoSpan(t.mov[c].nuevo), " nuevo");
  return h("div", { class: "pie-captura" },
    h("div", { class: "linea" }, parte("comp"), h("span", { class: "sep" }, "   "), parte("vol"),
      t.avisos ? h("span", { class: "chip aviso", style: "margin-left:6px" }, `${t.avisos} por revisar`) : null,
      h("span", { class: "s" }, ` · debería ${porciento(r.esperado)}`)),
    h("button", { class: "boton", id: "guardar", disabled: malos > 0, onclick: guardarCorte }, malos ? "Revisa las cifras marcadas" : "Guardar corte"));
}

function vistaCaptura() {
  const base = resumen(estadoCaptura(), { hoy: estado.hoy, valores: {} });
  if (!captura) captura = nuevaCaptura();
  const r = resumen(estadoCaptura(), { hoy: estado.hoy, valores: valoresCaptura() });
  const porId = new Map(r.dist.map((d) => [d.id, d]));
  const pie = h("div", { class: "pie-fijo" }, pieCaptura(r));
  const recalcular = () => {
    const r2 = resumen(estadoCaptura(), { hoy: estado.hoy, valores: valoresCaptura() });
    for (const d of r2.dist) document.getElementById(`res-${d.id}`)?.replaceChildren(...resultadoDe(d, r2.esperado));
    r2.companias.forEach((c, n) => document.getElementById(`cab-${n}`)?.replaceChildren(...cabeceraCompania(c, r2.esperado)));
    pie.replaceChildren(pieCaptura(r2));
  };
  const antesTxt = base.anterior ? fechaCorta(base.anterior) : "Antes";
  const nodos = [
    h("button", { class: "volver", onclick: () => salirCaptura() }, "‹ Resumen"),
    h("header", { class: "encabezado" }, logo(estado.budget), h("div", {}, h("h1", {}, `Corte ${fechaCorta(estado.hoy)}`),
      h("div", { class: "sub" }, base.anterior ? `Escribe lo que lleva el mes. Se compara contra el ${fechaCorta(base.anterior)}.` : "Primer corte del mes: escribe lo que lleva cada distribuidor."))),
  ];
  r.companias.forEach((c, n) => {
    nodos.push(h("h2", { class: "cab-compania", id: `cab-${n}` }, cabeceraCompania(c, r.esperado)));
    for (const d0 of c.dist) {
      const d = porId.get(d0.id);
      const campos = h("div", { class: "campos" }, h("span", { class: "cab" }), h("span", { class: "cab" }, antesTxt), h("span", { class: "cab" }, "Hoy"));
      for (const [k, etiqueta] of CAMPOS) {
        const input = h("input", { inputmode: "decimal", autocomplete: "off", value: captura.valores[d.id][k], "aria-label": `${etiqueta} de ${d.nombre}` });
        input.addEventListener("input", () => {
          captura.valores[d.id][k] = input.value;
          input.classList.toggle("malo", Number.isNaN(leerPesos(input.value)));
          recalcular();
        });
        input.addEventListener("focus", () => input.select());
        campos.append(h("div", { class: "campo" },
          h("span", { class: "et" }, etiqueta),
          h("span", { class: "antes cifra" }, d.antes ? pesos(d.antes[k]) : "—", h("span", { class: "solo-ancho-i" }, ` el ${antesTxt}`)),
          input));
      }
      nodos.push(h("section", { class: "panel dcap" },
        h("div", { class: "dcap-nombre" },
          h("div", { class: "nombre", style: "font-weight:800;font-size:15px" }, `${d.numero ? `${d.numero} ` : ""}${d.nombre}`),
          h("div", { class: "s cifra" }, d.compromiso.comp || d.compromiso.vol
            ? `Compromiso ${d.compromiso.cual ?? ""}: compras ${d.compromiso.comp ? pesos(d.compromiso.comp) : "—"} · volumen ${d.compromiso.vol ? pesos(d.compromiso.vol) : "—"}`
            : "Sin compromiso este mes")),
        campos,
        h("div", { class: "dcap-res", id: `res-${d.id}` }, resultadoDe(d, r.esperado))));
    }
  });
  nodos.push(pie);
  principal.replaceChildren(...nodos);
}

function salirCaptura() {
  if (captura && !confirm("¿Salir sin guardar el corte?")) return;
  captura = null;
  ir("#/");
}

async function guardarCorte() {
  const boton = document.getElementById("guardar");
  boton.disabled = true;
  boton.textContent = "Guardando…";
  const v = valoresCaptura();
  // Solo lo que el líder cambió (lo demás el Worker lo deja como está); si no cambió nada, todo, para que quede el corte del día.
  const ids = cambiados(captura);
  const lista = (ids.length ? ids : Object.keys(v)).map((id) => ({ dist: Number(id), ...v[id] }));
  try {
    await pedir("/budget-lider/corte", { metodo: "POST", cuerpo: { dia: estado.hoy, base: captura.base, valores: lista } });
  } catch (e) {
    boton.disabled = false;
    boton.textContent = "Guardar corte";
    if (e instanceof ErrorApi && e.estado === 409) return conflicto(e.cuerpo?.error);
    return error(e);
  }
  try { await cargar(); } catch { /* se guardó; el resumen se pone al día la próxima vez */ }
  captura = null;
  toast("Corte guardado");
  ir("#/");
}

/** 409: ya es otro día, u otra persona guardó el corte de hoy. Se recarga sin perder lo que el líder escribió. */
async function conflicto(motivo) {
  const previa = captura;
  try { await cargar(); } catch (e) { return error(e); }
  if (motivo === "dia") {
    captura = null;
    toast("Ya cambió el día: vuelve a capturar el corte de hoy.");
    return ir("#/");
  }
  captura = nuevaCaptura(previa);
  vistaCaptura();
  toast("Alguien más guardó el corte de hoy. Ya tienes sus cifras; revisa y vuelve a guardar.");
}

// ---------- Distribuidor ----------
function vistaDist(id) {
  const r = resumen(estado);
  const d = r.dist.find((x) => x.id === id);
  if (!d) return ir("#/");
  const c = estado.compromisos[d.id] ?? {};
  const esMesActual = estado.mes === estado.hoy.slice(0, 7);
  const campo = (nombre, etiqueta, valor) => h("label", {}, etiqueta, h("input", { name: nombre, inputmode: "decimal", value: valor === null || valor === undefined ? "" : sinDecimales(valor) }));
  const formComp = h("div", { class: "form" },
    h("div", { class: "dos" }, campo("ini_comp", "Inicio · compras", c.ini_comp), campo("ini_vol", "Inicio · volumen", c.ini_vol)),
    h("div", { class: "dos" }, campo("cie_comp", "Cierre · compras", c.cie_comp), campo("cie_vol", "Cierre · volumen", c.cie_vol)),
    h("button", { class: "boton plata", onclick: async () => {
      const cuerpo = { dist: d.id };
      for (const k of ["ini_vol", "ini_comp", "cie_vol", "cie_comp"]) {
        const t = formComp.querySelector(`[name=${k}]`).value.trim();
        const x = t === "" ? null : leerPesos(t);
        if (Number.isNaN(x)) return toast("Revisa los compromisos: solo números");
        cuerpo[k] = x;
      }
      try { await pedir("/budget-lider/compromisos", { metodo: "PUT", cuerpo }); await cargar(); toast("Compromisos guardados"); pintar(); } catch (e) { error(e); }
    } }, "Guardar compromisos"));
  const num = (nombre, etiqueta, valor) => h("label", {}, etiqueta, h("input", { name: nombre, inputmode: "numeric", value: String(valor) }));
  const formPer = h("div", { class: "form" },
    h("div", { class: "dos" }, num("emp", "EMP", d.emp), num("rp", "RP", d.rp)),
    h("button", { class: "boton plata", onclick: async () => {
      const emp = Number(formPer.querySelector("[name=emp]").value);
      const rp = Number(formPer.querySelector("[name=rp]").value);
      if (![emp, rp].every((x) => Number.isInteger(x) && x >= 0 && x <= 999)) return toast("EMP y RP: números enteros");
      try { await pedir("/budget-lider/personas", { metodo: "PUT", cuerpo: { dist: d.id, emp, rp } }); await cargar(); toast("Personas guardadas"); pintar(); } catch (e) { error(e); }
    } }, "Guardar personas"));
  principal.replaceChildren(
    h("button", { class: "volver", onclick: () => ir("#/") }, "‹ Resumen"),
    h("header", { class: "encabezado" }, logo(estado.budget), h("div", {}, h("h1", {}, d.nombre), h("div", { class: "sub" }, [d.numero, d.compania].filter(Boolean).join(" · ")))),
    h("section", { class: "panel" },
      h("div", { class: "etiqueta" }, `Compras de ${nombreMes(estado.mes)}`),
      h("div", {}, h("span", { class: "cifra-grande cifra" }, pesos(d.comp)), d.compromiso.comp ? h("span", { class: "de cifra" }, `de ${pesos(d.compromiso.comp)}`) : null),
      barra(d.avance.comp, r.esperado, d.semaforo),
      h("div", { class: "linea" }, `Volumen ${pesos(d.vol)} · Premiums ${pesos(d.prem)} · Vol ÷ comp ${d.comp > 0 ? (d.vol / d.comp).toFixed(1) : "—"}`),
      h("div", { class: "linea s" }, `Flujo: volumen ${pesos(d.v.vol_flujo)}, compras ${pesos(d.v.comp_flujo)} · Archivado: volumen ${pesos(d.v.vol_arch)}, compras ${pesos(d.v.comp_arch)}`)),
    esMesActual && d.activo !== 0 ? h("section", { class: "panel" }, h("div", { class: "etiqueta", style: "margin-bottom:8px" }, "Compromisos del mes"), formComp) : null,
    esMesActual && d.activo !== 0 ? h("section", { class: "panel" }, h("div", { class: "etiqueta", style: "margin-bottom:8px" }, "Personas"), formPer) : null,
    esMesActual && d.activo !== 0 ? h("button", { class: "boton rojo", onclick: async () => {
      if (!confirm(`¿Dar de baja a ${d.nombre}? Deja de salir en el budget.`)) return;
      try { await pedir(`/budget-lider/distribuidores/${d.id}`, { metodo: "DELETE" }); await cargar(); toast("Dado de baja"); ir("#/"); } catch (e) { error(e); }
    } }, "Dar de baja") : null,
  );
}

// ---------- Alta ----------
function vistaAlta() {
  const companias = [...new Set(estado.distribuidores.map((d) => d.compania).filter(Boolean))];
  const lista = h("datalist", { id: "companias" }, companias.map((c) => h("option", { value: c })));
  const form = h("div", { class: "form" },
    h("label", {}, "Número de distribuidor", h("input", { name: "numero", inputmode: "numeric", maxlength: "12" })),
    h("label", {}, "Nombre", h("input", { name: "nombre", maxlength: "80", autocomplete: "off" })),
    h("label", {}, "Compañía", h("input", { name: "compania", list: "companias", maxlength: "60", autocomplete: "off" })), lista,
    h("button", { class: "boton", onclick: async (ev) => {
      const v = (n) => form.querySelector(`[name=${n}]`).value.trim();
      if (!v("nombre")) return toast("Escribe el nombre");
      if (!/^\d{0,12}$/.test(v("numero"))) return toast("El número: solo dígitos");
      const boton = ev.currentTarget;
      boton.disabled = true; // un doble toque no da de alta dos veces
      try {
        await pedir("/budget-lider/distribuidores", { metodo: "POST", cuerpo: { numero: v("numero"), nombre: v("nombre"), compania: v("compania") } });
      } catch (e) {
        boton.disabled = false;
        if (e instanceof ErrorApi && e.estado === 409) return toast("Ya hay un distribuidor con ese número");
        return error(e);
      }
      try { await cargar(); } catch { /* ya quedó dado de alta */ }
      toast("Distribuidor agregado");
      ir("#/");
    } }, "Agregar"));
  principal.replaceChildren(
    h("button", { class: "volver", onclick: () => ir("#/") }, "‹ Resumen"),
    h("header", { class: "encabezado" }, logo(estado.budget), h("div", {}, h("h1", {}, "Nuevo distribuidor"), h("div", { class: "sub" }, estado.budget.nombre))),
    h("section", { class: "panel" }, form));
}

// ---------- Rutas ----------
function ir(hash) {
  if (location.hash === hash) pintar();
  else location.hash = hash;
}

function pintar() {
  if (!estado) return;
  const ruta = location.hash.replace(/^#/, "") || "/";
  window.scrollTo(0, 0);
  if (ruta === "/capturar" && estado.mes === estado.hoy.slice(0, 7) && hayActivos()) return vistaCaptura();
  if (captura && ruta !== "/capturar") captura = null;
  const d = /^\/d\/(\d+)$/.exec(ruta);
  if (d) return vistaDist(Number(d[1]));
  if (ruta === "/alta") return vistaAlta();
  if (ruta === "/grupos" && estado.mes === estado.hoy.slice(0, 7) && hayActivos()) return vistaGrupos();
  if (arreglo && ruta !== "/grupos") arreglo = null;
  return vistaResumen();
}

window.addEventListener("hashchange", pintar);
// Al volver a la página (Safari la deja dormida días): se pone al día si no se está capturando.
let oculta = 0;
document.addEventListener("visibilitychange", async () => {
  if (document.hidden) { oculta = Date.now(); return; }
  if (!estado || captura || Date.now() - oculta < 60_000) return;
  try { await cargar(estado.mes === estado.hoy.slice(0, 7) ? undefined : estado.mes); pintar(); } catch { /* se queda lo que había */ }
});
window.addEventListener("beforeunload", (e) => { if (captura) e.preventDefault(); });

(async () => {
  if (!clave()) return mensaje("Abre el budget con la liga que te mandó Alejandro.");
  try {
    await cargar();
    document.title = `Budget ${estado.budget.nombre}`;
    pintar();
  } catch (e) {
    if (e instanceof SinConexion) return mensaje("Sin conexión. Revisa tu internet y vuelve a abrir el budget.");
    error(e);
  }
})();
