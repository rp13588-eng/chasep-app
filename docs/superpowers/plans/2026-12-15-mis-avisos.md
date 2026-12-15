# Mis avisos Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Avisos que Alejandro configura ("avísame si Henkem va abajo de 70 % del budget"): lista, crear, cambiar, pausar, quitar, y un push una vez por corte/mes cuando se cumplen.

**Architecture:** Tabla `mis_avisos` (migración 0023). `worker/src/mis-avisos.ts` lee el valor más reciente de cada concepto desde D1 (`hist_budget`, `hist_hycite`, `fin_territorio`/`fin_dist`), expone rutas con sesión y una revisión que corre en `alCron`. La app suma la pantalla `#/mis-avisos`, una entrada en Ajustes y en los accesos rápidos, y el botón "Crear este aviso" en Pregúntale.

**Tech Stack:** Cloudflare Worker (Hono, TypeScript, D1, zod), vitest-pool-workers; app en JS sin framework (`h()` de `app/js/ui.js`), pruebas `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-15-mis-avisos-design.md`

## Global Constraints
- Español en textos y nombres. Diseño azul CHASEP, blanco y plateado; nunca dorado.
- Nombres reales (equipos, líderes) solo en D1; nada de eso en el repo ni en las pruebas (usar nombres inventados: "ALFA", "BETA").
- No tocar `pendientes*.ts`, `resumen*.ts`, `recordatorios*.ts`, el watcher.
- Valores en %, redondeados a 1 decimal (`Math.round(x * 10) / 10`). Budget = compras ÷ meta × 100; compras = ((m+p) ÷ (pm+pp) − 1) × 100 (null si el anterior es 0); financiamiento = Σ ord_fin ÷ Σ ord_tot × 100 por subterritorio, `fin_territorio.financiamiento` por red.
- Máximo 30 avisos. Un aviso avisa una vez por dato (corte de budget `fecha corte`, mes `AAAAMM`, periodo `AAAA-MM`).
- En silencio (`enSilencio(config.silencio, ahora)`) no se revisa.
- No publicar sin OK de Alejandro. `git add` y `git commit` en llamadas separadas.

## Review Focus
1. Budget con el mismo `fecha` y dos cortes (X y D el mismo día) → el dato más reciente es el de mayor `(fecha, corte)` en orden; el aviso no salta dos veces. Test en Task 1.
2. Equipo escrito con otra capitalización o acentos ("henkem", "Hénkem") → se guarda con el nombre canónico (`clave()` de `historico.ts`). Test en Task 2.
3. Meta 0 o año anterior 0 → valor null: el aviso no se cumple ni truena; nota "Sin dato". Test en Task 1.
4. Push que falla o sin suscripciones → igual se marca `ultimo_dato` (no reintentar cada 10 min). Test en Task 3.
5. Pregúntale propone un equipo que no existe → no se devuelve `aviso` (null) y la respuesta lo dice. Test en Task 4.

---

### Task 1: Tabla y lectura de valores

**Files:**
- Create: `worker/migrations/0023_mis_avisos.sql`
- Create: `worker/src/mis-avisos-datos.ts`
- Test: `worker/test/mis-avisos.test.ts`

**Interfaces:**
- Produces:
  - `type Concepto = "budget" | "compras" | "financiamiento"`; `type Por = "red" | "subterritorio" | "compania"`; `type Condicion = "abajo" | "arriba"`.
  - `type Lectura = { dato: string | null; etiqueta: string | null; valor: number | null }` (`dato`: clave del corte/mes; `etiqueta`: "corte X10", "noviembre 2026", "octubre 2026").
  - `leerValor(env, concepto: Concepto, por: Por, equipo: string): Promise<Lectura & { existe: boolean }>`
  - `equiposDe(env, concepto: Concepto): Promise<{ por: Por; equipo: string }[]>` (budget: `por = "subterritorio"`, todas las `sub` del último corte, filas TOTAL incluidas; compras: las 3 redes + `hist_sub.sub` + `hist_compania.nombre`; financiamiento: redes de `fin_territorio` del último periodo + `hist_sub.sub`).
  - `cumple(valor: number | null, condicion: Condicion, cifra: number): boolean` (abajo: `valor < cifra`; arriba: `valor > cifra`; null → false).

- [ ] **Step 1: Migración** `mis_avisos (id INTEGER PRIMARY KEY AUTOINCREMENT, concepto TEXT NOT NULL, por TEXT NOT NULL, equipo TEXT NOT NULL, condicion TEXT NOT NULL, cifra REAL NOT NULL, activo INTEGER NOT NULL DEFAULT 1, creado TEXT NOT NULL, ultimo_dato TEXT, ultimo_valor REAL, ultimo_aviso TEXT, nota TEXT)`.
- [ ] **Step 2: Pruebas que fallan** en `mis-avisos.test.ts`, describe "valores":
  - budget: dos cortes `("X", "2026-12-10", "ALFA", compras 64, meta 100)` y `("D", "2026-12-06", "ALFA", 50, 100)` → `{ dato: "2026-12-10 X", valor: 64, existe: true }`; mismo día `X` y `D` en `2026-12-13` → gana el corte que ordena último (`ORDER BY fecha DESC, corte DESC` → "X").
  - budget meta 0 → `valor: null, existe: true`; equipo "ZETA" → `existe: false`.
  - compras red CHASEP GLOBAL con `hist_hycite` 202611 (m 80, p 20, pm 90, pp 10) → valor 0; subterritorio por `hist_dist.sub`; anterior 0 → null; dato `"202611"`.
  - financiamiento red `chasep` periodo `2026-10` 41.5 → 41.5; subterritorio ALFA con dos dist (ord_fin 3/ord_tot 4 y 1/4) → 50.
  - `cumple(64, "abajo", 70)` true; `cumple(70, "abajo", 70)` false; `cumple(null, "abajo", 70)` false.
  - `equiposDe(env, "compras")` incluye `{ por: "red", equipo: "CHASEP GLOBAL" }` y la sub ALFA.
- [ ] **Step 3: Correr:** `cd worker && npx vitest run test/mis-avisos.test.ts` → FAIL (módulo no existe).
- [ ] **Step 4: Implementar** `mis-avisos-datos.ts`. Red de compras: CHASEP GLOBAL = todo; CHASEP/MEJAB por `hist_sub.red` (igual que `historico.ts`). Equipo se compara con `clave()`.
- [ ] **Step 5: Correr** → PASS. **Step 6: Commit** "Mis avisos: tabla (0023) y lectura de valores".

### Task 2: Rutas

**Files:**
- Create: `worker/src/mis-avisos.ts`
- Modify: `worker/src/index.ts` (montar `misAvisos`)
- Test: `worker/test/mis-avisos.test.ts` (describe "rutas")

**Interfaces:**
- Consumes: Task 1.
- Produces: `misAvisos` (Hono), todas con `exigirSesion`:
  - `GET /mis-avisos` → `{ avisos: [{ id, concepto, por, equipo, condicion, cifra, activo, ultimo_aviso, ultimo_dato, nota, actual: Lectura }] }` (`actual` = `leerValor` ahora).
  - `GET /mis-avisos/equipos?concepto=` → `{ equipos }` (400 si el concepto no vale).
  - `POST /mis-avisos { concepto, por, equipo, condicion, cifra }` → 201 `{ aviso }`; 400 si algo no vale (cifra número entre -1000 y 1000); 404 `{ error: "equipo" }` si no existe en `equiposDe`; 409 `{ error: "limite" }` con 30.
  - `PATCH /mis-avisos/:id { activo?, condicion?, cifra?, equipo?, por? }` → `{ aviso }`; cambiar condición/cifra/equipo borra `ultimo_dato` (puede volver a avisar). 404 si no existe.
  - `DELETE /mis-avisos/:id` → `{ ok: true }`.

- [ ] **Step 1: Pruebas que fallan:** sin sesión 401; crear "henkem" en minúsculas con sub `HENKEM` en `hist_budget` → guarda "HENKEM" (Review Focus 2, usar sub inventada "ALFA"/"alfa"); equipo inexistente 404; el 31.º → 409; PATCH cifra borra `ultimo_dato`; DELETE y luego GET sin él; GET trae `actual.valor`.
- [ ] **Step 2: FAIL. Step 3: Implementar** con zod. **Step 4: PASS. Step 5: Commit** "Mis avisos: rutas".

### Task 3: Revisión en el cron

**Files:**
- Modify: `worker/src/mis-avisos.ts` (exportar `revisarMisAvisos`)
- Modify: `worker/src/index.ts` (`alCron`: `await revisarMisAvisos(env, programadoMs).catch((e) => console.error("mis avisos", e));`)
- Test: `worker/test/mis-avisos.test.ts` (describe "cron")

**Interfaces:**
- Consumes: Task 1, `enviarATodos` y `contarPorReenviar` (`notificar.ts`), `enSilencio` (`silencio.ts`), `leerConfig` como lo usa `revisarFaltas`.
- Produces: `revisarMisAvisos(env, ahoraMs: number): Promise<number>` (cuántos avisó).
  - Por aviso activo: lee el valor; si `!existe` → `nota = "No encuentro a <equipo> en <concepto>"` y sigue; si cumple y `lectura.dato !== ultimo_dato` → push `{ titulo: "🔔 <equipo> · <concepto> <valor> %", cuerpo: "<Abajo|Arriba> de tu <cifra> % · <etiqueta>", url: "#/mis-avisos", badge, tag: "mis-avisos-<id>" }` y guarda `ultimo_dato`, `ultimo_valor`, `ultimo_aviso = ahora`, `nota = null`. Nombres de concepto en el push: "budget", "compras vs año pasado", "financiamiento".

- [ ] **Step 1: Pruebas que fallan** (espiar `fetch`/`enviarATodos` como en `notificar.test.ts`): cumple → 1 y guarda `ultimo_dato`; segunda corrida con el mismo dato → 0; corte nuevo que cumple → 1; no cumple → 0 y no toca `ultimo_dato`; pausado → 0; en silencio (23:00 CDMX) → 0 y sin cambios; sin suscripciones también marca `ultimo_dato` (Review Focus 4); equipo que desapareció → nota.
- [ ] **Step 2: FAIL. Step 3: Implementar. Step 4: PASS** y suite completa `npx vitest run`. **Step 5: Commit** "Mis avisos: revisión en el cron".

### Task 4: Pregúntale arma el aviso

**Files:**
- Modify: `worker/src/pregunta.ts`
- Test: `worker/test/pregunta.test.ts` (o el archivo de Pregúntale existente; usar `CLAUDE_SIMULADO`/el mismo mock que las pruebas de comparativo)

**Interfaces:**
- Consumes: `equiposDe` (Task 1).
- Produces: `Contestacion.aviso: { concepto, por, equipo, condicion, cifra } | null`. Esquema zod de respuesta suma `aviso: { pedido: boolean, concepto, por, equipo, condicion, cifra }`. Instrucción al modelo: si pide "avísame si…", `pedido: true` con el equipo tal como sale en HISTÓRICO, y en `respuesta` una oración "Te armé el aviso: …" sin crearlo. El Worker valida equipo con `equiposDe` (por `clave()`); si no existe → `aviso: null` y agrega a la respuesta "No encontré a <equipo>."

- [ ] **Step 1: Pruebas que fallan:** respuesta simulada con aviso válido → `aviso` canónico; con equipo inexistente → `aviso: null` y texto "No encontré" (Review Focus 5); sin pedido → `aviso: null`.
- [ ] **Step 2–4: FAIL → implementar → PASS. Step 5: Commit** "Pregúntale: arma Mis avisos".

### Task 5: App

**Files:**
- Create: `app/js/mis-avisos-logica.js`, `app/js/mis-avisos.js`
- Modify: `app/js/rutas.js` (`mis-avisos` en `SIMPLES` y en `pestanaDeRuta` → "ajustes", junto a lo que ya hay, sin reemplazar), `app/sw.js` (agregar `mis-avisos.js` y `mis-avisos-logica.js` al precache), `app/js/app.js` (vista y título "Mis avisos"), `app/js/ajustes.js` (fila "Mis avisos ›" a `#/mis-avisos`), `app/js/inicio-logica.js` (`accesosInicio(resumenTipos, oficinas, pendientes, misAvisos = null)`), `app/js/inicio.js` (pide `GET /mis-avisos`, sin tumbar el Inicio si falla), `app/js/pregunta.js` (botón "Crear este aviso" que hace `POST /mis-avisos` con `aviso` y muestra "Aviso creado"), `app/css/app.css` si hace falta.
- Test: `tests/app/mis-avisos-logica.test.mjs`, `tests/app/accesos-inicio.test.mjs`

**Interfaces:**
- Consumes: rutas de Task 2, `aviso` de Task 4.
- Produces (puras, en `mis-avisos-logica.js`):
  - `CONCEPTOS = [{ id: "budget", nombre: "Budget" }, { id: "compras", nombre: "Compras vs año pasado" }, { id: "financiamiento", nombre: "Financiamiento" }]`
  - `textoRegla(a)` → `"ALFA · budget abajo de 70 %"`
  - `textoActual(a)` → `"Último corte X10: 64 %"` / `"Sin dato"` / la `nota` si la hay; más `" · avisado 10 dic"` si `ultimo_aviso`.
  - `validarCifra(texto)` → número o null (acepta "70", "70 %", "70.5", "-5").
  - Acceso rápido: `{ clave: "mis-avisos", titulo: "Mis avisos", icono: "🔔", href: "#/mis-avisos", nota: n ? "<n> activos" : "Ninguno aún", aviso: <alguno avisado en las últimas 24 h> }`, va al final; con `misAvisos` null no sale.
- Pantalla: lista (interruptor activo, "Cambiar" abre el mismo formulario con los valores, "Quitar" con confirmación), botón "Nuevo aviso" (concepto → `GET /mis-avisos/equipos` → select de equipo; abajo/arriba; cifra). `esqueleto()` mientras carga.

- [ ] **Step 1: Pruebas que fallan** para `textoRegla`, `textoActual` (con nota, sin dato, con avisado), `validarCifra`, y el acceso en `accesosInicio` (con y sin `misAvisos`).
- [ ] **Step 2: FAIL** `node --test tests/app/`. **Step 3: Implementar** lógica y vistas. **Step 4: PASS** y `node --check` de cada archivo tocado.
- [ ] **Step 5: Revisión en navegador** con `wrangler dev` local (D1 local, `scripts/sesion-local.sh`): crear, cambiar, pausar, quitar; Pregúntale con `CLAUDE_SIMULADO`. Nada contra producción.
- [ ] **Step 6: Docs:** rutas en `CLAUDE.md` ("Rutas del Worker") y casilla del punto 6 en `PLAN.md` (construido, sin publicar). **Commit** "Mis avisos: app".

## Cierre
- `cd worker && npx tsc --noEmit && npx vitest run` y `node --test tests/app/` en verde.
- Revisión final de la rama con un revisor nuevo.
- No publicar: reportar a Alejandro en ≤10 líneas y pedir OK.
