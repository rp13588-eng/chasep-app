import { test } from "node:test";
import assert from "node:assert/strict";
import { accesosInicio } from "../../app/js/inicio-logica.js";

test("accesos: Plaud y Mis bonos siempre, y una por sucursal", () => {
  const a = accesosInicio([], []);
  assert.deepEqual(a.map((x) => [x.clave, x.href, x.nota]), [
    ["plaud", "#/plaud", "Sin grabaciones aún"],
    ["bonos", "#/bonos", "Llega con el corte"],
    ["recordatorios", "#/recordatorios", "Tus recordatorios"],
  ]);
  const b = accesosInicio(
    [{ tipo: "plaud", n: 3, nuevos: 2 }, { tipo: "bonos", n: 1, nuevos: 0 }],
    [{ oficina: { id: 1, nombre: "Boulevares" }, quincena: { estado: "enviada" } },
     { oficina: { id: 2, nombre: "Zentrika", ensayo: 1 }, quincena: null, quitar_pendientes: 0 }]);
  assert.deepEqual(b.map((x) => [x.titulo, x.href, x.nota, x.aviso]), [
    ["Plaud", "#/plaud", "2 nuevas", true],
    ["Mis bonos", "#/bonos", "1 en la bandeja", false],
    ["Boulevares", "#/oficina", "Quincena por revisar", true],
    ["Zentrika", "#/oficina/2", "En ensayo", false],
    ["Recordatorios", "#/recordatorios", "Tus recordatorios", false],
  ]);
});

test("Mis avisos en los accesos: sale al final solo si llegó la lista", async () => {
  const { accesosInicio } = await import("../../app/js/inicio-logica.js");
  assert.equal(accesosInicio([], [], null).some((a) => a.clave === "mis-avisos"), false);
  const a = accesosInicio([], [], null, [{ activo: true, ultimo_aviso: null }]).at(-1);
  assert.deepEqual({ clave: a.clave, href: a.href, nota: a.nota, aviso: a.aviso }, { clave: "mis-avisos", href: "#/mis-avisos", nota: "1 activo", aviso: false });
});

test("pestaña: mis-avisos marca Ajustes", async () => {
  const { pestanaDeRuta } = await import("../../app/js/inicio-logica.js");
  assert.equal(pestanaDeRuta("mis-avisos"), "ajustes");
});
