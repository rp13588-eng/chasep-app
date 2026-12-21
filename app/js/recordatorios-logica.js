// Recordatorios de iCloud (14-dic-2026; maqueta docs/diseno/recordatorios.html): lógica sin DOM, probada en
// tests/app/recordatorios-logica.test.mjs. Los días son "AAAA-MM-DD" de CDMX (diaHoy de pendientes-logica.js).
const DIAS = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];

/** "Mié 16" de un día "AAAA-MM-DD". */
const nombreDia = (dia) => {
  const d = new Date(`${dia}T12:00:00Z`);
  return `${DIAS[d.getUTCDay()]} ${d.getUTCDate()}`;
};

/** Por secciones: Vencidos, "Hoy · mar 15" y un grupo por cada día que viene. Sin vacíos. */
export function gruposRecordatorios(lista, hoy) {
  const grupos = [];
  const vencidos = (lista ?? []).filter((p) => p.vence === "vencido");
  if (vencidos.length) grupos.push({ titulo: "Vencidos", items: vencidos });
  const deHoy = (lista ?? []).filter((p) => p.vence === "hoy");
  if (deHoy.length) grupos.push({ titulo: `Hoy · ${nombreDia(hoy).toLowerCase()}`, items: deHoy });
  const porDia = new Map();
  for (const p of (lista ?? []).filter((x) => x.vence === "pronto")) {
    if (!porDia.has(p.fecha_limite)) porDia.set(p.fecha_limite, []);
    porDia.get(p.fecha_limite).push(p);
  }
  for (const dia of [...porDia.keys()].sort()) grupos.push({ titulo: nombreDia(dia), items: porDia.get(dia) });
  return grupos;
}

/** Igual que VIEJA_MS del Worker (recordatorios-icloud.ts): sin lectura en 2 h, la foto ya no es de fiar. */
const VIEJA_MS = 2 * 3_600_000;

/** "jue 17, 16:22" en CDMX (UTC−6 todo el año). */
function cuandoLeyo(ms) {
  const d = new Date(ms - 6 * 3_600_000);
  return `${DIAS[d.getUTCDay()].toLowerCase()} ${d.getUTCDate()}, ${d.toISOString().slice(11, 16)}`;
}

/** La nota de Pendientes si los recordatorios están viejos; null si están al día o nunca se han leído. */
export function notaLecturaVieja(leido, ahora = new Date()) {
  const ms = Date.parse(leido ?? "");
  if (Number.isNaN(ms) || ahora.getTime() - ms < VIEJA_MS) return null;
  return `Tus Recordatorios son del ${cuandoLeyo(ms)}: la Mac mini no los ha leído desde entonces.`;
}

/** De cuándo fue la última lectura de la Mac mini. Más de 30 min: puede estar apagada o sin permiso. */
export function textoLeido(leido, ahora = new Date()) {
  const ms = Date.parse(leido ?? "");
  if (Number.isNaN(ms)) return { texto: "La Mac mini todavía no ha leído tus Recordatorios. La primera vez te pide permiso en la Mac mini.", alerta: true };
  const min = Math.max(0, Math.round((ahora.getTime() - ms) / 60_000));
  const hace = min < 1 ? "hace un momento" : min < 60 ? `hace ${min} min` : min < 1440 ? `hace ${Math.round(min / 60)} h` : `el ${cuandoLeyo(ms)}`;
  if (min > 30) return { texto: `Última lectura ${hace}: revisa que la Mac mini esté prendida.`, alerta: true };
  return { texto: `Actualizado ${hace} desde la Mac mini`, alerta: false };
}

/** La nota del acceso rápido del Inicio, de cuentasFila. */
export function notaRecordatorios(c) {
  if (!c) return { nota: "Tus recordatorios", aviso: false };
  if (!c.recLeido) return { nota: "Sin leer aún", aviso: false };
  const partes = [];
  if (c.recVencidos) partes.push(`${c.recVencidos} ${c.recVencidos === 1 ? "vencido" : "vencidos"}`);
  if (c.recHoy) partes.push(`${c.recHoy} hoy`);
  if (partes.length) return { nota: partes.join(" · "), aviso: true };
  if (c.recPorVenir) return { nota: `${c.recPorVenir} por venir`, aviso: false };
  return { nota: "Nada para hoy", aviso: false };
}

