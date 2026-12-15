// Push en el equipo de ella: aviso 5 días antes del pago, el día límite y cuando Alejandro pide un ajuste.
import { pedir } from "./api.js";
import { aviso } from "./ui.js";

export const puedeActivarAvisos = () => "PushManager" in globalThis && "Notification" in globalThis && Notification.permission === "default";

const llave = (b64) => {
  const s = atob(b64.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};

export async function activarAvisos(ev) {
  if (ev?.target) ev.target.disabled = true;
  try {
    if ((await Notification.requestPermission()) !== "granted") return aviso("Sin permiso para avisos: actívalo en Ajustes del iPhone");
    const reg = await navigator.serviceWorker.ready;
    const { publica } = await pedir("/oficina/vapid", { sinSesion: true });
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: llave(publica) });
    await pedir("/oficina/suscribir", { metodo: "POST", cuerpo: sub.toJSON() });
    aviso("Avisos activados");
    ev?.target?.remove();
  } catch {
    aviso("No se pudieron activar los avisos. En iPhone, primero agrega la app a la pantalla de inicio.");
    if (ev?.target) ev.target.disabled = false;
  }
}
