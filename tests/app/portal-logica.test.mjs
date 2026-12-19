import { test } from "node:test";
import assert from "node:assert/strict";
import { CLAVE_PORTAL, VIGILAR_APP_MS, anotarToquePortal, debeVigilar, horaOrden, nivelPortal } from "../../app/js/portal-logica.js";

test("se vigila solo un toque de hace menos de 20 min", () => {
  const ahora = 1_800_000_000_000;
  assert.equal(debeVigilar(String(ahora - 1000), ahora), true);
  assert.equal(debeVigilar(String(ahora - VIGILAR_APP_MS), ahora), false);
  assert.equal(debeVigilar(null, ahora), false);
  assert.equal(debeVigilar("x", ahora), false);
  assert.equal(debeVigilar(String(ahora + 60_000), ahora), false); // reloj movido: no
});

test("el nivel: falla gana a espera, espera a ok; sin renglones, nada", () => {
  assert.equal(nivelPortal([{ nivel: "ok" }, { nivel: "espera" }]), "espera");
  assert.equal(nivelPortal([{ nivel: "espera" }, { nivel: "falla" }]), "falla");
  assert.equal(nivelPortal([{ nivel: "ok" }]), "ok");
  assert.equal(nivelPortal([]), "nada");
  assert.equal(nivelPortal(undefined), "nada");
});

test("la hora de la orden dice hoy o el día, en hora de CDMX", () => {
  const ahora = Date.parse("2026-12-19T18:00:00Z"); // 12:00 CDMX
  assert.equal(horaOrden("2026-12-19T16:42:00Z", ahora), "hoy 10:42");
  assert.match(horaOrden("2026-12-14T16:42:00Z", ahora), /^14 dic 10:42$/);
  assert.equal(horaOrden("raro", ahora), "");
});

test("tocar el botón deja la hora en este equipo", () => {
  const guardado = new Map();
  globalThis.localStorage = { setItem: (k, v) => guardado.set(k, v), getItem: (k) => guardado.get(k) ?? null };
  try {
    anotarToquePortal(123);
    assert.equal(guardado.get(CLAVE_PORTAL), "123");
  } finally {
    delete globalThis.localStorage;
  }
});
