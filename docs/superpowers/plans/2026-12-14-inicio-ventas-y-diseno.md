# Inicio: bloque Ventas y ajustes de diseño — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bloque Ventas (Budget, CHASEP · portal, HyCite) en el Inicio y las propuestas de diseño 3–8.

**Architecture:** Un endpoint nuevo del Worker (`GET /inicio/ventas`) suma los datos de D1 (`hist_budget`, `hist_hycite`) y R2 (`historico/crecimiento.json`); la app los pinta con lógica pura probada en `tests/app/`. El resto son cambios de la PWA (`app/`) más una línea del resumen en el Worker.

**Tech Stack:** Worker Hono/TypeScript (vitest, D1 y R2 de miniflare), PWA en JS sin framework (`h()` de `app/js/ui.js`, `node --test`), CSS en `app/css/app.css`.

**Spec:** `docs/superpowers/specs/2026-12-14-inicio-ventas-y-diseno-design.md`

## Global Constraints
- Español en todo texto visible y en los comentarios.
- Diseño: azul CHASEP, blanco y plateado. Nunca dorado (ni amarillo); negativo `--rojo`/positivo `--verde` ya existentes en `app.css` (si no existen con ese nombre, usar los que ya usan las "cifras en color").
- CSP de la app: `h()` lanza con atributo `style`; estilos en `app.css` o por CSSOM (`el.style.setProperty`) desde JS.
- Cero nombres de personas en el repo (los nombres viven en D1/R2). Los territorios se identifican por número: CHASEP `13588`, MEJAB `29365`.
- Sin secretos. No tocar `~/Claude`. No publicar, no `git push`, no migraciones remotas.
- Cada commit: `scripts/revisar-secretos.sh` después de `git add`; `git add <rutas>` y `git commit` en llamadas Bash separadas; mensaje termina con `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Nunca agregar `.impeccable/`.
- Antes de cada commit: `cd worker && npx vitest run && npx tsc --noEmit` (si tocó worker) y `node --test tests/app/` (si tocó app), todo verde.
- `app/sw.js`: si se agrega un archivo JS o CSS nuevo a la app, agregarlo a la lista de precarga y subir la versión del caché como ya se hace.
- Vista previa local: Worker local con D1 local y `scripts/sesion-local.sh`; nunca `127.0.0.1:8788` (apunta a la API de producción) ni producción.

## Review Focus
1. Un bloque sin datos (tabla vacía, R2 sin `crecimiento.json`, JSON sin el año actual, `cur` fuera de rango) → ese bloque sale `null`, los demás sí; nunca 500.
2. Año anterior en 0 → el porcentaje es `null` y la app pinta "—", no "Infinity" ni "NaN".
3. Modo oscuro: ningún texto queda azul marino sobre fondo azul noche (ilegible); los colores fijos en `app.css` (hex/rgba) que dependen del tema pasan a variables.
4. "Quitar" con Deshacer: si la vista se cierra (cambio de ruta) antes de los 5 s, el `DELETE` igual se manda una sola vez.
5. Tema guardado en `localStorage` con valor raro → se trata como "auto".

---

### Task 1: Worker `GET /inicio/ventas`

**Files:**
- Create: `worker/src/inicio-ventas.ts`
- Modify: `worker/src/index.ts` (montar la ruta con sesión, como las demás)
- Test: `worker/test/inicio-ventas.test.ts`

**Interfaces — Produces** (JSON de `GET /inicio/ventas`, con sesión; sin sesión 401):
```ts
type Cifra = { actual: number; anterior: number; pct: number | null }; // pct = (actual/anterior-1)*100 redondeado a 1 decimal; null si anterior <= 0
type Par = { chasep: Cifra; mejab: Cifra; global: Cifra }; // mejab: red MEJAB (portal) / territorio 29365 (HyCite)
type Ventas = {
  budget: { corte: string; fecha: string; // "D13", "2026-12-13"
            directo: { compras: number; meta: number; avance: number | null };   // avance = compras/meta*100, 1 decimal; null si meta<=0
            global:  { compras: number; meta: number; avance: number | null } } | null;
  portal: { al: string; mes: string; // "2026-12-07", "202612"
            mes_cifras: Par; anio: Par } | null;
  hycite: { fecha: string; mes: number; anio_num: number; // cutDate "2026-12-01"; mes = cur (0-11); anio_num = current
            mes_cifras: Par; anio: Par } | null;
};
```
- budget: `hist_budget` con el `fecha` máximo (y dentro, el `corte` de ese día; si hubiera dos, el mayor alfabético); filas `sub` `CHASEP DIRECTO` y `CHASEP GLOBAL` (comparar en mayúsculas, sin espacios extra). Falta cualquiera de las dos → `budget: null`.
- portal: mes máximo de `hist_mes`; año = sus 4 primeros dígitos; `mes_cifras` solo ese mes, `anio` todos los meses de ese año ≤ ese mes. CHASEP = filas cuya `hist_dist.sub` → `hist_sub.red = 'CHASEP'`; global = todas. Actual `m+p`, anterior `pm+pp`. Sin filas → `null`.
- hycite: `ARCHIVOS.get("historico/crecimiento.json")`; `years[String(current)]`; `cur` entero 0–11; territorios `13588` y `29365` (global = suma de los dos; chasep = 13588). Falta el archivo, el año, `cur` válido o el 13588 → `null`. JSON roto → `null` (try/catch).
- Una consulta que falla no tumba las otras (cada bloque en su try/catch → `null`).

- [ ] Step 1: tests (fallan): `devuelve los tres bloques con datos sembrados` (siembra hist_budget D13 con DIRECTO 91000/300000 y GLOBAL 150000/450000 → avance 30.3 y 33.3; hist_mes 202612 al 2026-12-07 y 202611; hist_hycite con un dist de red CHASEP y uno de MEJAB en ambos meses; R2 con un crecimiento mínimo `{current:2026, years:{"2026":{cur:10,cutDate:"2026-12-01",T:[{id:"13588",a:[…],b:[…]},{id:"29365",…}]}}}`) y verifica sumas y pct exactos; `bloques sin datos salen null`; `anterior 0 da pct null`; `crecimiento roto da hycite null y los demás bien`; `sin sesión 401`.
- [ ] Step 2: `cd worker && npx vitest run test/inicio-ventas.test.ts` → FAIL.
- [ ] Step 3: implementar `ventasInicio(env): Promise<Ventas>` y la ruta.
- [ ] Step 4: vitest completo + `tsc --noEmit` → verde.
- [ ] Step 5: CLAUDE.md, sección "Rutas del Worker": una viñeta para `GET /inicio/ventas`. Commit.

### Task 2: App — bloque Ventas, cifras que se tocan, cifras alineadas y "Actualizado"

**Files:**
- Create: `app/js/ventas-logica.js` (pura) y `tests/app/ventas-logica.test.mjs`
- Modify: `app/js/inicio.js`, `app/js/inicio-logica.js` (si hace falta), `app/css/app.css`, `app/sw.js`

**Interfaces — Consumes:** `GET /inicio/ventas` (Task 1). `rutaReporte(tipo)` de `app/js/lista.js`.
**Produces (ventas-logica.js):**
- `dinero(n): string` → `"$12,345"` (sin decimales, separador de miles con coma, `$` delante; negativo con "−").
- `pctTexto(p): string` → `"+4.2%"`, `"−7.2%"` (signo menos tipográfico U+2212), `"0.0%"`, `null`→`"—"`.
- `clasePct(p): "sube" | "baja" | ""`.
- `fechaCorta(iso: "AAAA-MM-DD"): string` → `"7 dic"`.
- `mesCorto(i: 0-11): string` → `"ene"`…`"dic"`; `mesDeClave("202612")` → `"dic"`.
- `bloquesVentas(v: Ventas): Array<{ id: "budget"|"portal"|"hycite", titulo, fecha, ruta, ... }>` — en orden budget, portal, hycite, omitiendo los `null`. Títulos: "Budget", "CHASEP · portal", "HyCite". Fecha: `Corte D13 · 13 dic`, `al 7 dic`, `correo del 1 dic`. Ruta: `rutaReporte("budget")`, `rutaReporte("chasep_interno")`, `rutaReporte("hycite")` (si `rutaReporte` no es importable desde lógica pura, devolver el tipo y que `inicio.js` arme la ruta). Para portal/hycite incluye etiquetas de columnas `Mes (dic)` / `Año (ene–dic)`.
- `textoActualizado(fecha: Date): string` → `"Actualizado 23:41"` (hora de CDMX, 24 h, `ZONA` de `config.js`).

**Diseño (maqueta 3):** dentro de la tarjeta Ventas, debajo del título y antes de las filas: cada bloque es un `<a class="ventas-bloque" href=ruta>` (toda el área se toca) con cabecera (título en mayúsculas azul CHASEP a la izquierda, fecha en plata a la derecha). Budget: dos columnas (nombre, monto grande, barra con ancho por CSSOM, "x.x% de $meta"). Portal/HyCite: rejilla 3 columnas (etiqueta de fila | Mes | Año), filas en este orden: CHASEP, MEJAB, CHASEP Global, monto y pct debajo; nota "vs el mismo periodo de <año-1>" solo en portal. Separador fino entre bloques. Si `/inicio/ventas` falla o no trae nada, la tarjeta muestra el KPI de hoy (`kpiDeTema`).
- Cifras que se tocan (propuesta 6): el `bloqueKpi` de los demás temas se vuelve un `<a>` a `rutaReporte` del tipo de la tarjeta que dio el KPI (`kpiDeTema` debe devolver también su `tipo`).
- Cifras alineadas (propuesta 5): `font-variant-numeric: tabular-nums` en `body` (o en la raíz de la app).
- "Actualizado hh:mm" bajo la fecha del saludo, con la hora de la última carga buena.
- `/inicio/ventas` se pide en el mismo `Promise.all` de `cargar()` con `.catch(() => null)`.

- [ ] Step 1: tests de `ventas-logica` (fallan): formatos exactos de arriba, `bloquesVentas` omite nulos y respeta el orden, pct null → "—", `textoActualizado` con fecha fija.
- [ ] Step 2: `node --test tests/app/ventas-logica.test.mjs` → FAIL. Step 3: implementar. Step 4: pintar en `inicio.js` + CSS. Step 5: `node --test tests/app/` verde. Commit.

### Task 3: Barra de abajo con Pendientes y Estado en Ajustes; eventos del resumen

**Files:** Modify `app/js/app.js`, `app/js/ajustes.js`, `worker/src/resumen.ts`, tests que afirmen las pestañas o la ruta del evento (`tests/app/*`, `worker/test/resumen.test.ts`).
- `PESTANAS`: Inicio, Bandeja, Correo, Pendientes, Ajustes. Icono de Pendientes: un círculo con palomita en trazos SVG del mismo estilo (`["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M8 12l3 3 5-6"]`).
- `DEL_INICIO` ya no incluye `pendientes` (tiene su pestaña); `estado` marca la pestaña Ajustes (igual que hoy `resumen` marca Inicio).
- Ajustes: fila "Estado de los reportes" (con el mismo estilo de filas/enlaces que ya usa Ajustes) que abre `#/estado`, arriba de las secciones de configuración.
- `worker/src/resumen.ts` línea del evento: `ruta` = `https://calendar.google.com/calendar/r/day/AAAA/MM/DD` del `dia` del evento (en vez de `"#/resumen"`). En la app, una `ruta` que empieza con `https://` abre con `target="_blank" rel="noopener"`.
- [ ] Tests primero (pestañas y ruta del evento), luego código, suites verdes, commit.

### Task 4: Modo claro / oscuro

**Files:** Create `app/js/tema.js` (+ `tests/app/tema.test.mjs`); Modify `app/js/app.js` (aplicar al arrancar, lo primero), `app/js/ajustes.js` (sección "Apariencia"), `app/css/app.css`, `app/index.html` (`<meta name="theme-color">` si hace falta un id), `app/sw.js`.
**Produces (tema.js):** `leerTema(almacen = localStorage): "auto"|"claro"|"oscuro"` (valor raro → "auto"); `guardarTema(valor, almacen)`; `temaEfectivo(pref, prefiereOscuro: boolean): "claro"|"oscuro"`; `aplicarTema(doc = document, win = window)`: pone `data-tema` en `<html>` con el efectivo, actualiza `meta[name=theme-color]` y escucha `matchMedia('(prefers-color-scheme: dark)')` cuando la preferencia es auto.
- CSS: todas las variables de color de `:root` con su par en `:root[data-tema="oscuro"]`. Paleta oscura sugerida: `--fondo #08142E`, `--panel #10213F`, `--navy #E8EEF9` (títulos), `--texto #E6EBF5`, `--plata #9AA8C0`, `--plata-claro #3A4A68`, `--linea #22355A`, `--azul #5B8CFF`, `--azul-claro #3E6BE0`, `--azul-etiqueta #1A2F5C`, `--azul-etiqueta-texto #A9C2FF`; rojo y verde más claros para leerse en oscuro. Revisar los colores fijos (hex/rgba) de `app.css` y pasar a variable los que dependen del tema (sombras pueden quedar).
- Ajustes › "Apariencia": tres opciones (Automático, Claro, Oscuro) como control segmentado o radios con el estilo de Ajustes; cambia al instante.
- [ ] Tests de `tema.js` primero, luego CSS/Ajustes, suites verdes, commit. Captura del Inicio en claro y en oscuro (375 px) en el workspace del plan.

### Task 5: Cuadros grises mientras carga

**Files:** Modify `app/js/ui.js` (o `app/js/lista.js`, donde vive `mensajePanel`): nueva `esqueleto(filas = 3)` que devuelve un panel con barras grises animadas, `aria-busy="true"` y texto oculto "Cargando…" para lectores de pantalla; `app/css/app.css` (animación suave; `@media (prefers-reduced-motion: reduce)` sin animación; colores por variable para que funcione en oscuro). Reemplazar `mensajePanel("Cargando…")` en: `ajustes.js:536`, `correo.js:423` y `:427`, `estado.js:95`, `historial.js:158`, `inicio.js:181`, `pendientes.js:217`, `reporte.js:117`, `resumen.js:118` (y la bandeja si tiene uno equivalente). Los "Cargando…" pequeños en línea se quedan.
- [ ] Test (si `esqueleto` tiene lógica, p. ej. número de filas, en `tests/app/`), cambios, suites verdes, commit.

### Task 6: Deshacer en Pendientes

**Files:** Modify `app/js/pendientes.js`, `app/js/pendientes-logica.js` (+ test), `app/css/app.css`.
**Produces (pendientes-logica.js):** `colaQuitar({ esperarMs = 5000, enviar, reloj = { setTimeout, clearTimeout } })` → `{ quitar(id), deshacer(id), vaciar() }`: `quitar` programa `enviar(id)` a los `esperarMs`; `deshacer` lo cancela (true si alcanzó a cancelar); `vaciar` manda ya todo lo pendiente (una sola vez cada uno).
- Al quitar (borrar manual o "Ya no" de correo): la fila se oculta al instante, aviso abajo "Quitado · Deshacer" (5 s); Deshacer cancela y la fila regresa. Al palomear: guarda al momento, aviso "Hecho · Deshacer"; Deshacer manda `PATCH { hecho: false }`.
- Al salir de la vista (la vista se desconecta / cambia la ruta / `pagehide`), `vaciar()`.
- Aviso: un solo aviso a la vez, abajo, encima de la barra de pestañas, botón "Deshacer" accesible (es un `<button>`), con colores por variable.
- [ ] Tests de `colaQuitar` con reloj falso primero (quitar→envía a los 5 s; deshacer cancela; vaciar manda una vez; doble quitar del mismo id no duplica), luego la vista, suites verdes, commit.

### Task 7: Documentación
- CLAUDE.md (Arquitectura › Inicio: bloque Ventas, pestaña Pendientes, Estado en Ajustes, Apariencia) y PLAN.md (sección nueva "Inicio Ventas y diseño (14-dic-2026)" con casillas: hecho en rama `inicio-ventas`, sin publicar). Commit.
