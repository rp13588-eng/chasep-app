import { test } from "node:test";
import assert from "node:assert/strict";
import { seccionDeRuta, rutaMensajes, textoVacioCorreo, textoDominios, textoRemitentes, listaTrabajoDeTexto, enlaceGmail, textoTamano, rutaCorreo, seccionConLote, trozos, textoConfirmarLote, textoLote, opinionNueva, SECCIONES_CORREO, textoEnviando } from "../../app/js/correo-logica.js";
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

test("seleccionar varias: solo en Publicidad y Avisos, de 20 en 20", () => {
  assert.equal(seccionConLote("publicidad"), true);
  assert.equal(seccionConLote("avisos"), true);
  assert.equal(seccionConLote("trabajo"), false);
  assert.equal(seccionConLote("pendientes"), false);
  const lista = Array.from({ length: 45 }, (_, i) => i);
  assert.deepEqual(trozos(lista).map((t) => t.length), [20, 20, 5]);
  assert.deepEqual(trozos([]), []);
});

test("textos de archivar y papelera en bloque", () => {
  assert.equal(textoConfirmarLote("archivar", 1), "¿Archivar 1 conversación? Salen del Recibidos; siguen en Gmail, en Todos.");
  assert.equal(textoConfirmarLote("papelera", 4), "¿Mandar 4 conversaciones a la papelera? Gmail las borra solas a los 30 días; hasta entonces se pueden sacar.");
  assert.equal(textoLote("archivar", 1), "1 conversación archivada");
  assert.equal(textoLote("archivar", 3, 1), "3 conversaciones archivadas · 1 no se pudo");
  assert.equal(textoLote("papelera", 5, 2), "5 conversaciones en la papelera · 2 no se pudieron");
});

test("Importantes: primera sección, sale de D1 y su texto vacío", () => {
  assert.equal(SECCIONES_CORREO[0].id, "importantes");
  assert.equal(rutaMensajes({ seccion: "importantes", dias: 30, noLeidos: true, pagina: "x" }), "/correo/importantes?dias=30&no_leidos=1");
  assert.equal(textoVacioCorreo("importantes"), "No hay correos importantes de los últimos 7 días.");
  assert.match(textoVacioCorreo("importantes", { sinClaude: true }), /llave de Claude/);
  assert.equal(seccionConLote("importantes"), false);
});

test("Sí era / No era: tocar el elegido lo quita", () => {
  assert.equal(opinionNueva(null, "si"), "si");
  assert.equal(opinionNueva("si", "no"), "no");
  assert.equal(opinionNueva("no", "no"), null);
});

test("accionDeslizar: pasado el umbral a la derecha marca leído, o no leído si ya lo estaba", async () => {
  const { accionDeslizar, textoDeslizar, UMBRAL_DESLIZAR } = await import("../../app/js/correo-logica.js");
  assert.equal(accionDeslizar(UMBRAL_DESLIZAR - 1, true), null);
  assert.equal(accionDeslizar(UMBRAL_DESLIZAR, true), "leido");
  assert.equal(accionDeslizar(200, false), "no_leido");
  assert.equal(accionDeslizar(200, undefined), "leido", "Importantes no sabe si se leyó: marca leído");
  assert.equal(accionDeslizar(-200, true), null);
  assert.equal(textoDeslizar(true), "Leído");
  assert.equal(textoDeslizar(false), "No leído");
});

test("iCloud: secciones, rutas por cuenta y por id", async () => {
  const l = await import("../../app/js/correo-logica.js");
  assert.deepEqual(l.seccionesDe("icloud").map((x) => x.id), ["importantes", "recibidos"]);
  assert.equal(l.seccionesDe("gmail"), l.SECCIONES_CORREO);
  assert.equal(l.rutaMensajes({ cuenta: "icloud", seccion: "importantes", dias: 30 }), "/correo/importantes?dias=30&cuenta=icloud");
  assert.equal(l.rutaMensajes({ cuenta: "icloud", seccion: "recibidos", dias: 7, noLeidos: true, pagina: "104" }), "/correo/icloud/mensajes?dias=7&no_leidos=1&pagina=104");
  assert.equal(l.rutaMensajes({ seccion: "importantes" }), "/correo/importantes?dias=7");
  assert.equal(l.rutaMensajes({ cuenta: "icloud", seccion: "importantes", noLeidos: true }), "/correo/importantes?dias=7&cuenta=icloud&no_leidos=1");
  assert.equal(l.textoVacioCorreo("importantes", { dias: 7, noLeidos: true }), "No hay correos importantes sin leer de los últimos 7 días.");
  assert.equal(l.SECCIONES_ICLOUD[1].etiqueta, "Todos");
  assert.equal(l.cuentaDeId("ic-1700000000-102"), "icloud");
  assert.equal(l.cuentaDeId("18c2f0a9b1"), "gmail");
  // Otra carpeta de iCloud: "ic-x<carpeta en hex>-…" (worker/src/icloud.ts). Sin esto se pedía a Gmail y no abría (16-dic-2026).
  const familia = "ic-x46616d696c6961-1700000001-7";
  assert.equal(l.cuentaDeId(familia), "icloud");
  assert.equal(l.rutaDetalleCorreo(familia), `/correo/icloud/mensajes/${familia}`);
  assert.equal(l.rutaMarcarLeido({ id: familia, hilo: familia }), `/correo/icloud/mensajes/${familia}`);
  assert.equal(l.rutaDetalleCorreo("ic-1-2"), "/correo/icloud/mensajes/ic-1-2");
  assert.equal(l.rutaDetalleCorreo("abc"), "/correo/mensajes/abc");
  assert.equal(l.rutaMarcarLeido({ id: "ic-1-2", hilo: "ic-1-2" }), "/correo/icloud/mensajes/ic-1-2");
  assert.equal(l.rutaMarcarLeido({ id: "m1", hilo: "h1" }), "/correo/hilos/h1");
  assert.equal(l.enlaceMail("123@simulado"), "message://%3C123%40simulado%3E");
  assert.equal(l.enlaceMail(null), null);
  assert.equal(l.textoVacioCorreo("recibidos", { dias: 7 }), "No hay correos de los últimos 7 días.");
});

test("textoEnviando: a quién sale mientras corre el Deshacer", () => {
  assert.equal(textoEnviando(["a@x.ejemplo"]), "Enviando a a@x.ejemplo…");
  assert.equal(textoEnviando(["a@x.ejemplo", "b@x.ejemplo"], ["c@x.ejemplo"]), "Enviando a a@x.ejemplo, b@x.ejemplo y 1 en copia…");
  assert.equal(textoEnviando([]), "Enviando…");
});

test("permisos de Google: qué falta y qué hacer (agenda, hojas o los dos)", async () => {
  const { textoPermisosGoogle } = await import("../../app/js/correo-logica.js");
  assert.equal(textoPermisosGoogle({ agenda: true, hojas: true }), null);
  assert.match(textoPermisosGoogle({ agenda: true, hojas: false }), /hojas.*CHASEP Oficina.*Google Sheets API.*Conectar de nuevo/s);
  assert.match(textoPermisosGoogle({ agenda: false, hojas: true }), /agenda.*Google Calendar.*Conectar de nuevo/s);
  const ambos = textoPermisosGoogle({ agenda: false, hojas: false });
  assert.match(ambos, /agenda/);
  assert.match(ambos, /hojas/);
});

test("iCloud sin conexión: los botones abren Spark y Mail con su esquema", async () => {
  const { ENLACE_SPARK, ENLACE_MAIL } = await import("../../app/js/correo-logica.js");
  assert.equal(ENLACE_SPARK, "readdle-spark://");
  assert.equal(ENLACE_MAIL, "message://");
});
