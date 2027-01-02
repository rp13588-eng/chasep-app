// Budget de líderes · cálculos puros (sin DOM). Regla de Alejandro: una venta entra primero a flujo (1 a 5 días) y luego
// se archiva; lo que sale de flujo debe aparecer en archivado, y lo que sube el flujo es venta nueva.

const r2 = (x) => Math.round(x * 100) / 100;
const num = (x) => (typeof x === "number" && Number.isFinite(x) ? x : 0);
const CONCEPTOS = ["comp", "vol"];
const CERO = { comp_flujo: 0, comp_arch: 0, vol_flujo: 0, vol_arch: 0, prem: 0 };

/**
 * Lo que pasó entre dos capturas de un distribuidor. `antes` null = primer corte del mes (todo cuenta como nuevo, sin avisos).
 * Por concepto (comp = compras, vol = volumen): archivado = lo que subió el archivado; nuevo = flujo hoy − (flujo antes − archivado).
 */
export function movimiento(antes, hoy) {
  const a = antes ?? CERO;
  const h = hoy ?? CERO;
  const res = { avisos: [], prem: r2(num(h.prem) - num(a.prem)) };
  for (const c of CONCEPTOS) {
    const fa = num(a[`${c}_flujo`]), aa = num(a[`${c}_arch`]), fh = num(h[`${c}_flujo`]), ah = num(h[`${c}_arch`]);
    const subio = r2(ah - aa);
    const archivado = Math.max(0, subio);
    const nuevo = r2(fh - (fa - archivado));
    res[c] = { nuevo, archivado };
    if (!antes) continue;
    if (subio > fa + 0.005) res.avisos.push({ tipo: "sin_flujo", concepto: c, monto: r2(subio - fa) });
    if (nuevo < -0.005) res.avisos.push({ tipo: "no_archivado", concepto: c, monto: r2(-nuevo) });
    if (subio < -0.005) res.avisos.push({ tipo: "bajo_archivado", concepto: c, monto: r2(-subio) });
  }
  return res;
}

/** Qué parte del mes ya pasó al día dado ("AAAA-MM-DD"): día ÷ días del mes. */
export function esperadoAl(dia) {
  const [a, m, d] = dia.split("-").map(Number);
  return d / new Date(Date.UTC(a, m, 0)).getUTCDate();
}

/** El último día del mes "AAAA-MM". */
const finDe = (mes) => {
  const [a, m] = mes.split("-").map(Number);
  return `${mes}-${String(new Date(Date.UTC(a, m, 0)).getUTCDate()).padStart(2, "0")}`;
};

/** Al ritmo (≥ esperado), cerca (≥ 80 % del esperado) o atrasado; null si no hay avance que medir. */
export function semaforo(avance, esperado) {
  if (avance === null || avance === undefined) return null;
  if (avance >= esperado) return "ritmo";
  return avance >= esperado * 0.8 ? "cerca" : "atrasado";
}

/** El compromiso contra el que se mide: el de cierre cuando ya existe; si no, el de inicio. */
export function compromisoVigente(c) {
  if (!c) return { vol: null, comp: null, cual: null };
  const uno = (ini, cie) => ((cie ?? 0) > 0 ? cie : ini ?? null);
  // "cual" habla de compras, que es lo que se muestra.
  const cual = (c.cie_comp ?? 0) > 0 ? "cierre" : c.ini_comp != null || c.ini_vol != null ? "inicio" : null;
  return { vol: uno(c.ini_vol, c.cie_vol), comp: uno(c.ini_comp, c.cie_comp), cual };
}

const totalDe = (v, c) => r2(num(v[`${c}_flujo`]) + num(v[`${c}_arch`]));

function juntar(filas) {
  const s = (f) => r2(filas.reduce((t, x) => t + f(x), 0));
  const comp = s((x) => x.comp);
  const vol = s((x) => x.vol);
  const conComp = filas.filter((x) => x.compromiso.comp !== null);
  const conVol = filas.filter((x) => x.compromiso.vol !== null);
  const compromiso = {
    comp: conComp.length ? r2(conComp.reduce((t, x) => t + x.compromiso.comp, 0)) : null,
    vol: conVol.length ? r2(conVol.reduce((t, x) => t + x.compromiso.vol, 0)) : null,
  };
  const emp = filas.reduce((t, x) => t + (x.emp ?? 0), 0);
  const rp = filas.reduce((t, x) => t + (x.rp ?? 0), 0);
  const n = filas.length;
  return {
    comp,
    vol,
    prem: s((x) => x.prem),
    mov: {
      comp: { nuevo: s((x) => x.mov.comp.nuevo), archivado: s((x) => x.mov.comp.archivado) },
      vol: { nuevo: s((x) => x.mov.vol.nuevo), archivado: s((x) => x.mov.vol.archivado) },
    },
    compromiso,
    // El avance solo cuenta a los que tienen compromiso: uno sin compromiso no infla el porcentaje.
    avance: {
      comp: compromiso.comp > 0 ? r2(conComp.reduce((t, x) => t + x.comp, 0)) / compromiso.comp : null,
      vol: compromiso.vol > 0 ? r2(conVol.reduce((t, x) => t + x.vol, 0)) / compromiso.vol : null,
    },
    relacion: comp > 0 ? vol / comp : null,
    personas: { dist: n, emp, rp },
    promedios: n ? { comp: comp / n, vol: vol / n, personas: (emp + rp) / n, compPersona: emp + rp > 0 ? comp / (emp + rp) : null } : null,
    avisos: filas.reduce((t, x) => t + x.mov.avisos.length, 0),
  };
}

/**
 * Todo lo que pinta la página. Sin `opciones.valores`: el último corte guardado contra el anterior.
 * Con `opciones.valores` ({ distId: valores }, lo que el líder está capturando `opciones.hoy`): esos valores (los demás
 * como en el último corte) contra el último corte de otro día anterior.
 */
export function resumen(estado, opciones = {}) {
  const cortes = [...(estado.cortes ?? [])].sort((a, b) => a.dia.localeCompare(b.dia));
  const capturando = opciones.valores !== undefined;
  const ultimo = cortes.at(-1) ?? null;
  let dia, actuales, anterior;
  if (capturando) {
    dia = opciones.hoy ?? estado.hoy;
    anterior = cortes.filter((k) => k.dia < dia).at(-1) ?? null;
    const base = cortes.filter((k) => k.dia <= dia).at(-1) ?? null;
    actuales = { ...(base?.valores ?? {}), ...opciones.valores };
  } else {
    dia = ultimo?.dia ?? null;
    anterior = cortes.at(-2) ?? null;
    actuales = ultimo?.valores ?? {};
  }
  // Sin cortes: hoy si es el mes en curso; el último día si es un mes pasado.
  const esperado = esperadoAl(dia ?? (estado.mes && estado.mes !== estado.hoy.slice(0, 7) ? finDe(estado.mes) : estado.hoy));
  const dist = estado.distribuidores.map((d) => {
    const v = actuales[d.id] ?? CERO;
    const antes = anterior ? anterior.valores[d.id] ?? null : null;
    const compromiso = compromisoVigente(estado.compromisos?.[d.id]);
    const comp = totalDe(v, "comp");
    const vol = totalDe(v, "vol");
    const avance = { comp: compromiso.comp > 0 ? comp / compromiso.comp : null, vol: compromiso.vol > 0 ? vol / compromiso.vol : null };
    return { ...d, v, antes, comp, vol, prem: num(v.prem), mov: movimiento(antes, v), compromiso, avance, semaforo: semaforo(avance.comp, esperado), semaforoVol: semaforo(avance.vol, esperado) };
  });
  const orden = [];
  const grupos = new Map();
  for (const d of dist) {
    const k = d.compania || "Sin compañía";
    if (!grupos.has(k)) { grupos.set(k, []); orden.push(k); }
    grupos.get(k).push(d);
  }
  const total = juntar(dist);
  return {
    dia,
    anterior: anterior?.dia ?? null,
    esperado,
    total: { ...total, semaforo: semaforo(total.avance.comp, esperado), semaforoVol: semaforo(total.avance.vol, esperado) },
    dist,
    companias: orden.map((nombre) => {
      const j = juntar(grupos.get(nombre));
      return { nombre, ...j, semaforo: semaforo(j.avance.comp, esperado), semaforoVol: semaforo(j.avance.vol, esperado), dist: grupos.get(nombre) };
    }),
  };
}

/** "$1,234.50" o "1234,50" → 1234.5; vacío → 0; cualquier otra cosa (letras, negativos) → NaN. */
export function leerPesos(texto) {
  let t = String(texto ?? "").replace(/[\s$]/g, "");
  // Coma con uno o dos decimales al final (teclado de otra región): es el punto decimal.
  if (/^\d+,\d{1,2}$/.test(t)) t = t.replace(",", ".");
  t = t.replace(/,/g, "");
  if (t === "") return 0;
  return /^\d+(\.\d{1,2})?$/.test(t) ? Number(t) : NaN;
}

const FORMATO = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
/** "$21,715"; con `signo`, "+$2,300" o "−$500". */
export function pesos(n, signo = false) {
  const v = Math.round(num(n));
  const base = `$${FORMATO.format(Math.abs(v))}`;
  if (v < 0) return `−${base}`;
  return signo && v > 0 ? `+${base}` : base;
}

/** "52%". */
export const porciento = (x) => (x === null || x === undefined ? "—" : `${Math.round(x * 100)}%`);
