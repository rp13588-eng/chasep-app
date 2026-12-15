import { test } from "node:test";
import assert from "node:assert/strict";
import { etiquetaOrigen, textoFila, textoVence, fechaValida, cuentasFila, textoDeslizar, llevaCirculo, colaQuitar } from "../../app/js/pendientes-logica.js";
import { analizar } from "../../app/js/rutas.js";

test("etiqueta del origen", () => {
  assert.equal(etiquetaOrigen({ origen: "correo", cuenta: "icloud" }), "iCloud");
  assert.equal(etiquetaOrigen({ origen: "correo", cuenta: "gmail" }), "Gmail");
  assert.equal(etiquetaOrigen({ origen: "correo", cuenta: null }), "Gmail");
  assert.equal(etiquetaOrigen({ origen: "whatsapp", cuenta: null }), "WhatsApp");
  assert.equal(etiquetaOrigen({ origen: "mano", cuenta: null }), "");
});

test("texto de la fila del inicio", () => {
  assert.equal(textoFila(3, 1), "3 abiertos · 1 vence hoy");
  assert.equal(textoFila(0, 0), "Nada pendiente");
  assert.equal(textoFila(1, 0), "1 abierto");
  assert.equal(textoFila(5, 2), "5 abiertos · 2 vencen hoy");
  // Los vencidos también se ven en la fila.
  assert.equal(textoFila(3, 1, 1), "3 abiertos · 1 vence hoy · 1 vencido");
  assert.equal(textoFila(4, 0, 2), "4 abiertos · 2 vencidos");
  assert.equal(textoFila(4, 0, 0), "4 abiertos");
});

test("cuentas de la fila: abiertos y los que vencen hoy", () => {
  const lista = [{ vence: "hoy" }, { vence: "vencido" }, { vence: null }, { vence: "hoy" }];
  assert.deepEqual(cuentasFila({ abiertos: lista }), { abiertos: 4, hoy: 2, vencidos: 1, recVencidos: 0, recHoy: 0, recPorVenir: 0, recLeido: null });
  assert.deepEqual(cuentasFila(null), null);
  assert.deepEqual(cuentasFila({}), { abiertos: 0, hoy: 0, vencidos: 0, recVencidos: 0, recHoy: 0, recPorVenir: 0, recLeido: null });
});

test("cuándo vence (día de CDMX que pasa la pantalla)", () => {
  const hoy = "2026-12-13"; // domingo
  assert.equal(textoVence({ fecha_limite: "2026-12-12" }, hoy), "Venció ayer");
  assert.equal(textoVence({ fecha_limite: "2026-12-09" }, hoy), "Venció el mié 9");
  assert.equal(textoVence({ fecha_limite: "2026-12-13" }, hoy), "Vence hoy");
  assert.equal(textoVence({ fecha_limite: "2026-12-14" }, hoy), "Vence mañana");
  assert.equal(textoVence({ fecha_limite: "2026-12-15" }, hoy), "Vence el mar 15");
  assert.equal(textoVence({ fecha_limite: "2027-01-20" }, hoy), "Vence el 20 ene");
  assert.equal(textoVence({ fecha_limite: "2026-10-01" }, hoy), "Venció el 1 oct");
  assert.equal(textoVence({ fecha_limite: null }, hoy), "");
  assert.equal(textoVence({}, hoy), "");
});

test("fecha válida: AAAA-MM-DD que existe", () => {
  assert.equal(fechaValida("2026-12-15"), true);
  assert.equal(fechaValida("2028-02-29"), true);
  assert.equal(fechaValida("2026-02-30"), false);
  assert.equal(fechaValida("2026-13-01"), false);
  assert.equal(fechaValida("15/12/2026"), false);
  assert.equal(fechaValida(""), false);
  assert.equal(fechaValida(null), false);
});

test("deslizar: Borrar o, en los de correo, Ya no", () => {
  assert.equal(textoDeslizar({ origen: "correo" }), "Ya no");
  assert.equal(textoDeslizar({ origen: "mano" }), "Borrar");
  assert.equal(textoDeslizar({ origen: "whatsapp" }), "Borrar");
});

test("la ruta #/pendientes", () => {
  assert.deepEqual(analizar("#/pendientes"), { nombre: "pendientes", id: null });
});

test("círculo: solo manuales y de WhatsApp; los de correo no llevan", () => {
  assert.equal(llevaCirculo({ origen: "mano" }), true);
  assert.equal(llevaCirculo({ origen: "whatsapp" }), true);
  assert.equal(llevaCirculo({ origen: "correo", cuenta: "gmail" }), false);
  assert.equal(llevaCirculo({ origen: "correo", cuenta: "icloud" }), false);
});

/** Reloj falso: setTimeout/clearTimeout a mano, avanza con `pasar(ms)`. */
function relojFalso() {
  let ahora = 0, n = 0;
  const t = new Map();
  return {
    setTimeout: (f, ms) => { const id = ++n; t.set(id, { f, en: ahora + ms }); return id; },
    clearTimeout: (id) => { t.delete(id); },
    pasar(ms) {
      ahora += ms;
      for (const [id, x] of [...t]) if (x.en <= ahora) { t.delete(id); x.f(); }
    },
  };
}

test("colaQuitar: quitar envía a los 5 s, no antes", () => {
  const reloj = relojFalso(), enviados = [];
  const cola = colaQuitar({ enviar: (id) => enviados.push(id), reloj });
  cola.quitar("a");
  reloj.pasar(4999);
  assert.deepEqual(enviados, []);
  reloj.pasar(1);
  assert.deepEqual(enviados, ["a"]);
});

test("colaQuitar: deshacer cancela; después de enviado ya no alcanza", () => {
  const reloj = relojFalso(), enviados = [];
  const cola = colaQuitar({ enviar: (id) => enviados.push(id), reloj });
  cola.quitar("a");
  assert.equal(cola.deshacer("a"), true);
  reloj.pasar(10000);
  assert.deepEqual(enviados, []);
  cola.quitar("b");
  reloj.pasar(5000);
  assert.equal(cola.deshacer("b"), false);
  assert.deepEqual(enviados, ["b"]);
});

test("colaQuitar: vaciar manda todo ya y una sola vez", () => {
  const reloj = relojFalso(), enviados = [];
  const cola = colaQuitar({ enviar: (id) => enviados.push(id), reloj });
  cola.quitar("a");
  cola.quitar("b");
  cola.vaciar();
  cola.vaciar();
  reloj.pasar(10000);
  assert.deepEqual(enviados.sort(), ["a", "b"]);
});

test("colaQuitar: varios seguidos llevan cada uno su reloj; doble quitar del mismo id no duplica", () => {
  const reloj = relojFalso(), enviados = [];
  const cola = colaQuitar({ enviar: (id) => enviados.push(id), reloj });
  cola.quitar("a");
  reloj.pasar(3000);
  cola.quitar("b");
  cola.quitar("b");
  reloj.pasar(2000);
  assert.deepEqual(enviados, ["a"]);
  reloj.pasar(3000);
  assert.deepEqual(enviados, ["a", "b"]);
});
