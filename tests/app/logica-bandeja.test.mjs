import { test } from "node:test";
import assert from "node:assert/strict";
import {
  tarjetaPanel, textoEncabezado, textoHora, pieTarjeta, textoDestinos, nombreTipo,
  partirKpi, limiteRecarga,
} from "../../app/js/logica.js";

// 3-dic-2026 19:00 en CDMX (UTC-6)
const ahora = new Date("2026-12-04T01:00:00Z");

const card = (id, fecha, estado = "reenviada", extra = {}) => ({ id, fecha, estado, destinos: [], ...extra });

test("tarjetaPanel: la por_reenviar de fecha más reciente aunque haya otra más nueva", () => {
  const cards = [
    card("reenviada-nueva", "2026-12-04T00:50:00Z"),
    card("pendiente-vieja", "2026-12-01T00:46:00Z", "por_reenviar"),
    card("pendiente-reciente", "2026-12-03T00:34:00Z", "por_reenviar"),
    card("aviso", "2026-12-03T23:00:00Z", "aviso"),
  ];
  assert.equal(tarjetaPanel(cards).id, "pendiente-reciente");
  // no depende del orden recibido
  assert.equal(tarjetaPanel([...cards].reverse()).id, "pendiente-reciente");
});

test("tarjetaPanel: sin por_reenviar cae en la más reciente; vacía da null", () => {
  const cards = [card("a", "2026-12-02T10:00:00Z"), card("b", "2026-12-03T10:00:00Z", "aviso"), card("c", "2026-12-01T10:00:00Z")];
  assert.equal(tarjetaPanel(cards).id, "b");
  assert.equal(tarjetaPanel([]), null);
  assert.equal(tarjetaPanel(undefined), null);
  // empate: se queda la primera (la API ya ordena por fecha y luego id)
  assert.equal(tarjetaPanel([card("x", "2026-12-02T10:00:00Z", "por_reenviar"), card("y", "2026-12-02T10:00:00Z", "por_reenviar")]).id, "x");
});

test("textoEncabezado: día largo de CDMX y contador", () => {
  assert.equal(textoEncabezado(ahora, 2), "Jueves 3 dic · 2 por reenviar");
  assert.equal(textoEncabezado(ahora, 1), "Jueves 3 dic · 1 por reenviar");
  assert.equal(textoEncabezado(ahora, 0), "Jueves 3 dic · nada por reenviar");
  // 23:59 del 3-dic en CDMX ya es 4-dic en UTC
  assert.equal(textoEncabezado(new Date("2026-12-04T05:59:00Z"), 5), "Jueves 3 dic · 5 por reenviar");
  assert.equal(textoEncabezado(new Date("2026-12-04T06:00:00Z"), 5), "Viernes 4 dic · 5 por reenviar");
  assert.equal(textoEncabezado(new Date("2026-12-02T18:00:00Z"), 3), "Miércoles 2 dic · 3 por reenviar");
});

test("textoHora: hora de CDMX en 24 h", () => {
  assert.equal(textoHora("2026-12-04T00:38:00Z"), "18:38");
  assert.equal(textoHora("2026-12-03T13:58:00Z"), "07:58");
});

test("pieTarjeta: pendiente con un destino o con varios grupos", () => {
  const uno = card("q", "2026-11-30T19:34:00Z", "por_reenviar", { destinos: [{ destino: "Oficina Centro", marcado_en: null }] });
  assert.deepEqual(pieTarjeta(uno, ahora), { estado: "pendiente", texto: "Oficina Centro", cuando: "lun 13:34" });
  const tres = card("b", "2026-12-01T00:46:00Z", "por_reenviar", {
    destinos: [{ destino: "A", marcado_en: null }, { destino: "B", marcado_en: null }, { destino: "C", marcado_en: null }],
  });
  assert.deepEqual(pieTarjeta(tres, ahora), { estado: "pendiente", texto: "3 grupos", cuando: "lun 18:46" });
});

test("pieTarjeta: progreso parcial", () => {
  const c = card("b", "2026-12-01T00:46:00Z", "por_reenviar", {
    destinos: [{ destino: "A", marcado_en: "2026-12-01T02:00:00Z" }, { destino: "B", marcado_en: null }, { destino: "C", marcado_en: null }],
  });
  assert.deepEqual(pieTarjeta(c, ahora), { estado: "parcial", texto: "1 de 3", cuando: "lun 18:46" });
});

test("pieTarjeta: reenviado con el día de la última marca en CDMX", () => {
  const c = (marcas) => card("s", "2026-12-02T03:43:00Z", "reenviada", { destinos: marcas.map((m, i) => ({ destino: `G${i}`, marcado_en: m })) });
  // 2-dic 21:00 CDMX = 3-dic 03:00Z (en UTC sería otro día)
  assert.deepEqual(pieTarjeta(c(["2026-12-03T03:00:00Z"]), ahora), { estado: "reenviado", texto: "Reenviado", cuando: "ayer" });
  assert.deepEqual(pieTarjeta(c(["2026-12-01T20:00:00Z", "2026-12-03T20:00:00Z"]), ahora), { estado: "reenviado", texto: "Reenviado", cuando: "hoy" });
  assert.deepEqual(pieTarjeta(c(["2026-12-01T20:00:00Z"]), ahora), { estado: "reenviado", texto: "Reenviado", cuando: "mar" });
  assert.deepEqual(pieTarjeta(c(["2026-11-20T20:00:00Z"]), ahora), { estado: "reenviado", texto: "Reenviado", cuando: "20 nov" });
});

test("pieTarjeta: aviso y tarjeta sin destinos", () => {
  assert.deepEqual(pieTarjeta(card("a", "2026-12-03T13:58:00Z", "aviso"), ahora), { estado: "aviso", texto: "Solo para ti", cuando: "Hoy 07:58" });
  assert.deepEqual(pieTarjeta(card("x", "2026-12-03T13:58:00Z", "por_reenviar"), ahora), { estado: "pendiente", texto: "", cuando: "Hoy 07:58" });
});

test("textoDestinos", () => {
  const con = (nombres, estado = "por_reenviar") => ({ estado, destinos: nombres.map((destino) => ({ destino, marcado_en: null })) });
  assert.equal(textoDestinos(con(["Grupo Norte"]), "Va para"), "Va para Grupo Norte");
  assert.equal(textoDestinos(con(["Equipo Lima", "Distribuidores Sur", "Oficina Centro"]), "Para"), "Para Equipo Lima, Distribuidores Sur, Oficina Centro");
  assert.equal(textoDestinos(con(["Elegir al reenviar"]), "Va para"), "Eliges el grupo al reenviar");
  assert.equal(textoDestinos(con([], "aviso"), "Para"), "Solo para ti");
  assert.equal(textoDestinos(con([]), "Para"), "");
});

test("nombreTipo: el nombre de la config o el id legible", () => {
  const tipos = [{ id: "budget", nombre: "Budget" }, { id: "radiografia", nombre: "Radiografía" }];
  assert.equal(nombreTipo("radiografia", tipos), "Radiografía");
  assert.equal(nombreTipo("tmr_resumen", tipos), "tmr resumen");
  assert.equal(nombreTipo("otros", null), "otros");
});

test("partirKpi: lo primero va grande y el resto aparte", () => {
  assert.deepEqual(partirKpi("92% · +4 pts vs domingo"), { principal: "92%", resto: "+4 pts vs domingo" });
  assert.deepEqual(partirKpi("Budget X: 92% · +4 pts vs D · semana 49"), { principal: "Budget X: 92%", resto: "+4 pts vs D · semana 49" });
  assert.deepEqual(partirKpi("6 / 28"), { principal: "6 / 28", resto: "" });
  assert.equal(partirKpi(null), null);
  assert.equal(partirKpi("  "), null);
});

test("limiteRecarga: conserva lo ya cargado, entre 30 y 100", () => {
  assert.equal(limiteRecarga(0), 30);
  assert.equal(limiteRecarga(30), 30);
  assert.equal(limiteRecarga(45), 45);
  assert.equal(limiteRecarga(250), 100);
});

import { accionReenviar, precargaTras } from "../../app/js/logica.js";

const archivo = { name: "corte.pdf" }; // a la lógica le basta un objeto

test("accionReenviar: con varios destinos o sin detalle, va al detalle", () => {
  assert.equal(accionReenviar({ destinos: 3, detalle: "listo", precarga: { archivos: [archivo], fallo: false } }), "detalle");
  assert.equal(accionReenviar({ destinos: 1, detalle: "fallo", precarga: null }), "detalle");
});

test("accionReenviar: espera al detalle y a la precarga", () => {
  assert.equal(accionReenviar({ destinos: 1, detalle: "cargando", precarga: null }), "esperar");
  assert.equal(accionReenviar({ destinos: 1, detalle: "listo", precarga: null }), "esperar");
  assert.equal(accionReenviar({ destinos: 1, detalle: "listo", precarga: { archivos: null, fallo: false } }), "esperar");
});

test("accionReenviar: comparte si hay archivos (o solo el pie) y cae en el respaldo si la precarga falló", () => {
  assert.equal(accionReenviar({ destinos: 1, detalle: "listo", precarga: { archivos: [archivo], fallo: false } }), "compartir");
  assert.equal(accionReenviar({ destinos: 1, detalle: "listo", precarga: { archivos: [], fallo: false } }), "compartir");
  assert.equal(accionReenviar({ destinos: 1, detalle: "listo", precarga: { archivos: null, fallo: true } }), "respaldo");
  // con archivos válidos gana compartir aunque quede una marca de fallo
  assert.equal(accionReenviar({ destinos: 1, detalle: "listo", precarga: { archivos: [archivo], fallo: true } }), "compartir");
});

test("precargaTras: un fallo pasajero se recupera y nunca tapa archivos buenos", () => {
  const accion = (precarga) => accionReenviar({ destinos: 1, detalle: "listo", precarga });
  // iOS corta el fetch al irse a WhatsApp; al volver, la recarga baja bien → compartir
  let p = precargaTras(null, null);
  assert.deepEqual(p, { archivos: null, fallo: true });
  assert.equal(accion(p), "respaldo");
  p = precargaTras(p, [archivo]);
  assert.deepEqual(p, { archivos: [archivo], fallo: false });
  assert.equal(accion(p), "compartir");
  // con archivos listos, un fallo posterior (p. ej. al volver a bajar tras salir de la memoria) sigue en compartir
  p = precargaTras({ id: "c1", clave: "u", ...p }, null);
  assert.deepEqual(p, { archivos: [archivo], fallo: false });
  assert.equal(accion(p), "compartir");
});

// Fotos en WhatsApp (7-dic-2026)
import { partesReenvio, etiquetaDocumentos } from "../../app/js/logica.js";

const png = (nombre) => ({ nombre, mime: "image/png" });
const pdfCorte = { nombre: "Corte.pdf", mime: "application/pdf" };
const htmlDash = { nombre: "dash.html", mime: "text/html" };

test("partesReenvio: imágenes por un lado y lo demás por otro, en el orden de la tarjeta", () => {
  const p = partesReenvio([png("01.png"), pdfCorte, png("02.png"), htmlDash]);
  assert.deepEqual(p.imagenes.map((a) => a.nombre), ["01.png", "02.png"]);
  assert.deepEqual(p.documentos.map((a) => a.nombre), ["Corte.pdf", "dash.html"]);
  assert.equal(p.separado, true);
});

test("partesReenvio: solo se separa si hay de las dos; el HTML apagado no cuenta; sirve con File", () => {
  assert.equal(partesReenvio([png("01.png"), png("02.png")]).separado, false);
  assert.equal(partesReenvio([pdfCorte]).separado, false);
  assert.equal(partesReenvio([png("01.png"), htmlDash]).separado, true);
  assert.equal(partesReenvio([png("01.png"), htmlDash], new Set(["dash.html"])).separado, false);
  assert.equal(partesReenvio(undefined).separado, false);
  const f = partesReenvio([new File(["x"], "a.png", { type: "image/png" }), new File(["x"], "b.pdf", { type: "application/pdf" })]);
  assert.deepEqual([f.imagenes.length, f.documentos.length], [1, 1]);
});

test("etiquetaDocumentos: «Reenviar PDF» si hay un PDF; si no, «Reenviar archivos»", () => {
  assert.equal(etiquetaDocumentos([pdfCorte, htmlDash]), "Reenviar PDF");
  assert.equal(etiquetaDocumentos([htmlDash]), "Reenviar archivos");
});

test("accionReenviar: una tarjeta con imágenes y PDF se reenvía desde el detalle, con sus dos botones", () => {
  const precarga = { archivos: [archivo], fallo: false };
  assert.equal(accionReenviar({ destinos: 1, detalle: "listo", precarga, separado: true }), "detalle");
  assert.equal(accionReenviar({ destinos: 1, detalle: "listo", precarga, separado: false }), "compartir");
  assert.equal(accionReenviar({ destinos: 1, detalle: "cargando", precarga: null, separado: false }), "esperar");
});

import { marcasAMano, textoAMano, progresoDestinos as progresoConMano } from "../../app/js/logica.js";

test("marcado a mano: la tarjeta del mosaico y el progreso dicen cómo se marcó", () => {
  const hecho = (destino, por) => ({ destino, marcado_en: "2026-12-01T02:00:00Z", marcado_por: por });
  const todas = card("m1", "2026-12-01T00:46:00Z", "reenviada", { destinos: [hecho("A", "mano"), hecho("B", "mano")] });
  const una = card("m2", "2026-12-01T00:46:00Z", "reenviada", { destinos: [hecho("A", "app"), hecho("B", "mano"), hecho("C", "app")] });
  const ninguna = card("m3", "2026-12-01T00:46:00Z", "reenviada", { destinos: [hecho("A", "app")] });
  assert.deepEqual(marcasAMano(todas), { aMano: 2, todas: true });
  assert.deepEqual(marcasAMano(una), { aMano: 1, todas: false });
  assert.deepEqual(marcasAMano(ninguna), { aMano: 0, todas: false });
  assert.deepEqual([todas, una, ninguna].map(textoAMano), ["Marcado a mano", "1 a mano", ""]);
  assert.equal(pieTarjeta(todas, ahora).texto, "Marcado a mano");
  assert.equal(pieTarjeta(una, ahora).texto, "Reenviado · 1 a mano");
  assert.equal(pieTarjeta(ninguna, ahora).texto, "Reenviado");
  assert.equal(pieTarjeta(todas, ahora).estado, "reenviado");
  assert.equal(progresoConMano(todas).texto, "✓ Marcado a mano");
  assert.equal(progresoConMano(una).texto, "✓ Reenviado");
  // Una pendiente con un destino a mano todavía no dice nada: sigue en "1 de 2".
  const parcial = card("m4", "2026-12-01T00:46:00Z", "por_reenviar", { destinos: [hecho("A", "mano"), { destino: "B", marcado_en: null }] });
  assert.equal(pieTarjeta(parcial, ahora).texto, "1 de 2");
  // La del portal marcada a mano sigue diciendo "Hecha".
  assert.equal(pieTarjeta({ ...todas, tipo: "portal" }, ahora).texto, "Hecha");
});

// Grupos de la bandeja (12-dic-2026)
test("grupoDeTipo y tiposDeGrupo: el grupo sale de la config; sin él, Otros", async () => {
  const { grupoDeTipo, tiposDeGrupo } = await import("../../app/js/logica.js");
  const tipos = [
    { id: "budget", nombre: "Budget", grupo: "Reportes CHASEP" },
    { id: "compras", nombre: "Compras", grupo: "Reportes CHASEP" },
    { id: "smartick", nombre: "Smartick", grupo: "Smartick" },
    { id: "kof", nombre: "KOF", grupo: "  " },
    { id: "nuevo", nombre: "Nuevo" },
  ];
  assert.equal(grupoDeTipo("budget", tipos), "Reportes CHASEP");
  assert.equal(grupoDeTipo("kof", tipos), "Otros", "un grupo en blanco cuenta como sin grupo");
  assert.equal(grupoDeTipo("nuevo", tipos), "Otros");
  assert.equal(grupoDeTipo("desconocido", tipos), "Otros");
  assert.equal(grupoDeTipo("budget", null), "Otros", "sin config todavía");
  assert.deepEqual(tiposDeGrupo("Reportes CHASEP", tipos), ["budget", "compras"]);
  assert.deepEqual(tiposDeGrupo("Otros", tipos), ["kof", "nuevo"]);
  assert.deepEqual(tiposDeGrupo("No existe", tipos), []);
});

test("gruposBandeja: suma por grupo, toma la última más reciente y ordena por ella", async () => {
  const { gruposBandeja } = await import("../../app/js/logica.js");
  const tipos = [
    { id: "budget", grupo: "Reportes CHASEP" }, { id: "compras", grupo: "Reportes CHASEP" },
    { id: "smartick", grupo: "Smartick" }, { id: "tmr_flyer", grupo: "TMR" }, { id: "kof" },
  ];
  const u = (id, fecha) => ({ id, titulo: `T ${id}`, fecha });
  const g = gruposBandeja([
    { tipo: "budget", n: 3, nuevos: 1, por_reenviar: 0, ultima: u("b1", "2026-12-09T23:06:00.000Z") },
    { tipo: "compras", n: 1, nuevos: 0, por_reenviar: 1, ultima: u("c1", "2026-12-10T23:56:00.000Z") },
    { tipo: "smartick", n: 11, nuevos: 0, por_reenviar: 0, ultima: u("s1", "2026-12-12T03:38:00.000Z") },
    { tipo: "tmr_flyer", n: 0, nuevos: 0, por_reenviar: 0, ultima: null },
    { tipo: "kof", n: 2, nuevos: 0, por_reenviar: 0, ultima: u("k1", "2026-12-12T03:38:00.000Z") },
  ], tipos);
  assert.deepEqual(g.map((x) => x.nombre), ["Otros", "Smartick", "Reportes CHASEP"], "empate de fecha: por nombre; sin tarjetas, sin botón");
  assert.deepEqual(g[2], { nombre: "Reportes CHASEP", tipos: ["budget", "compras"], n: 4, nuevos: 1, por_reenviar: 1, ultima: u("c1", "2026-12-10T23:56:00.000Z") });
  assert.deepEqual(gruposBandeja(null, tipos), []);
});

test("textoCuentaGrupo y textoMarcaGrupo", async () => {
  const { textoCuentaGrupo, textoMarcaGrupo } = await import("../../app/js/logica.js");
  const ahora = new Date("2026-12-12T18:00:00Z");
  assert.equal(textoCuentaGrupo({ n: 11, ultima: { fecha: "2026-12-12T15:38:00Z" } }, ahora), "11 tarjetas · Hoy 09:38");
  assert.equal(textoCuentaGrupo({ n: 1, ultima: null }, ahora), "1 tarjeta");
  assert.equal(textoMarcaGrupo({ por_reenviar: 2, nuevos: 5 }), "2 por reenviar");
  assert.equal(textoMarcaGrupo({ por_reenviar: 0, nuevos: 1 }), "1 nueva");
  assert.equal(textoMarcaGrupo({ por_reenviar: 0, nuevos: 3 }), "3 nuevas");
  assert.equal(textoMarcaGrupo({ por_reenviar: 0, nuevos: 0 }), "");
});
