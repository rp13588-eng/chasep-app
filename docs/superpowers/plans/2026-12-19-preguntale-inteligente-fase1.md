# Pregúntale inteligente, fase 1 — plan de trabajo

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que "Pregúntale a Claude" conteste cualquier pregunta sobre los datos de la app con Claude Opus 5.5, que pide consultas de solo lectura al Worker y redacta con las tablas que el servidor calcula.

**Architecture:** `POST /pregunta` arma el contexto de hoy (como ya lo hace) y corre un bucle de herramientas con Opus 5.5 (streaming, `beta.messages`, fallbacks del servidor). Cada herramienta vive en `worker/src/consultas/`, valida su entrada, consulta D1 o R2 y devuelve una `TablaConsulta` ya formateada. Al final Claude devuelve una salida estructurada; el Worker revisa cada cifra (`sinRespaldo`) y responde con texto, hasta 3 tablas y las fuentes. La app pinta las tablas, guarda la plática (3 vueltas) y Ajustes muestra el uso.

**Tech Stack:** Cloudflare Worker (Hono, TypeScript, D1, R2), `@anthropic-ai/sdk` 1.20 (ya instalado), zod, vitest con el pool de Workers; app en JS sin compilar con `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-19-preguntale-inteligente-fase1-design.md` (léelo completo antes de cada tarea).

## Global Constraints

- Modelo: `claude-opus-5-5`, en una constante nueva `MODELO_PREGUNTA` en `worker/src/pregunta.ts`. `MODELO` de `importantes.ts` sigue en Haiku y no se toca.
- Effort `medium`, explícito en `output_config.effort`. Sin parámetro `thinking` (Opus 5.5 lo trae adaptativo y no se apaga). Sin `tool_choice` forzado (da 400): herramientas con `strict: true`.
- Negativas: `client.beta.messages` con `betas: ["server-side-fallback-2026-07-01"]` y `fallbacks: "default"`. Si `stop_reason` es `"refusal"` → `SinRespuesta`.
- Pensamiento preservado: la plática con Claude solo crece; cada respuesta se agrega tal cual (`content` completo) antes de los `tool_result`.
- Caché: `cache_control` en el último bloque de `system` (reglas + índice). El contexto de hoy va en el primer mensaje del usuario, después.
- Topes por pregunta: 6 vueltas con Claude, 12 consultas de herramientas, 90 s en total, 60 s por vuelta. Tope del día: 60 preguntas (CDMX).
- Presupuesto de D1: las herramientas dejan de consultar al llegar a 42 consultas en la invocación (44 hasta la revisión final del 19-dic) y contestan "sin margen".
- Tablas: hasta 30 grupos, 24 periodos y 60 filas; celdas formateadas por el servidor (`dinero`, `porcentaje` de `historico.ts`); toda comparación trae "Año anterior" (o el periodo contra el que compara), "Dif." y "%".
- Tarifas de Opus 5.5 (19-dic-2026), en el código con su fecha: entrada US$4, salida US$20, lectura de caché US$0.20, escritura de caché US$5 por millón de tokens.
- Solo lectura: ninguna herramienta escribe en D1, R2, Gmail ni nada. Mis bonos y el fondo NL (`PRIVADOS_JSON` de `privado.ts`) nunca se leen.
- Nombres reales, cifras reales y listas de líderes nunca van al repo (pruebas con nombres inventados: ALFA, BETA…).
- Textos para Alejandro en español, de tú, sin "dorado"; colores con las variables de `app/css/app.css`.
- `git add` y `git commit` en llamadas separadas; `scripts/revisar-secretos.sh` después de `git add`; nunca `.impeccable/`. Commits terminan con `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Pruebas: `cd worker && npx tsc --noEmit && npx vitest run`; `node --test tests/app/` desde la raíz. Todas deben pasar al cerrar cada tarea.

## Review Focus

1. Un nombre escrito distinto ("forza", "Forza ", "FORZA", con o sin acento) encuentra el grupo; uno que no existe sale en `faltan` ("No encontré …"), nunca como tabla vacía en silencio. → prueba en Task 2.
2. Un periodo fuera de lo cargado (compras de 2024 por distribuidor, un corte de budget de junio) dice desde cuándo hay datos. → pruebas en Task 2 y Task 3.
3. El mes en curso parcial lleva nota ("parcial, al 14 de diciembre") en la tabla, para que nadie lo compare como mes cerrado. → prueba en Task 2.
4. `antes` mal formado o enorme (10 vueltas, textos de 5,000 caracteres, tipos raros) se recorta a 3 vueltas y a los largos máximos, sin 500. → prueba en Task 7.
5. Anthropic se cae o se pasa de tiempo a media plática: 502 con el mensaje de siempre, la pregunta sí cuenta en el uso y no sale una respuesta a medias. → prueba en Task 7.

---

### Task 1: Base de las consultas (tabla, presupuesto de D1 e índice guardado)

**Files:**
- Create: `worker/src/consultas/tabla.ts`
- Modify: `worker/src/historico.ts` (exportar lo que haga falta; `indiceHistorico` sigue igual)
- Create: `worker/src/consultas/indice.ts`
- Test: `worker/test/consultas-base.test.ts`

**Interfaces:**
- Produces:
  - `type TablaConsulta = Tabla & { id: string; fuente: string; corte: string | null; ruta: string | null }` (`Tabla` de `historico.ts`; `id` lo pone el bucle: `""` al crearla).
  - `class SinMargen extends Error {}`
  - `type Presupuesto = { env: Cloudflare.Env; usadas: () => number }` y `conPresupuesto(env: Cloudflare.Env, limite = 44): Presupuesto`: envuelve `env.DB` (como `contarConsultas` de `test/ayudas.ts`: cada `first/all/run/raw` y cada `batch` cuenta 1) y lanza `SinMargen` antes de la consulta que pasaría el límite.
  - `textoTabla(t: TablaConsulta): string`: la tabla en texto para Claude: primera línea `<id> · <titulo> · <fuente> · corte <corte>`, luego columnas y filas separadas por ` | `, la nota y cada línea de `faltan` con `Falta: `.
  - `tablaVacia(titulo: string, fuente: string, faltan: string[]): TablaConsulta`.
  - `indiceGuardado(env: Cloudflare.Env): Promise<string>`: lee `config.pregunta_indice` (`{ huella, texto }`); la huella es `max(actualizado)` de `hist_carga` más el conteo de filas de `oficina_quincenas` con `ensayo = 0`; si no coincide, rehace el texto y lo guarda. El texto = `indiceHistorico(env)` más una línea por fuente nueva: HyCite México (años en `crecimiento.json`), Icebreakers (meses en `icebreakers.json`), financiamiento (periodos de `fin_territorio` por red), Oficina (sucursales sin ensayo y cuántas quincenas). Sin cifras.

- [ ] **Step 1: Write the failing tests** en `worker/test/consultas-base.test.ts`:
  - `conPresupuesto` deja 3 consultas con límite 3 y lanza `SinMargen` en la cuarta; un `batch` cuenta 1.
  - `textoTabla` de una tabla con 2 filas da la línea de título con id, fuente y corte, y una línea `Falta: No hay datos de 2024.`
  - `indiceGuardado` arma el texto la primera vez (lo guarda en `config`), lo lee de `config` la segunda con a lo más 2 consultas (`contarConsultas`: la huella y el texto guardado) y lo rehace cuando cambia `hist_carga`.
- [ ] **Step 2:** `cd worker && npx vitest run test/consultas-base.test.ts` → FAIL (no existe el módulo).
- [ ] **Step 3:** Implementa `tabla.ts` e `indice.ts` con esas firmas.
- [ ] **Step 4:** La prueba pasa; `npx tsc --noEmit` limpio.
- [ ] **Step 5:** Commit `Pregúntale: base de las consultas (tabla, presupuesto de D1, índice guardado)`.

### Task 2: Consultas de compras, ventas y budget

**Files:**
- Create: `worker/src/consultas/compras-ventas.ts`, `worker/src/consultas/budget.ts`
- Modify: `worker/src/historico.ts` (reusar o mover la lógica de `compararHycite` y del comparativo de budget; si `comparar` queda sin uso al final de Task 7, se borra allí)
- Test: `worker/test/consultas-portal.test.ts`

**Interfaces:**
- Consumes: Task 1 (`TablaConsulta`, `tablaVacia`, `Presupuesto`), `clave`, `dinero`, `porcentaje`, `nombreMes`, `porcentajeSheet` de `historico.ts`, `esperadoAl` de `lideres.ts`.
- Produces (cada herramienta exporta su definición y su función):
  - `HERR_COMPRAS_VENTAS` con `name: "compras_ventas"`, `strict: true` y entrada `{ fuente: "compras"|"ventas", por: "red"|"subterritorio"|"compania"|"distribuidor", grupos: string[], periodos: string[], vista: "total"|"mes_a_mes", orden: "ninguno"|"mayor"|"menor", limite: number }`. `grupos` vacío = todos; `periodos`: `AAAAMM`, `AAAA` (acumulado del año cargado) o `AAAAMM-AAAAMM` (rango); vacío = último mes. `limite` 0 = hasta 30.
  - `consultarComprasVentas(p: Presupuesto, e: EntradaComprasVentas): Promise<TablaConsulta>`
  - `HERR_BUDGET` con `name: "budget"` y entrada `{ grupos: string[], cortes: string[], desde: string, hasta: string }`. `cortes`: `"último"`, fecha `AAAA-MM-DD` o código (`D13`); `desde`/`hasta` (`AAAA-MM-DD` o `""`) piden la serie de cortes entre dos fechas; todo vacío = último corte.
  - `consultarBudget(p: Presupuesto, e: EntradaBudget): Promise<TablaConsulta>`. Columnas por corte: Meta, Compras, %, Ritmo (% ÷ `esperadoAl` del día del corte, 100 = al ritmo).
- Reglas: nombres por `clave()`; un grupo que no existe → `faltan: ["No encontré <nombre> en <subterritorios|compañías|…>."]`; un periodo sin datos → `faltan` con "Hay datos de <primer mes> a <último mes>."; el mes parcial de `hist_mes` → `nota` "<Mes> es parcial (al <día>)."; año anterior de `pm`/`pp`/`pv`; "%" `null` (se pinta "—") si el anterior es 0. `fuente`: "Portal Hycite · compras" / "· ventas" / "Corte de budget"; `corte`: el `al` del último mes usado o la fecha del corte; `ruta`: `#/reporte/<grupo>` del tipo (`chasep_interno` o `budget`) si existe en la config, si no `null`.

- [ ] **Step 1: Write the failing tests** (datos inventados ALFA, BETA, GAMMA; 2025-11 a 2026-12 con diciembre parcial):
  - `"forza"`-style: `grupos: ["alfa "]` encuentra `ALFA`; `grupos: ["ZETA"]` → `faltan` contiene `No encontré ZETA`.
  - compras de ALFA en `202611` contra el año anterior: celdas `"$1,200"`, `"$1,000"`, `"$200"`, `"+20.0%"` (ajusta al formato real de `porcentaje`).
  - `periodos: ["2024"]` → tabla sin filas y `faltan` con `Hay datos de`.
  - mes parcial: `nota` contiene `es parcial`.
  - `vista: "mes_a_mes"` de un grupo de `202601-202606` da 6 filas en orden.
  - `orden: "mayor", limite: 2` da los 2 primeros.
  - budget del último corte de BETA con Meta, Compras, % y Ritmo; `desde`/`hasta` da una fila por corte; un corte que no existe → `faltan` con los cortes que sí hay (primero y último).
  - Cada consulta usa como máximo 3 consultas a D1 (`contarConsultas`).
- [ ] **Step 2:** `npx vitest run test/consultas-portal.test.ts` → FAIL.
- [ ] **Step 3:** Implementa ambas consultas.
- [ ] **Step 4:** Pasa la prueba; `tsc` limpio; `npx vitest run` completo verde.
- [ ] **Step 5:** Commit `Pregúntale: consultas de compras, ventas y budget`.

### Task 3: Consultas de HyCite México, Icebreakers y Radiografía

**Files:**
- Create: `worker/src/consultas/hycite.ts`, `worker/src/consultas/icebreakers.ts`, `worker/src/consultas/radiografia.ts`
- Modify: `worker/src/encabezados.ts` (extraer la lógica común de `calcularHycite` y `calcularIcebreakers` para un año/mes cualquiera, sin cambiar lo que devuelven hoy)
- Test: `worker/test/consultas-r2.test.ts`

**Interfaces:**
- Consumes: Task 1; `CHASEP`, `MEJAB`, `URL_ICEBREAKERS` de `encabezados.ts`; `FUENTES_R2` de `historico.ts`.
- Produces:
  - `type CacheR2 = Map<string, Promise<unknown>>` y `leerJson(env, cache, nombre: "crecimiento"|"icebreakers"|"radiografia")`: lee `historico/<nombre>.json` de R2 una vez por pregunta. Icebreakers: primero `URL_ICEBREAKERS` (como `encabezadoIcebreakers`, con su caché de 10 min) y, si falla, R2.
  - `HERR_HYCITE` `name: "hycite_mexico"`, entrada `{ anio: number, mes: number, vista: "ranking"|"total", limite: number }` (`mes` 0 = año acumulado hasta el corte; `limite` 0 = 10, máximo 30). Ranking con lugar, director, compras, año anterior, Dif. y %; CHASEP y MEJAB siempre aparecen (con su lugar) aunque queden fuera del límite; "Otros" sin lugar, como en el dashboard; el corporativo cuenta como director.
  - `consultarHycite(p: Presupuesto, cache: CacheR2, e): Promise<TablaConsulta>`
  - `HERR_ICEBREAKERS` `name: "icebreakers"`, entrada `{ anio: number, mes: number, por: "subterritorio"|"total" }` (`mes` 0 = acumulado enero al último mes cargado de ese año); regla del dashboard: el mes abierto contra `prev_same`.
  - `consultarIcebreakers(p, cache, e): Promise<TablaConsulta>`
  - `HERR_RADIOGRAFIA` `name: "radiografia"`, entrada `{}`; una tabla con los campos del resumen (corte, distribuidores, territorio año contra año, órdenes, reclamaciones, último mes).
  - `consultarRadiografia(p, cache): Promise<TablaConsulta>`
- Reglas: un año o mes que no está → `faltan` con el rango que sí hay; `fuente` "HyCite · Mexico Purchase Growth", "Dashboard Icebreakers", "Radiografía"; `corte` = la fecha de corte del archivo.

- [ ] **Step 1: Write the failing tests** con JSON inventados en R2 (forma real: ver `historico/*.json` descrita en la spec y en `encabezados.ts`):
  - HyCite 2023 acumulado: ranking ordenado, CHASEP con su lugar aunque `limite: 3` lo deje fuera; "Otros" sin lugar.
  - HyCite `anio: 2019` → `faltan` con `2020 a 2026` (los años del archivo).
  - Icebreakers noviembre por subterritorio, y el mes abierto comparado contra `prev_same`.
  - Icebreakers: si el `fetch` del dashboard falla, usa R2 (stub de `fetch`).
  - `crecimiento.json` se lee de R2 una sola vez en dos consultas con el mismo `cache`.
  - Radiografía: una tabla con el corte del archivo.
- [ ] **Step 2:** FAIL. **Step 3:** Implementa. **Step 4:** Verde, `tsc` limpio, encabezados sin cambios (sus pruebas pasan).
- [ ] **Step 5:** Commit `Pregúntale: consultas de HyCite México, Icebreakers y Radiografía`.

### Task 4: Consultas de financiamiento y Oficina

**Files:**
- Create: `worker/src/consultas/financiamiento.ts`, `worker/src/consultas/oficina.ts`
- Test: `worker/test/consultas-fin-oficina.test.ts`

**Interfaces:**
- Consumes: Task 1; tablas `fin_territorio`, `fin_dist`, `fin_riesgo`, `hist_dist`; `oficina_quincenas` (`totales_json`, `ensayo`, `cargada`), `oficina_gastos`, `oficina_conceptos`, `oficina_ajustes` (sucursales y su ensayo). Revisa cómo arma OFICINA `mis-avisos-libres.ts` y reutiliza lo que sirva.
- Produces:
  - `HERR_FINANCIAMIENTO` `name: "financiamiento"`, entrada `{ red: "chasep"|"mejab"|"ambas", periodos: string[], por: "red"|"subterritorio", riesgo: boolean }` (`periodos` `AAAAMM`; vacío = los últimos 6). Columnas: Financiamiento %, Reserva, Mora 0–30, Mora 31+, Órdenes financiadas, Órdenes totales. Por subterritorio: Σ financiadas ÷ Σ totales de `fin_dist` con `hist_dist.sub` (como `mis-avisos-datos.ts`). Un mes con `dist_dudoso` no da detalle por subterritorio y lo dice en `nota`. `riesgo: true` devuelve en su lugar la tabla de riesgo (los distribuidores en riesgo de la última `fecha` de `fin_riesgo`: número, rank, CxC, reserva %).
  - `consultarFinanciamiento(p, e): Promise<TablaConsulta>`
  - `HERR_OFICINA` `name: "oficina"`, entrada `{ sucursal: string, quincenas: number, detalle: "totales"|"gastos" }` (`sucursal` `""` = todas las que no están en ensayo; `quincenas` 1 a 12). `totales`: una fila por quincena con los totales de `totales_json`. `gastos`: por concepto, la última quincena contra el promedio de las anteriores pedidas (Dif. y %). Las del histórico (`cargada = 1`) sí entran; ensayo (sucursal o quincena) nunca.
  - `consultarOficina(p, e): Promise<TablaConsulta>`
- Reglas: sucursal que no existe → `faltan` con las que hay; `fuente` "Parámetros financieros" / "CHASEP Oficina · <sucursal>"; `ruta` `#/financiero` / `#/oficina/<id>`.

- [ ] **Step 1: Write the failing tests:** financiamiento de MEJAB últimos 6 con sus columnas; por subterritorio suma bien con dos distribuidores; mes `dist_dudoso` lleva la nota; riesgo lista solo `en_riesgo = 1` de la última fecha; Oficina no muestra nada de una sucursal en ensayo ni de una quincena en ensayo; gastos contra promedio; sucursal inexistente → `faltan`.
- [ ] **Step 2:** FAIL. **Step 3:** Implementa. **Step 4:** Verde y `tsc` limpio.
- [ ] **Step 5:** Commit `Pregúntale: consultas de financiamiento y Oficina`.

### Task 5: Registro de herramientas y Claude simulado con herramientas y streaming

**Files:**
- Create: `worker/src/consultas/index.ts`
- Modify: `worker/src/claude-simulado.ts`
- Test: `worker/test/consultas-registro.test.ts`

**Interfaces:**
- Consumes: Tasks 1–4.
- Produces:
  - `HERRAMIENTAS`: arreglo con las 7 definiciones (`HERR_*`), en un orden fijo (la caché depende de que no cambie).
  - `type CtxConsulta = { presupuesto: Presupuesto; cache: CacheR2; siguiente: () => string }` (`siguiente` da `T1`, `T2`…).
  - `ejecutarHerramienta(ctx: CtxConsulta, nombre: string, entrada: unknown): Promise<{ texto: string; tabla: TablaConsulta | null; error: boolean }>`: valida `entrada` con zod (el mismo esquema que la definición); nombre desconocido o entrada inválida → `error: true` con un texto que dice qué estuvo mal; `SinMargen` → `error: true`, texto `Sin margen para más consultas en esta pregunta: contesta con lo que ya tienes.`; otra excepción → `error: true`, texto `La consulta falló.` y `console.error`. Con éxito pone el `id` (`siguiente()`) y devuelve `textoTabla`.
  - En `claude-simulado.ts`: si el cuerpo trae `stream: true`, contesta en SSE (`message_start`, `content_block_start`/`content_block_delta`/`content_block_stop` por bloque, `message_delta` con `stop_reason` y `usage`, `message_stop`) el mismo mensaje que contestaría sin streaming. Nueva `encolarClaude(...mensajes: MensajeSimulado[])`: los siguientes pedidos a `/v1/messages` contestan esos mensajes en orden (bloques `text`, `thinking` y `tool_use`, con `stop_reason` y `usage`); `reiniciarClaudeSimulado` vacía la cola. Lo que hoy contesta sin cola no cambia.
- [ ] **Step 1: Write the failing tests:** las 7 herramientas tienen `strict: true` y nombres únicos; `ejecutarHerramienta` con entrada inválida da `error: true` y no consulta D1; con `SinMargen` da el texto de "Sin margen"; los ids salen `T1`, `T2`; el SDK (`cliente(env).beta.messages.stream(...).finalMessage()`) contra el simulado con una cola de un `tool_use` y luego un texto devuelve esos dos mensajes con su `usage`.
- [ ] **Step 2:** FAIL. **Step 3:** Implementa. **Step 4:** Verde y `tsc` limpio; las pruebas de Importantes y explicación siguen verdes.
- [ ] **Step 5:** Commit `Pregúntale: registro de herramientas y Claude simulado con streaming`.

### Task 6: Uso y tope del día

**Files:**
- Create: `worker/migrations/0026_pregunta_uso.sql`, `worker/src/pregunta-uso.ts`
- Test: `worker/test/pregunta-uso.test.ts`

**Interfaces:**
- Produces:
  - Tabla `pregunta_uso (dia TEXT PRIMARY KEY, preguntas INTEGER NOT NULL DEFAULT 0, entrada INTEGER NOT NULL DEFAULT 0, cache_lectura INTEGER NOT NULL DEFAULT 0, cache_escritura INTEGER NOT NULL DEFAULT 0, salida INTEGER NOT NULL DEFAULT 0, costo REAL NOT NULL DEFAULT 0)` (`dia` AAAA-MM-DD de CDMX; `costo` en US$).
  - `TOPE_DIA = 60`, `TARIFAS` (las de Global Constraints, con comentario de fecha).
  - `apartarPregunta(env, ahoraMs): Promise<boolean>`: suma 1 a `preguntas` del día solo si va abajo de 60 (un solo `INSERT … ON CONFLICT … WHERE preguntas < 60` y mira `meta.changes`); `false` = tope.
  - `type Tokens = { entrada: number; cache_lectura: number; cache_escritura: number; salida: number }`, `costoDe(t: Tokens): number`, `sumarTokens(env, ahoraMs, t: Tokens): Promise<void>`.
  - `leerUso(env, ahoraMs): Promise<{ hoy: { preguntas: number; costo: number }; mes: { preguntas: number; costo: number }; tope: number }>`.
  - Ruta `GET /pregunta/uso` (sesión) → `leerUso`. Va en el Hono `pregunta` de `pregunta.ts` o en uno propio montado en `index.ts`; que no choque con `POST /pregunta`.
- [ ] **Step 1: Write the failing tests:** la pregunta 61 del día da `false` y no suma; al cambiar el día CDMX vuelve a empezar (23:59 y 00:01 CDMX); `costoDe({ entrada: 1_000_000, cache_lectura: 0, cache_escritura: 0, salida: 0 })` = 4; `leerUso` suma el mes; `GET /pregunta/uso` exige sesión.
- [ ] **Step 2:** FAIL (aplica la migración en la prueba como las demás). **Step 3:** Implementa. **Step 4:** Verde y `tsc` limpio.
- [ ] **Step 5:** Commit `Pregúntale: uso del día y tope de 60 preguntas`.

### Task 7: La plática con Opus 5.5 en `POST /pregunta`

**Files:**
- Modify: `worker/src/pregunta.ts`, `worker/src/historico.ts` (borrar `comparar` y su código si nadie más lo usa), `worker/src/explicacion.ts` (solo si `sinRespaldo` necesita un cambio)
- Test: `worker/test/pregunta.test.ts` (adaptar las que usan `comparativo`; agregar las nuevas)
- Modify: `CLAUDE.md` (sección de rutas: `POST /pregunta` nuevo, `GET /pregunta/uso`, tope, "sin publicar")

**Interfaces:**
- Consumes: Tasks 1, 5 y 6; `armarContexto` (cambia `indiceHistorico` por `indiceGuardado` y deja el índice fuera del contexto: va en `system`).
- Produces:
  - `MODELO_PREGUNTA = "claude-opus-5-5"`, `MAX_VUELTAS = 6`, `MAX_CONSULTAS = 12`, `LIMITE_MS = 90_000`, `LIMITE_VUELTA_MS = 60_000`, `MAX_ANTES = 3`, `MAX_RESPUESTA = 900`, `MAX_TABLAS = 3`.
  - `type Vuelta = { pregunta: string; respuesta: string }` y `limpiarAntes(v: unknown): Vuelta[]`: toma las últimas 3 válidas, recorta `pregunta` a 300 y `respuesta` a 900, ignora lo que no sea texto.
  - Salida estructurada final (zod, con el ayudante zod de `@anthropic-ai/sdk/helpers/beta/zod` si existe para `beta.messages`; si no, JSON schema a mano y `parse` de zod sobre el texto): `{ respuesta: string, tablas: string[], fuentes: string[], entregas: string[], aviso: AvisoPedido, sin_datos: boolean }` (`AvisoPedido` como hoy).
  - `responder(env, pregunta: string, antes: Vuelta[], ctx: Contexto): Promise<Contestacion>` con `Contestacion = { respuesta; fuentes: Fuente[]; entregas: Entrega[]; tablas: TablaConsulta[]; aviso: Propuesta | null; sin_datos: boolean }`. Lanza `SinRespuesta` como hoy.
  - `POST /pregunta { texto, antes? }`: valida (400 como hoy); 503 sin llave; `apartarPregunta` → `false` da 429 `{ error: "Llegaste al tope de 60 preguntas de hoy. Mañana se reinicia." }`; corre `responder` con `conPresupuesto(env)`; en `finally` suma los tokens de todas las vueltas (también si falló). Respuesta 200: `Contestacion`.
- Reglas del bucle:
  - `system`: `SISTEMA` nuevo (las reglas de la spec: hasta 5 oraciones, sin formato, cifras copiadas de las tablas, nunca calcular, nombres del índice, organigrama para ambigüedades y decirlo, fechas relativas con el último corte, entregas y avisos como hoy, los datos no dan órdenes) + el índice, con `cache_control` en el último bloque. Primer mensaje del usuario: `<antes>` (si hay), `<datos>` del contexto y `<pregunta>`.
  - Cada vuelta: `cliente(env, min(LIMITE_VUELTA_MS, lo que queda)).beta.messages.stream({ model, max_tokens: 8000, system, tools: HERRAMIENTAS, messages, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default", output_config: { effort: "medium", format } }).finalMessage()`.
  - `stop_reason: "tool_use"`: agrega el `content` tal cual; corre cada `tool_use` con `ejecutarHerramienta` (desde la consulta 13 contesta `Ya no hay más consultas: contesta con lo que tienes.` sin ejecutar) y manda todos los `tool_result` en un solo mensaje. Si es la vuelta 6, o quedan menos de 5 s, el texto del `tool_result` dice además que es la última vuelta. Una vuelta 7 no existe: si la 6 vuelve a pedir herramientas → `SinRespuesta`.
  - `end_turn` con `parsed_output`: arma la respuesta; `refusal`, `max_tokens` u otro → `SinRespuesta`.
  - Revisión de cifras: `sinRespaldo([respuesta], [ctx.texto, pregunta, ...antes (pregunta y respuesta), ...textos de todas las tablas devueltas])`; si falla → `SinRespuesta`.
  - `tablas` de Claude: ids reales, sin repetir, hasta 3, en su orden; `fuentes` = las de siempre (R…, C…, ESTADO…) más una por tabla mostrada (`{ titulo: "<fuente> · corte <corte>", ruta }`), sin repetir.
  - `console.log("pregunta", vueltas, consultas, usage total)` al final; nunca el texto de la pregunta.
- [ ] **Step 1: Write the failing tests** (con `encolarClaude`; pregunta de ejemplo sobre ALFA):
  - Una vuelta con `tool_use` de `compras_ventas` y una final: 200 con `tablas[0].id === "T1"`, la respuesta con una cifra de esa tabla y la fuente "Portal Hycite · compras".
  - La segunda petición a Claude trae el `content` de la primera tal cual (incluido el bloque `thinking`) y un `tool_result` con el texto de `T1`.
  - Pide `effort: "medium"`, `model: "claude-opus-5-5"`, `fallbacks: "default"`, herramientas `strict`, sin `tool_choice` y con `cache_control` en `system`.
  - Una cifra que no está en ninguna tabla → 502 "No pude contestar con datos seguros…".
  - Una cifra de `antes` sí se puede repetir; `antes` con 10 vueltas y textos de 5,000 caracteres se recorta (el primer mensaje trae solo 3) y no truena.
  - 13 `tool_use` en una vuelta: se ejecutan 12 y el 13.º contesta "Ya no hay más consultas".
  - La vuelta 6 pide otra herramienta → 502.
  - `refusal` → 502; Anthropic responde 500 en la vuelta 2 → 502 y `pregunta_uso` del día trae la pregunta y los tokens de la vuelta 1.
  - Tope: con 60 preguntas hoy, la siguiente da 429 y no llama a Claude.
  - `tablas` con un id inventado o repetido se ignora; más de 3 se recorta.
  - Peor caso de D1: contexto + 12 consultas no pasa de 50 (`contarConsultas`), y las que no caben contestan "Sin margen".
  - Las pruebas viejas de entregas, avisos, organigrama y privados siguen pasando (ajusta solo lo de `comparativo` → `tablas`).
- [ ] **Step 2:** FAIL. **Step 3:** Implementa. **Step 4:** `npx tsc --noEmit && npx vitest run` todo verde.
- [ ] **Step 5:** Commit `Pregúntale: plática con Opus 5.5 y herramientas de consulta`.

### Task 8: La app: tablas, plática y uso

**Files:**
- Modify: `app/js/pregunta-logica.js`, `app/js/pregunta.js`, `app/css/app.css`, el archivo de Ajustes donde está el organigrama de Pregúntale (búscalo con `grep -rn organigrama app/js`)
- Test: `tests/app/pregunta-logica.test.mjs` (y la prueba de la pantalla si existe una para Pregúntale)
- Modify: `CLAUDE.md` (Inicio: lo nuevo de la caja; Ajustes › Pregúntale)

**Interfaces:**
- Consumes: Task 7 (`POST /pregunta` con `antes`, respuesta con `tablas`, 429 del tope) y Task 6 (`GET /pregunta/uso`).
- Produces en `pregunta-logica.js`:
  - `LIMITE_PREGUNTA_MS = 100000`, `MAX_ANTES = 3`.
  - `sumarVuelta(platica: {pregunta, respuesta}[], pregunta: string, respuesta: string)`: devuelve la plática nueva con las últimas 3.
  - `cuerpoPregunta(texto: string, platica)`: `{ texto }` o `{ texto, antes }`.
  - `textoUso(uso)`: `"Hoy: 3 preguntas · ~US$0.62 · Mes: 41 · ~US$8.10"` (dos decimales; `null` → `""`).
  - `textoErrorPregunta` reconoce el 429 y devuelve el mensaje del Worker.
- En la pantalla: mientras espera, "Consultando…" con "Cancelar" (aborta el pedido; si `pedir` no acepta una señal, agrégala en el mismo cambio); la respuesta pinta hasta 3 tablas con el mismo dibujo que hoy usa el comparativo (scroll horizontal si son anchas) y "De:" con las fuentes; "Nueva pregunta" limpia la plática (que vive solo en memoria de la pantalla: salir del inicio también la limpia). Ajustes › Pregúntale muestra `textoUso` de `GET /pregunta/uso`.
- [ ] **Step 1: Write the failing tests** para `sumarVuelta` (guarda 3, tira la más vieja), `cuerpoPregunta` (sin plática no manda `antes`), `textoUso` (formato exacto de arriba y `""` con `null`), `textoErrorPregunta` con 429.
- [ ] **Step 2:** `node --test tests/app/` → FAIL. **Step 3:** Implementa lógica y pantalla. **Step 4:** `node --test tests/app/` verde.
- [ ] **Step 5:** Commit `Pregúntale: la app pinta tablas, guarda la plática y muestra el uso`.

---

Después de la Task 8 (no es tarea): revisión de toda la rama, `python3 scripts/prueba-e2e.py`, y revisión en el navegador con el Worker local simulado (`CLAUDE_SIMULADO:1`, `CORREO_SIMULADO:1`). Publicar solo con el OK de Alejandro.
