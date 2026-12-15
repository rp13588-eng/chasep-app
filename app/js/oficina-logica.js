// CHASEP Oficina en la app de Alejandro (Tarea 10): la tarjeta del Inicio y los grupos de la revisión.
// Lógica pura sobre GET /oficina/admin/resumen; montos en centavos.

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const MENOS = "−";

/** 8588300 → "$85,883"; con centavos, "$123.50"; negativo con signo menos. */
export function pesos(centavos) {
  const n = Math.abs(centavos) / 100;
  const txt = n.toLocaleString("es-MX", { minimumFractionDigits: centavos % 100 ? 2 : 0, maximumFractionDigits: 2 });
  return `${centavos < 0 ? MENOS : ""}$${txt}`;
}

const conSigno = (centavos) => (centavos > 0 ? `+${pesos(centavos)}` : pesos(centavos));

/** "2026-12-1" → "1ª quincena de diciembre". */
export function nombreQuincena(id) {
  const [, mes, n] = String(id).split("-");
  return `${n}ª quincena de ${MESES[Number(mes) - 1] ?? ""}`.trim();
}

const GRUPOS = [
  { clave: "sueldos", titulo: "Sueldos" },
  { clave: "fijos", titulo: "Renta y mantenimiento", bloque: "fijo" },
  { clave: "variables", titulo: "Variables", bloque: "variable" },
  { clave: "caja", titulo: "Caja chica" },
  { clave: "imss", titulo: "IMSS", bloque: "imss" },
  { clave: "impuestos", titulo: "Impuestos", bloque: "impuestos" },
  { clave: "honorarios", titulo: "Honorarios", bloque: "honorarios" },
];
const TITULO = Object.fromEntries(GRUPOS.map((g) => [g.clave, g.titulo]));

/** Las líneas que Alejandro puede señalar al pedir un ajuste. */
export const LINEAS_AJUSTE = ["General", ...GRUPOS.map((g) => g.titulo)];

const textoVariacion = (pct) => `${pct > 0 ? "+" : MENOS}${Math.abs(pct)} % sobre su promedio`;

/** La revisión de una sucursal: la 1 (o sin sucursal) es #/oficina; las demás, #/oficina/<id>. */
export const rutaOficina = (id) => (Number.isInteger(id) && id !== 1 ? `#/oficina/${id}` : "#/oficina");

/** La tarjeta del Inicio: null si no hay quincena enviada ni cargos por quitar. */
export function tarjetaOficina(r) {
  if (!r?.oficina) return null;
  const q = r.quincena;
  const enviada = q?.estado === "enviada";
  const quitar = r.quitar_pendientes ?? 0;
  if (!enviada && !quitar) return null;
  const textoQuitar = quitar === 1 ? "1 cargo por quitar" : `${quitar} cargos por quitar`;
  const href = rutaOficina(r.oficina.id);
  if (!enviada) return { titulo: textoQuitar, total: null, cambios: [], ensayo: Boolean(r.oficina.ensayo), quitar, href };
  const c = r.cambios ?? { totales: [], altas: [], bajas: [], variaciones: [] };
  const difs = c.totales
    .filter((t) => t.clave !== "total" && t.dif !== 0)
    .sort((a, b) => Math.abs(b.dif) - Math.abs(a.dif))
    .map((t) => `${TITULO[t.clave] ?? t.clave} ${conSigno(t.dif)} vs la anterior`);
  const cambios = [
    ...c.altas.map((p) => `Alta: ${p.nombre}`),
    ...c.bajas.map((p) => `Baja: ${p.nombre}`),
    ...c.variaciones.map((v) => `${v.nombre} ${textoVariacion(v.pct)}`),
    ...(c.anterior ? difs : []),
  ].slice(0, 3);
  return {
    titulo: `${nombreQuincena(q.id)} por revisar`,
    total: pesos(q.totales.total),
    cambios,
    ensayo: Boolean(r.oficina.ensayo),
    quitar,
    href,
  };
}

const TIPO_AJUSTE = { bono: "Bono", falta: "Falta", descuento: "Descuento", apoyo: "Apoyo extra", prestamo: "Préstamo" };

function notaNomina(ajustes) {
  if (!ajustes.length) return null;
  return ajustes
    .map((a) => {
      const dias = a.dias ? ` ${a.dias} ${a.dias === 1 ? "día" : "días"}` : "";
      return `${TIPO_AJUSTE[a.tipo] ?? a.tipo}${dias} ${pesos(a.monto)}${a.nota ? ` · ${a.nota}` : ""}`;
    })
    .join("; ");
}

function notaGasto(g) {
  const partes = [];
  if (g.monto !== null && g.variacion?.pideNota && g.variacion.pct !== null) partes.push(textoVariacion(g.variacion.pct));
  if (g.nota) partes.push(g.nota);
  return partes.length ? partes.join(" · ") : null;
}

const fechaCorta = (f) => `${Number(f.slice(8, 10))} ${MESES[Number(f.slice(5, 7)) - 1]?.slice(0, 3) ?? ""}`;

/** Los grupos de la revisión, en el orden de la hoja de siempre; Entradas (las rentas del mes) al final si hay cobros. */
export function gruposRevision(q, cobros) {
  const grupos = GRUPOS.map((g) => {
    let filas;
    if (q.historico && g.clave === "sueldos") filas = q.totales.sueldos ? [{ nombre: "Del histórico", monto: pesos(q.totales.sueldos), nota: "Sin detalle por persona" }] : [];
    else if (q.historico && g.clave === "caja") filas = q.totales.caja ? [{ nombre: "Del histórico", monto: pesos(q.totales.caja), nota: "Sin movimientos" }] : [];
    else if (g.clave === "sueldos") filas = q.nomina.map((p) => ({ nombre: p.nombre, monto: pesos(p.total), nota: notaNomina(p.ajustes) }));
    else if (g.clave === "caja") {
      filas = [...q.caja.movs]
        .sort((a, b) => a.fecha.localeCompare(b.fecha) || a.id - b.id)
        .map((m) => ({ nombre: m.concepto, monto: pesos(m.monto), nota: `${m.tipo === "gasto" ? "Gasto" : "Depósito"} · ${fechaCorta(m.fecha)}` }));
    } else {
      filas = q.gastos.filter((x) => x.bloque === g.bloque).map((x) => ({ nombre: x.nombre, monto: x.monto === null ? "Sin monto" : pesos(x.monto), nota: notaGasto(x) }));
    }
    return { clave: g.clave, titulo: g.titulo, total: pesos(q.totales[g.clave]), filas };
  });
  if (cobros) {
    grupos.push({
      clave: "entradas",
      titulo: "Entradas",
      total: pesos(cobros.cobrado),
      entrada: true,
      filas: [
        { nombre: "Cobrado de rentas", monto: pesos(cobros.cobrado), nota: null },
        { nombre: "Por cobrar", monto: pesos(cobros.por_cobrar), nota: null },
        { nombre: "Vencidos", monto: String(cobros.vencidos), nota: null },
      ],
    });
  }
  return grupos;
}

/** La app de la administradora (Pages chasep-oficina). */
export const URL_OFICINA = "https://chasep-oficina.pages.dev/";
const COMO_ABRIR = "Ábrela en Safari y agrégala a tu pantalla de inicio (Compartir › Agregar a inicio).";

/** Texto para mandarle el link de su app (Alejandro lo reenvía desde la hoja de compartir). */
export function mensajeLink(nombre) {
  const quien = String(nombre ?? "").trim();
  return `${quien ? `${quien}, esta` : "Esta"} es la app de la oficina: ${URL_OFICINA}\n${COMO_ABRIR}`;
}

/** Texto con el código de alta y su hora de vencimiento (CDMX, 24 h). */
export function mensajeCodigo(codigo, venceMs) {
  const hora = new Date(venceMs).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "America/Mexico_City" });
  return `Tu código para dar de alta CHASEP Oficina: ${codigo}\nVence a las ${hora}. Ábrela aquí: ${URL_OFICINA}`;
}
