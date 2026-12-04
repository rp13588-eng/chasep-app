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
