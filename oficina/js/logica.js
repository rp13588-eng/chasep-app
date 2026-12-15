// CHASEP Oficina · lógica pura (sin DOM ni red), probada con node --test (tests/oficina/).

const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const fecha = (f) => new Date(`${f}T12:00:00Z`);

/** Centavos a "$118,460" (sin decimales; el signo menos tipográfico). Sin monto, "—". */
export function formatoPesos(centavos) {
  if (centavos === null || centavos === undefined || !Number.isFinite(centavos)) return "—";
  const pesos = Math.round(Math.abs(centavos) / 100).toLocaleString("en-US");
  return `${centavos < 0 && Math.round(Math.abs(centavos) / 100) > 0 ? "−" : ""}$${pesos}`;
}

/** Lo que ella escribe ("3,400", "$1,250.50") a centavos; algo que no es un monto, null. */
export function aCentavos(texto) {
  const t = String(texto ?? "").trim().replace(/^\$/, "").trim();
  if (!/^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/.test(t)) return null;
  const [entero, dec = ""] = t.replace(/,/g, "").split(".");
  return Number(entero) * 100 + Number(dec.padEnd(2, "0"));
}

const dias = (a, b) => Math.round((fecha(a) - fecha(b)) / 86_400_000);

export function cuentaRegresiva(limite, hoy) {
  const d = dias(limite, hoy);
  if (d > 1) return `faltan ${d} días`;
  if (d === 1) return "falta 1 día";
  if (d === 0) return "vence hoy";
  if (d === -1) return "venció ayer";
  return `venció hace ${-d} días`;
}

export function textoFaltan(faltan) {
  return faltan.map((f) => {
    if (f.startsWith("nota:")) return `Agrega una nota a ${f.slice(5)}`;
    if (f.startsWith("confirmar:")) return `Confirma ${f.slice(10)} (viene de la vez anterior)`;
    return `Falta ${f}`;
  });
}

export function estadoPinLocal(intentos) {
  if (intentos <= 0) return { bloqueado: true, texto: "Equipo bloqueado. Pídele a Alejandro que lo desbloquee." };
  return { bloqueado: false, texto: intentos === 1 ? "Te queda 1 intento" : `Te quedan ${intentos} intentos` };
}

export const fechaLarga = (f) => `${DIAS[fecha(f).getUTCDay()]} ${+f.slice(8, 10)} de ${MESES[+f.slice(5, 7) - 1]}`;
export const fechaCorta = (f) => `${DIAS[fecha(f).getUTCDay()]} ${+f.slice(8, 10)}`;
export const nombreQuincena = (id) => `${id.endsWith("-1") ? "1ª" : "2ª"} quincena de ${MESES[+id.slice(5, 7) - 1]}`;
export const nombreMes = (mes) => `${MESES[+mes.slice(5, 7) - 1]} ${mes.slice(0, 4)}`;

const ESPECIALES = ["imss", "impuestos", "honorarios"];

/** La lista "Lo que falta" del inicio: un renglón por bloque con su estado (ok, medio o alerta). */
export function listaPendientes(v) {
  const fijos = v.gastos.filter((g) => g.bloque === "fijo");
  const variables = v.gastos.filter((g) => g.bloque === "variable");
  const especiales = v.gastos.filter((g) => ESPECIALES.includes(g.bloque));
  const faltanVar = variables.filter((g) => v.faltan.includes(g.nombre) || v.faltan.includes(`nota:${g.nombre}`));
  const conMonto = variables.filter((g) => g.monto !== null).length;
  const porConfirmar = especiales.filter((g) => v.faltan.includes(`confirmar:${g.nombre}`));
  const items = [
    { nombre: "Nómina", estado: "ok", detalle: `Ya viene llena: ${v.nomina.length} ${v.nomina.length === 1 ? "persona" : "personas"}. Agrega bonos o faltas si hay.` },
  ];
  if (fijos.length) items.push({ nombre: "Gastos fijos", estado: "ok", detalle: "Se pusieron solos" });
  if (variables.length) {
    items.push({
      nombre: "Gastos variables",
      estado: faltanVar.length || conMonto === 0 ? "medio" : "ok",
      detalle: faltanVar.length ? `${conMonto} de ${variables.length} · falta ${faltanVar.map((g) => g.nombre).join(", ")}` : conMonto === 0 ? "Aún no capturas ninguno" : `${conMonto} de ${variables.length} capturados`,
    });
  }
  if (especiales.length) {
    items.push({
      nombre: "IMSS, impuestos y honorarios",
      estado: porConfirmar.length ? "alerta" : especiales.every((g) => g.monto !== null) ? "ok" : "medio",
      detalle: porConfirmar.length ? `Confirma ${porConfirmar.map((g) => g.nombre).join(", ")}` : "Capturados",
    });
  }
  return items;
}
