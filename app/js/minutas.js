// Pantallas Plaud (#/plaud) y Mis bonos (#/bonos), 14-dic-2026; se abren desde los accesos rápidos del Inicio.
// Plaud: las últimas 10 minutas (las nuevas con sus acciones y las que antes llegaban como aviso); cada una abre su
// tarjeta, donde se verifican las acciones, y "Minuta" abre el PDF. Mis bonos: el último reporte interactivo dentro
// de la app (con su "Haz tus cuentas"), su fecha de corte, el PDF y los cortes anteriores. Nada aquí envía nada.
import { pedir, SinConexion } from "./api.js";
import { textoErrorCarga, textoFechaHora } from "./logica.js";
import { mensajePanel, esqueleto } from "./lista.js";
import { notaMinutas, pideRevision, textoAcciones, textoActualizado } from "./minutas-logica.js";
import { h, icono } from "./ui.js";
import { conLlaveBonos } from "./bonos-pin.js";
import { pideLlave } from "./bonos-pin-logica.js";

const REGRESAR = ["M15 6l-6 6 6 6"];

function marco(titulo, subtitulo) {
  return h("section", { class: "vista inicio minutas" },
    h("a", { class: "regresar regresar-reporte", href: "#/inicio", "aria-label": "Regresar al inicio" }, icono(REGRESAR, 18), "Inicio"),
    h("header", { class: "inicio-saludo" }, h("div", {}, h("h1", { class: "inicio-titulo" }, titulo), subtitulo)));
}

/** Carga `ruta` y pinta con `pintar(datos)`; con error, el panel de Reintentar. `alSinLlave`: si falta la contraseña de Mis bonos. */
function conCarga(cuerpo, ruta, que, pintar, alSinLlave = null) {
  let reintentos = 0;
  const cargar = async () => {
    try {
      pintar(await pedir(ruta));
    } catch (err) {
      if (alSinLlave && pideLlave(err)) return alSinLlave(cargar);
      cuerpo.replaceChildren(mensajePanel(textoErrorCarga(que, err instanceof SinConexion, reintentos, false), { alReintentar: () => { reintentos += 1; cargar(); } }));
    }
  };
  cuerpo.replaceChildren(esqueleto());
  cargar();
}

export function vistaPlaud() {
  const subtitulo = h("p", { class: "inicio-fecha" }, "Tus últimas 10 minutas");
  const cuerpo = h("div", { class: "minutas-cuerpo" });
  const vista = marco("Plaud", subtitulo);
  vista.append(cuerpo);
  conCarga(cuerpo, "/plaud/minutas", "las minutas", ({ minutas = [] }) => {
    const nota = notaMinutas(minutas.length);
    cuerpo.replaceChildren(
      minutas.length
        ? h("div", { class: "inicio-tema minutas-lista" }, minutas.map((m) =>
          h("div", { class: `minuta${pideRevision(m) ? " con-aviso" : ""}` },
            h("a", { class: "minuta-abrir", href: `#/tarjeta/${encodeURIComponent(m.id)}` },
              h("b", {}, m.titulo),
              h("small", {}, h("span", {}, textoFechaHora(m.fecha)), h("span", { class: "minuta-acciones" }, textoAcciones(m)))),
            m.minuta ? h("a", { class: "boton boton-claro minuta-pdf", href: m.minuta.url, target: "_blank", rel: "noopener" }, "Minuta") : null)))
        : null,
      nota ? h("p", { class: "pendientes-ayuda" }, nota) : null);
  });
  return vista;
}

export function vistaBonos() {
  const subtitulo = h("p", { class: "inicio-fecha" }, "Privado · no se reenvía");
  const cuerpo = h("div", { class: "minutas-cuerpo" });
  const vista = marco("Mis bonos y fondo NL", subtitulo);
  vista.append(cuerpo);
  // Primero la contraseña (bonos-pin.js); si la llave vence mientras tanto, se pide otra vez.
  const pedirLlave = (despues) => conLlaveBonos(cuerpo, despues);
  pedirLlave(() => conCarga(cuerpo, "/bonos/ultimo", "tus bonos", pintarBonos, pedirLlave));
  function pintarBonos({ ultimo, anteriores = [] }) {
    if (!ultimo) {
      cuerpo.replaceChildren(h("p", { class: "inicio-vacio pendientes-vacio" }, "Todavía no llega tu reporte. Sale con el siguiente corte de CHASEP interno."));
      return;
    }
    subtitulo.textContent = [textoActualizado(ultimo.fecha), ultimo.kpi].filter(Boolean).join(" · ");
    cuerpo.replaceChildren(
      h("div", { class: "bonos-acciones" },
        ultimo.html ? h("a", { class: "boton", href: ultimo.html.url, target: "_blank", rel: "noopener" }, "Pantalla completa") : null,
        ultimo.pdf ? h("a", { class: "boton boton-claro", href: ultimo.pdf.url, target: "_blank", rel: "noopener" }, "PDF") : null,
        h("a", { class: "boton boton-claro", href: `#/tarjeta/${encodeURIComponent(ultimo.id)}` }, "Tarjeta")),
      ultimo.html
        // El aislamiento va en la respuesta del Worker (CSP `sandbox allow-scripts allow-popups`: corre su JavaScript,
        // sin origen propio ni acceso a la API). Como en el correo, sin atributo `sandbox`: con él no se pedía la página.
        ? h("iframe", { class: "bonos-marco", src: ultimo.html.url, title: ultimo.titulo, referrerpolicy: "no-referrer" })
        : h("pre", { class: "bonos-pie" }, ultimo.pie),
      anteriores.length
        ? h("section", { class: "inicio-tema bonos-anteriores", "aria-label": "Cortes anteriores" },
          h("h2", { class: "pendientes-seccion" }, "Cortes anteriores"),
          anteriores.map((a) => h("a", { class: "minuta-abrir", href: `#/tarjeta/${encodeURIComponent(a.id)}` }, h("b", {}, a.titulo), h("small", {}, textoActualizado(a.fecha)))))
        : null);
  }
  return vista;
}
