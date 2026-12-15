// Líderes (14-dic-2026): lógica pura de la pantalla #/lideres (GET /lideres). Sin DOM, para probarla con node --test.
import { dinero, pctTexto } from "./ventas-logica.js";

export const ESTADOS = {
  ritmo: { texto: "En ritmo", clase: "si" },
  cerca: { texto: "Cerca", clase: "medio" },
  atrasado: { texto: "Atrasado", clase: "no" },
};

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** "202612" → "diciembre". */
export const nombreMes = (clave) => MESES[Number(String(clave).slice(4, 6)) - 1] ?? "";

/** Los primeros nombres de "Ana Pérez · Luis Gómez" → "Ana y Luis"; vacío si no hay líderes. */
export function saludoDe(lideres) {
  const nombres = String(lideres ?? "").split(/\s*[·,/&]\s*|\s+y\s+/).map((s) => s.trim().split(/\s+/)[0]).filter(Boolean);
  if (!nombres.length) return "";
  return nombres.length === 1 ? nombres[0] : `${nombres.slice(0, -1).join(", ")} y ${nombres.at(-1)}`;
}

/** "$14,667 de $41,500 · 35%" */
export const textoBudget = (f) => `${dinero(f.compras)} de ${dinero(f.meta)}${f.pct === null ? "" : ` · ${Math.round(f.pct)}%`}`;

/** "Portal 2026 $355,391 −10.0% vs 2025"; null sin portal. */
export function textoPortal(f) {
  if (!f.portal) return null;
  const anio = Number(String(f.portal.mes).slice(0, 4));
  const pct = f.portal.anio.pct === null ? "" : ` ${pctTexto(f.portal.anio.pct)} vs ${anio - 1}`;
  return `Portal ${anio} ${dinero(f.portal.anio.actual)}${pct}`;
}

/** El mensaje que se prepara para un líder (Alejandro lo edita antes de compartir). */
export function textoMensaje(f, { corte } = {}) {
  const saludo = saludoDe(f.lideres);
  const lineas = [`Hola${saludo ? ` ${saludo}` : ""} 👋`, ""];
  lineas.push(`📊 ${f.nombre}${corte ? ` · corte ${corte}` : ""}`);
  lineas.push(`Budget: ${textoBudget(f)}${f.archivado !== null ? ` · archivado ${dinero(f.archivado)}` : ""}`);
  if (f.falta > 0) lineas.push(`Faltan ${dinero(f.falta)} para la meta.`);
  if (f.portal) {
    const p = f.portal;
    lineas.push(`Portal ${nombreMes(p.mes)}: ${dinero(p.mes_cifra.actual)}${p.mes_cifra.pct === null ? "" : ` (${pctTexto(p.mes_cifra.pct)} vs año pasado)`}`);
    lineas.push(`${textoPortal(f)}`);
  }
  lineas.push("", f.estado === "ritmo" ? "¡Van en ritmo, a mantenerlo! 💪" : "¿Cómo te ayudo a cerrar esta semana? 💪");
  return lineas.join("\n");
}

/** Cuántos van en ritmo, cerca y atrasados. */
export function cuentas(filas) {
  const c = { ritmo: 0, cerca: 0, atrasado: 0 };
  for (const f of filas ?? []) if (c[f.estado] !== undefined) c[f.estado]++;
  return c;
}
