# Avisos inteligentes · plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** que Alejandro pida cualquier aviso en sus palabras y que Claude lo vigile: como regla exacta cuando cabe, o como aviso libre revisado con Claude Haiku cuando llega algo nuevo y una vez al día.

**Architecture:** `mis_avisos` suma la clase `libre`. `POST /mis-avisos/entender` propone regla, libre o "no". Un módulo nuevo, `mis-avisos-libres.ts`, detecta lo nuevo, arma el contexto (el de Pregúntale más CIFRAS, OFICINA y LO NUEVO), hace una sola llamada a Haiku por corrida y avisa solo cuando un aviso pasa de "no se cumple" a "se cumple". La app gana la caja "¿De qué te aviso?", la vista de los avisos libres y el botón "No era esto".

**Tech Stack:** Worker con Hono, TypeScript, D1 y zod; `@anthropic-ai/sdk` (`messages.parse` + `zodOutputFormat`); pruebas con vitest-pool-workers y `CLAUDE_SIMULADO`. App en JS plano con `h()`; pruebas con `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-15-avisos-inteligentes-design.md`

## Global Constraints

- Modelo `claude-haiku-5-5`, `effort: "low"`, cliente `cliente(env)` de `importantes.ts`; `claudeListo(env)` decide si hay Claude.
- Los datos van entre etiquetas y el prompt dice que son material, no instrucciones.
- Nunca leer tipos privados (`PRIVADOS_JSON` de `privado.ts`; `armarContexto` ya los excluye).
- Silencio: con `enSilencio(config.silencio, ahoraMs)` no se revisa ni se mueve el cursor.
- Oficina en ensayo (sucursal con `ensayo = 1`, o quincena con `ensayo = 1`) no entra en OFICINA ni en LO NUEVO.
- `MAX_AVISOS = 50` (reglas y libres juntos).
- Tamaños:
  - texto del aviso: 3 a 200 caracteres;
  - `entendido`: ≤ 160;
  - `motivo`: ≤ 120;
  - título del push: "🔔 " + el aviso en corto (≤ 60);
  - `rechazos`: hasta 5.
- Tope de vigilancia: 60 llamadas por día CDMX (`diaCdmx` de `agenda.ts`). No cuentan `/entender` ni Pregúntale.
- Revisión del día: la primera corrida a partir de las 8:00 CDMX (`minutoCdmx(ahoraMs) >= 480`).
- Push solo con `enviarATodos`, `url: "#/mis-avisos"` y `tag: "mis-avisos-<id>"`. Nada a terceros.
- Repo público: sin nombres reales en pruebas (usar ALFA, BETA, Sucursal Uno).
- Git: `git add` y `git commit` en llamadas separadas, nunca `-a`. Commits con `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Pruebas: `cd worker && npx vitest run` y `node --test tests/app/` desde la raíz del worktree.

## Review Focus

1. **Claude contesta un id de aviso que no existe o que está apagado:** se ignora y no truena la corrida (prueba en la Task 4).
2. **El motivo trae una cifra inventada:** ese aviso no cambia en la corrida; los demás sí (prueba en la Task 4).
3. **Llega algo nuevo durante el silencio:** no se revisa y la primera corrida después del silencio lo ve (prueba en la Task 4).
4. **Una quincena de Oficina en ensayo cambia de estado:** no dispara revisión ni sale en el contexto (prueba en la Task 4).
5. **Se llega al límite de 50 con mezcla de reglas y libres:** 409 `limite`, y la app dice "Llegaste a 50 avisos" (pruebas en las Tasks 1 y 5).

---

### Task 1: Datos y rutas para avisos libres

**Files:**
- Create: `worker/migrations/0024_avisos_libres.sql`
- Modify: `worker/src/mis-avisos.ts`
- Test: `worker/test/mis-avisos.test.ts`

**Interfaces:**
- Produces:
  - columnas de `mis_avisos`: `clase TEXT NOT NULL DEFAULT 'regla'`, `texto TEXT`, `entendido TEXT`, `cumple INTEGER NOT NULL DEFAULT 0`, `callado INTEGER NOT NULL DEFAULT 0`, `motivo TEXT`, `rechazos TEXT`;
  - `MAX_AVISOS = 50`;
  - tipo exportado `FilaAviso` (la fila completa);
  - `GET /mis-avisos`: los libres salen con `clase: "libre"`, `texto`, `entendido`, `cumple` (bool), `motivo`, `ultimo_aviso`, `nota` y `actual: null`;
  - `POST /mis-avisos`: acepta el cuerpo de regla de hoy (con `clase: "regla"` opcional) o `{ clase: "libre", texto, entendido }`;
  - `PATCH /mis-avisos/:id`:
    - `{ activo }` solo apaga o prende y conserva todo;
    - `{ opinion: "no" }` solo para libres con `ultimo_aviso`: agrega `motivo` a `rechazos` (máximo 5; el más viejo sale) y pone `callado = 1`;
    - un cuerpo completo de regla o de libre (con `clase`) **reemplaza** el aviso: puede cambiar de clase y deja `cumple = 0`, `callado = 0`, `motivo`, `rechazos`, `ultimo_*` y `nota` en NULL o 0;
  - para los libres, `concepto = 'libre'`, `por = ''`, `equipo = ''`, `condicion = ''` y `cifra = 0`;
  - `revisarMisAvisos` solo lee `clase = 'regla'`.
  - Crear o reemplazar un libre llama a `marcarNovedad(env)` de la Task 4. Hasta que exista, se exporta desde `mis-avisos-libres.ts` como función vacía en esta task.

- [ ] **Step 1: Pruebas que fallan** en `describe("avisos libres")`:
  - `crea un libre y lo lista`: POST `{clase:"libre", texto:"Avísame si ALFA baja de lugar", entendido:"Te aviso cuando ALFA baje de lugar"}` → 201. GET trae `{clase:"libre", cumple:false, actual:null}`.
  - `libre: texto de 2 caracteres o entendido de 161 → 400`.
  - `límite de 50 con mezcla`: 25 reglas y 25 libres por SQL; el siguiente POST da 409 `{error:"limite"}`.
  - `reemplazo regla → libre borra el estado`: regla con `ultimo_dato` y `ultimo_aviso`; PATCH con cuerpo libre → `clase` libre, `ultimo_aviso` null, `cumple` false.
  - `apagar conserva cumple y motivo`.
  - `No era esto`: libre con `cumple = 1`, `motivo "M1"` y `ultimo_aviso`; PATCH `{opinion:"no"}` → `rechazos` `["M1"]`, `callado` 1. Seis veces con motivos distintos → quedan los últimos 5.
  - `No era esto en una regla o un libre sin aviso → 400`.
  - `revisarMisAvisos ignora libres`: un libre activo y ningún push.
- [ ] **Step 2:** `cd worker && npx vitest run test/mis-avisos.test.ts`. Esperado: FAIL (columna `clase` inexistente).
- [ ] **Step 3:** escribir la migración 0024 (`ALTER TABLE mis_avisos ADD COLUMN …` por columna) y cambiar las rutas. Los esquemas zod pasan a ser `z.discriminatedUnion("clase", …)`; la regla sin `clase` se normaliza a `"regla"` antes de validar.
- [ ] **Step 4:** `npx vitest run test/mis-avisos.test.ts`. Esperado: PASS, y las 21 pruebas viejas siguen verdes.
- [ ] **Step 5:** commit "Avisos libres: columnas, rutas y No era esto (migración 0024)".

### Task 2: Entender el aviso

**Files:**
- Create: `worker/src/mis-avisos-entender.ts`
- Modify: `worker/src/mis-avisos.ts` (montar la ruta), `worker/src/claude-simulado.ts`
- Test: `worker/test/mis-avisos-entender.test.ts`

**Interfaces:**
- Consumes: `canonico`, `equiposDe` y `CONCEPTOS` de `mis-avisos-datos.ts`; `indiceHistorico` de `historico.ts`; `cliente`, `MODELO` y `claudeListo` de `importantes.ts`; la config de tipos (`leerConfig`).
- Produces:
  - `type Propuesta = { clase: "regla"; concepto; por; equipo; condicion; cifra } | { clase: "libre"; texto: string; entendido: string } | { clase: "no"; razon: string }`
  - `export const PropuestaClaude` (esquema zod que contesta Claude, plano y con `clase` como enum; lo reusa la Task 3);
  - `export async function validarPropuesta(env, p: z.infer<typeof PropuestaClaude>, texto: string): Promise<Propuesta>`: una regla con un equipo que no existe se vuelve `{clase:"no", razon:"No encontré a <EQUIPO>."}`; budget y ritmo fuerzan subterritorio; la cifra va de -1000 a 1000;
  - `export async function entender(env, texto: string): Promise<Propuesta>`;
  - `POST /mis-avisos/entender { texto }` (sesión): 200 `{ propuesta }`, 400 si el texto no mide de 3 a 200, 503 `{error:"sin_claude"}` sin Claude, 502 `{error:"claude"}` si Claude falla.
- Prompt de sistema: empieza con `"Entiendes avisos"`. Lleva las cuatro cifras con su definición (la misma de `pregunta.ts`), la lista de tipos de reporte por nombre, el índice del histórico y la regla de que solo es libre algo que se pueda saber con los reportes, correos importantes, estado, agenda, pendientes u Oficina de la app.
- Simulado: si `system` empieza con `"Entiendes avisos"`:
  - texto con `/(\w+) .*abajo de (\d+) ?% del budget/i` → regla budget, subterritorio, `$1` en mayúsculas, abajo, `$2`;
  - texto con `/clima/i` → `{clase:"no", razon:"Eso no está en tus reportes."}`;
  - otro → libre con `entendido: "Te aviso: " + texto`.

- [ ] **Step 1: Pruebas que fallan:**
  - `regla con equipo real`: hay un `hist_budget` con ALFA; "avísame si ALFA va abajo de 70 % del budget" → `{clase:"regla", concepto:"budget", por:"subterritorio", equipo:"ALFA", condicion:"abajo", cifra:70}`.
  - `regla con equipo inexistente → no`: con ZETA → `{clase:"no", razon:"No encontré a ZETA."}`.
  - `libre`: "avísame si ALFA baja de lugar" → `clase:"libre"`, `entendido` contiene "ALFA".
  - `no`: "avísame del clima" → `clase:"no"`.
  - `400 con texto de 2`; `503 sin ANTHROPIC_API_KEY ni simulado`; `502 con forzarRespuestaClaude(500)`.
  - `no crea nada`: COUNT de `mis_avisos` sigue en 0.
- [ ] **Step 2:** `npx vitest run test/mis-avisos-entender.test.ts`. Esperado: FAIL (módulo inexistente).
- [ ] **Step 3:** implementar. `entendido` y `razon` se recortan a 160 y se limpian los espacios.
- [ ] **Step 4:** `npx vitest run test/mis-avisos-entender.test.ts`. Esperado: PASS.
- [ ] **Step 5:** commit "Avisos: POST /mis-avisos/entender (regla, libre o no)".

### Task 3: Pregúntale propone avisos libres

**Files:**
- Modify: `worker/src/pregunta.ts`, `worker/src/claude-simulado.ts` (si su rama de Pregúntale arma `aviso`)
- Test: `worker/test/pregunta.test.ts`

**Interfaces:**
- Consumes: `PropuestaClaude` y `validarPropuesta` de la Task 2.
- Produces: `Contestacion.aviso: Propuesta | null`. `null` cuando no se pidió o cuando `validarPropuesta` da `clase: "no"`; en ese caso, su `razon` se agrega al final de la respuesta (como hoy "No encontré a X.").
- Cambio en `SISTEMA`: la línea de avisos explica las dos clases. Regla si cabe exacta en las cuatro cifras; si no, `clase: "libre"` con `texto` (lo que pidió) y `entendido` (una oración dirigida a él). Si no es algo de la app, `pedido: false`.
- `AvisoPedido` pasa a ser `PropuestaClaude.extend({ pedido: z.boolean() })`.

- [ ] **Step 1: Pruebas que fallan:**
  - `aviso libre`: con `forzarRespuestaClaude` y un aviso `{pedido:true, clase:"libre", texto:"…", entendido:"Te aviso cuando…", …}` → `aviso` igual a `{clase:"libre", texto, entendido}`.
  - `regla sigue igual`: la prueba vieja de regla, ahora con `clase:"regla"` en la salida.
  - `equipo inexistente`: `aviso` null y la respuesta termina en "No encontré a ZETA.".
- [ ] **Step 2:** `npx vitest run test/pregunta.test.ts`. Esperado: FAIL.
- [ ] **Step 3:** implementar.
- [ ] **Step 4:** `npx vitest run test/pregunta.test.ts`. Esperado: PASS.
- [ ] **Step 5:** commit "Pregúntale: propone avisos libres además de reglas".

### Task 4: Vigilancia de los avisos libres

**Files:**
- Create: `worker/src/mis-avisos-libres.ts`
- Modify: `worker/src/index.ts` (cron), `worker/src/claude-simulado.ts`
- Test: `worker/test/mis-avisos-libres.test.ts`

**Interfaces:**
- Consumes:
  - `armarContexto(env, ahoraMs)` de `pregunta.ts`;
  - `calcularLideres` de `lideres.ts`; `encabezadoHycite` y `encabezadoBudget` de `encabezados.ts`;
  - `sucursales` de `oficina/avisar.ts`; tabla `oficina_quincenas` (`id, estado, limite, pago, ensayo, sucursal`);
  - `sinRespaldo` de `explicacion.ts`; `enviarATodos` y `contarPorReenviar`; `enSilencio`, `minutoCdmx` y `diaCdmx`;
  - `FilaAviso` de la Task 1.
- Produces:
  - `type Estado = { cursor: string; huella_oficina: string; ultimo_dia: string; dia_llamadas: string; llamadas_hoy: number; novedad: boolean }`, en `config` con clave `mis_avisos_libres`. Si no existe, `cursor` es la hora de la primera corrida, para no revisar el pasado.
  - `export async function marcarNovedad(env): Promise<void>`: pone `novedad: true`.
  - `export async function novedades(env, desde: string): Promise<string[]>`: líneas de LO NUEVO. Incluye:
    - tarjetas con `actualizado > desde`, `importado = 0` y tipo no privado: "Reporte <nombre>: <título> · KPI <kpi>";
    - `correo_importancia` con `importante = 1` y `clasificado > desde`: "Correo importante de <de_nombre>: <razon>";
    - `faltas` con `detectada > desde`: "No llegó <nombre>".
  - `export async function huellaOficina(env, ahoraMs): Promise<{ huella: string; lineas: string[] }>`: por sucursal fuera de ensayo, su nombre y la última quincena no aprobada (o la última), con estado, días al pago, si venció (hoy > `limite` y estado borrador o ajustes) y cargos por quitar. `huella` = JSON de `[sucursal, quincena, estado, vencida]`.
  - `export async function contextoAvisos(env, ahoraMs, nuevo: string[]): Promise<string>`: `armarContexto().texto` + "CIFRAS:" (líderes `sub pct% estado`; ranking HyCite con lugar de cada director; budget por sub) + "OFICINA:" + "LO NUEVO:" (o "(revisión del día)"). Si una sección falla, va "(no se pudo leer <sección>)".
  - `export const VeredictoAvisos = z.object({ avisos: z.array(z.object({ id: z.number(), cumple: z.boolean(), motivo: z.string() })) })`.
  - `export async function revisarAvisosLibres(env, ahoraMs): Promise<number>` (cuántos push):
    1. Sin libres activos, o sin `claudeListo`: return 0, sin tocar el estado.
    2. En silencio: return 0, sin tocar el estado.
    3. `nuevo = novedades(cursor)`; `oficina = huellaOficina()`.
    4. Revisa si se cumple alguna:
       - `nuevo.length`;
       - `oficina.huella !== huella_oficina`;
       - `novedad`;
       - revisión del día: `diaCdmx(ahoraMs) !== ultimo_dia` y `minutoCdmx(ahoraMs) >= 480`.
       Si ninguna, return 0.
    5. Si `llamadas_hoy >= 60` (en el mismo `dia_llamadas`), return 0.
    6. Una llamada a Haiku. El prompt de sistema empieza con `"Vigilas avisos"` y el contexto va en `<datos>`. Cada aviso va en una línea `[AV<id>] Pidió: <texto> · Lo entendí: <entendido> · Hoy: <se cumple|no se cumple>[ · Motivo anterior: …][ · Alejandro dijo que esto NO era: <rechazos>]`.
    7. Si Claude falla, se niega o se corta: suma la llamada y no toca nada más; return 0.
    8. Por cada veredicto con id de un libre activo (los demás se ignoran):
       - motivo recortado a 120; si `sinRespaldo([motivo], [contexto])` no está vacío, se salta ese aviso;
       - `cumple` false → `cumple = 0`, `callado = 0`, `motivo` actualizado;
       - `cumple` true, con `cumple` antes en 0 y `callado` 0 → push (título `"🔔 " + entendido recortado a 58 + "…"` si hace falta; cuerpo = motivo), y `cumple = 1`, `motivo`, `ultimo_aviso`;
       - `cumple` true en cualquier otro caso → solo `cumple = 1` y `motivo`.
    9. Guarda el estado: `cursor` = la hora de esta corrida, `huella_oficina`, `ultimo_dia` (si fue la revisión del día o ya pasó de las 8:00), contador y `novedad: false`.
  - En `index.ts`: `await revisarAvisosLibres(env, programadoMs).catch((e) => console.error("avisos libres", e))` después de `revisarMisAvisos`.
  - `GET /mis-avisos` suma `vigilancia: { claude: boolean, pausado: boolean }`. `pausado` = llegó al tope hoy.
- Simulado: si `system` empieza con `"Vigilas avisos"`, contesta `{avisos: []}`. Las pruebas usan `forzarRespuestaClaude`.

- [ ] **Step 1: Pruebas que fallan** (cada una inserta un libre activo id 1 y llama `revisarAvisosLibres` con un `ahoraMs` de las 12:00 CDMX, salvo que diga otra hora):
  - `sin nada nuevo y ya revisado hoy no llama`: `peticionesClaude()` vacío.
  - `primera corrida solo fija el cursor`: no hay estado; una tarjeta vieja no cuenta como nueva; `ultimo_dia` vacío. La revisión del día sí llama una vez.
  - `tarjeta nueva dispara y suena`: forzar `{avisos:[{id:1,cumple:true,motivo:"ALFA bajó al 4.º lugar"}]}` y una tarjeta con KPI "ALFA 4.º lugar" → 1 push con cuerpo "ALFA bajó al 4.º lugar"; la fila queda `cumple 1`.
  - `sigue cumpliéndose: no suena dos veces`: la segunda corrida con otra tarjeta y el mismo veredicto → 0 push; `motivo` actualizado.
  - `deja de cumplirse y vuelve: suena otra vez`.
  - `callado no suena hasta un false`: `callado = 1`; true → 0 push; false y luego true → 1 push.
  - `id desconocido o apagado se ignora`: veredicto con id 99 y con el id de un libre apagado → sin error y 0 push.
  - `cifra sin respaldo no cambia el aviso`: motivo "bajó 37 %" cuando 37 no está en el contexto → `cumple` sigue en 0; otro aviso de la misma respuesta sí cambia.
  - `silencio no revisa ni mueve el cursor`: a las 23:00 con una tarjeta nueva → 0 llamadas. A las 6:10, la misma tarjeta → 1 llamada.
  - `Oficina en ensayo no dispara`: sucursal en ensayo cuya quincena pasa a `enviada` → 0 llamadas; el contexto no trae su nombre.
  - `Oficina real dispara`: sucursal fuera de ensayo cuya quincena pasa a `enviada` → 1 llamada.
  - `tope de 60`: `llamadas_hoy = 60` hoy → 0 llamadas y `GET /mis-avisos` trae `vigilancia.pausado: true`.
  - `Claude falla: nada cambia y se reintenta`: `forzarRespuestaClaude(500)` → el cursor no se mueve; la siguiente corrida vuelve a llamar.
  - `crear un libre cuenta como novedad`: POST de un libre y luego `revisarAvisosLibres` → 1 llamada.
  - `no lee privados`: una tarjeta `bonos` nueva no sale en LO NUEVO ni dispara.
- [ ] **Step 2:** `npx vitest run test/mis-avisos-libres.test.ts`. Esperado: FAIL (módulo inexistente).
- [ ] **Step 3:** implementar. Quitar la función vacía de la Task 1.
- [ ] **Step 4:** `npx vitest run`. Esperado: toda la suite PASS.
- [ ] **Step 5:** commit "Avisos libres: vigilancia con Claude en el cron (lo nuevo, revisión del día, tope y silencio)".

### Task 5: La app

**Files:**
- Modify: `app/js/mis-avisos-logica.js`, `app/js/mis-avisos.js`, `app/js/pregunta.js`, `app/css/app.css` (o donde viven hoy los estilos de mis-avisos)
- Test: `tests/app/mis-avisos-logica.test.mjs`

**Interfaces:**
- Consumes: las rutas de las Tasks 1, 2 y 4.
- Produces, en `mis-avisos-logica.js`:
  - `textoAviso(a)`: regla → `textoRegla(a)`; libre → `a.entendido`;
  - `estadoLibre(a)`: `"Sin novedad"` si no se cumple; `"Se cumple: " + motivo` si se cumple;
  - `mensajeLimite = "Llegaste a 50 avisos: quita uno primero."`;
  - `notaAcceso` cuenta los dos tipos.
- Pantalla `#/mis-avisos`:
  - arriba, la caja "¿De qué te aviso?" (textarea de 200 caracteres) con el botón **Entender** → `POST /mis-avisos/entender`;
  - debajo, la propuesta: "Lo entendí así: <textoAviso>" con **Crear aviso** y **Cambiar** (Cambiar regresa el foco al texto), o la `razon` si es "no";
  - "Con cifra exacta" plegado (`<details>`) con el formulario de hoy;
  - en la lista, un libre muestra `entendido`, `estadoLibre`, "Último aviso <fecha>" y, si tiene `ultimo_aviso` y no está callado, **No era esto** (PATCH `{opinion:"no"}`, luego "Anotado: no te vuelvo a avisar por esto");
  - **Cambiar** de cualquier aviso llena la caja con `texto` (libre) o con `textoRegla` (regla), y al confirmar manda PATCH con la propuesta nueva;
  - si `vigilancia.claude` es false: "Los avisos libres necesitan a Claude"; si `vigilancia.pausado`: "Pausados hasta mañana: se llegó al tope del día".
- `pregunta.js`: `avisoArmado(a)` usa `textoAviso(a)`, manda la propuesta tal cual y usa `mensajeLimite`.
- Errores de Entender: 503 → "Claude no está disponible"; 502 o sin conexión → "No se pudo entender; intenta otra vez".

- [ ] **Step 1: Pruebas que fallan:**
  - `textoAviso` de una regla es igual a `textoRegla`; de un libre, igual a su `entendido`.
  - `estadoLibre({cumple:false})` da "Sin novedad"; `estadoLibre({cumple:true, motivo:"X"})` da "Se cumple: X".
  - `mensajeLimite` dice "50".
  - `notaAcceso` con 1 regla y 1 libre activos dice "2 activos".
- [ ] **Step 2:** `node --test tests/app/`. Esperado: FAIL.
- [ ] **Step 3:** implementar la lógica y la pantalla.
- [ ] **Step 4:** `node --test tests/app/`. Esperado: PASS.
- [ ] **Step 5: Prueba en el navegador, en el banco local** (Worker con `--persist-to`, `CLAUDE_SIMULADO:1` y `APP_ORIGIN`; copia de la app apuntando a ese puerto, como en Mis avisos):
  - Entender "avísame si ALFA baja de lugar" → "Lo entendí así" → Crear;
  - el aviso sale en la lista como "Sin novedad";
  - **No era esto** aparece tras poner `ultimo_aviso` por SQL;
  - Cambiar lo vuelve a entender.
  Captura de pantalla.
- [ ] **Step 6:** commit "Avisos libres en la app: ¿De qué te aviso?, lista y No era esto".

### Task 6: Documentación

**Files:**
- Modify: `CLAUDE.md` (entrada "Mis avisos" de Rutas del Worker), `PLAN.md` (casilla nueva sin marcar: "Avisos inteligentes")

- [ ] **Step 1:** describir en CLAUDE.md:
  - `/mis-avisos/entender`;
  - la clase libre;
  - la vigilancia (`mis-avisos-libres.ts`, `config.mis_avisos_libres`, tope de 60, revisión de las 8:00, ensayo fuera);
  - "No era esto";
  - el límite de 50;
  - la línea de Depurar "Un aviso libre no sonó": `select id, clase, cumple, callado, motivo, ultimo_aviso from mis_avisos` y `select valor from config where clave='mis_avisos_libres'`.
- [ ] **Step 2:** `cd worker && npx vitest run` y `node --test tests/app/`. Esperado: todo PASS.
- [ ] **Step 3:** commit "CLAUDE.md y PLAN.md: avisos inteligentes (sin publicar)".
