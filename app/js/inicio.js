// Inicio (13-dic-2026, diseño tipo Apple): saludo con la fecha, tres números de hoy (por reenviar, correos importantes
// y portal) y una tarjeta por tema (Ventas, Correo, Equipo, Finanzas) que junta los reportes de la bandeja.
// Cada fila abre su reporte (#/reporte/<tipo>: solo las de ese tipo) o el correo. Solo lee: nada aquí cambia una tarjeta ni Gmail.
// Se recarga al volver a la app y cada 60 s mientras se ve.
import { pedir, SinConexion } from "./api.js";
import { textoFecha, textoErrorCarga, controlPintado } from "./logica.js";
import { rutaCorreo } from "./correo-logica.js";
import { abrirSeccionCorreo } from "./correo.js";
import { rutaReporte, rutaTarjeta, mensajePanel, esqueleto } from "./lista.js";
import { TEMAS, temasInicio, kpiDeTema, saludo, fechaLarga, cuentasHoy, accesosInicio } from "./inicio-logica.js";
import { textoFila, cuentasFila } from "./pendientes-logica.js";
import { cajaPregunta } from "./pregunta.js";
import { h, cifras } from "./ui.js";
import { bloquesVentas, textoActualizado } from "./ventas-logica.js";
import { filasTotales, tablaRanking, barra } from "./encabezado.js";
import { TIPOS_TMR, TIPOS_BOOTCAMP, seccionTmr, seccionBootcamp } from "./secciones-logica.js";
import { tarjetaInicio, filaFinanzas } from "./oficina.js";

const RECARGA_MS = 60000;
const TIPOS_KPI = [...new Set(TEMAS.flatMap((t) => t.kpi))];
const ORDEN = ["ventas", "tmr", "bootcamp", "correo", "equipo", "finanzas", "otros"];
const GRUPO = { tmr: "TMR", bootcamp: "Bootcamp" };
const NOMBRE = "Alejandro";
// Pendientes revisa el correo en Gmail (varias llamadas): en el inicio basta cada 5 min, no en cada recarga de 60 s.
const PENDIENTES_MS = 5 * 60000;

/**
 * CHASEP Oficina en el Inicio: la lista de sucursales y, de las que tienen algo que revisar, su resumen completo (para la
 * tarjeta con los cambios). Las demás van con lo que trae la lista (para su fila en Finanzas).
 */
async function cargarOficinas() {
  const { sucursales } = await pedir("/oficina/admin/sucursales");
  return Promise.all(sucursales.map((s) => (s.por_revisar || s.quitar_pendientes
    ? pedir(`/oficina/admin/resumen?s=${s.id}`).catch(() => ({ oficina: { id: s.id, nombre: s.nombre, admin_nombre: s.admin_nombre, ensayo: s.ensayo }, quincena: s.quincena, quitar_pendientes: s.quitar_pendientes }))
    : { oficina: { id: s.id, nombre: s.nombre, admin_nombre: s.admin_nombre, ensayo: s.ensayo }, quincena: s.quincena, quitar_pendientes: 0 })));
}

export function vistaInicio() {
  let resumen = null;
  let tipos = null;
  let cardsKpi = [];
  let correo = null; // { conectado, importantes: [...] | null, trabajo: { n, mas } | null }
  let ventas = null; // GET /inicio/ventas (null si falló: la tarjeta muestra el KPI de hoy)
  let cardsEquipo = null; // las últimas de TMR y Bootcamp, para sus secciones
  let actualizado = null; // hora de la última carga buena
  let pendientes = null; // { abiertos, hoy } de GET /pendientes
  let misAvisos = null; // lista de GET /mis-avisos (null si no llegó: sin acceso 🔔)
  let oficina = null; // CHASEP Oficina: un resumen por sucursal (cargarOficinas)
  let pendientesEn = 0;
  let error = null;
  let reintentos = 0;
  let turno = 0;
  const pintado = controlPintado();

  const titulo = h("h1", { class: "inicio-titulo" }, `${saludo()}, ${NOMBRE}`);
  const fecha = h("p", { class: "inicio-fecha" }, fechaLarga());
  const actualizadoEl = h("p", { class: "inicio-actualizado" });
  const hoy = h("section", { class: "inicio-hoy", "aria-label": "Lo de hoy" });
  const temas = h("div", { class: "inicio-temas" });
  const oficinaEl = h("div", { class: "inicio-oficina", hidden: true });
  const accesosEl = h("nav", { class: "inicio-accesos", "aria-label": "Accesos rápidos" });
  const filaPendientes = h("small", {}, "Cargando…");
  const vista = h("section", { class: "vista inicio" },
    h("header", { class: "inicio-saludo" },
      h("div", {}, titulo, fecha, actualizadoEl),
      h("div", { class: "inicio-emblema", "aria-hidden": "true" }, h("img", { src: "icons/emblema.png", alt: "", width: 24, height: 26 }))),
    hoy,
    accesosEl,
    oficinaEl,
    h("a", { class: "inicio-resumen", href: "#/resumen" },
      h("span", { class: "inicio-resumen-sol", "aria-hidden": "true" }, "☀"),
      h("span", { class: "inicio-fila-textos" }, h("b", {}, "Resumen de las 6:00"), h("small", {}, "Ventas, correo, agenda y lo urgente")),
      h("span", { class: "inicio-lado", "aria-hidden": "true" }, "›")),
    h("a", { class: "inicio-resumen inicio-pendientes", href: "#/pendientes" },
      h("span", { class: "inicio-resumen-sol", "aria-hidden": "true" }, "✓"),
      h("span", { class: "inicio-fila-textos" }, h("b", {}, "Pendientes"), filaPendientes),
      h("span", { class: "inicio-lado", "aria-hidden": "true" }, "›")),
    cajaPregunta(),
    temas,
    h("p", { class: "inicio-pie" }, h("a", { href: "#/historial" }, "Historial y búsqueda")));

  async function cargarCorreo() {
    const e = await pedir("/correo/estado");
    if (!e.conectado) return { conectado: false, importantes: null, trabajo: null };
    const [imp, trab] = await Promise.all([
      pedir("/correo/importantes?dias=7").catch(() => null),
      pedir("/correo/mensajes?seccion=trabajo&dias=7&no_leidos=1").catch(() => null),
    ]);
    return {
      conectado: true,
      importantes: imp ? imp.mensajes : null,
      trabajo: trab ? { n: trab.mensajes.length, mas: Boolean(trab.siguiente), sinLista: Boolean(trab.sin_lista) } : null,
    };
  }

  async function cargar() {
    const t = ++turno;
    try {
      const [res, config, kpis, co, pend, ven, eq, ofi, mav] = await Promise.all([
        pedir("/bandeja/resumen"),
        tipos ? null : pedir("/config").catch(() => null),
        pedir(`/cards?vista=historial&tipo=${TIPOS_KPI.join(",")}&limite=30`).catch(() => null),
        cargarCorreo().catch(() => null),
        Date.now() - pendientesEn > PENDIENTES_MS ? pedir("/pendientes").catch(() => null) : null,
        pedir("/inicio/ventas").catch(() => null),
        pedir(`/cards?vista=historial&tipo=${[...TIPOS_TMR, ...TIPOS_BOOTCAMP].join(",")}&limite=30`).catch(() => null),
        cargarOficinas().catch(() => null),
        pedir("/mis-avisos").catch(() => null),
      ]);
      if (t !== turno) return;
      resumen = Array.isArray(res.tipos) ? res.tipos : [];
      if (config?.tipos) tipos = config.tipos;
      if (kpis) cardsKpi = kpis.cards;
      if (co) correo = co;
      if (mav) misAvisos = mav.avisos;
      if (ven) ventas = ven;
      if (eq) cardsEquipo = eq.cards;
      if (ofi) oficina = ofi;
      actualizado = new Date();
      if (pend) {
        pendientes = cuentasFila(pend);
        pendientesEn = Date.now();
      }
      error = null;
      reintentos = 0;
    } catch (err) {
      if (t !== turno) return;
      error = err;
    }
    if (actualizado) actualizadoEl.textContent = textoActualizado(actualizado);
    if (pintado.alTerminar(JSON.stringify([resumen, tipos, cardsKpi, correo, pendientes, ventas, cardsEquipo, oficina, error?.name, reintentos]))) pintar();
  }

  function numero(href, valor, texto, { destacado = false, alTocar = null } = {}) {
    return h("a", { class: `inicio-numero${destacado ? " destacado" : ""}`, href, onclick: alTocar },
      h("strong", {}, valor), h("span", {}, texto));
  }

  function dibujarHoy() {
    const c = cuentasHoy(resumen, correo?.conectado ? correo.importantes ?? [] : null);
    return [
      numero("#/bandeja", String(c.porReenviar), "por reenviar", { destacado: c.porReenviar > 0 }),
      c.importantesHoy === null
        ? numero("#/correo", "—", "correo sin conectar")
        : numero("#/correo", String(c.importantesHoy), c.importantesHoy === 1 ? "correo importante hoy" : "correos importantes hoy",
          { alTocar: () => abrirSeccionCorreo("importantes") }),
      numero("#/bandeja", c.portal > 0 ? String(c.portal) : "✓", c.portal > 0 ? "portal pendiente" : "portal al día"),
    ];
  }

  function bloqueKpi(k) {
    if (!k) return null;
    const barra = k.avance === null ? null : h("i", {});
    // Ancho por CSSOM: la CSP no deja estilos en línea, pero sí `style` desde JS.
    barra?.style.setProperty("width", `${k.avance}%`);
    return h("a", { class: "inicio-kpi", href: rutaReporte(k.tipo) },
      h("p", { class: "inicio-kpi-principal" }, cifras(k.principal)),
      barra ? h("div", { class: "inicio-barra", "aria-hidden": "true" }, barra) : null,
      k.resto ? h("p", { class: "inicio-kpi-resto" }, cifras(k.resto)) : null,
      k.explicacion ? h("p", { class: "inicio-kpi-explicacion" }, cifras(k.explicacion)) : null);
  }

  const celdaCifra = (c) => h("span", {}, h("strong", {}, c.monto), h("em", { class: c.clase }, c.pct));

  const ABRIR = { budget: "Abrir reporte del budget", portal: "Abrir reporte CHASEP interno", hycite: "Abrir reporte HyCite" };

  function bloqueVentas(b, i) {
    let cuerpo;
    if (b.columnas) {
      cuerpo = h("div", { class: "ventas-par" }, b.columnas.map((c) => {
        const i = c.avance === null ? null : h("i", {});
        i?.style.setProperty("width", `${c.avance}%`);
        return h("div", { class: "ventas-cifra" },
          h("span", { class: "ventas-etiqueta" }, c.nombre), h("strong", {}, c.monto),
          i ? h("div", { class: "inicio-barra", "aria-hidden": "true" }, i) : null,
          h("span", { class: "ventas-de" }, c.detalle));
      }));
    } else if (b.totales) {
      cuerpo = h("div", { class: "ventas-mexico" }, h("div", { class: "enc-total" }, filasTotales(b.totales)),
        b.ranking.length ? tablaRanking(b.ranking, { encabezado: false }) : null);
    } else {
      cuerpo = h("div", { class: "ventas-tabla" },
        h("span", {}), h("span", { class: "ventas-etiqueta" }, b.etiquetaMes), h("span", { class: "ventas-etiqueta" }, b.etiquetaAnio),
        b.filas.flatMap((f) => [h("span", { class: "ventas-nombre" }, f.nombre), celdaCifra(f.mes), celdaCifra(f.anio)]));
    }
    return h("a", { class: `ventas-bloque${i === 0 ? " ventas-primero" : ""}`, href: rutaReporte(b.tipo) },
      h("span", { class: "solo-lectores" }, `${ABRIR[b.id]}. `),
      h("div", { class: "ventas-cab" }, h("b", {}, b.titulo), b.fecha ? h("small", {}, b.fecha) : null),
      cuerpo,
      b.nota ? h("p", { class: "ventas-de ventas-nota" }, b.nota) : null);
  }

  function filaReporte(f, ahora) {
    const sub = f.ultima ? f.ultima.titulo : `${f.n} en la bandeja`;
    const lado = f.por_reenviar > 0
      ? h("span", { class: "inicio-pastilla" }, f.tipo === "portal" ? "Pendiente" : f.por_reenviar === 1 ? "Reenviar" : `${f.por_reenviar} por reenviar`)
      : f.nuevos > 0 ? h("span", { class: "inicio-lado" }, h("span", { class: "punto", "aria-label": "Nuevo" }), f.nuevos === 1 ? "Nuevo" : `${f.nuevos} nuevos`)
        : h("span", { class: "inicio-lado" }, f.ultima ? textoFecha(f.ultima.fecha, ahora) : "›");
    return h("a", { class: "inicio-fila", href: rutaReporte(f.tipo) },
      h("span", { class: "inicio-fila-textos" }, h("b", {}, f.nombre), h("small", {}, sub)), lado);
  }

  // TMR: próxima sesión, lo que ya salió para ella y el resumen de la última.
  function cuerpoTmr(ahora) {
    const s = seccionTmr(cardsEquipo, ahora);
    if (!s) return null;
    return h("div", { class: "seccion-cuerpo" },
      s.cab ? h("div", { class: "seccion-cab" }, h("small", {}, s.cab.titulo), h("div", { class: "enc-fila" },
        h("span", { class: "enc-nombre" }, s.cab.texto), s.cab.lado ? h("span", { class: "seccion-lado" }, s.cab.lado) : null)) : null,
      s.items.length ? h("p", { class: "seccion-nota" }, "Lo de esta sesión") : null,
      s.items.length ? h("div", { class: "seccion-chips" }, s.items.map((i) => h("a", { class: `seccion-chip${i.ok ? " ok" : ""}`, href: rutaTarjeta(i.id) },
        i.ok ? [h("span", { "aria-hidden": "true" }, "✓ "), h("span", { class: "solo-lectores" }, "Ya reenviado: ")] : null, i.texto))) : null,
      s.resumen ? h("a", { class: "inicio-fila", href: rutaTarjeta(s.resumen.id) },
        h("span", { class: "inicio-fila-textos" }, h("b", {}, s.resumen.texto)), h("span", { class: "inicio-lado" }, `${s.resumen.lado} ›`)) : null);
  }

  // Bootcamp: registrados, calificados y la meta de compras por compañía del último corte.
  function cuerpoBootcamp() {
    const s = seccionBootcamp(cardsEquipo);
    if (!s) return null;
    return h("div", { class: "seccion-cuerpo" },
      s.corte ? h("a", { class: "seccion-cab", href: rutaTarjeta(s.corte.id) }, h("small", {}, s.corte.lado),
        s.filas.map((f) => h("div", { class: "enc-fila" }, h("span", { class: "enc-nombre" }, f.nombre), h("span", { class: "enc-num" }, f.valor))),
        s.texto ? h("p", { class: "seccion-nota" }, s.texto) : null) : null,
      s.meta ? h("p", { class: "seccion-nota" }, s.meta.titulo) : null,
      s.meta ? s.meta.filas.map((f) => h("div", { class: "enc-fila" }, h("span", { class: "enc-nombre" }, f.nombre), h("span", { class: "enc-num" }, f.texto), barra(f.ancho))) : null,
      s.registro ? h("a", { class: "inicio-fila", href: rutaTarjeta(s.registro.id) },
        h("span", { class: "inicio-fila-textos" }, h("b", {}, s.registro.texto)), h("span", { class: "inicio-lado" }, `${s.registro.lado} ›`)) : null);
  }

  // Parámetros financieros (14-dic-2026): los indicadores de HyCite Servicios Financieros, en su propia pantalla.
  function accesoFinanciero() {
    return h("a", { class: "inicio-fila inicio-financiero", href: "#/financiero" },
      h("span", { class: "inicio-fila-icono-fin", "aria-hidden": "true" }, "%"),
      h("span", { class: "inicio-fila-textos" }, h("b", {}, "Parámetros financieros"), h("small", {}, "Financiamiento, reserva, morosidad y cesiones")),
      h("span", { class: "inicio-lado", "aria-hidden": "true" }, "›"));
  }

  // Líderes (14-dic-2026): cómo va cada subterritorio contra su budget, y su mensaje listo para compartir.
  function accesoLideres() {
    return h("a", { class: "inicio-fila inicio-financiero", href: "#/lideres" },
      h("span", { class: "inicio-fila-icono-fin", "aria-hidden": "true" }, "↗"),
      h("span", { class: "inicio-fila-textos" }, h("b", {}, "Líderes"), h("small", {}, "Budget y portal por subterritorio, con su mensaje")),
      h("span", { class: "inicio-lado", "aria-hidden": "true" }, "›"));
  }

  function temaReportes(t, ahora) {
    const bloques = t.id === "ventas" ? bloquesVentas(ventas) : [];
    const propio = t.id === "tmr" ? cuerpoTmr(ahora) : t.id === "bootcamp" ? cuerpoBootcamp() : null;
    return h("section", { class: "inicio-tema", "aria-label": t.nombre },
      h("div", { class: "inicio-tema-cabeza" }, h("h2", {}, t.nombre), GRUPO[t.id] ? h("a", { href: rutaReporte(GRUPO[t.id]) }, "Ver todo") : null),
      ...(bloques.length ? bloques.map(bloqueVentas) : propio ? [propio] : [bloqueKpi(kpiDeTema(t.id, cardsKpi))]),
      t.id === "finanzas" ? accesoFinanciero() : null,
      t.id === "equipo" ? accesoLideres() : null,
      ...(t.id === "finanzas" && oficina ? oficina.map(filaFinanzas) : []),
      t.filas.length
        ? h("div", { class: "inicio-filas" }, t.filas.map((f) => filaReporte(f, ahora)))
        : h("p", { class: "inicio-vacio" }, "Nada en la bandeja por ahora."));
  }

  function temaCorreo(ahora) {
    const cabeza = h("div", { class: "inicio-tema-cabeza" }, h("h2", {}, "Correo"),
      h("a", { href: "#/correo", onclick: () => abrirSeccionCorreo("importantes") }, "Abrir"));
    let cuerpo;
    if (!correo) cuerpo = h("p", { class: "inicio-vacio" }, "Cargando el correo…");
    else if (!correo.conectado) cuerpo = h("p", { class: "inicio-vacio" }, "Gmail no está conectado: conéctalo en la pestaña Correo.");
    else {
      const imp = (correo.importantes ?? []).filter((m) => m.opinion !== "no").slice(0, 3);
      const filas = imp.map((m) => h("a", { class: "inicio-fila", href: rutaCorreo(m.id) },
        h("span", { class: "inicio-estrella", "aria-hidden": "true" }, "★"),
        h("span", { class: "inicio-fila-textos" }, h("b", {}, m.de.nombre), h("small", {}, m.razon || m.asunto)),
        h("span", { class: "inicio-lado" }, textoFecha(m.fecha, ahora))));
      if (!imp.length) filas.push(h("p", { class: "inicio-vacio" }, correo.importantes ? "Sin correos importantes esta semana." : "No se pudieron cargar los importantes."));
      if (correo.trabajo && !correo.trabajo.sinLista) {
        const n = correo.trabajo.n;
        filas.push(h("a", { class: "inicio-fila", href: "#/correo", onclick: () => abrirSeccionCorreo("trabajo") },
          h("span", { class: `inicio-fila-icono${n ? " con-punto" : ""}`, "aria-hidden": "true" }),
          h("span", { class: "inicio-fila-textos" }, h("b", {}, "Trabajo"),
            h("small", {}, n ? `${n}${correo.trabajo.mas ? "+" : ""} sin leer de los últimos 7 días` : "Todo leído")),
          h("span", { class: "inicio-lado", "aria-hidden": "true" }, "›")));
      }
      cuerpo = h("div", { class: "inicio-filas" }, filas);
    }
    return h("section", { class: "inicio-tema", "aria-label": "Correo" }, cabeza, cuerpo);
  }

  function pintar() {
    const ahora = new Date();
    titulo.textContent = `${saludo(ahora)}, ${NOMBRE}`;
    fecha.textContent = fechaLarga(ahora);
    actualizadoEl.textContent = actualizado ? textoActualizado(actualizado) : "";
    filaPendientes.textContent = pendientes ? textoFila(pendientes.abiertos, pendientes.hoy, pendientes.vencidos) : resumen || error ? "Ver y anotar lo que te toca" : "Cargando…";
    if (!resumen) {
      hoy.replaceChildren();
      accesosEl.replaceChildren();
      temas.replaceChildren(error
        ? mensajePanel(textoErrorCarga("el inicio", error instanceof SinConexion, reintentos, false), { alReintentar: () => { reintentos += 1; cargar(); } })
        : esqueleto());
      return;
    }
    hoy.replaceChildren(...dibujarHoy());
    accesosEl.replaceChildren(...accesosInicio(resumen, oficina, pendientes, misAvisos).map((a) => h("a", { class: `inicio-acceso${a.aviso ? " con-aviso" : ""}`, href: a.href },
      h("span", { class: "inicio-acceso-icono", "aria-hidden": "true" }, a.icono),
      h("span", { class: "inicio-acceso-textos" }, h("b", {}, a.titulo), h("small", {}, a.nota)))));
    const tarjetas = (oficina ?? []).map(tarjetaInicio).filter(Boolean);
    oficinaEl.replaceChildren(...tarjetas);
    oficinaEl.hidden = !tarjetas.length;
    const porId = new Map(temasInicio(resumen, tipos).map((t) => [t.id, t]));
    temas.replaceChildren(...ORDEN.map((id) => (id === "correo" ? temaCorreo(ahora) : porId.has(id) ? temaReportes(porId.get(id), ahora) : null)).filter(Boolean));
  }

  pintar();
  cargar();
  const seVe = () => !document.hidden && vista.isConnected;
  const reloj = setInterval(() => {
    if (!vista.isConnected) return limpiar();
    if (seVe()) cargar();
  }, RECARGA_MS);
  const alVolver = () => {
    if (!vista.isConnected) return limpiar();
    if (seVe()) cargar();
  };
  document.addEventListener("visibilitychange", alVolver);
  function limpiar() {
    clearInterval(reloj);
    document.removeEventListener("visibilitychange", alVolver);
  }
  return vista;
}
