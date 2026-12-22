import { test } from "node:test";
import assert from "node:assert/strict";
import { pasosPin, tituloPaso, textoFallo, horaBloqueo, pideLlave, DIGITOS } from "../../app/js/bonos-pin-logica.js";
import { llaveBonos, ponerLlave, olvidarLlave } from "../../app/js/bonos-llave.js";

test("cuatro dígitos y los pasos de cada modo", () => {
  assert.equal(DIGITOS, 4);
  assert.deepEqual(pasosPin("abrir"), ["actual"]);
  assert.deepEqual(pasosPin("crear"), ["nuevo", "repetir"]);
  assert.deepEqual(pasosPin("cambiar"), ["actual", "nuevo", "repetir"]);
  assert.equal(tituloPaso("actual", "abrir"), "Contraseña de Mis bonos");
  assert.equal(tituloPaso("actual", "cambiar"), "Tu contraseña actual");
  assert.equal(tituloPaso("nuevo", "crear"), "Crea tu contraseña");
  assert.equal(tituloPaso("repetir", "crear"), "Repítela");
});

test("qué dice cuando no la acepta", () => {
  const ahora = new Date(2026, 11, 21, 20, 0);
  assert.equal(textoFallo({ estado: 403, cuerpo: { quedan: 4 } }, ahora), "Contraseña incorrecta · te quedan 4 intentos");
  assert.equal(textoFallo({ estado: 403, cuerpo: { quedan: 1 } }, ahora), "Contraseña incorrecta · te queda 1 intento");
  assert.equal(textoFallo({ estado: 403, cuerpo: { campo: "actual" } }, ahora), "La contraseña actual no es esa.");
  const hasta = new Date(2026, 11, 21, 20, 15).toISOString();
  assert.equal(textoFallo({ estado: 429, cuerpo: { bloqueado_hasta: hasta } }, ahora), "Demasiados intentos. Espera hasta las 20:15.");
  assert.equal(horaBloqueo(new Date(2026, 11, 22, 20, 5).toISOString(), ahora), "mañana a las 20:05");
  assert.equal(textoFallo({ estado: 500, cuerpo: {} }, ahora), null);
  assert.equal(textoFallo(null), null);
});

test("reconoce el 423 de Mis bonos", () => {
  assert.equal(pideLlave({ estado: 423, cuerpo: { error: "bonos_pin" } }), true);
  assert.equal(pideLlave({ estado: 423, cuerpo: {} }), false);
  assert.equal(pideLlave({ estado: 404 }), false);
});

test("la llave vive en memoria y vence", () => {
  olvidarLlave();
  assert.equal(llaveBonos(), null);
  const vence = new Date(Date.now() + 60_000).toISOString();
  ponerLlave("abc", vence);
  assert.equal(llaveBonos(), "abc");
  assert.equal(llaveBonos(Date.now() + 120_000), null); // vencida: se olvida
  assert.equal(llaveBonos(), null);
  ponerLlave("abc", "no es fecha");
  assert.equal(llaveBonos(), null);
  ponerLlave("xyz", vence);
  assert.equal(olvidarLlave(), "xyz");
  assert.equal(llaveBonos(), null);
});
