import { test } from "node:test";
import assert from "node:assert/strict";
import { vistaBudget, vistaIcebreakers, vistaHycite, vistaEncabezado, claseAvance, dineroCorto, filaTerritorio } from "../../app/js/encabezado-logica.js";
import { sesionDeFlyer, seccionTmr, partirKpiBootcamp, seccionBootcamp } from "../../app/js/secciones-logica.js";
import { bloquesVentas } from "../../app/js/ventas-logica.js";

const c = (actual, anterior, pct) => ({ actual, anterior, pct });

test("claseAvance: contra el avance de CHASEP Directo (verde al nivel, ámbar desde 60 %, rojo abajo)", () => {
  assert.equal(claseAvance(12, 12), "sube");
  assert.equal(claseAvance(7.2, 12), "medio");
  assert.equal(claseAvance(7.1, 12), "baja");
  assert.equal(claseAvance(null, 12), "");
  assert.equal(claseAvance(5, null), "");
});

test("dineroCorto: millones con un decimal; abajo de un millón, completo", () => {
  assert.equal(dineroCorto(48_240_000), "$48.2 M");
  assert.equal(dineroCorto(950_000), "$950,000");
  assert.equal(dineroCorto(null), "—");
});

test("vistaBudget: total y filas con detalle; sin archivado dice cuánto lleva en compras", () => {
  const v = vistaBudget({
    corte: "D13", fecha: "2026-12-13",
    total: { sub: "CHASEP DIRECTO", meta: 350000, archivado: 41200, compras: 90000, pct: 11.8 },
    subs: [
      { sub: "HEALTHY", meta: 30000, archivado: 9300, compras: 10000, pct: 31 },
      { sub: "MEJAB", meta: 60000, archivado: null, compras: 12400, pct: null },
    ],
  });
  assert.equal(v.subtitulo, "Corte D13 · 13 dic");
  assert.deepEqual(v.total, { nombre: "CHASEP Directo", texto: "$41,200 de $350,000", pct: "11.8%", ancho: 11.8 });
  assert.deepEqual(v.filas[0], { nombre: "HEALTHY", pct: "31.0%", clase: "sube", ancho: 31, detalle: "$9,300 de $30,000" });
  assert.deepEqual(v.filas[1], { nombre: "MEJAB", pct: "—", clase: "", ancho: null, detalle: "Sin archivado · compras $12,400 de $60,000" });
  assert.equal(vistaBudget(null), null);
});

test("vistaIcebreakers: etiquetas con el día del corte y el año anterior", () => {
  const v = vistaIcebreakers({
    corte: "2026-12-06", mes: "2026-12", cerrado: false,
    total: { mes: c(16, 60, -73.3), anio: c(980, 905, 8.3) },
    subs: [{ sub: "FORZA", mes: c(5, 12, -58.3), anio: c(212, 191, 11) }],
  });
  assert.equal(v.subtitulo, "Corte al 6 dic · mes a la fecha");
  assert.deepEqual(v.totales.map((t) => [t.nombre, t.texto, t.pct, t.antes]), [
    ["Mes (1–6 dic)", "16", "−73.3%", "2025: 60"],
    ["Año (ene–6 dic)", "980", "+8.3%", "2025: 905"],
  ]);
  assert.deepEqual(v.filas[0].mes, { texto: "5", pct: "−58.3%", clase: "baja" });
  const cerrado = vistaIcebreakers({ corte: "2026-11-30", mes: "2026-11", cerrado: true, total: { mes: c(1, 1, 0), anio: c(1, 1, 0) }, subs: [] });
  assert.equal(cerrado.totales[0].nombre, "Mes (nov)");
});

test("vistaHycite y filaTerritorio: CHASEP y MEJAB por su nombre corto y resaltados; corporativo sin lugar", () => {
  const v = vistaHycite({
    fecha: "2026-12-01", mes: 10, anio_num: 2026,
    total: { mes: c(48_200_000, 45_400_000, 6.2), anio: c(512_700_000, 495_800_000, 3.4) },
    territorios: [
      { id: "1", nombre: "Territorio A", lugar: 1, mes: c(1, 1, 0), anio: c(41_000_000, 37_600_000, 9) },
      { id: "13588", nombre: "Nombre largo", lugar: 7, mes: c(1, 1, 0), anio: c(22_800_000, 20_300_000, 12.3) },
      { id: "9", nombre: "CORPORATIVO", lugar: null, mes: c(1, 1, 0), anio: c(1, 0, null) },
    ],
  });
  assert.equal(v.subtitulo, "Correo del 1 dic · al cierre de nov");
  assert.deepEqual(v.totales[0], { nombre: "Mes (nov)", texto: "$48.2 M", pct: "+6.2%", clase: "sube", antes: "nov 2025: $45.4 M" });
  assert.deepEqual(v.filas[1], { lugar: "7", nombre: "CHASEP", monto: "$22.8 M", pct: "+12.3%", clase: "sube", propio: true });
  assert.equal(v.filas[2].lugar, "");
  assert.equal(filaTerritorio({ id: "29365", nombre: "x", lugar: 18, anio: c(9, 8, 1) }).nombre, "MEJAB");
});

test("vistaEncabezado: tipo desconocido o sin datos da null", () => {
  assert.equal(vistaEncabezado({ tipo: "compras", datos: {} }), null);
  assert.equal(vistaEncabezado({ tipo: "budget", datos: null }), null);
  assert.equal(vistaEncabezado(null), null);
});

test("bloquesVentas: HyCite con total de México trae totales y ranking (y sin total, el formato anterior)", () => {
  const par = { chasep: c(1, 1, 0), mejab: c(1, 1, 0), global: c(1, 1, 0) };
  const base = { fecha: "2026-12-01", mes: 10, anio_num: 2026, mes_cifras: par, anio: par };
  const [b] = bloquesVentas({ budget: null, portal: null, hycite: { ...base, total: { mes: c(2e6, 1e6, 100), anio: c(3e6, 3e6, 0) }, destacados: [
    { id: "1", nombre: "A", lugar: 1, mes: c(1, 1, 0), anio: c(5e6, 4e6, 25), propio: false },
    { id: "13588", nombre: "B", lugar: 7, mes: c(1, 1, 0), anio: c(2e6, 1e6, 100), propio: true },
  ] } });
  assert.equal(b.titulo, "HyCite · México");
  assert.equal(b.totales.length, 2);
  assert.deepEqual(b.ranking.map((f) => [f.lugar, f.nombre, f.propio]), [["1", "A", false], ["7", "CHASEP", true]]);
  const [viejo] = bloquesVentas({ budget: null, portal: null, hycite: base });
  assert.ok(viejo.filas && !viejo.totales);
});

// ---------- TMR y Bootcamp ----------
const card = (id, tipo, fecha, titulo, extra = {}) => ({ id, tipo, fecha, titulo, estado: "reenviada", ...extra });
const TMR = [
  card("f1", "tmr_flyer", "2026-12-10T18:55:00Z", "🎙️ TMR · Flyer · Mony · 15-dic"),
  card("p1", "tmr_ponentes", "2026-12-11T15:45:00Z", "🎙️ TMR · Mony · Flyer"),
  card("p2", "tmr_ponentes", "2026-12-10T18:45:00Z", "🎙️ TMR · Mony · Recordatorio del jueves", { estado: "por_reenviar" }),
  card("r1", "tmr_resumen", "2026-12-08T18:50:00Z", "🎙️ TMR · Resumen · 08-dic"),
  card("p3", "tmr_ponentes", "2026-12-08T18:42:00Z", "🎙️ TMR · Mónica · Recordatorio de una semana"),
  card("p4", "tmr_ponentes", "2026-12-08T15:42:00Z", "🎙️ TMR · Fer · Sala de Zoom"),
  card("x1", "tmr_recordatorio", "2026-12-08T15:04:00Z", "⏰ TMR · Recordatorio · 08-dic"),
];

test("sesionDeFlyer: fecha y ponente del título; formato viejo sin ponente; cambio de año", () => {
  assert.deepEqual(sesionDeFlyer(TMR[0]), { dia: "2026-12-15", ponente: "Mony" });
  assert.deepEqual(sesionDeFlyer(card("v", "tmr_flyer", "2026-12-04T15:46:00Z", "Flyer TMR · 8 dic")), { dia: "2026-12-08", ponente: null });
  assert.deepEqual(sesionDeFlyer(card("n", "tmr_flyer", "2026-12-29T15:00:00Z", "🎙️ TMR · Flyer · Ana · 5-ene")), { dia: "2027-01-05", ponente: "Ana" });
  assert.equal(sesionDeFlyer(card("z", "tmr_flyer", "2026-12-29T15:00:00Z", "Flyer sin fecha")), null);
});

test("seccionTmr: próxima sesión, lo de esa sesión (con lo del ponente del día anterior) y el resumen", () => {
  const s = seccionTmr(TMR, new Date("2026-12-14T15:00:00Z"));
  assert.deepEqual(s.cab, { texto: "Martes 15 dic · ponente: Mony", lado: "mañana", titulo: "próxima sesión" });
  assert.deepEqual(s.items, [
    { id: "p3", texto: "Ponente · Recordatorio de una semana", ok: true },
    { id: "p2", texto: "Ponente · Recordatorio del jueves", ok: false },
    { id: "f1", texto: "Flyer", ok: true },
    { id: "p1", texto: "Ponente · Flyer", ok: true },
  ]);
  assert.deepEqual(s.resumen, { id: "r1", texto: "Resumen de la última sesión", lado: "8 dic" });
  assert.equal(seccionTmr(TMR, new Date("2026-12-17T15:00:00Z")).cab.lado, "fue hace 2 días");
  assert.equal(seccionTmr([], new Date()), null);
});

test("partirKpiBootcamp y seccionBootcamp: registrados, calificados y meta por compañía (de mayor a menor)", () => {
  const kpi = "Registrados 28 · Calificados 🟢 0 · 🔵 0 · Meta compras dic: FORZA 11% · DAMARO 13% · HENKEM 11% · ARLISSA 8%";
  const k = partirKpiBootcamp(kpi);
  assert.equal(k.registrados, 28);
  assert.equal(k.calificados, "🟢 0 · 🔵 0");
  assert.deepEqual(k.meta.filas.map((f) => f.nombre), ["DAMARO", "FORZA", "HENKEM", "ARLISSA"]);
  const s = seccionBootcamp([
    card("b0", "bootcamp_corte", "2026-12-01T00:46:00Z", "Bootcamp · corte 30 nov"),
    card("b1", "bootcamp_corte", "2026-12-08T00:47:00Z", "🏕️ I-TEAM Bootcamp · 07-dic", { kpi }),
    card("g1", "bootcamp_registrados", "2026-11-24T00:55:53Z", "Bootcamp registrados · 23 nov"),
  ]);
  assert.deepEqual(s.corte, { id: "b1", lado: "corte 7 dic" });
  assert.deepEqual(s.filas, [{ nombre: "Registrados", valor: "28" }, { nombre: "Calificados", valor: "🟢 0 · 🔵 0" }]);
  assert.equal(s.meta.titulo, "Meta de compras de dic, por compañía");
  assert.deepEqual(s.meta.filas[0], { nombre: "DAMARO", pct: 13, texto: "13%", ancho: 13 });
  assert.equal(s.texto, null);
  assert.deepEqual(s.registro, { id: "g1", texto: "Registrados", lado: "23 nov" });
  // Un KPI que no se entiende sale tal cual.
  assert.equal(seccionBootcamp([card("b2", "bootcamp_corte", "2026-12-08T00:47:00Z", "Corte", { kpi: "Algo nuevo" })]).texto, "Algo nuevo");
});

test("revisión: flyer con año, meta con coma y ponente sin falsos parecidos", async () => {
  const { sesionDeFlyer, partirKpiBootcamp, seccionTmr } = await import("../../app/js/secciones-logica.js");
  assert.deepEqual(sesionDeFlyer({ titulo: "🎙️ TMR · Flyer · Ana · 5-ene-2027", fecha: "2026-12-20T18:00:00Z" }), { dia: "2027-01-05", ponente: "Ana" });
  const k = partirKpiBootcamp("Registrados 3 · Meta compras dic: UNO 11,5% · DOS 4%");
  assert.deepEqual(k.meta.filas.map((f) => [f.nombre, f.pct]), [["UNO", 11.5], ["DOS", 4]]);
  const cards = [
    { id: "f", tipo: "tmr_flyer", titulo: "🎙️ TMR · Flyer · Ana · 15-dic", fecha: "2026-12-10T18:00:00Z", estado: "reenviada" },
    { id: "x", tipo: "tmr_ponentes", titulo: "🎙️ TMR · Recordatorio de una semana", fecha: "2026-12-08T18:00:00Z", estado: "reenviada" },
    { id: "y", tipo: "tmr_ponentes", titulo: "🎙️ TMR · Ana · Invitación", fecha: "2026-12-08T18:00:00Z", estado: "reenviada" },
  ];
  const s = seccionTmr(cards, new Date("2026-12-14T15:00:00Z"));
  assert.deepEqual(s.items.map((i) => i.id).sort(), ["f", "y"]);
});
