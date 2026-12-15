import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SIN_DESTINO, nombreDestino, pieTarjeta, textoDestinos, textoRespaldo, textoFechaHora, progresoDetalle,
  clasificarArchivo, visorArchivos, enlaceSeguro, enlaceDeApp, linkDeAviso, mismoPie, archivosAReenviar, esPortal, textosMarca, esPrivado, NOTA_PRIVADO,
} from "../../app/js/logica.js";

// 3-dic-2026 19:00 en CDMX (UTC-6)
const ahora = new Date("2026-12-04T01:00:00Z");

test("sin destino: la cuadrícula, el panel y la lista dicen lo mismo", () => {
  const card = { fecha: "2026-12-04T00:38:00Z", estado: "por_reenviar", destinos: [{ destino: SIN_DESTINO, marcado_en: null }] };
  assert.equal(nombreDestino(SIN_DESTINO), "Eliges el grupo al reenviar");
  assert.equal(nombreDestino("Grupo Norte"), "Grupo Norte");
  assert.deepEqual(pieTarjeta(card, ahora), { estado: "pendiente", texto: "Eliges el grupo al reenviar", cuando: "Hoy 18:38" });
  assert.equal(textoDestinos(card, "Va para"), "Eliges el grupo al reenviar");
});

test("textoRespaldo: solo dice que el pie quedó copiado si se copió", () => {
  assert.equal(textoRespaldo(2, true), "No se abrió el menú Compartir: se descargan los 2 archivos y el pie queda copiado.");
  assert.equal(textoRespaldo(1, true), "No se abrió el menú Compartir: se descarga el archivo y el pie queda copiado.");
  assert.equal(textoRespaldo(0, true), "No se abrió el menú Compartir: el pie queda copiado.");
  assert.equal(textoRespaldo(2, false), "No se abrió el menú Compartir: se descargan los 2 archivos. El pie no se copió: usa Copiar pie.");
  assert.equal(textoRespaldo(0, false), "No se abrió el menú Compartir. El pie no se copió: usa Copiar pie.");
  // mientras no se sabe, no promete nada
  assert.equal(textoRespaldo(2, null), "No se abrió el menú Compartir: se descargan los 2 archivos.");
  assert.equal(textoRespaldo(0, null), "No se abrió el menú Compartir.");
});

test("textoFechaHora: siempre con la hora de CDMX", () => {
  assert.equal(textoFechaHora("2026-12-04T00:38:00Z", ahora), "Hoy 18:38");
  assert.equal(textoFechaHora("2026-12-03T03:43:00Z", ahora), "Ayer 21:43");
  assert.equal(textoFechaHora("2026-12-01T00:46:00Z", ahora), "lun 18:46");
  // una importada marca con su `generado`: 9-nov 18:20 CDMX (10-nov en UTC)
  assert.equal(textoFechaHora("2026-11-10T00:20:18Z", ahora), "9 nov 18:20");
  // una fecha futura (la de un evento) también lleva la hora
  assert.equal(textoFechaHora("2026-12-06T02:00:00Z", ahora), "5 dic 20:00");
});

test("progresoDetalle: 'h de t' con varios destinos; con uno, nada", () => {
  const con = (marcas) => ({ destinos: marcas.map((m, i) => ({ destino: `G${i}`, marcado_en: m })) });
  assert.equal(progresoDetalle(con(["x", null, null])), "1 de 3");
  assert.equal(progresoDetalle(con([null, null, null])), "0 de 3");
  assert.equal(progresoDetalle(con(["x", "y", "z"])), "3 de 3");
  assert.equal(progresoDetalle(con([null])), "");
  assert.equal(progresoDetalle(con([])), "");
});

test("clasificarArchivo: por tipo MIME y, si no, por extensión", () => {
  assert.equal(clasificarArchivo({ nombre: "V3.png", mime: "image/png" }), "imagen");
  assert.equal(clasificarArchivo({ nombre: "corte.pdf", mime: "application/pdf" }), "pdf");
  assert.equal(clasificarArchivo({ nombre: "CORTE.PDF", mime: "application/octet-stream" }), "pdf");
  assert.equal(clasificarArchivo({ nombre: "tablero.html", mime: "text/html" }), "html");
  assert.equal(clasificarArchivo({ nombre: "nota.txt", mime: "text/plain; charset=utf-8" }), "texto");
  assert.equal(clasificarArchivo({ nombre: "datos.xlsx", mime: "application/vnd.ms-excel" }), "otro");
  assert.equal(clasificarArchivo({ nombre: "pdf", mime: "" }), "otro");
});

test("visorArchivos: imágenes en tira; la miniatura va con el primer PDF solo si no hay imágenes", () => {
  const a = (nombre, mime) => ({ nombre, mime, bytes: 1, url: `http://localhost:8787/f/${nombre}` });
  const conImagenes = visorArchivos({
    miniatura: "http://localhost:8787/f/mini",
    lista_archivos: [a("1.png", "image/png"), a("2.png", "image/png"), a("c.pdf", "application/pdf"), a("t.html", "text/html")],
  });
  assert.deepEqual(conImagenes.imagenes.map((x) => x.nombre), ["1.png", "2.png"]);
  assert.deepEqual(conImagenes.filas.map((f) => [f.archivo.nombre, f.tipo, f.miniatura]), [["c.pdf", "pdf", null], ["t.html", "html", null]]);

  const soloPdf = visorArchivos({
    miniatura: "http://localhost:8787/f/mini",
    lista_archivos: [a("a.pdf", "application/pdf"), a("b.pdf", "application/pdf"), a("n.txt", "text/plain")],
  });
  assert.deepEqual(soloPdf.filas.map((f) => [f.archivo.nombre, f.tipo, f.miniatura]), [
    ["a.pdf", "pdf", "http://localhost:8787/f/mini"], ["b.pdf", "pdf", null], ["n.txt", "texto", null],
  ]);
  assert.deepEqual(visorArchivos({ miniatura: null, lista_archivos: [a("a.pdf", "application/pdf")] }).filas[0].miniatura, null);
  assert.deepEqual(visorArchivos({}), { imagenes: [], filas: [] });
});

test("enlaceDeApp: solo los esquemas de la lista (Jump Desktop)", () => {
  assert.deepEqual(enlaceDeApp("jump://"), { href: "jump://", texto: "Abrir Jump Desktop" });
  assert.deepEqual(enlaceDeApp(" jump://?host=equipo.local&protocol=fluid "),
    { href: "jump://?host=equipo.local&protocol=fluid", texto: "Abrir Jump Desktop" });
  for (const no of ["https://ejemplo.com/", "javascript:alert(1)", "data:text/html,hola", "tel:5555", "sms:1", "otra://x", "jump", "", null]) {
    assert.equal(enlaceDeApp(no), null, String(no));
  }
  // Un link de app no es un dashboard: no sale el botón "Abrir dashboard".
  assert.equal(enlaceSeguro("jump://?host=equipo.local"), null);
});

test("enlaceDeApp: de Atajos, solo correr un atajo por su nombre", () => {
  const atajo = "shortcuts://run-shortcut?name=Entrar%20al%20portal";
  assert.deepEqual(enlaceDeApp(atajo), { href: atajo, texto: "Abrir atajo" });
  for (const no of ["shortcuts://", "shortcuts://create-shortcut", "shortcuts://import-shortcut?url=https://ejemplo.com/x", "shortcuts:run-shortcut?name=x"]) {
    assert.equal(enlaceDeApp(no), null, no);
  }
  assert.equal(enlaceSeguro(atajo), null);
});

test("tarjeta del portal: pendiente o hecha, nunca \"por reenviar\"", () => {
  const pendiente = { tipo: "portal", fecha: "2026-12-04T00:38:00Z", estado: "por_reenviar", destinos: [{ destino: "Portal Hycite", marcado_en: null }] };
  const hecha = { ...pendiente, estado: "reenviada", destinos: [{ destino: "Portal Hycite", marcado_en: "2026-12-04T00:50:00Z" }] };
  assert.equal(esPortal(pendiente), true);
  assert.equal(esPortal({ tipo: "avisos" }), false);
  assert.equal(esPortal(null), false);
  assert.equal(textoDestinos(pendiente, "Va para"), "Pendiente hasta que entres al portal");
  assert.equal(textoDestinos(hecha, "Va para"), "Hecha");
  assert.deepEqual(pieTarjeta(pendiente, ahora), { estado: "pendiente", texto: "Pendiente", cuando: "Hoy 18:38" });
  assert.deepEqual(pieTarjeta(hecha, ahora), { estado: "reenviado", texto: "Hecha", cuando: "hoy" });
  assert.deepEqual(textosMarca("Portal Hycite", "Hoy 18:50", true),
    { nombre: "Hecha", etiqueta: "Hecha, Hoy 18:50. Quitar la marca", pregunta: "¿Quitar la marca? Volverá a quedar pendiente." });
  // Las demás siguen igual.
  assert.equal(textosMarca("Grupo Norte", "Hoy 18:50").nombre, "Grupo Norte");
});

test("seccionPortal: pendiente, ya entraste o cerrada por la tarjeta de otro día", async () => {
  const { seccionPortal } = await import("../../app/js/logica.js");
  const con = (estado, marcado_por) => ({
    tipo: "portal", estado, destinos: [{ destino: "Portal Hycite", marcado_en: marcado_por ? "2026-12-15T15:30:00Z" : null, marcado_por }],
  });
  assert.deepEqual(seccionPortal(con("por_reenviar", null)),
    { titulo: "Pendiente", nota: "Se marca sola cuando llega el corte. Mientras, sigue pendiente." });
  assert.deepEqual(seccionPortal(con("reenviada", "corte")), { titulo: "Ya entraste", nota: null });
  assert.deepEqual(seccionPortal(con("reenviada", "app")), { titulo: "Ya entraste", nota: null });
  assert.deepEqual(seccionPortal(con("reenviada", "portal")),
    { titulo: "Cerrada", nota: "La cerró la tarjeta del portal de un día después. La pendiente es la más nueva." });
  // Una respuesta guardada de antes, sin `marcado_por`, se lee como hasta ahora.
  assert.deepEqual(seccionPortal({ tipo: "portal", estado: "reenviada", destinos: [{ destino: "Portal Hycite", marcado_en: "2026-12-15T15:30:00Z" }] }),
    { titulo: "Ya entraste", nota: null });
});

test("enlaceSeguro: solo http y https", () => {
  assert.equal(enlaceSeguro("https://ejemplo.github.io/tablero/"), "https://ejemplo.github.io/tablero/");
  assert.equal(enlaceSeguro("  http://ejemplo.com/a?b=1 "), "http://ejemplo.com/a?b=1");
  // La vista después del # (un corte que no es el que abre el dashboard) llega igual al botón.
  assert.equal(enlaceSeguro("https://ejemplo.github.io/tablero/#per=data%2Fcompras%2F2026-12.json"),
    "https://ejemplo.github.io/tablero/#per=data%2Fcompras%2F2026-12.json");
  assert.equal(enlaceSeguro("javascript:alert(1)"), null);
  assert.equal(enlaceSeguro("data:text/html,hola"), null);
  assert.equal(enlaceSeguro("no es un link"), null);
  assert.equal(enlaceSeguro(""), null);
  assert.equal(enlaceSeguro(null), null);
});

test("mismoPie: compara en NFC, como lo guarda el Worker", () => {
  assert.equal(mismoPie("Corte del día", "Corte del día"), true);
  assert.equal(mismoPie("Mañana", "Mañana"), true);
  assert.equal(mismoPie("Corte", "Corte "), false);
  assert.equal(mismoPie(null, ""), true);
});

test("textosMarca: la fila sin grupo ya reenviada dice «Reenviado» y su pregunta se lee bien", async () => {
  const { textosMarca } = await import("../../app/js/logica.js");
  assert.deepEqual(textosMarca(SIN_DESTINO, "Hoy 18:38"), {
    nombre: "Reenviado",
    etiqueta: "Reenviado, Hoy 18:38. Quitar la marca",
    pregunta: "¿Quitar la marca de este envío? Volverá a quedar por reenviar.",
  });
  assert.deepEqual(textosMarca("Grupo Norte", "Ayer 21:43"), {
    nombre: "Grupo Norte",
    etiqueta: "Reenviado a Grupo Norte, Ayer 21:43. Quitar la marca",
    pregunta: "¿Quitar la marca de Grupo Norte? Volverá a quedar por reenviar.",
  });
});

test("archivosAReenviar: va todo, el HTML también; lo apagado se queda fuera, en su orden", () => {
  const lista = [{ nombre: "a.png", mime: "image/png" }, { nombre: "d.html", mime: "text/html" }, { nombre: "b.pdf", mime: "application/pdf" }];
  assert.deepEqual(archivosAReenviar(lista).map((a) => a.nombre), ["a.png", "d.html", "b.pdf"]);
  assert.deepEqual(archivosAReenviar(lista, new Set()).map((a) => a.nombre), ["a.png", "d.html", "b.pdf"]);
  assert.deepEqual(archivosAReenviar(lista, new Set(["d.html"])).map((a) => a.nombre), ["a.png", "b.pdf"]);
  assert.deepEqual(archivosAReenviar(null), []);
  // También con File (name/type), como los precargados.
  const files = [new File(["x"], "d.html", { type: "text/html" }), new File(["x"], "b.pdf", { type: "application/pdf" })];
  assert.deepEqual(archivosAReenviar(files).map((f) => f.name), ["d.html", "b.pdf"]);
  assert.deepEqual(archivosAReenviar(files, new Set(["d.html"])).map((f) => f.name), ["b.pdf"]);
});

// ---------- Confirmación de Vanessa (Fase 2) ----------
import { textoConfirmacion } from "../../app/js/logica.js";

test("textoConfirmacion: nada si la tarjeta no pide confirmación", () => {
  assert.equal(textoConfirmacion({ confirmacion: false, confirmacion_estado: null }), null);
});

test("textoConfirmacion: pendiente, confirmada y con corrección", () => {
  const ahora = new Date("2026-12-14T20:00:00-06:00");
  assert.equal(textoConfirmacion({ confirmacion: true, confirmacion_estado: null }, ahora), "⏳ Falta que Vanessa confirme");
  assert.equal(
    textoConfirmacion({ confirmacion: true, confirmacion_estado: { resultado: "ok", en: "2026-12-14T18:05:00-06:00", comentario: null } }, ahora),
    "✅ Confirmado por Vanessa · hoy 6:05 pm".replace("hoy 6:05 pm", textoFechaHoraEsperado("2026-12-14T18:05:00-06:00", ahora)),
  );
  assert.equal(
    textoConfirmacion({ confirmacion: true, confirmacion_estado: { resultado: "corregir", en: "2026-12-14T18:05:00-06:00", comentario: "Falta el bono" } }, ahora),
    "✏️ Vanessa pide corrección: Falta el bono",
  );
});

import { textoFechaHora as textoFechaHoraEsperado } from "../../app/js/logica.js";

// ---------- Avisos en este equipo (Fase 2) ----------
import { estadoAvisos, textoEquipo, llaveAplicacion } from "../../app/js/logica.js";

test("estadoAvisos: iPhone sin instalar pide agregarla a la pantalla de inicio", () => {
  assert.equal(estadoAvisos({ soporte: false, instalada: false, ios: true, permiso: "default", suscrito: false }), "instalar");
});

test("estadoAvisos: sin soporte, bloqueado, activo y listo para activar", () => {
  assert.equal(estadoAvisos({ soporte: false, instalada: true, ios: false, permiso: "default", suscrito: false }), "sin_soporte");
  assert.equal(estadoAvisos({ soporte: true, instalada: true, ios: true, permiso: "denied", suscrito: false }), "bloqueado");
  assert.equal(estadoAvisos({ soporte: true, instalada: true, ios: true, permiso: "granted", suscrito: true }), "activo");
  assert.equal(estadoAvisos({ soporte: true, instalada: true, ios: true, permiso: "granted", suscrito: false }), "activar");
  assert.equal(estadoAvisos({ soporte: true, instalada: false, ios: false, permiso: "default", suscrito: false }), "activar");
});

test("textoEquipo: nombre, marca de este equipo y último aviso", () => {
  const ahora = new Date("2026-12-14T20:00:00-06:00");
  assert.equal(textoEquipo({ equipo: "iPhone", este: true, ultimo_ok: null }, ahora), "iPhone · este equipo");
  assert.match(textoEquipo({ equipo: "Mac mini", este: false, ultimo_ok: "2026-12-14T18:05:00-06:00" }, ahora), /^Mac mini · último aviso /);
});

test("textoSesion: equipo, marca de este equipo y último uso (o cuándo se abrió)", async () => {
  const { textoSesion } = await import("../../app/js/logica.js");
  const ahora = new Date("2026-12-07T22:30:00-06:00");
  assert.equal(textoSesion({ equipo: "iPhone", esta: 1, creado: "2026-12-07T08:00:00-06:00", ultimo_uso: "2026-12-07T21:02:00-06:00" }, ahora),
    "iPhone · este equipo · último uso Hoy 21:02");
  assert.equal(textoSesion({ equipo: "Mac", esta: 0, creado: "2026-12-06T09:15:00-06:00", ultimo_uso: null }, ahora), "Mac · abierta Ayer 09:15");
  assert.equal(textoSesion({ esta: 0, creado: "2026-12-07T09:15:00-06:00", ultimo_uso: null }, ahora), "Equipo · abierta Hoy 09:15");
});

test("llaveAplicacion: base64url de 65 bytes a Uint8Array", () => {
  const b = new Uint8Array(65).map((_, i) => i);
  const texto = Buffer.from(b).toString("base64url");
  assert.deepEqual([...llaveAplicacion(texto)], [...b]);
});

import { hashEndpoint, marcarEste } from "../../app/js/logica.js";

test("hashEndpoint: SHA-256 hex, igual que el endpoint_hash del Worker", async () => {
  const { createHash } = await import("node:crypto");
  const ep = "https://web.push.apple.com/abc";
  assert.equal(await hashEndpoint(ep), createHash("sha256").update(ep).digest("hex"));
});

test("marcarEste: este equipo es el del endpoint de este navegador, no el de la passkey", () => {
  const equipos = [{ endpoint_hash: "a", equipo: "iPhone", este: true }, { endpoint_hash: "b", equipo: "Mac", este: true }];
  const r = marcarEste(equipos, "b");
  assert.deepEqual(r.equipos.map((e) => e.este), [false, true]);
  assert.equal(r.suscrito, true);
  const sin = marcarEste(equipos, null);
  assert.deepEqual(sin.equipos.map((e) => e.este), [false, false]);
  assert.equal(sin.suscrito, false);
  // Quitado desde otro equipo: el navegador sigue suscrito pero el servidor ya no lo tiene → no está activo.
  assert.equal(marcarEste(equipos, "zzz").suscrito, false);
});

import { conLimite } from "../../app/js/logica.js";

test("conLimite: devuelve lo de la promesa si llega a tiempo", async () => {
  assert.equal(await conLimite(Promise.resolve(7), 50), 7);
});

test("conLimite: una promesa que nunca termina falla al vencer el límite", async () => {
  await assert.rejects(conLimite(new Promise(() => {}), 20), /Tardó demasiado/);
});

import { pieConLinkVanessa } from "../../app/js/logica.js";

test("pieConLinkVanessa: cambia la línea del link viejo por el nuevo", () => {
  const pie = "Vane, te comparto…\n\nConfírmame aquí: https://w.dev/q/viejo123\nGracias";
  assert.equal(pieConLinkVanessa(pie, "https://w.dev/q/nuevo456"), "Vane, te comparto…\n\nConfírmame aquí: https://w.dev/q/nuevo456\nGracias");
});

test("pieConLinkVanessa: si el pie no trae link, lo agrega al final", () => {
  assert.equal(pieConLinkVanessa("Vane, te comparto…\n", "https://w.dev/q/n"), "Vane, te comparto…\n\nConfírmame aquí: https://w.dev/q/n");
  assert.equal(pieConLinkVanessa("", "https://w.dev/q/n"), "Confírmame aquí: https://w.dev/q/n");
});

test("linkDeAviso: el primer link http(s) del pie de un aviso que no trae link", () => {
  const plaud = { estado: "aviso", link: null,
    pie: "🎙️ *Nueva nota:* Planeación brindis\n5 acciones listas para revisar\n👉 https://claude.ai/artifact/WtyCrr5Hm" };
  assert.equal(linkDeAviso(plaud), "https://claude.ai/artifact/WtyCrr5Hm");
  // Sin la puntuación ni las marcas de WhatsApp que lo cierran; con dos, el primero.
  assert.equal(linkDeAviso({ estado: "aviso", pie: "Mira (https://ejemplo.com/a?b=1). Y luego https://otro.com" }), "https://ejemplo.com/a?b=1");
  assert.equal(linkDeAviso({ estado: "aviso", pie: "*https://ejemplo.com/x*" }), "https://ejemplo.com/x");
});

test("linkDeAviso: solo en avisos, y nunca si la tarjeta ya trae su link", () => {
  const pie = "Texto https://ejemplo.com/a";
  assert.equal(linkDeAviso({ estado: "por_reenviar", pie }), null); // ahí el pie es lo que se reenvía: su link no es un botón
  assert.equal(linkDeAviso({ estado: "reenviada", pie }), null);
  assert.equal(linkDeAviso({ estado: "aviso", link: "https://tablero.com/", pie }), null); // ya sale "Abrir dashboard"
  assert.equal(linkDeAviso({ estado: "aviso", pie: "sin link" }), null);
  assert.equal(linkDeAviso({ estado: "aviso", pie: "javascript:alert(1) ftp://x.com" }), null);
  assert.equal(linkDeAviso({ estado: "aviso", pie: null }), null);
  assert.equal(linkDeAviso(null), null);
});

test("textosMarca: un destino marcado a mano lo dice en su etiqueta; sin grupo, también en el nombre", async () => {
  const { textosMarca } = await import("../../app/js/logica.js");
  assert.deepEqual(textosMarca("Grupo Norte", "Hoy 18:50", false, true), {
    nombre: "Grupo Norte",
    etiqueta: "Grupo Norte, marcado a mano, Hoy 18:50. Quitar la marca",
    pregunta: "¿Quitar la marca de Grupo Norte? Volverá a quedar por reenviar.",
  });
  assert.deepEqual(textosMarca(SIN_DESTINO, "Hoy 18:38", false, true), {
    nombre: "Marcado a mano",
    etiqueta: "Marcado a mano, Hoy 18:38. Quitar la marca",
    pregunta: "¿Quitar la marca de este envío? Volverá a quedar por reenviar.",
  });
  // La del portal no cambia: su marca a mano es "Marcar como hecha".
  assert.equal(textosMarca("Portal Hycite", "Hoy 18:50", true, true).nombre, "Hecha");
});

import { textoBotonLink } from "../../app/js/logica.js";

test("textoBotonLink: el link_boton del meta manda; sin él, «Abrir dashboard»", () => {
  assert.equal(textoBotonLink({ link: "https://a.com/", link_boton: "Ver grabación" }), "Ver grabación");
  assert.equal(textoBotonLink({ link: "https://a.com/", link_boton: "  Ver grabación " }), "Ver grabación");
  for (const sin of [undefined, null, "", "   ", 7]) {
    assert.equal(textoBotonLink({ link: "https://a.com/", link_boton: sin }), "Abrir dashboard");
  }
  assert.equal(textoBotonLink(null), "Abrir dashboard");
});

test("Mis bonos y fondo NL es privado; los demás reportes no", () => {
  assert.equal(esPrivado({ tipo: "bonos" }), true);
  assert.equal(esPrivado({ tipo: "chasep_interno" }), false);
  assert.equal(esPrivado(null), false);
  assert.match(NOTA_PRIVADO, /solo para ti/);
});
