import { test } from "node:test";
import assert from "node:assert/strict";
import { saludoDe, textoBudget, textoPortal, textoMensaje, cuentas, nombreMes } from "../../app/js/lideres-logica.js";
import { analizar } from "../../app/js/rutas.js";

const fila = {
  sub: "SUB UNO", nombre: "Sub Uno", lideres: "Ana Pérez · Luis Gómez", meta: 41500, compras: 14667, archivado: 4608, pct: 35.3, estado: "cerca", falta: 26833,
  portal: { mes: "202612", mes_cifra: { actual: 12949, anterior: 17033, pct: -24 }, anio: { actual: 355391, anterior: 394000, pct: -9.8 } },
};

test("saludo con los primeros nombres", () => {
  assert.equal(saludoDe("Ana Pérez · Luis Gómez"), "Ana y Luis");
  assert.equal(saludoDe("Ana Pérez"), "Ana");
  assert.equal(saludoDe("Ana, Luis y Eva"), "Ana, Luis y Eva");
  assert.equal(saludoDe(""), "");
  assert.equal(saludoDe(null), "");
});

test("textos de budget y portal", () => {
  assert.equal(textoBudget(fila), "$14,667 de $41,500 · 35%");
  assert.equal(textoBudget({ ...fila, pct: null }), "$14,667 de $41,500");
  assert.equal(textoPortal(fila), "Portal 2026 $355,391 −9.8% vs 2025");
  assert.equal(textoPortal({ ...fila, portal: null }), null);
  assert.equal(nombreMes("202612"), "diciembre");
});

test("mensaje para el líder", () => {
  const t = textoMensaje(fila, { corte: "D13" });
  assert.match(t, /^Hola Ana y Luis 👋/);
  assert.match(t, /Sub Uno · corte D13/);
  assert.match(t, /Budget: \$14,667 de \$41,500 · 35% · archivado \$4,608/);
  assert.match(t, /Faltan \$26,833 para la meta\./);
  assert.match(t, /Portal diciembre: \$12,949 \(−24\.0% vs año pasado\)/);
  const sinNada = textoMensaje({ ...fila, lideres: "", archivado: null, falta: 0, portal: null, estado: "ritmo" });
  assert.match(sinNada, /^Hola 👋/);
  assert.doesNotMatch(sinNada, /archivado|Faltan|Portal/);
  assert.match(sinNada, /en ritmo/);
});

test("cuentas por estado y ruta", () => {
  assert.deepEqual(cuentas([{ estado: "ritmo" }, { estado: "cerca" }, { estado: "atrasado" }, { estado: "atrasado" }, { estado: null }]), { ritmo: 1, cerca: 1, atrasado: 2 });
  assert.deepEqual(analizar("#/lideres"), { nombre: "lideres", id: null });
});
