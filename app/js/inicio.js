// Inicio (13-dic-2026, diseño tipo Apple): saludo con la fecha, tres números de hoy (por reenviar, correos importantes
// y portal) y una tarjeta por tema (Ventas, Correo, Equipo, Finanzas) que junta los reportes de la bandeja.
// Cada fila abre su reporte (#/reporte/<tipo>: solo las de ese tipo) o el correo. Solo lee: nada aquí cambia una tarjeta ni Gmail.
// Se recarga al volver a la app y cada 60 s mientras se ve.
import { pedir, SinConexion } from "./api.js";
import { textoFecha, textoErrorCarga, controlPintado } from "./logica.js";
import { rutaCorreo } from "./correo-logica.js";
import { abrirSeccionCorreo } from "./correo.js";
import { rutaReporte, mensajePanel } from "./lista.js";
import { TEMAS, temasInicio, kpiDeTema, saludo, fechaLarga, cuentasHoy } from "./inicio-logica.js";
import { textoFila, cuentasFila } from "./pendientes-logica.js";
import { cajaPregunta } from "./pregunta.js";
import { h, cifras } from "./ui.js";

const RECARGA_MS = 60000;
const TIPOS_KPI = [...new Set(TEMAS.flatMap((t) => t.kpi))];
const ORDEN = ["ventas", "correo", "equipo", "finanzas", "otros"];
const NOMBRE = "Alejandro";
// Pendientes revisa el correo en Gmail (varias llamadas): en el inicio basta cada 5 min, no en cada recarga de 60 s.
const PENDIENTES_MS = 5 * 60000;

export function vistaInicio() {
  let resumen = null;
  let tipos = null;
  let cardsKpi = [];
  let correo = null; // { conectado, importantes: [...] | null, trabajo: { n, mas } | null }
  let pendientes = null; // { abiertos, hoy } de GET /pendientes
  let pendientesEn = 0;
  let error = null;
  let reintentos = 0;
  let turno = 0;
  const pintado = controlPintado();

  const titulo = h("h1", { class: "inicio-titulo" }, `${saludo()}, ${NOMBRE}`);
  const fecha = h("p", { class: "inicio-fecha" }, fechaLarga());
  const hoy = h("section", { class: "inicio-hoy", "aria-label": "Lo de hoy" });
  const temas = h("div", { class: "inicio-temas" });
  const filaPendientes = h("small", {}, "Cargando…");
  const vista = h("section", { class: "vista inicio" },
    h("header", { class: "inicio-saludo" },
      h("div", {}, titulo, fecha),
      h("div", { class: "inicio-emblema", "aria-hidden": "true" }, h("img", { src: "icons/emblema.png", alt: "", width: 24, height: 26 }))),
    hoy,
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
      const [res, config, kpis, co, pend] = await Promise.all([
        pedir("/bandeja/resumen"),
        tipos ? null : pedir("/config").catch(() => null),
        pedir(`/cards?vista=historial&tipo=${TIPOS_KPI.join(",")}&limite=30`).catch(() => null),
        cargarCorreo().catch(() => null),
        Date.now() - pendientesEn > PENDIENTES_MS ? pedir("/pendientes").catch(() => null) : null,
      ]);
      if (t !== turno) return;
      resumen = Array.isArray(res.tipos) ? res.tipos : [];
      if (config?.tipos) tipos = config.tipos;
      if (kpis) cardsKpi = kpis.cards;
      if (co) correo = co;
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
    if (pintado.alTerminar(JSON.stringify([resumen, tipos, cardsKpi, correo, pendientes, error?.name, reintentos]))) pintar();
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
    return h("div", { class: "inicio-kpi" },
      h("p", { class: "inicio-kpi-principal" }, cifras(k.principal)),
      barra ? h("div", { class: "inicio-barra", "aria-hidden": "true" }, barra) : null,
      k.resto ? h("p", { class: "inicio-kpi-resto" }, cifras(k.resto)) : null,
      k.explicacion ? h("p", { class: "inicio-kpi-explicacion" }, cifras(k.explicacion)) : null);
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

  function temaReportes(t, ahora) {
    return h("section", { class: "inicio-tema", "aria-label": t.nombre },
      h("div", { class: "inicio-tema-cabeza" }, h("h2", {}, t.nombre)),
      bloqueKpi(kpiDeTema(t.id, cardsKpi)),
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
    filaPendientes.textContent = pendientes ? textoFila(pendientes.abiertos, pendientes.hoy, pendientes.vencidos) : resumen || error ? "Ver y anotar lo que te toca" : "Cargando…";
    if (!resumen) {
      hoy.replaceChildren();
      temas.replaceChildren(error
        ? mensajePanel(textoErrorCarga("el inicio", error instanceof SinConexion, reintentos, false), { alReintentar: () => { reintentos += 1; cargar(); } })
        : mensajePanel("Cargando…"));
      return;
    }
    hoy.replaceChildren(...dibujarHoy());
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
