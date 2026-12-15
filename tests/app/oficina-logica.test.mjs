import { test } from "node:test";
import assert from "node:assert/strict";
import { analizar } from "../../app/js/rutas.js";
import { pestanaDeRuta } from "../../app/js/inicio-logica.js";
import { pesos, nombreQuincena, tarjetaOficina, gruposRevision, LINEAS_AJUSTE } from "../../app/js/oficina-logica.js";

const fechas = { id: "2026-12-1", inicio: "2026-12-01", fin: "2026-12-15", pago: "2026-12-15", limite: "2026-12-12", aviso: "2026-12-10" };
const quincena = (estado, extra = {}) => ({
  id: "2026-12-1", fechas, estado, ensayo: false,
  nomina: [
    { persona_id: 1, nombre: "Ana Soto", base: 550000, total: 550000, ajustes: [] },
    { persona_id: 2, nombre: "Óscar Ríos", base: 600000, total: 700000, ajustes: [{ id: 9, tipo: "bono", dias: null, monto: 100000, nota: "Ventas" }] },
  ],
  gastos: [
    { concepto_id: 1, bloque: "fijo", nombre: "Renta de la oficina", monto: 2800000, nota: null, variacion: { pideNota: false } },
    { concepto_id: 2, bloque: "variable", nombre: "Luz", monto: 340000, nota: "Aire", variacion: { promedio: 185000, pct: 84, pideNota: true } },
    { concepto_id: 3, bloque: "variable", nombre: "Agua", monto: null, nota: null, variacion: { pideNota: false } },
    { concepto_id: 4, bloque: "imss", nombre: "IMSS", monto: 1842000, nota: null, variacion: { pideNota: false } },
    { concepto_id: 5, bloque: "impuestos", nombre: "Impuestos", monto: 1256300, nota: null, variacion: { pideNota: false } },
    { concepto_id: 6, bloque: "honorarios", nombre: "Honorarios", monto: 800000, nota: null, variacion: { pideNota: false } },
  ],
  caja: { deposito: 300000, gastado: 120000, saldo: 180000, reponer: false, inicial: 0, movs: [{ id: 1, tipo: "gasto", concepto: "Papelería", monto: 120000, fecha: "2026-12-03" }, { id: 2, tipo: "deposito", concepto: "Depósito", monto: 300000, fecha: "2026-12-01" }] },
  faltan: [],
  totales: { sueldos: 1250000, fijos: 2800000, variables: 340000, caja: 300000, imss: 1842000, impuestos: 1256300, honorarios: 800000, total: 8588300 },
  ...extra,
});
const resumen = (estado, extra = {}) => ({
  oficina: { nombre: "Boulevares", admin_nombre: "Admin", ensayo: false },
  quincena: quincena(estado),
  cambios: {
    anterior: "2026-11-2",
    totales: [
      { clave: "sueldos", actual: 1250000, anterior: 1150000, dif: 100000 },
      { clave: "fijos", actual: 2800000, anterior: 2800000, dif: 0 },
      { clave: "variables", actual: 340000, anterior: 500000, dif: -160000 },
      { clave: "total", actual: 8588300, anterior: 8648300, dif: -60000 },
    ],
    altas: [{ id: 7, nombre: "Pablo Garza", alta: "2026-12-08" }],
    bajas: [],
    variaciones: [{ nombre: "Luz", monto: 340000, promedio: 185000, pct: 84, nota: "Aire" }],
  },
  cobros: { mes: "2026-12", cobrado: 400000, por_cobrar: 1600000, vencidos: 1 },
  pedidos: [],
  quitar_pendientes: 0,
  ...extra,
});

test("pesos y nombre de la quincena", () => {
  assert.equal(pesos(8588300), "$85,883");
  assert.equal(pesos(12350), "$123.50");
  assert.equal(pesos(-100000), "−$1,000");
  assert.equal(nombreQuincena("2026-12-1"), "1ª quincena de diciembre");
  assert.equal(nombreQuincena("2027-01-2"), "2ª quincena de enero");
});

test("tarjetaOficina: nada que revisar da null", () => {
  assert.equal(tarjetaOficina(null), null);
  assert.equal(tarjetaOficina({ oficina: { ensayo: false }, quincena: null }), null);
  assert.equal(tarjetaOficina(resumen("aprobada")), null);
  assert.equal(tarjetaOficina(resumen("borrador")), null);
});

test("tarjetaOficina: enviada trae total, hasta 3 cambios y ensayo", () => {
  const t = tarjetaOficina(resumen("enviada", { oficina: { nombre: "Boulevares", admin_nombre: "Admin", ensayo: true } }));
  assert.equal(t.titulo, "1ª quincena de diciembre por revisar");
  assert.equal(t.total, "$85,883");
  assert.equal(t.ensayo, true);
  assert.deepEqual(t.cambios, ["Alta: Pablo Garza", "Luz +84 % sobre su promedio", "Variables −$1,600 vs la anterior"]);
  assert.equal(t.href, "#/oficina");
});

test("tarjetaOficina: sin enviada pero con cargos por quitar", () => {
  const t = tarjetaOficina(resumen("aprobada", { quitar_pendientes: 2 }));
  assert.equal(t.titulo, "2 cargos por quitar");
  assert.equal(t.total, null);
  assert.deepEqual(t.cambios, []);
});

test("gruposRevision: en orden, con Entradas al final", () => {
  const r = resumen("enviada");
  const g = gruposRevision(r.quincena, r.cobros);
  assert.deepEqual(g.map((x) => x.titulo), ["Sueldos", "Renta y mantenimiento", "Variables", "Caja chica", "IMSS", "Impuestos", "Honorarios", "Entradas"]);
  assert.deepEqual(g.map((x) => x.total), ["$12,500", "$28,000", "$3,400", "$3,000", "$18,420", "$12,563", "$8,000", "$4,000"]);
  assert.deepEqual(g[0].filas[1], { nombre: "Óscar Ríos", monto: "$7,000", nota: "Bono $1,000 · Ventas" });
  assert.deepEqual(g[2].filas.map((f) => [f.nombre, f.monto, f.nota]), [["Luz", "$3,400", "+84 % sobre su promedio · Aire"], ["Agua", "Sin monto", null]]);
  assert.deepEqual(g[3].filas.map((f) => f.nombre), ["Depósito", "Papelería"]);
  assert.deepEqual(g[7].filas.map((f) => [f.nombre, f.monto]), [["Cobrado de rentas", "$4,000"], ["Por cobrar", "$16,000"], ["Vencidos", "1"]]);
  assert.equal(g[7].entrada, true);
});

test("gruposRevision: sin cobros no hay Entradas; las líneas de ajuste salen de los grupos", () => {
  const g = gruposRevision(quincena("enviada"), null);
  assert.equal(g.at(-1).titulo, "Honorarios");
  assert.deepEqual(LINEAS_AJUSTE, ["General", "Sueldos", "Renta y mantenimiento", "Variables", "Caja chica", "IMSS", "Impuestos", "Honorarios"]);
});

test("ruta #/oficina: se abre desde el Inicio y marca la pestaña Inicio", () => {
  assert.deepEqual(analizar("#/oficina"), { nombre: "oficina", id: null });
  assert.equal(pestanaDeRuta("oficina"), "inicio");
});

test("mensajes para mandar a la administradora: link de la app y código con su hora", async () => {
  const { URL_OFICINA, mensajeLink, mensajeCodigo } = await import("../../app/js/oficina-logica.js");
  assert.equal(URL_OFICINA, "https://chasep-oficina.pages.dev/");
  assert.equal(mensajeLink("Ana"), "Ana, esta es la app de la oficina: https://chasep-oficina.pages.dev/\nÁbrela en Safari y agrégala a tu pantalla de inicio (Compartir › Agregar a inicio).");
  assert.equal(mensajeLink(""), "Esta es la app de la oficina: https://chasep-oficina.pages.dev/\nÁbrela en Safari y agrégala a tu pantalla de inicio (Compartir › Agregar a inicio).");
  const vence = Date.parse("2026-12-15T03:12:00Z"); // 21:12 CDMX
  assert.equal(mensajeCodigo("AB12-CD34", vence), "Tu código para dar de alta CHASEP Oficina: AB12-CD34\nVence a las 21:12. Ábrela aquí: https://chasep-oficina.pages.dev/");
});

// --- Sucursales (15-dic-2026) ---
import { analizar as analizarRuta } from "../../app/js/rutas.js";
import { rutaOficina, tarjetaOficina as tarjetaSuc } from "../../app/js/oficina-logica.js";

test("la ruta de la oficina lleva la sucursal; la 1 queda como #/oficina", () => {
  assert.deepEqual(analizarRuta("#/oficina/2"), { nombre: "oficina", id: "2" });
  assert.deepEqual(analizarRuta("#/oficina"), { nombre: "oficina", id: null });
  assert.equal(rutaOficina(1), "#/oficina");
  assert.equal(rutaOficina(2), "#/oficina/2");
  assert.equal(rutaOficina(undefined), "#/oficina");
});

test("la tarjeta del Inicio dice de qué sucursal es y abre la suya", () => {
  const r = { oficina: { id: 2, nombre: "Zentrika", ensayo: false }, quincena: null, quitar_pendientes: 1 };
  assert.deepEqual(tarjetaSuc(r), { titulo: "1 cargo por quitar", total: null, cambios: [], ensayo: false, quitar: 1, href: "#/oficina/2" });
});

test("una quincena del histórico: Sueldos y Caja chica dicen que vienen del histórico (no hay detalle por persona)", async () => {
  const { gruposRevision: grupos } = await import("../../app/js/oficina-logica.js");
  const q = { historico: true, nomina: [], gastos: [], caja: { movs: [] }, totales: { sueldos: 650000, fijos: 0, variables: 0, caja: 50000, imss: 0, impuestos: 0, honorarios: 0, total: 700000 } };
  const g = grupos(q, null);
  const sueldos = g.find((x) => x.clave === "sueldos");
  assert.deepEqual(sueldos.filas, [{ nombre: "Del histórico", monto: "$6,500", nota: "Sin detalle por persona" }]);
  assert.deepEqual(g.find((x) => x.clave === "caja").filas, [{ nombre: "Del histórico", monto: "$500", nota: "Sin movimientos" }]);
});
