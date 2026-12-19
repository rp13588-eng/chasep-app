import { test } from "node:test";
import assert from "node:assert/strict";
import { dominioDeCorreo, entraCorreo, entradaFiltro, filtroCon, filtroVacio } from "../../app/js/correo-logica.js";

const F = { dominios_no: ["tienda.ejemplo"], remitentes_no: ["noreply@google.com"], remitentes_si: [] };

test("entraCorreo: remitente NO, remitente SÍ, dominio exacto; lo nuevo entra", () => {
  assert.equal(entraCorreo('"G" <NoReply@Google.com>', F), false);
  assert.equal(entraCorreo("otro@google.com", F), true);
  assert.equal(entraCorreo("ofertas@tienda.ejemplo", F), false);
  assert.equal(entraCorreo("x@sub.tienda.ejemplo", F), true);
  assert.equal(entraCorreo("ofertas@tienda.ejemplo", { ...F, remitentes_si: ["ofertas@tienda.ejemplo"] }), true);
  assert.equal(dominioDeCorreo("A <a@B.com>"), "b.com");
});

test("filtroCon: apagar y prender remitentes y dominios", () => {
  const a = filtroCon(filtroVacio(), { tipo: "remitente", valor: "A <A@b.com>", entra: false });
  assert.deepEqual(a.remitentes_no, ["a@b.com"]);
  assert.deepEqual(filtroCon(a, { tipo: "remitente", valor: "a@b.com", entra: true }), filtroVacio());
  // Un remitente de un dominio apagado entra como excepción, y prender el dominio la borra.
  const b = filtroCon(F, { tipo: "remitente", valor: "pedidos@tienda.ejemplo", entra: true });
  assert.deepEqual(b.remitentes_si, ["pedidos@tienda.ejemplo"]);
  const c = filtroCon(b, { tipo: "dominio", valor: "@Tienda.Ejemplo", entra: true });
  assert.deepEqual(c, { dominios_no: [], remitentes_no: ["noreply@google.com"], remitentes_si: [] });
  // Apagar un remitente lo saca de las excepciones; apagar un dominio no lo repite.
  assert.deepEqual(filtroCon(b, { tipo: "remitente", valor: "pedidos@tienda.ejemplo", entra: false }).remitentes_si, []);
  assert.deepEqual(filtroCon(F, { tipo: "dominio", valor: "tienda.ejemplo", entra: false }).dominios_no, ["tienda.ejemplo"]);
  assert.deepEqual(F.dominios_no, ["tienda.ejemplo"]); // no cambia el original
});

test("entradaFiltro: correo o dominio", () => {
  assert.deepEqual(entradaFiltro(" Ofertas@Tienda.ejemplo "), { tipo: "remitente", valor: "ofertas@tienda.ejemplo" });
  assert.deepEqual(entradaFiltro("@tienda.ejemplo"), { tipo: "dominio", valor: "tienda.ejemplo" });
  assert.deepEqual(entradaFiltro("tienda.ejemplo"), { tipo: "dominio", valor: "tienda.ejemplo" });
  assert.equal(entradaFiltro("  "), null);
});
