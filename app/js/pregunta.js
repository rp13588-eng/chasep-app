// Pregúntale a Claude (13-dic-2026): la caja del inicio. Alejandro escribe, Claude contesta con lo que ya hay en la
// app (POST /pregunta) y abajo sale "De:" con los reportes o correos de donde sacó el dato. Solo lee: no cambia nada.
// La caja se arma una vez y el inicio no la vuelve a pintar al recargarse, para no borrar lo escrito ni la respuesta.
// Fase 2 (entregas): si pidió un reporte ("dame el de Damaro"), salen los archivos con "Ver" y "Compartir"; compartir
// abre la hoja de iOS y Alejandro elige a quién. Nada se envía solo.
import { pedir, SinConexion } from "./api.js";
import { API } from "./config.js";
import { vistaComparativo } from "./comparativo.js";
import { preguntaLista, textoErrorPregunta, EJEMPLOS, MAX_PREGUNTA, LIMITE_PREGUNTA_MS, sumarVuelta, cuerpoPregunta, tablasDe, lineaFuente } from "./pregunta-logica.js";
import { h, cifras, aviso } from "./ui.js";
import { textoAviso, mensajeLimite } from "./mis-avisos-logica.js";

export function cajaPregunta() {
  let turno = 0;
  let platica = []; // solo en memoria de la pantalla: salir del inicio la limpia
  let control = null; // AbortController de la pregunta en curso
  const campo = h("textarea", {
    class: "pregunta-campo",
    rows: 2,
    maxlength: MAX_PREGUNTA,
    placeholder: "Escribe tu pregunta…",
    "aria-label": "Tu pregunta para Claude",
    enterkeyhint: "send",
  });
  const boton = h("button", { type: "submit", class: "boton pregunta-boton" }, "Preguntar");
  const ejemplos = h("div", { class: "pregunta-ejemplos" },
    EJEMPLOS.map((e) => h("button", { type: "button", class: "pregunta-ejemplo", onclick: () => { campo.value = e; enviar(); } }, e)));
  const salida = h("div", { class: "pregunta-salida", "aria-live": "polite" });
  const form = h("form", { class: "pregunta-form", onsubmit: (ev) => { ev.preventDefault(); enviar(); } }, campo, boton);

  campo.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && !ev.shiftKey) {
      ev.preventDefault();
      enviar();
    }
  });

  function respuesta(d) {
    const fuentes = d.fuentes?.length
      ? h("p", { class: "resumen-fuentes" }, "De: ", d.fuentes.flatMap((f, i) => [
        i ? " · " : "",
        f.ruta ? h("a", { href: f.ruta }, f.titulo) : f.titulo,
      ]))
      : null;
    return [h("p", { class: `pregunta-respuesta${d.sin_datos ? " sin-datos" : ""}` }, cifras(d.respuesta)), ...tablasDe(d).flatMap((t) => [vistaComparativo(t), lineaFuente(t) ? h("p", { class: "pregunta-fuente-tabla" }, lineaFuente(t)) : null]), d.aviso ? avisoArmado(d.aviso) : null, entregas(d.entregas ?? []), fuentes];
  }

  /** Mis avisos: Claude solo lo arma (regla o libre); se crea tal cual al tocar el botón (POST /mis-avisos). */
  function avisoArmado(a) {
    const boton = h("button", { type: "button", class: "boton" }, "Crear este aviso");
    const caja = h("div", { class: "pregunta-aviso" }, h("p", {}, "🔔 ", h("b", {}, textoAviso(a))), boton);
    boton.addEventListener("click", async () => {
      boton.disabled = true;
      try {
        await pedir("/mis-avisos", { metodo: "POST", cuerpo: a });
        caja.replaceChildren(h("p", {}, "🔔 Aviso creado: ", h("b", {}, textoAviso(a)), " · ", h("a", { href: "#/mis-avisos" }, "Ver mis avisos")));
      } catch (err) {
        boton.disabled = false;
        aviso(err?.cuerpo?.error === "limite" ? mensajeLimite : err instanceof SinConexion ? "Sin conexión: no se creó." : "No se pudo crear el aviso.");
      }
    });
    return caja;
  }

  function entregas(lista) {
    if (!lista.length) return null;
    return h("div", { class: "pregunta-entregas" }, lista.map((e) => {
      const url = API + e.archivo;
      // Se baja al pintar: así "Compartir" abre la hoja al instante (iOS pide que sea justo al tocar).
      const archivo = fetch(url).then((r) => (r.ok ? r.blob() : null)).then((b) => (b ? new File([b], e.nombre, { type: e.mime }) : null)).catch(() => null);
      async function compartir() {
        const f = await archivo;
        const datos = f ? { files: [f] } : null;
        if (datos && navigator.canShare?.(datos)) navigator.share(datos).catch(() => {});
        else window.open(url, "_blank", "noopener");
      }
      return h("div", { class: "pregunta-entrega" },
        e.mime.startsWith("image/") ? h("a", { href: url, target: "_blank", rel: "noopener" }, h("img", { src: url, alt: e.nombre, loading: "lazy" })) : null,
        h("p", { class: "pregunta-entrega-nombre" }, h("b", {}, e.nombre), h("small", {}, e.reporte)),
        h("div", { class: "pregunta-entrega-botones" },
          h("a", { class: "boton boton-suave", href: url, target: "_blank", rel: "noopener" }, "Ver"),
          h("button", { class: "boton", type: "button", onclick: compartir }, "Compartir"),
          h("a", { class: "pregunta-entrega-reporte", href: e.ruta }, "Abrir el reporte")));
    }));
  }

  function nuevaPregunta() {
    turno++;
    control?.abort();
    platica = [];
    salida.replaceChildren();
    boton.disabled = false;
    campo.value = "";
    campo.focus();
  }

  async function enviar() {
    const texto = preguntaLista(campo.value);
    if (!texto) {
      salida.replaceChildren(h("p", { class: "pregunta-nota" }, "Escribe una pregunta un poco más larga."));
      campo.focus();
      return;
    }
    const t = ++turno;
    control?.abort();
    const mio = (control = new AbortController());
    boton.disabled = true;
    const cancelar = h("button", { type: "button", class: "pregunta-enlace", onclick: () => mio.abort() }, "Cancelar");
    salida.replaceChildren(h("p", { class: "pregunta-nota" }, h("span", { class: "pregunta-pensando", "aria-hidden": "true" }), "Consultando…", cancelar));
    try {
      const d = await pedir("/pregunta", { metodo: "POST", cuerpo: cuerpoPregunta(texto, platica), limiteMs: LIMITE_PREGUNTA_MS, senal: mio.signal });
      if (t !== turno) return;
      platica = sumarVuelta(platica, texto, d.respuesta ?? "");
      salida.replaceChildren(h("p", { class: "pregunta-tu" }, texto), ...respuesta(d).filter(Boolean),
        h("button", { type: "button", class: "pregunta-enlace", onclick: nuevaPregunta }, "Nueva pregunta"));
      campo.value = "";
    } catch (err) {
      if (t !== turno) return;
      if (mio.signal.aborted) {
        salida.replaceChildren(h("p", { class: "pregunta-nota" }, "Cancelaste la pregunta."));
        return;
      }
      salida.replaceChildren(h("p", { class: "pregunta-nota error" }, textoErrorPregunta(err, err instanceof SinConexion)));
    } finally {
      if (t === turno) boton.disabled = false;
    }
  }

  return h("section", { class: "inicio-tema pregunta", "aria-label": "Pregúntale a Claude" },
    h("div", { class: "inicio-tema-cabeza" }, h("h2", {}, "Pregúntale a Claude")),
    form,
    ejemplos,
    salida,
    h("p", { class: "pregunta-pie" }, "Contesta con tus reportes, correos importantes y agenda. No envía nada."));
}
