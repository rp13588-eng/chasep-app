// Hoja del Budget estilo Wallet (26-dic-2026): lo que dice, sin DOM. Datos de `GET /budget/corte?fecha=`.
import { dinero } from "./ventas-logica.js";

const numero = (n) => (typeof n === "number" && Number.isFinite(n) ? n : null);

/** "Imagen 1 de 7 · toca para la siguiente"; con una sola, "". */
export function textoPila(i, total) {
  if (total < 2) return "";
  return `${i + 1} de ${total} · toca`;
}

/** La siguiente imagen de la pila: después de la última vuelve a la primera. */
export const siguiente = (i, total) => (total ? (i + 1) % total : 0);

/** El día del corte de una tarjeta ("2026-12-23T17:05:00-06:00" → "2026-12-23"); sin fecha válida, null. */
export function fechaDeTarjeta(card) {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(card?.fecha ?? ""));
  return m ? m[1] : null;
}

/** "Al ritmo", "Cerca del ritmo" o "Atrasado", con la misma regla que Líderes (≥ 100 %, ≥ 80 %). */
export function estadoRitmo(ritmo) {
  const r = numero(ritmo);
  if (r === null) return null;
  if (r >= 100) return { clase: "ritmo", texto: "Al ritmo" };
  if (r >= 80) return { clase: "cerca", texto: "Cerca del ritmo" };
  return { clase: "atrasado", texto: "Atrasado" };
}

const signo = (n) => (n > 0 ? `+${dinero(n)}` : dinero(n));

/**
 * El resumen de la hoja: CHASEP (compras, meta, %), el ritmo contra lo esperado al día del corte, las alertas que
 * tengan nombres (Cumplieron, Cayeron vs corte anterior, Siguen en cero) y los cambios contra el corte anterior
 * (los 3 que más subieron y, si bajó alguno, los 3 que más bajaron). Null sin datos.
 */
export function resumenCorte(d) {
  if (!d?.corte) return null;
  const c = d.chasep;
  const alertas = [
    { clase: "bien", titulo: "Cumplieron", nombres: d.cumplieron ?? [] },
    { clase: "mal", titulo: "Cayeron vs corte anterior", nombres: d.cayeron ?? [] },
    { clase: "mal", titulo: "Siguen en cero", nombres: d.en_cero ?? [] },
  ].filter((a) => a.nombres.length);
  const cambios = d.cambios ?? [];
  const suben = cambios.filter((x) => x.delta > 0).slice(0, 3);
  const bajan = cambios.filter((x) => x.delta < 0).slice(-3).reverse();
  return {
    corte: d.corte,
    compras: c ? dinero(c.compras) : "—",
    meta: c ? dinero(c.meta) : "—",
    pct: c && numero(c.pct) !== null ? `${c.pct.toFixed(1)}%` : "—",
    esperado: numero(d.esperado) === null ? null : `${Math.round(d.esperado)}%`,
    ritmo: c && numero(c.ritmo) !== null ? `${c.ritmo}%` : null,
    estado: estadoRitmo(c?.ritmo),
    alertas,
    anterior: d.anterior?.corte ?? null,
    cambios: [...suben, ...bajan].map((x) => ({ sub: x.sub, texto: signo(x.delta), clase: x.delta > 0 ? "sube" : "baja" })),
  };
}
