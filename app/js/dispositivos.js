// Ajustes › Dispositivos: activar los avisos en este equipo, ver y quitar equipos, y mandar un aviso de prueba.
// En iPhone los avisos solo funcionan con la app agregada a la pantalla de inicio, y el permiso se pide
// dentro del toque: por eso `Notification.requestPermission()` es lo primero que espera `activar`.
import { pedir, SinConexion } from "./api.js";
import { conLimite, estadoAvisos, hashEndpoint, llaveAplicacion, marcarEste, nombreEquipo, TEXTOS_AVISOS, textoEquipo } from "./logica.js";
import { h, aviso } from "./ui.js";

const esIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const instalada = () => globalThis.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone === true;
const soporte = () => "serviceWorker" in navigator && "PushManager" in globalThis && "Notification" in globalThis;
const permiso = () => (globalThis.Notification ? Notification.permission : "default");

// Si el service worker no quedó registrado, `ready` nunca termina: a los 10 s se da por fallido.
const LIMITE_SW_MS = 10000;
const swListo = () => conLimite(navigator.serviceWorker.ready, LIMITE_SW_MS);

async function suscripcionLocal() {
  if (!soporte()) return null;
  const reg = await swListo();
  return reg.pushManager.getSubscription();
}

/** El panel se crea una vez y la vista de Ajustes lo vuelve a poner en cada repintado. */
export function panelDispositivos({ soloLectura = false } = {}) {
  let equipos = null; // null = cargando
  let error = null;
  let ocupado = false;
  let suscrito = false;
  let publica = null;

  const cuerpo = h("div", { class: "dispositivos-cuerpo" });
  const panel = h("section", { class: "panel panel-dispositivos", "aria-label": "Dispositivos" },
    h("h2", { class: "seccion-titulo" }, "Dispositivos"), cuerpo);

  async function cargar() {
    error = null;
    try {
      const [lista, local, vapid] = await Promise.all([
        pedir("/subscribe"),
        suscripcionLocal().catch(() => null),
        publica ? { publica } : pedir("/vapid"),
      ]);
      publica = vapid.publica;
      // No se vuelve a dar de alta solo: si lo quitaron desde otro equipo, aquí aparece "Activar" otra vez.
      const marcado = marcarEste(lista.equipos, local ? await hashEndpoint(local.endpoint) : null);
      equipos = marcado.equipos;
      suscrito = marcado.suscrito;
    } catch (err) {
      error = err instanceof SinConexion ? "Sin conexión." : "No se pudo cargar la lista de equipos.";
    }
    pintar();
  }

  async function activar() {
    ocupado = true;
    pintar();
    try {
      const respuesta = await Notification.requestPermission();
      if (respuesta !== "granted") return;
      const reg = await swListo();
      publica ??= (await pedir("/vapid")).publica;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: llaveAplicacion(publica) });
      await pedir("/subscribe", { metodo: "POST", cuerpo: { ...sub.toJSON(), equipo: nombreEquipo(navigator.userAgent) } });
      aviso("Avisos activados en este equipo");
    } catch {
      aviso("No se pudieron activar los avisos");
    } finally {
      ocupado = false;
      await cargar();
    }
  }

  async function quitar(e) {
    ocupado = true;
    pintar();
    try {
      await pedir(`/subscribe/${encodeURIComponent(e.endpoint_hash)}`, { metodo: "DELETE" });
      // Si es este equipo, también se da de baja en el navegador: si no, al volver aquí se daría de alta solo.
      if (e.este) await (await suscripcionLocal())?.unsubscribe();
      aviso(`Quitaste ${e.equipo}`);
    } catch {
      aviso("No se pudo quitar el equipo");
    } finally {
      ocupado = false;
      await cargar();
    }
  }

  async function probar() {
    ocupado = true;
    pintar();
    try {
      const r = await pedir("/subscribe/prueba", { metodo: "POST" });
      aviso(r.fallidos > 0 ? `Enviado a ${r.enviados}; falló en ${r.fallidos}` : `Aviso de prueba enviado a ${r.enviados}`);
    } catch {
      aviso("No se pudo enviar el aviso de prueba");
    } finally {
      ocupado = false;
      await cargar();
    }
  }

  function pintar() {
    if (equipos === null && !error) return cuerpo.replaceChildren(h("p", { class: "texto-suave" }, "Cargando…"));
    const estado = estadoAvisos({ soporte: soporte(), instalada: instalada(), ios: esIos(), permiso: permiso(), suscrito });
    const bloqueado = soloLectura || ocupado;
    cuerpo.replaceChildren(...[
      h("p", { class: `texto-suave estado-avisos estado-${estado}` }, TEXTOS_AVISOS[estado]),
      estado === "activar"
        ? h("button", { class: "boton", type: "button", disabled: bloqueado, onclick: activar }, "Activar avisos en este equipo")
        : null,
      error ? h("p", { class: "texto-suave" }, error) : null,
      equipos && equipos.length > 0
        ? h("ul", { class: "lista-equipos" }, equipos.map((e) =>
          h("li", { class: `fila-equipo${e.este ? " este" : ""}` },
            h("span", { class: "equipo-nombre" }, textoEquipo(e)),
            h("button", { class: "boton boton-claro", type: "button", disabled: bloqueado, onclick: () => quitar(e) }, "Quitar"))))
        : equipos ? h("p", { class: "texto-suave" }, "Ningún equipo recibe avisos todavía.") : null,
      equipos && equipos.length > 0
        ? h("button", { class: "boton boton-claro", type: "button", disabled: bloqueado, onclick: probar }, "Enviar aviso de prueba")
        : null,
    ].filter(Boolean));
  }

  pintar();
  if (!soloLectura) cargar();
  else {
    error = "Sin conexión: solo lectura.";
    pintar();
  }
  return panel;
}
