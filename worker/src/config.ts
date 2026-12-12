import type { Config, Tipo } from "./tipos";
import { nfc } from "./util";
import { esObjeto } from "./validar-ingest";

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

/** Un campo de la config no cumple las reglas; `campo` nombra la ruta (p. ej. `tipos.budget.nombre`). */
export class ErrorValidacion extends Error {
  constructor(readonly campo: string, mensaje: string) {
    super(mensaje);
  }
}

const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const mal = (campo: string, que: string): never => {
  throw new ErrorValidacion(campo, `${campo} inválido: ${que}`);
};

function validarTipo(v: unknown, guardado: Tipo): Tipo {
  const campo = (c: string) => `tipos.${guardado.id}.${c}`;
  if (!esObjeto(v)) return mal(`tipos.${guardado.id}`, "debe ser un objeto");
  const { nombre, destinos, pie, aviso, solo_lectura } = v;
  if (typeof nombre !== "string" || nfc(nombre).length < 1 || nfc(nombre).length > 60) mal(campo("nombre"), "de 1 a 60 caracteres");
  if (!Array.isArray(destinos) || destinos.length > 10) mal(campo("destinos"), "de 0 a 10 destinos");
  const ds = (destinos as unknown[]).map((d) => {
    if (typeof d !== "string" || nfc(d).length < 1 || nfc(d).length > 80) return mal(campo("destinos"), "cada destino de 1 a 80 caracteres");
    return nfc(d);
  });
  if (typeof pie !== "string" || nfc(pie).length > 2000) mal(campo("pie"), "hasta 2000 caracteres");
  if (typeof aviso !== "boolean") mal(campo("aviso"), "debe ser booleano");
  if (typeof solo_lectura !== "boolean") mal(campo("solo_lectura"), "debe ser booleano");
  // Cambiarlo dejaría a las tarjetas de ese tipo con otro estado por vacuidad; ninguna pantalla lo edita.
  if (solo_lectura !== guardado.solo_lectura) mal(campo("solo_lectura"), "no se puede cambiar");
  return {
    id: guardado.id,
    nombre: nfc(nombre as string),
    destinos: [...new Set(ds)],
    pie: nfc(pie as string),
    aviso: aviso as boolean,
    solo_lectura: guardado.solo_lectura,
    // El grupo de la bandeja no se edita: se conserva el guardado (Ajustes ni lo manda).
    ...(guardado.grupo !== undefined ? { grupo: guardado.grupo } : {}),
  };
}

/** Revisa el cuerpo de `PUT /config`. Conserva el orden de los tipos guardados; el `actualizado` lo pone quien guarda. */
export function validarConfig(valor: unknown, guardada: Config): Config {
  if (!esObjeto(valor)) return mal("cuerpo", "debe ser un objeto");
  const { tipos, silencio } = valor;
  if (!Array.isArray(tipos)) return mal("tipos", "debe ser una lista");
  const ids = tipos.map((t) => (esObjeto(t) && typeof t.id === "string" ? t.id : null));
  const esperados = guardada.tipos.map((t) => t.id);
  if (ids.length !== esperados.length || new Set(ids).size !== ids.length || !esperados.every((id) => ids.includes(id))) {
    mal("tipos", "debe traer exactamente los mismos ids de tipo que la config guardada");
  }
  const nuevos = guardada.tipos.map((g) => validarTipo(tipos[ids.indexOf(g.id)], g));
  if (!esObjeto(silencio)) return mal("silencio", "debe ser un objeto");
  if (typeof silencio.activo !== "boolean") mal("silencio.activo", "debe ser booleano");
  for (const c of ["inicio", "fin"] as const) {
    const h = silencio[c];
    if (typeof h !== "string" || !HORA.test(h)) mal(`silencio.${c}`, "formato HH:MM");
  }
  return {
    tipos: nuevos,
    silencio: { activo: silencio.activo as boolean, inicio: silencio.inicio as string, fin: silencio.fin as string },
    actualizado: guardada.actualizado,
  };
}
