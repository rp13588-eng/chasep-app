import { plegar } from "./util";

/** Campos de la tarjeta que entran en la búsqueda. */
export type CamposBusqueda = { titulo: string; pie: string; texto_extra: string | null; kpi: string | null };

/** Título, tipo, destinos, pie, texto aparte, KPI y nombres de archivo, plegados para buscar con LIKE. */
export function textoBusqueda(card: CamposBusqueda, destinos: string[], nombres: string[], nombreTipo: string): string {
  const partes = [card.titulo, nombreTipo, ...destinos, card.pie, card.texto_extra, card.kpi, ...nombres];
  return plegar(partes.filter((p): p is string => !!p).join("\n"));
}
