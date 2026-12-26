import { test } from "node:test";
import assert from "node:assert/strict";
import { leerTema, guardarTema, temaEfectivo, aplicarTema, CLAVE_TEMA, COLOR_BARRA, OPCIONES_TEMA } from "../../app/js/tema.js";

/** localStorage en memoria; con `falla` cada llamada lanza (Safari privado, cuota llena). */
function almacen(inicial = {}, { falla = false } = {}) {
  const m = new Map(Object.entries(inicial));
  return {
    m,
    getItem(k) { if (falla) throw new Error("sin almacén"); return m.has(k) ? m.get(k) : null; },
    setItem(k, v) { if (falla) throw new Error("sin almacén"); m.set(k, String(v)); },
    removeItem(k) { if (falla) throw new Error("sin almacén"); m.delete(k); },
  };
}

/** document y window de mentira: <html>, la meta theme-color y un matchMedia que se puede cambiar. */
function entorno({ guardado = null, oscuro = false, sinMeta = false, sinMatchMedia = false } = {}) {
  const atributos = new Map();
  // Como index.html: la meta de media oscura (para la carga) y la de siempre.
  const crearMeta = (content) => ({ content, setAttribute(k, v) { if (k === "content") this.content = v; } });
  const metas = sinMeta ? [] : [crearMeta(COLOR_BARRA.oscuro), crearMeta(COLOR_BARRA.claro)];
  const meta = metas[1];
  const doc = {
    documentElement: { setAttribute: (k, v) => atributos.set(k, v), getAttribute: (k) => atributos.get(k) ?? null },
    querySelector: (sel) => (sel === 'meta[name="theme-color"]' ? metas[0] ?? null : null),
    querySelectorAll: (sel) => (sel === 'meta[name="theme-color"]' ? metas : []),
  };
  const oyentes = new Set();
  const mql = {
    matches: oscuro, media: "(prefers-color-scheme: dark)",
    addEventListener: (tipo, f) => { if (tipo === "change") oyentes.add(f); },
    removeEventListener: (tipo, f) => { if (tipo === "change") oyentes.delete(f); },
  };
  const win = {
    localStorage: almacen(guardado === null ? {} : { [CLAVE_TEMA]: guardado }),
    matchMedia: sinMatchMedia ? undefined : (q) => { assert.equal(q, "(prefers-color-scheme: dark)"); return mql; },
  };
  const cambiarSistema = (valor) => { mql.matches = valor; for (const f of [...oyentes]) f({ matches: valor }); };
  return { doc, win, meta, metas, oyentes, cambiarSistema, tema: () => doc.documentElement.getAttribute("data-tema") };
}

test("leerTema: auto, claro y oscuro tal cual; lo demás (o nada) es auto", () => {
  for (const v of ["auto", "claro", "oscuro"]) assert.equal(leerTema(almacen({ [CLAVE_TEMA]: v })), v);
  for (const v of [null, "", "Oscuro", "dark", "azul", " claro"]) {
    assert.equal(leerTema(almacen(v === null ? {} : { [CLAVE_TEMA]: v })), "auto", `valor ${JSON.stringify(v)}`);
  }
});

test("leerTema: si el almacén lanza o no existe, auto", () => {
  assert.equal(leerTema(almacen({}, { falla: true })), "auto");
  assert.equal(leerTema(null), "auto");
  assert.equal(leerTema(undefined), "auto");
});

test("guardarTema: guarda las tres opciones y un valor raro como auto; nunca lanza", () => {
  const a = almacen();
  guardarTema("oscuro", a);
  assert.equal(a.m.get(CLAVE_TEMA), "oscuro");
  guardarTema("claro", a);
  assert.equal(a.m.get(CLAVE_TEMA), "claro");
  guardarTema("morado", a);
  assert.equal(a.m.get(CLAVE_TEMA), "auto");
  guardarTema("auto", a);
  assert.equal(leerTema(a), "auto");
  assert.doesNotThrow(() => guardarTema("oscuro", almacen({}, { falla: true })));
  assert.doesNotThrow(() => guardarTema("oscuro", null));
});

test("temaEfectivo: auto sigue al sistema; claro y oscuro mandan; un valor raro cuenta como auto", () => {
  assert.equal(temaEfectivo("auto", true), "oscuro");
  assert.equal(temaEfectivo("auto", false), "claro");
  assert.equal(temaEfectivo("claro", true), "claro");
  assert.equal(temaEfectivo("oscuro", false), "oscuro");
  assert.equal(temaEfectivo("raro", true), "oscuro");
  assert.equal(temaEfectivo(undefined, false), "claro");
});

test("OPCIONES_TEMA: Automático, Claro y Oscuro, en ese orden", () => {
  assert.deepEqual(OPCIONES_TEMA.map(([v, t]) => [v, t]), [["auto", "Automático"], ["claro", "Claro"], ["oscuro", "Oscuro"]]);
});

test("aplicarTema: oscuro guardado → data-tema oscuro y la barra del sistema con el fondo oscuro", () => {
  const e = entorno({ guardado: "oscuro", oscuro: false });
  assert.equal(aplicarTema(e.doc, e.win), "oscuro");
  assert.equal(e.tema(), "oscuro");
  assert.equal(e.meta.content, COLOR_BARRA.oscuro);
  assert.equal(e.oyentes.size, 0, "con preferencia fija no escucha al sistema");
});

test("aplicarTema: claro guardado gana aunque el sistema esté en oscuro", () => {
  const e = entorno({ guardado: "claro", oscuro: true });
  assert.equal(aplicarTema(e.doc, e.win), "claro");
  assert.equal(e.tema(), "claro");
  assert.equal(e.meta.content, COLOR_BARRA.claro);
  assert.deepEqual(e.metas.map((m) => m.content), [COLOR_BARRA.claro, COLOR_BARRA.claro], "la elección gana también a la meta de media oscura");
});

test("aplicarTema: auto sigue al sistema y cambia al instante cuando el sistema cambia", () => {
  const e = entorno({ guardado: null, oscuro: true });
  assert.equal(aplicarTema(e.doc, e.win), "oscuro");
  assert.equal(e.oyentes.size, 1);
  e.cambiarSistema(false);
  assert.equal(e.tema(), "claro");
  assert.equal(e.meta.content, COLOR_BARRA.claro);
  e.cambiarSistema(true);
  assert.equal(e.tema(), "oscuro");
  assert.equal(e.meta.content, COLOR_BARRA.oscuro);
});

test("aplicarTema: valor raro guardado se trata como auto", () => {
  const e = entorno({ guardado: "verde", oscuro: true });
  assert.equal(aplicarTema(e.doc, e.win), "oscuro");
  assert.equal(e.oyentes.size, 1);
});

test("aplicarTema: llamarlo varias veces no apila oyentes; al pasar a fijo deja de escuchar", () => {
  const e = entorno({ guardado: "auto", oscuro: false });
  aplicarTema(e.doc, e.win);
  aplicarTema(e.doc, e.win);
  aplicarTema(e.doc, e.win);
  assert.equal(e.oyentes.size, 1);
  guardarTema("claro", e.win.localStorage);
  aplicarTema(e.doc, e.win);
  assert.equal(e.oyentes.size, 0);
  e.cambiarSistema(true);
  assert.equal(e.tema(), "claro", "el sistema ya no manda");
});

test("aplicarTema: sin matchMedia ni meta theme-color no lanza (auto = claro)", () => {
  const e = entorno({ guardado: "auto", sinMeta: true, sinMatchMedia: true });
  assert.equal(aplicarTema(e.doc, e.win), "claro");
  assert.equal(e.tema(), "claro");
});

// app.css: la paleta oscura debe cubrir cada color de la clara, y el respaldo de @media (antes del JS) ser igual a ella.
const { readFile } = await import("node:fs/promises");
const css = await readFile(new URL("../../app/css/app.css", import.meta.url), "utf8");
function bloque(selector) {
  const i = css.indexOf(`${selector} {`);
  assert.ok(i >= 0, `falta ${selector}`);
  const cuerpo = css.slice(css.indexOf("{", i) + 1, css.indexOf("}", i));
  return new Map([...cuerpo.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}
const NO_COLOR = new Set(["--radio", "--fuente-titulo", "--fuente-texto", "--alto-barra"]);

test("app.css: cada variable de color de :root tiene su par en el modo oscuro", () => {
  const claro = bloque(":root");
  const oscuro = bloque(':root[data-tema="oscuro"]');
  const faltan = [...claro.keys()].filter((k) => !NO_COLOR.has(k) && !oscuro.has(k));
  assert.deepEqual(faltan, []);
  const sobran = [...oscuro.keys()].filter((k) => !claro.has(k));
  assert.deepEqual(sobran, [], "el modo oscuro no inventa variables que el claro no tenga");
  assert.equal(oscuro.get("--fondo"), COLOR_BARRA.oscuro);
  // Modo de día Cielo (26-dic-2026): arriba de cada pantalla va el azul de la noche, así que la barra del sistema va con él.
  assert.equal(COLOR_BARRA.claro, "#0A1A3F");
  assert.equal(bloque(':root[data-tema="claro"]').get("--fondo"), "#EEF2F8");
});

test("app.css: el respaldo de @media (prefers-color-scheme: dark) es igual al modo oscuro", () => {
  assert.deepEqual([...bloque(":root:not([data-tema])")], [...bloque(':root[data-tema="oscuro"]')]);
});

test("app.css: color-scheme sigue al tema (controles nativos, fechas y barras de scroll)", () => {
  assert.match(css, /:root \{\s*color-scheme: light;/);
  assert.match(css, /:root\[data-tema="oscuro"\] \{\s*color-scheme: dark;/);
});

test("app.css: el emblema va siempre sin fondo, en vector (26-dic-2026): uno para claro y otro para oscuro", async () => {
  const indexHtml = await readFile(new URL("../../app/index.html", import.meta.url), "utf8");
  const claro = bloque(":root");
  const oscuro = bloque(':root[data-tema="oscuro"]');
  assert.equal(claro.get("--emblema-url"), 'url("../icons/emblema-chasep.svg")');
  assert.equal(oscuro.get("--emblema-url"), 'url("../icons/emblema-chasep-oscuro.svg")');
  assert.doesNotMatch(css, /--emblema-disco|emblema\.png/);
  const regla = (sel) => css.slice(css.indexOf(`${sel} {`), css.indexOf("}", css.indexOf(`${sel} {`)));
  assert.match(regla(".marca::before"), /var\(--emblema-url\)/);
  assert.match(regla(".emblema"), /var\(--emblema-url\)/);
  assert.doesNotMatch(regla(".marca::before"), /border-radius/);
  assert.match(indexHtml, /<span class="emblema" aria-hidden="true"><\/span>/);
});

test("app.css: el fondo con resplandor y mosaico solo se pinta en oscuro", async () => {
  const indexHtml = await readFile(new URL("../../app/index.html", import.meta.url), "utf8");
  assert.equal(bloque(":root").get("--fondo-arte"), "none");
  assert.equal(bloque(':root[data-tema="oscuro"]').get("--fondo-arte"), "block");
  assert.match(css, /\.fondo-app \{[^}]*display: var\(--fondo-arte\)/);
  assert.match(indexHtml, /<div class="fondo-app" aria-hidden="true"><div><\/div><\/div>/);
});

/** Un color de app.css (#RRGGBB o rgba()) ya puesto encima de `fondo` (#RRGGBB): el vidrio se mide como se ve. */
function solido(color, fondo = "#0A1A3F") {
  const m = /^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/.exec(color);
  if (!m) return color;
  const f = [1, 3, 5].map((i) => parseInt(fondo.slice(i, i + 2), 16));
  const a = Number(m[4]);
  return "#" + [1, 2, 3].map((i) => Math.round(Number(m[i]) * a + f[i - 1] * (1 - a)).toString(16).padStart(2, "0")).join("");
}

/** Contraste WCAG entre dos colores (#RRGGBB o rgba() sobre el fondo oscuro). */
function contraste(a, b) {
  const VIDRIO = "rgba(20, 42, 92, 0.7)"; // --panel en oscuro: va sobre --fondo; lo demás translúcido va sobre el panel
  const panel = solido(VIDRIO);
  a = a === VIDRIO ? panel : solido(a, panel);
  b = b === VIDRIO ? panel : solido(b, panel);
  const lum = (hex) => {
    const [r, g, b2] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b2;
  };
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

test("app.css: en oscuro el borde de los controles vacíos (círculo de pendiente) se ve contra el panel (≥ 3:1)", () => {
  const oscuro = bloque(':root[data-tema="oscuro"]');
  assert.ok(contraste(oscuro.get("--borde-control"), oscuro.get("--panel")) >= 3);
  assert.equal(bloque(":root").get("--borde-control"), "#C3CBD8", "en claro, el mismo plata claro de antes");
  assert.match(css, /\.pendiente-circulo \{[^}]*border: 2px solid var\(--borde-control\)/);
});

test("app.css: en oscuro el texto principal cumple AA (≥ 4.5:1) contra panel y fondo", () => {
  const o = bloque(':root[data-tema="oscuro"]');
  for (const t of ["--texto", "--navy", "--plata", "--azul", "--verde", "--rojo", "--ambar"]) {
    for (const f of ["--panel", "--fondo"]) assert.ok(contraste(o.get(t), o.get(f)) >= 4.5, `${t} sobre ${f}`);
  }
  assert.ok(contraste(o.get("--azul-etiqueta-texto"), o.get("--azul-etiqueta")) >= 4.5);
  for (const f of ["--azul-boton", "--rojo-boton", "--plata-boton", "--superficie-navy"]) assert.ok(contraste("#FFFFFF", o.get(f)) >= 4.5, `blanco sobre ${f}`);
});

// --- tema-temprano.js: el script clásico de <head> que pone data-tema antes del primer pintado ---
const vm = await import("node:vm");
const temprano = await readFile(new URL("../../app/js/tema-temprano.js", import.meta.url), "utf8");
const indexHtml = await readFile(new URL("../../app/index.html", import.meta.url), "utf8");

function correrTemprano({ guardado = null, oscuro = false, almacenFalla = false, sinMatchMedia = false } = {}) {
  const atributos = new Map();
  const metas = [{ content: "x" }, { content: "y" }].map((m) => ({ ...m, setAttribute(k, v) { if (k === "content") this.content = v; } }));
  const contexto = {
    document: {
      documentElement: { setAttribute: (k, v) => atributos.set(k, v) },
      querySelectorAll: (sel) => (sel === 'meta[name="theme-color"]' ? metas : []),
    },
    localStorage: { getItem: (k) => { if (almacenFalla) throw new Error("no"); return k === CLAVE_TEMA ? guardado : null; } },
    matchMedia: sinMatchMedia ? undefined : (q) => ({ matches: q === "(prefers-color-scheme: dark)" && oscuro }),
  };
  contexto.window = contexto;
  vm.runInNewContext(temprano, contexto);
  return { tema: atributos.get("data-tema"), metas: metas.map((m) => m.content) };
}

test("tema-temprano.js: da el mismo tema que temaEfectivo en cada combinación, y la barra del sistema", () => {
  for (const guardado of [null, "auto", "claro", "oscuro", "raro"]) {
    for (const oscuro of [false, true]) {
      const esperado = temaEfectivo(leerTema({ getItem: () => guardado }), oscuro);
      const r = correrTemprano({ guardado, oscuro });
      assert.equal(r.tema, esperado, `${guardado} / sistema oscuro ${oscuro}`);
      assert.deepEqual(r.metas, [COLOR_BARRA[esperado], COLOR_BARRA[esperado]]);
    }
  }
});

test("tema-temprano.js: sin almacén o sin matchMedia no lanza", () => {
  assert.equal(correrTemprano({ almacenFalla: true, oscuro: true }).tema, "oscuro");
  assert.equal(correrTemprano({ guardado: "oscuro", sinMatchMedia: true }).tema, "oscuro");
  assert.equal(correrTemprano({ sinMatchMedia: true }).tema, "claro");
});

test("index.html: tema-temprano.js va en <head>, clásico (sin module, defer ni async) y antes de la hoja de estilo", () => {
  const cabeza = indexHtml.slice(0, indexHtml.indexOf("</head>"));
  const etiqueta = /<script src="js\/tema-temprano\.js"><\/script>/.exec(cabeza);
  assert.ok(etiqueta, "falta el script en <head>");
  assert.ok(etiqueta.index < cabeza.indexOf('<link rel="stylesheet"'), "antes del CSS");
});

test("index.html: theme-color de media oscura primero (gana en la carga) y la de siempre después", () => {
  const metas = [...indexHtml.matchAll(/<meta name="theme-color"([^>]*)>/g)].map((m) => m[1]);
  assert.equal(metas.length, 2);
  assert.match(metas[0], /media="\(prefers-color-scheme: dark\)"/);
  assert.match(metas[0], new RegExp(`content="${COLOR_BARRA.oscuro}"`));
  assert.match(metas[1], new RegExp(`content="${COLOR_BARRA.claro}"`));
  assert.doesNotMatch(metas[1], /media=/);
});
