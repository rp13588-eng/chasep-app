// Pregúntale a Claude (13-dic-2026): la caja del inicio. Alejandro escribe, Claude contesta con lo que ya hay en la
// app (POST /pregunta) y abajo sale "De:" con los reportes o correos de donde sacó el dato. Solo lee: no cambia nada.
// La caja se arma una vez y el inicio no la vuelve a pintar al recargarse, para no borrar lo escrito ni la respuesta.
import { pedir, SinConexion } from "./api.js";
import { preguntaLista, textoErrorPregunta, EJEMPLOS, MAX_PREGUNTA, LIMITE_PREGUNTA_MS } from "./pregunta-logica.js";
import { h, cifras } from "./ui.js";

export function cajaPregunta() {
  let turno = 0;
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
    return [h("p", { class: `pregunta-respuesta${d.sin_datos ? " sin-datos" : ""}` }, cifras(d.respuesta)), fuentes];
  }

  async function enviar() {
    const texto = preguntaLista(campo.value);
    if (!texto) {
      salida.replaceChildren(h("p", { class: "pregunta-nota" }, "Escribe una pregunta un poco más larga."));
      campo.focus();
      return;
    }
    const t = ++turno;
    boton.disabled = true;
    salida.replaceChildren(h("p", { class: "pregunta-nota" }, h("span", { class: "pregunta-pensando", "aria-hidden": "true" }), "Claude está buscando en tus reportes…"));
    try {
      const d = await pedir("/pregunta", { metodo: "POST", cuerpo: { texto }, limiteMs: LIMITE_PREGUNTA_MS });
      if (t !== turno) return;
      salida.replaceChildren(h("p", { class: "pregunta-tu" }, texto), ...respuesta(d).filter(Boolean));
      campo.value = "";
    } catch (err) {
      if (t !== turno) return;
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
