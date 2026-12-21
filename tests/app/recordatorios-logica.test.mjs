import { test } from "node:test";
import assert from "node:assert/strict";
import { gruposRecordatorios, notaLecturaVieja, textoLeido, notaRecordatorios } from "../../app/js/recordatorios-logica.js";
import { cuentasFila, etiquetaOrigen, textoVence } from "../../app/js/pendientes-logica.js";

const rec = (id, vence, fecha, extra = {}) => ({ id: `rec:${id}`, texto: id, origen: "recordatorio", vence, fecha_limite: fecha, lista: "Trabajo", hora: null, ...extra });

test("grupos: Vencidos, Hoy y uno por día que viene", () => {
  const g = gruposRecordatorios([rec("a", "vencido", "2026-12-13"), rec("b", "hoy", "2026-12-15"), rec("d", "pronto", "2026-12-17"), rec("c", "pronto", "2026-12-16")], "2026-12-15");
  assert.deepEqual(g.map((x) => [x.titulo, x.items.map((p) => p.texto)]), [["Vencidos", ["a"]], ["Hoy · mar 15", ["b"]], ["Mié 16", ["c"]], ["Jue 17", ["d"]]]);
  assert.deepEqual(gruposRecordatorios([], "2026-12-15"), []);
});

test("última lectura de la Mac mini", () => {
  const ahora = new Date("2026-12-15T18:00:00Z");
  assert.deepEqual(textoLeido(null, ahora).alerta, true);
  assert.equal(textoLeido("2026-12-15T17:58:00Z", ahora).texto, "Actualizado hace 2 min desde la Mac mini");
  assert.equal(textoLeido("2026-12-15T15:00:00Z", ahora).alerta, true);
  // Con días de atraso dice el día y la hora de CDMX, no el día de UTC.
  assert.equal(textoLeido("2026-12-12T03:30:00Z", ahora).texto, "Última lectura el vie 11, 21:30: revisa que la Mac mini esté prendida.");
});

test("Pendientes avisa si los recordatorios llevan 2 h sin leerse", () => {
  const ahora = new Date("2026-12-21T18:00:00Z");
  assert.equal(notaLecturaVieja("2026-12-21T16:01:00Z", ahora), null);
  assert.equal(notaLecturaVieja(null, ahora), null);
  assert.equal(notaLecturaVieja("2026-12-17T22:22:12Z", ahora), "Tus Recordatorios son del jue 17, 16:22: la Mac mini no los ha leído desde entonces.");
});

test("etiqueta, hora y cuentas de los recordatorios", () => {
  assert.equal(etiquetaOrigen(rec("a", "hoy", "2026-12-15")), "Recordatorios · Trabajo");
  assert.equal(textoVence(rec("a", "hoy", "2026-12-15", { hora: "12:00" }), "2026-12-15"), "Vence hoy, 12:00");
  assert.equal(textoVence(rec("a", "vencido", "2026-12-15", { hora: "08:00" }), "2026-12-15"), "Venció hoy, 08:00");
  const c = cuentasFila({ abiertos: [rec("a", "vencido", "2026-12-13"), rec("b", "hoy", "2026-12-15"), { id: "1", origen: "mano", vence: "hoy" }], por_venir: [rec("c", "pronto", "2026-12-16")], recordatorios: "2026-12-15T17:58:00Z" });
  assert.deepEqual([c.abiertos, c.recVencidos, c.recHoy, c.recPorVenir], [3, 1, 1, 1]);
  assert.deepEqual(notaRecordatorios(c), { nota: "1 vencido · 1 hoy", aviso: true });
  assert.deepEqual(notaRecordatorios({ ...c, recVencidos: 0, recHoy: 0 }), { nota: "1 por venir", aviso: false });
  assert.deepEqual(notaRecordatorios({ ...c, recLeido: null }), { nota: "Sin leer aún", aviso: false });
});
