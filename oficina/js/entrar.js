// Alta del equipo (con el código que le da Alejandro) y entrada con PIN de 6 dígitos.
import { equipo, guardarEquipo, guardarSucursal, guardarToken, olvidarEquipo, pedir } from "./api.js";
import { estadoPinLocal } from "./logica.js";
import { aviso, campo, h, textoError, pintar } from "./ui.js";


export function pantallaAlta(listo) {
  const codigo = h("input", { autocomplete: "one-time-code", autocapitalize: "characters", placeholder: "XXXX-XXXX", maxlength: 9 });
  const nombre = h("input", { value: "iPhone de oficina", maxlength: 40 });
  const pin = h("input", { type: "password", inputmode: "numeric", pattern: "[0-9]*", maxlength: 6, autocomplete: "new-password" });
  const pin2 = h("input", { type: "password", inputmode: "numeric", pattern: "[0-9]*", maxlength: 6, autocomplete: "new-password" });
  const error = h("p", { class: "nota rojo", hidden: true });
  const boton = h("button", { class: "btn", type: "button" }, "Dar de alta este equipo");
  boton.addEventListener("click", async () => {
    error.hidden = true;
    const falla = (t) => { error.textContent = t; error.hidden = false; };
    if (!/^\d{6}$/.test(pin.value)) return falla("El PIN son 6 números.");
    if (pin.value !== pin2.value) return falla("Los dos PIN no coinciden.");
    boton.disabled = true;
    try {
      const r = await pedir("/oficina/alta", { metodo: "POST", sinSesion: true, cuerpo: { codigo: codigo.value.trim().toUpperCase(), nombre: nombre.value.trim(), pin: pin.value } });
      guardarEquipo(r);
      if (Number.isInteger(r.sucursal)) guardarSucursal(r.sucursal);
      guardarToken(r.token);
      listo();
    } catch (e) {
      falla(e.estado === 401 ? "El código no es válido o ya venció. Pídele uno nuevo a Alejandro." : textoError(e));
    } finally {
      boton.disabled = false;
    }
  });
  pintar(
    h("div", { class: "pin" },
      h("img", { src: "icons/emblema.png", alt: "" }),
      h("h2", null, "CHASEP Oficina"),
      h("p", { class: "sub" }, "Da de alta este equipo con el código que te pasa Alejandro (dura 15 minutos)."),
      h("div", { class: "formulario" },
        campo("Código", codigo), campo("Nombre del equipo", nombre), campo("Tu PIN (6 números)", pin), campo("Repite el PIN", pin2),
        error, boton)));
}

export function pantallaPin(listo, oficina = "") {
  const e = equipo();
  let digitos = "";
  const puntos = h("div", { class: "puntos", "aria-label": "PIN" }, Array.from({ length: 6 }, () => h("i")));
  const mensaje = h("p", { class: "sub" }, " ");
  const pintarPuntos = () => [...puntos.children].forEach((p, i) => p.classList.toggle("on", i < digitos.length));
  let ocupado = false;
  async function probar() {
    ocupado = true;
    try {
      const r = await pedir("/oficina/entrar", { metodo: "POST", sinSesion: true, cuerpo: { equipo: e.equipo, secreto: e.secreto, pin: digitos } });
      guardarToken(r.token);
      listo();
      return;
    } catch (err) {
      if (err.estado === 401 && err.cuerpo?.error === "equipo") {
        // Alejandro cerró este equipo: hay que darlo de alta otra vez.
        olvidarEquipo();
        aviso("Este equipo ya no está dado de alta");
        return pantallaAlta(listo);
      }
      if (err.estado === 423) mensaje.textContent = estadoPinLocal(0).texto;
      else if (err.estado === 401) mensaje.textContent = `PIN equivocado. ${estadoPinLocal(err.cuerpo?.quedan ?? 0).texto}`;
      else mensaje.textContent = textoError(err);
      puntos.classList.remove("error");
      void puntos.offsetWidth;
      puntos.classList.add("error");
    } finally {
      ocupado = false;
    }
    digitos = "";
    pintarPuntos();
  }
  const tecla = (t) => {
    if (ocupado) return;
    if (t === "borrar") digitos = digitos.slice(0, -1);
    else if (digitos.length < 6) digitos += t;
    pintarPuntos();
    if (digitos.length === 6) probar();
  };
  const teclas = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "borrar"].map((t) =>
    t === "" ? h("span") : h("button", { type: "button", class: t === "borrar" ? "v" : null, "aria-label": t === "borrar" ? "Borrar" : t, onclick: () => tecla(t) }, t === "borrar" ? "Borrar" : t));
  document.onkeydown = (ev) => {
    if (!document.querySelector(".teclado")) return;
    if (/^\d$/.test(ev.key)) tecla(ev.key);
    else if (ev.key === "Backspace") tecla("borrar");
  };
  pintar(
    h("div", { class: "pin" },
      h("img", { src: "icons/emblema.png", alt: "" }),
      h("h2", null, "CHASEP Oficina"),
      oficina ? h("p", { class: "sub" }, oficina) : null,
      puntos,
      h("div", { class: "teclado" }, teclas),
      mensaje));
}
