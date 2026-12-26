// Vigía de WhatsApp (25-dic-2026): la tarjeta "¿Agendo esto?". Con duda, el vigía no crea nada y pregunta aquí;
// en su siguiente vuelta (cada 15 min) lee la respuesta y, con Sí, lo agenda o lo recuerda.

/** Qué muestra la sección según `card.vigia` ({ respuesta: "si"|"no"|null, aplicado }); null si no es del vigía. */
export function estadoVigia(v) {
  if (!v || typeof v !== "object") return null;
  if (v.aplicado) {
    return { titulo: "Listo", texto: v.respuesta === "si" ? "Contestaste Sí: el vigía ya lo hizo." : "Contestaste No: el vigía no hizo nada.", botones: "ninguno" };
  }
  if (v.respuesta === "si") return { titulo: "Contestaste Sí", texto: "El vigía lo hace en los próximos 15 minutos.", botones: "deshacer" };
  if (v.respuesta === "no") return { titulo: "Contestaste No", texto: "El vigía no hará nada y lo toma en cuenta para la próxima.", botones: "deshacer" };
  return { titulo: "¿Lo hago?", texto: "El vigía no estaba seguro. Con Sí lo agenda o lo recuerda; con No lo deja y aprende.", botones: "si-no" };
}
