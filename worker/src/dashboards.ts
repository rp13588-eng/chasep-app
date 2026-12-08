/**
 * Links de dashboard por tipo (PLAN.md, Fase 3, decisión de dashboards). Una tarjeta sin `link` toma el de su tipo;
 * así valen también para las tarjetas importadas. TMR lleva el botón pero no la línea en el pie: su página es un
 * centro de control, no un reporte para el grupo. La tarjeta del portal lleva el atajo de iOS "Entrar al portal"
 * (abre Jump Desktop); un link que no es http(s) abre otra app y nunca va al pie.
 */
const BASE = "https://rp13588-eng.github.io/";
const TMR = { link: `${BASE}reportes-chasep/p/mentors-room/`, enPie: false };
const BOOTCAMP = { link: `${BASE}reportes-chasep/p/iteam-bootcamp/`, enPie: true };

export const LINKS: Record<string, { link: string; enPie: boolean }> = {
  compras: { link: `${BASE}reportes-chasep/`, enPie: true },
  chasep_interno: { link: `${BASE}hycite-reportes/`, enPie: true },
  hycite: { link: `${BASE}reportes-chasep/p/crecimiento-hycite/`, enPie: true },
  icebreakers: { link: `${BASE}reportes-chasep/p/icebreakers/`, enPie: true },
  radiografia: { link: `${BASE}reportes-chasep/p/radiografia/`, enPie: true },
  bootcamp_corte: BOOTCAMP,
  bootcamp_registrados: BOOTCAMP,
  smartick: { link: `${BASE}reportes-chasep/p/smartick/`, enPie: true },
  tmr_flyer: TMR,
  tmr_recordatorio: TMR,
  tmr_resumen: TMR,
  tmr_ponentes: TMR,
};

/** Links que abren otra app del iPhone, por tipo. No son dashboards: llevan botón y nunca van al pie. */
export const ATAJOS: Record<string, string> = {
  portal: "shortcuts://run-shortcut?name=Entrar%20al%20portal",
};

export const LINEA_DASHBOARD = "🔎 Dashboard interactivo: ";

/**
 * El link de la tarjeta manda; si no trae, el de su tipo. `enPie`: si la línea va al final del pie (solo un
 * link http(s): `jump://…` o `shortcuts://…` abren otra app y no le sirven al grupo).
 */
export function linkDe(tipo: string, link: string | null): { link: string | null; enPie: boolean } {
  const delTipo = Object.hasOwn(LINKS, tipo) ? LINKS[tipo] : null;
  if (link && link.trim() !== "") return { link, enPie: /^https?:\/\//i.test(link.trim()) && (delTipo ? delTipo.enPie : true) };
  if (Object.hasOwn(ATAJOS, tipo)) return { link: ATAJOS[tipo], enPie: false };
  return delTipo ? { ...delTipo } : { link: null, enPie: false };
}

/** Quita la puntuación y la "/" del final, para comparar un link escrito en el texto con el de la tarjeta. */
function normal(url: string): string {
  return url.replace(/[)\]}>.,;:!?'"*_]+$/, "").replace(/\/+$/, "");
}

/** Quita las líneas que ya traen ese link y agrega "🔎 Dashboard interactivo: <link>" al final, tras una línea en blanco. */
export function pieConDashboard(pie: string, link: string | null): string {
  if (!link) return pie;
  const buscado = normal(link);
  const lineas = pie
    .split("\n")
    .filter((l) => !(l.match(/https?:\/\/\S+/g) ?? []).some((u) => normal(u) === buscado));
  while (lineas.length > 0 && lineas[lineas.length - 1].trim() === "") lineas.pop();
  const linea = `${LINEA_DASHBOARD}${link}`;
  return lineas.length > 0 ? `${lineas.join("\n")}\n\n${linea}` : linea;
}
