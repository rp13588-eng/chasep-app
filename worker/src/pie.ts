/**
 * Llena la plantilla del pie: cambia cada `<clave>` por su valor y quita cada línea que se
 * queda con una `<clave>` sin valor (ausente, vacío o de solo espacios). Lo que traen los valores no cuenta como clave.
 */
export function renderizarPie(plantilla: string, vars: Record<string, string>): string {
  const lineas: string[] = [];
  for (const linea of plantilla.split("\n")) {
    let falta = false;
    const llena = linea.replace(/<([a-z_]+)>/g, (_, clave: string) => {
      if (Object.hasOwn(vars, clave) && vars[clave].trim() !== "") return vars[clave];
      falta = true;
      return "";
    });
    if (!falta) lineas.push(llena);
  }
  return lineas.join("\n");
}

// Marcas de WhatsApp (*negrita*, _cursiva_, ~tachado~): solo cuentan pegadas al texto y no dentro de una palabra,
// para no tocar `chasep_interno` ni `5*3*2`.
const MARCA_WHATSAPP = /(?<![\p{L}\p{N}])([*_~])(?=\S)([^\n]*?\S)\1(?![\p{L}\p{N}])/gu;
const SOLO_LINK = /^[^\p{L}\p{N}]*https?:\/\/\S+$/u; // "👉 https://…": en un resumen no dice nada
const LINEAS_RESUMEN = 3;
const MAX_RESUMEN = 240;

/**
 * Lo que se lee de un aviso sin `kpi`, para la bandeja y el push: las primeras líneas de su pie, sin las marcas de
 * WhatsApp y sin las líneas que son solo un link. null si no queda nada que mostrar.
 */
export function resumenAviso(pie: string | null): string | null {
  const lineas = (pie ?? "")
    .split("\n")
    .map((l) => l.replace(MARCA_WHATSAPP, "$2").trim())
    .filter((l) => l !== "" && !SOLO_LINK.test(l))
    .slice(0, LINEAS_RESUMEN);
  if (lineas.length === 0) return null;
  const texto = lineas.join("\n");
  return texto.length > MAX_RESUMEN ? `${texto.slice(0, MAX_RESUMEN - 1)}…` : texto;
}
