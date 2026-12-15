import { test } from "node:test";
import assert from "node:assert/strict";
import {
  aCentavos,
  cuentaRegresiva,
  estadoPinLocal,
  fechaCorta,
  fechaLarga,
  formatoPesos,
  listaPendientes,
  nombreQuincena,
  textoFaltan,
} from "../../oficina/js/logica.js";

test("formatoPesos: centavos a pesos sin decimales, con signo", () => {
  assert.equal(formatoPesos(11846000), "$118,460");
  assert.equal(formatoPesos(11846033), "$118,460");
  assert.equal(formatoPesos(0), "$0");
  assert.equal(formatoPesos(-36667), "−$367");
  assert.equal(formatoPesos(null), "—");
});

test("aCentavos: lo que escribe ella, a centavos", () => {
  assert.equal(aCentavos("3,400"), 340000);
  assert.equal(aCentavos("$1,250.50"), 125050);
  assert.equal(aCentavos(" 899 "), 89900);
  assert.equal(aCentavos("0"), 0);
  for (const malo of ["", "abc", "-5", "1.234", "12,34,5x"]) assert.equal(aCentavos(malo), null, malo);
});

test("cuentaRegresiva", () => {
  assert.equal(cuentaRegresiva("2026-12-28", "2026-12-26"), "faltan 2 días");
  assert.equal(cuentaRegresiva("2026-12-28", "2026-12-27"), "falta 1 día");
  assert.equal(cuentaRegresiva("2026-12-28", "2026-12-28"), "vence hoy");
  assert.equal(cuentaRegresiva("2026-12-28", "2026-12-29"), "venció ayer");
  assert.equal(cuentaRegresiva("2026-12-28", "2026-12-31"), "venció hace 3 días");
});

test("textoFaltan", () => {
  assert.deepEqual(textoFaltan(["nota:Luz", "Agua", "confirmar:IMSS"]), ["Agrega una nota a Luz", "Falta Agua", "Confirma IMSS (viene de la vez anterior)"]);
  assert.deepEqual(textoFaltan([]), []);
});

test("estadoPinLocal", () => {
  assert.deepEqual(estadoPinLocal(5), { bloqueado: false, texto: "Te quedan 5 intentos" });
  assert.deepEqual(estadoPinLocal(1), { bloqueado: false, texto: "Te queda 1 intento" });
  assert.deepEqual(estadoPinLocal(0), { bloqueado: true, texto: "Equipo bloqueado. Pídele a Alejandro que lo desbloquee." });
});

test("fechas y nombres", () => {
  assert.equal(fechaLarga("2026-12-31"), "jueves 31 de diciembre");
  assert.equal(fechaCorta("2026-12-28"), "lunes 28");
  assert.equal(nombreQuincena("2026-12-2"), "2ª quincena de diciembre");
  assert.equal(nombreQuincena("2027-01-1"), "1ª quincena de enero");
});

test("listaPendientes: lo que falta, por bloque", () => {
  const v = {
    nomina: [{}, {}, {}],
    gastos: [
      { bloque: "fijo", monto: 2800000, auto: true },
      { bloque: "variable", nombre: "Luz", monto: 340000 },
      { bloque: "variable", nombre: "Agua", monto: null },
      { bloque: "imss", nombre: "IMSS", monto: 1842000, previo: true },
    ],
    faltan: ["Agua", "confirmar:IMSS"],
  };
  const l = listaPendientes(v);
  assert.deepEqual(l.map((x) => [x.nombre, x.estado]), [["Nómina", "ok"], ["Gastos fijos", "ok"], ["Gastos variables", "medio"], ["IMSS, impuestos y honorarios", "alerta"]]);
  assert.equal(l[0].detalle, "Ya viene llena: 3 personas. Agrega bonos o faltas si hay.");
  assert.equal(l[2].detalle, "1 de 2 · falta Agua");
  const vacio = listaPendientes({ nomina: [], gastos: [{ bloque: "variable", nombre: "DHL", monto: null }], faltan: [] });
  assert.deepEqual([vacio[1].estado, vacio[1].detalle], ["medio", "Aún no capturas ninguno"]);
});
