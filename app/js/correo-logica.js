// Lógica pura del Correo (12-dic-2026): secciones, la ruta de la API y la lista de Trabajo como texto. Sin DOM.

export const SECCIONES_CORREO = [
  { id: "trabajo", etiqueta: "Trabajo" },
  { id: "pendientes", etiqueta: "Pendientes" },
  { id: "publicidad", etiqueta: "Publicidad" },
  { id: "avisos", etiqueta: "Avisos" },
];
const IDS = new Set(SECCIONES_CORREO.map((s) => s.id));

/** "#/correo/avisos" → "avisos"; lo desconocido o vacío → "trabajo". */
export function seccionDeRuta(id) {
  return IDS.has(id) ? id : "trabajo";
}

/** La página de `GET /correo/mensajes` que toca. */
export function rutaMensajes({ seccion, dias = 7, noLeidos = false, pagina = null }) {
  const p = new URLSearchParams({ seccion, dias: String(dias) });
  if (noLeidos) p.set("no_leidos", "1");
  if (pagina) p.set("pagina", pagina);
  return `/correo/mensajes?${p}`;
}

/** Lo que dice una sección sin correos. */
export function textoVacioCorreo(seccion, { dias = 7, noLeidos = false, sinLista = false } = {}) {
  if (seccion === "trabajo" && sinLista) return "Falta la lista de Trabajo: agrégala en Ajustes › Correo.";
  if (seccion === "pendientes") return noLeidos ? "No hay pendientes sin leer." : "No hay pendientes. Marca un correo con estrella en Gmail para verlo aquí.";
  const que = { trabajo: "correos de Trabajo", publicidad: "publicidad", avisos: "avisos" }[seccion] ?? "correos";
  return `No hay ${que}${noLeidos ? " sin leer" : ""} de los últimos ${dias} días.`;
}

/** Una línea por dominio. */
export function textoDominios(lista) {
  return (lista?.dominios ?? []).join("\n");
}

/** Una línea por remitente: "Nombre <correo>", o solo el correo si el nombre es el mismo correo. */
export function textoRemitentes(lista) {
  return (lista?.remitentes ?? []).map((r) => (r.nombre && r.nombre !== r.correo ? `${r.nombre} <${r.correo}>` : r.correo)).join("\n");
}

/** El texto de los dos cuadros de Ajustes → el cuerpo de `PUT /correo/trabajo`. El Worker valida cada uno. */
export function listaTrabajoDeTexto(dominios, remitentes) {
  // Los dominios también se pueden separar con comas; un remitente no ("Pérez, Juan <…>").
  const lineas = (t, sep) => String(t ?? "").split(sep).map((x) => x.trim()).filter(Boolean);
  return {
    dominios: lineas(dominios, /\r?\n|,/).map((d) => d.replace(/^@/, "").toLowerCase()),
    remitentes: lineas(remitentes, /\r?\n/).map((l) => {
      const m = /^(.*?)\s*<([^>]+)>\s*$/.exec(l);
      if (m) return { nombre: m[1].replace(/^"|"$/g, "").trim(), correo: m[2].trim().toLowerCase() };
      return { nombre: "", correo: l.toLowerCase() };
    }),
  };
}
