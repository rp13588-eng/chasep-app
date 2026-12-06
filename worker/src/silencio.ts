// Horario de silencio de los avisos, en hora de CDMX (UTC−6 todo el año, sin horario de verano).
const DESFASE_CDMX_MIN = -6 * 60;

const minutos = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

/** Minuto del día en CDMX (0–1439). */
export function minutoCdmx(ahoraMs: number): number {
  const utc = Math.floor(ahoraMs / 60_000);
  return (((utc + DESFASE_CDMX_MIN) % 1440) + 1440) % 1440;
}

/** ¿Es silencio? Vale también cuando cruza la medianoche (22:00–07:00). Inicio incluido, fin no. */
export function enSilencio(silencio: { activo: boolean; inicio: string; fin: string }, ahoraMs: number): boolean {
  if (!silencio.activo) return false;
  const m = minutoCdmx(ahoraMs);
  const ini = minutos(silencio.inicio);
  const fin = minutos(silencio.fin);
  if (ini === fin) return false;
  return ini < fin ? m >= ini && m < fin : m >= ini || m < fin;
}

/** ¿Estamos en la primera hora después de que acaba el silencio? (ahí corre el resumen) */
export function primeraHoraTrasSilencio(silencio: { fin: string }, ahoraMs: number): boolean {
  const desde = (minutoCdmx(ahoraMs) - minutos(silencio.fin) + 1440) % 1440;
  return desde < 60;
}
