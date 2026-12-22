// Lógica pura del teclado de la contraseña de Mis bonos (bonos-pin.js), 21-dic-2026.
export const DIGITOS = 4;

/** Los pasos de cada modo: abrir (ya hay contraseña), crear (la primera vez) o cambiar (desde Ajustes). */
export function pasosPin(modo) {
  if (modo === "crear") return ["nuevo", "repetir"];
  if (modo === "cambiar") return ["actual", "nuevo", "repetir"];
  return ["actual"];
}

export function tituloPaso(paso, modo) {
  if (paso === "actual") return modo === "cambiar" ? "Tu contraseña actual" : "Contraseña de Mis bonos";
  if (paso === "nuevo") return modo === "cambiar" ? "Tu contraseña nueva" : "Crea tu contraseña";
  return "Repítela";
}

export function ayudaPaso(paso, modo) {
  if (paso === "nuevo" && modo === "crear") return "4 dígitos. Te la pediré cada vez que abras Mis bonos.";
  if (paso === "actual" && modo !== "cambiar") return "4 dígitos";
  return " ";
}

/** "las 21:05" hoy o "mañana a las 21:05" (hora de este equipo). */
export function horaBloqueo(iso, ahora = new Date()) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "un rato";
  const hora = `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  const mismoDia = d.toDateString() === ahora.toDateString();
  return mismoDia ? `las ${hora}` : `mañana a las ${hora}`;
}

/** Qué decir cuando el Worker no aceptó la contraseña. `err`: { estado, cuerpo } de ErrorApi; null si es otro error. */
export function textoFallo(err, ahora = new Date()) {
  if (!err || typeof err.estado !== "number") return null;
  const c = err.cuerpo ?? {};
  if (err.estado === 429) return `Demasiados intentos. Espera hasta ${horaBloqueo(c.bloqueado_hasta, ahora)}.`;
  if (err.estado === 403 && c.campo === "actual") return "La contraseña actual no es esa.";
  if (err.estado === 403) {
    const q = Number(c.quedan);
    if (!Number.isFinite(q) || q < 1) return "Contraseña incorrecta.";
    return `Contraseña incorrecta · ${q === 1 ? "te queda 1 intento" : `te quedan ${q} intentos`}`;
  }
  if (err.estado === 409) return "Todavía no hay contraseña: créala.";
  return null;
}

/** ¿Este error es "falta la contraseña de Mis bonos"? (423 de /bonos/ultimo o del detalle de su tarjeta). */
export const pideLlave = (err) => err?.estado === 423 && err?.cuerpo?.error === "bonos_pin";
