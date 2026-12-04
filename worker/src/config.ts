import type { Config, Tipo } from "./tipos";

type Fila = { clave: string; valor: string; actualizado: string };

/** Lee los tipos y el silencio guardados en D1 (una sola consulta). */
export async function leerConfig(db: D1Database): Promise<Config> {
  const { results } = await db
    .prepare("SELECT clave, valor, actualizado FROM config WHERE clave IN ('tipos', 'silencio')")
    .all<Fila>();
  const fila = (clave: string): Fila => {
    const f = results.find((r) => r.clave === clave);
    if (!f) throw new Error(`falta la config '${clave}'`);
    return f;
  };
  const tipos = fila("tipos");
  const silencio = fila("silencio");
  return {
    tipos: JSON.parse(tipos.valor) as Tipo[],
    silencio: JSON.parse(silencio.valor) as Config["silencio"],
    actualizado: Date.parse(tipos.actualizado) >= Date.parse(silencio.actualizado) ? tipos.actualizado : silencio.actualizado,
  };
}
