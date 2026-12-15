import { test } from "node:test";
import assert from "node:assert/strict";
import { accesosInicio } from "../../app/js/inicio-logica.js";

test("accesos: Plaud y Mis bonos siempre, y una por sucursal", () => {
  const a = accesosInicio([], []);
  assert.deepEqual(a.map((x) => [x.clave, x.href, x.nota]), [
    ["plaud", "#/reporte/plaud", "Sin grabaciones aún"],
    ["bonos", "#/reporte/bonos", "Llega con el corte"],
  ]);
  const b = accesosInicio(
    [{ tipo: "plaud", n: 3, nuevos: 2 }, { tipo: "bonos", n: 1, nuevos: 0 }],
    [{ oficina: { id: 1, nombre: "Boulevares" }, quincena: { estado: "enviada" } },
     { oficina: { id: 2, nombre: "Zentrika", ensayo: 1 }, quincena: null, quitar_pendientes: 0 }]);
  assert.deepEqual(b.map((x) => [x.titulo, x.href, x.nota, x.aviso]), [
    ["Plaud", "#/reporte/plaud", "2 nuevas", true],
    ["Mis bonos", "#/reporte/bonos", "1 en la bandeja", false],
    ["Boulevares", "#/oficina", "Quincena por revisar", true],
    ["Zentrika", "#/oficina/2", "En ensayo", false],
  ]);
});
