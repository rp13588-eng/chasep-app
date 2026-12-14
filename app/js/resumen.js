// Resumen de las 6:00 (13-dic-2026): la pantalla que abre el aviso de la mañana (#/resumen). Ventas (lo escribió Claude
// con las cifras de los últimos reportes), Correo importante, Agenda de hoy, Urgente y Pendientes (los de antes no la traen). Solo lee: nada aquí cambia una
// tarjeta ni el correo. "Ver el de ayer" recorre los días anteriores.
import { pedir, SinConexion, ErrorApi } from "./api.js";
import { textoFecha, textoErrorCarga } from "./logica.js";
import { rutaCorreo } from "./correo-logica.js";
import { mensajePanel, esqueleto } from "./lista.js";
import { TEMAS_VENTAS, textoAgenda, atributosRuta, horaEvento, fechaResumen, esDeHoy, nombreCuenta, pendientesDe } from "./resumen-logica.js";
import { h, cifras } from "./ui.js";

export function vistaResumen() {
  let fecha = null; // null = el último
  let datos = null;
  let error = null;
  let reintentos = 0;
  let turno = 0;

  const titulo = h("h1", { class: "inicio-titulo" }, "Tu resumen");
  const subtitulo = h("p", { class: "inicio-fecha" }, "Cargando…");
  const cuerpo = h("div", { class: "inicio-temas resumen-temas" });
  const pie = h("p", { class: "inicio-pie" });
  const vista = h("section", { class: "vista inicio resumen" },
    h("header", { class: "inicio-saludo" },
      h("div", {}, titulo, subtitulo),
      h("div", { class: "inicio-emblema", "aria-hidden": "true" }, h("img", { src: "icons/emblema.png", alt: "", width: 24, height: 26 }))),
    cuerpo,
    pie);

  async function cargar() {
    const t = ++turno;
    try {
      const d = await pedir(fecha ? `/resumen?fecha=${fecha}` : "/resumen");
      if (t !== turno) return;
      datos = d;
      error = null;
    } catch (err) {
      if (t !== turno) return;
      datos = null;
      error = err;
    }
    pintar();
  }

  const tema = (nombre, ...hijos) =>
    h("section", { class: "inicio-tema", "aria-label": nombre }, h("div", { class: "inicio-tema-cabeza" }, h("h2", {}, nombre)), ...hijos);
  const vacio = (texto) => h("p", { class: "inicio-vacio" }, texto);
  const filas = (lista) => h("div", { class: "inicio-filas" }, lista);

  function ventas(v) {
    const lineas = v.lineas.map((l) => h("div", { class: "inicio-fila resumen-linea" },
      h("span", { class: "resumen-rotulo" }, TEMAS_VENTAS[l.tema] ?? l.tema),
      h("p", { class: "resumen-texto" }, cifras(l.texto))));
    const fuentes = v.reportes.length
      ? h("p", { class: "resumen-fuentes" }, "De: ", v.reportes.flatMap((r, i) => [
        i ? " · " : "",
        h("a", { href: `#/tarjeta/${encodeURIComponent(r.id)}` }, `${r.titulo} (${textoFecha(r.fecha)})`),
      ]))
      : null;
    return tema("Ventas",
      lineas.length ? filas(lineas) : vacio("No hay reportes de ventas recientes."),
      v.fuente === "kpi" && lineas.length ? h("p", { class: "resumen-nota" }, "Cifras tal cual de cada reporte (Claude no pudo leerlos esta vez).") : null,
      fuentes);
  }

  function correo(lista) {
    return tema("Correo",
      lista.length
        ? filas(lista.map((m) => h("a", { class: "inicio-fila", href: rutaCorreo(m.id) },
          h("span", { class: "inicio-estrella", "aria-hidden": "true" }, "★"),
          h("span", { class: "inicio-fila-textos" }, h("b", {}, m.de), h("small", {}, m.razon || m.asunto)),
          h("span", { class: "inicio-lado" }, nombreCuenta(m.cuenta)))))
        : vacio("Ningún correo importante desde el resumen anterior."));
  }

  function agenda(a) {
    const falta = textoAgenda(a.estado);
    if (falta) return tema("Agenda", h("p", { class: "resumen-nota resumen-falta" }, falta));
    return tema("Agenda",
      a.eventos.length
        ? filas(a.eventos.map((e) => h("div", { class: "inicio-fila" },
          h("span", { class: "resumen-hora" }, horaEvento(e)),
          h("span", { class: "inicio-fila-textos" }, h("b", {}, e.titulo), e.lugar ? h("small", {}, e.lugar) : null))))
        : vacio("Nada en tu agenda hoy."));
  }

  function urgente(lista) {
    return tema("Urgente",
      lista.length
        ? filas(lista.map((u) => h("a", { class: "inicio-fila", href: u.ruta },
          h("span", { class: "resumen-punto", "aria-hidden": "true" }),
          h("span", { class: "inicio-fila-textos" }, h("b", { class: "resumen-envuelve" }, u.texto)),
          h("span", { class: "inicio-lado", "aria-hidden": "true" }, "›"))))
        : vacio("Nada urgente hoy."));
  }

  function pendientes(p) {
    return tema("Pendientes",
      p.lineas.length
        ? filas(p.lineas.map((l) => h("a", { class: "inicio-fila", ...atributosRuta(l.ruta) },
          h("span", { class: "resumen-punto", "aria-hidden": "true" }),
          h("span", { class: "inicio-fila-textos" }, h("b", { class: "resumen-envuelve" }, l.texto)),
          h("span", { class: "inicio-lado", "aria-hidden": "true" }, "›"))))
        : vacio("Nada pendiente."),
      h("p", { class: "resumen-fuentes" }, h("a", { href: "#/pendientes" },
        p.mas > 0 ? `Ver los ${p.abiertos} pendientes` : "Abrir la lista")));
  }

  function pintar() {
    if (!datos) {
      titulo.textContent = "Tu resumen";
      subtitulo.textContent = "";
      pie.replaceChildren();
      if (error instanceof ErrorApi && error.estado === 404) {
        cuerpo.replaceChildren(mensajePanel("Todavía no hay resumen. El primero llega a las 6:00 de la mañana."));
      } else if (error) {
        cuerpo.replaceChildren(mensajePanel(textoErrorCarga("el resumen", error instanceof SinConexion, reintentos, false),
          { alReintentar: () => { reintentos += 1; cargar(); } }));
      } else cuerpo.replaceChildren(esqueleto());
      return;
    }
    titulo.textContent = esDeHoy(datos.fecha) ? "Tu resumen de hoy" : "Resumen";
    subtitulo.textContent = fechaResumen(datos.fecha);
    const p = pendientesDe(datos);
    cuerpo.replaceChildren(...[ventas(datos.ventas), correo(datos.correo), agenda(datos.agenda), urgente(datos.urgente), p ? pendientes(p) : null].filter(Boolean));
    // replaceChildren escribiría "null": solo lo que hay.
    pie.replaceChildren(...[
      datos.anterior ? h("a", { href: "#/resumen", onclick: (e) => { e.preventDefault(); fecha = datos.anterior; cargar(); window.scrollTo(0, 0); } },
        `Ver el del ${fechaResumen(datos.anterior).toLowerCase()}`) : null,
      fecha && datos.anterior ? " · " : null,
      fecha ? h("a", { href: "#/resumen", onclick: (e) => { e.preventDefault(); fecha = null; cargar(); } }, "Volver al último") : null,
    ].filter(Boolean));
  }

  pintar();
  cargar();
  return vista;
}
