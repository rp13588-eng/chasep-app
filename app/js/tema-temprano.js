// Tema antes del primer pintado (14-dic-2026). Script clásico y bloqueante en <head> (la CSP no deja scripts en línea):
// lee la preferencia de Ajustes › Apariencia y pone data-tema en <html> y el color de la barra del sistema, así la
// pantalla de carga ya sale en su tema. Después app.js llama a aplicarTema() (tema.js), que manda desde ahí.
// Debe dar lo mismo que temaEfectivo(); tests/app/tema.test.mjs lo compara en cada combinación.
(function () {
  var pref = null;
  try { pref = window.localStorage.getItem("chasep.tema"); } catch (e) { /* sin almacén: automático */ }
  var sistemaOscuro = false;
  try { sistemaOscuro = Boolean(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches); } catch (e) { /* sin matchMedia */ }
  var oscuro = pref === "oscuro" || (pref !== "claro" && sistemaOscuro);
  document.documentElement.setAttribute("data-tema", oscuro ? "oscuro" : "claro");
  var color = oscuro ? "#0A1A3F" : "#E9EDF3"; // COLOR_BARRA de tema.js (--fondo de cada tema)
  var metas = document.querySelectorAll('meta[name="theme-color"]');
  for (var i = 0; i < metas.length; i++) metas[i].setAttribute("content", color);
})();
