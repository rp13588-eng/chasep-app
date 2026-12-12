import { test } from "node:test";
import assert from "node:assert/strict";
import { seccionDeRuta, rutaMensajes, textoVacioCorreo, textoDominios, textoRemitentes, listaTrabajoDeTexto, enlaceGmail, textoTamano, rutaCorreo } from "../../app/js/correo-logica.js";
import { analizar } from "../../app/js/rutas.js";

test("la ruta #/correo existe", () => {
  assert.deepEqual(analizar("#/correo"), { nombre: "correo", id: null });
});

test("sección de la ruta: lo desconocido cae en Trabajo", () => {
  assert.equal(seccionDeRuta("avisos"), "avisos");
  assert.equal(seccionDeRuta("spam"), "trabajo");
  assert.equal(seccionDeRuta(undefined), "trabajo");
});

test("ruta de mensajes con filtros y página", () => {
  assert.equal(rutaMensajes({ seccion: "trabajo" }), "/correo/mensajes?seccion=trabajo&dias=7");
  assert.equal(rutaMensajes({ seccion: "avisos", dias: 30, noLeidos: true, pagina: "abc" }), "/correo/mensajes?seccion=avisos&dias=30&no_leidos=1&pagina=abc");
});

test("textos de sección vacía", () => {
  assert.equal(textoVacioCorreo("trabajo", { sinLista: true }), "Falta la lista de Trabajo: agrégala en Ajustes › Correo.");
  assert.equal(textoVacioCorreo("publicidad", { dias: 30, noLeidos: true }), "No hay publicidad sin leer de los últimos 30 días.");
  assert.equal(textoVacioCorreo("avisos"), "No hay avisos de los últimos 7 días.");
  assert.match(textoVacioCorreo("pendientes"), /estrella/);
});

test("lista de Trabajo: texto de ida y vuelta", () => {
  const lista = { dominios: ["hycite.com", "royalprestige.com"], remitentes: [{ nombre: "Oficina", correo: "oficina@ejemplo.com" }, { nombre: "x@ejemplo.com", correo: "x@ejemplo.com" }] };
  assert.equal(textoDominios(lista), "hycite.com\nroyalprestige.com");
  assert.equal(textoRemitentes(lista), "Oficina <oficina@ejemplo.com>\nx@ejemplo.com");
  assert.deepEqual(listaTrabajoDeTexto(textoDominios(lista), textoRemitentes(lista)), {
    dominios: ["hycite.com", "royalprestige.com"],
    remitentes: [{ nombre: "Oficina", correo: "oficina@ejemplo.com" }, { nombre: "", correo: "x@ejemplo.com" }],
  });
});

test("lista de Trabajo: comas en dominios, @ al inicio, renglones vacíos y nombres con coma", () => {
  assert.deepEqual(listaTrabajoDeTexto("@Hycite.com, royalprestige.com\n\n", '"Pérez, Juan" <JP@Ejemplo.com>\n  \nOtro@Ejemplo.com'), {
    dominios: ["hycite.com", "royalprestige.com"],
    remitentes: [{ nombre: "Pérez, Juan", correo: "jp@ejemplo.com" }, { nombre: "", correo: "otro@ejemplo.com" }],
  });
});

test("un correo abierto tiene su ruta", () => {
  assert.equal(rutaCorreo("18c2f0a1"), "#/correo/18c2f0a1");
  assert.deepEqual(analizar("#/correo/18c2f0a1"), { nombre: "correo", id: "18c2f0a1" });
});

test("Abrir en Gmail va a la conversación de la cuenta conectada", () => {
  assert.equal(enlaceGmail("alejandro@ejemplo.com", "18c2f0a1"), "https://mail.google.com/mail/?authuser=alejandro%40ejemplo.com#all/18c2f0a1");
  assert.equal(enlaceGmail(null, "18c2f0a1"), "https://mail.google.com/mail/#all/18c2f0a1");
});

test("tamaño de un adjunto", () => {
  assert.equal(textoTamano(800), "800 B");
  assert.equal(textoTamano(48213), "47 KB");
  assert.equal(textoTamano(2.5 * 1024 * 1024), "2.5 MB");
});
