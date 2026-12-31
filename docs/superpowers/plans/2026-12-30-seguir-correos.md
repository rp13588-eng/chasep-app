# Seguir correos Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Seguimientos de correo pedidos desde la app que revisan cada correo nuevo de Gmail e iCloud con Claude Haiku y avisan por push.

**Architecture:** Módulo nuevo `worker/src/seguimientos.ts` (rutas con sesión + `revisarSeguimientos` en `alCron`, aparte de Importantes), migración 0033, y en la app una sección en Mis avisos (`app/js/seguimientos.js`, lógica pura en `seguimientos-logica.js`) más un botón "Seguir" en el lector de correo.

**Tech Stack:** Cloudflare Workers + Hono + D1 + zod, `@anthropic-ai/sdk` (`messages.parse` + `zodOutputFormat`), vitest con `cloudflare:workers`; app en JS de módulos con `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-30-seguir-correos-design.md`

## Global Constraints

- Sin recordatorios en Recordatorios de iCloud; nunca tocar ni marcar correos.
- Hasta 20 seguimientos activos (409 `{ error: "limite" }`); texto 3 a 200 caracteres.
- Push: título ≤ 80, cuerpo ≤ 200, `url` `#/correo/<id>`, `tag` `seguir-<id>-<mensaje>`; respeta `enSilencio(config.silencio)`.
- Vence a los 30 días de creado (sin push). Un correo avisa una sola vez; con error de Claude, hasta 3 intentos.
- Gmail: `newer_than:1d -in:spam -in:trash -in:sent`, sin el filtro de "no entran". iCloud: `recientes()` de `icloud.ts`.
- Hasta 20 correos por corrida. Modelo: `MODELO` de `importantes.ts` (`claude-haiku-5-5`).
- Sin seguimientos activos: cero llamadas a Gmail, iCloud y Claude.
- Nada de nombres, correos ni números de pedido reales en el repo.

## Review Focus

- Correo que llegó antes de crear el seguimiento → no avisa (se marca visto sin Claude). Test en Task 2.
- Claude devuelve un id que no es de un seguimiento activo → se ignora, sin push. Test en Task 2.
- Correo de iCloud aún sin texto (la Mac sube el texto después) con menos de 30 min → no se marca visto; se revisa en la siguiente corrida. Test en Task 2.
- Correo final → avisa y luego termina el seguimiento con `motivo_fin`. Test en Task 2.
- Botón "Seguir" con asunto largo o vacío → borrador ≤ 200 caracteres y "(sin asunto)". Test en Task 3.

---

### Task 1: Tablas y rutas de seguimientos

**Files:**
- Create: `worker/migrations/0033_seguimientos.sql`, `worker/src/seguimientos.ts`, `worker/test/seguimientos.test.ts`
- Modify: `worker/src/index.ts` (`app.route("/", seguimientos)`)

**Interfaces:**
- Produces: tabla `seguimientos (id INTEGER PK, texto TEXT NOT NULL, creado TEXT NOT NULL, activo INTEGER NOT NULL DEFAULT 1, termino TEXT, motivo_fin TEXT, vence TEXT NOT NULL)`; tabla `seguimiento_correos (mensaje TEXT PK, cuenta TEXT NOT NULL, recibido TEXT, revisado TEXT, intentos INTEGER NOT NULL DEFAULT 0, error TEXT, seguimiento_id INTEGER, titulo TEXT, que_paso TEXT, asunto TEXT, final INTEGER NOT NULL DEFAULT 0, avisado TEXT)` con índice en `seguimiento_id`.
- `export const seguimientos: Hono<{ Bindings: Cloudflare.Env }>`
- `GET /seguimientos` → `{ seguimientos: { id, texto, creado, activo, termino, motivo_fin, vence, estado: "siguiendo"|"termino"|"vencio"|"apagado", historial: { mensaje, cuenta, recibido, titulo, que_paso, final }[] }[] }` (activos primero, luego por `creado` desc; historial por `recibido` desc).
- `POST /seguimientos { texto }` → 201 `{ id }`; `PATCH /seguimientos/:id { activo: boolean }` (volver a seguir pone `vence` = ahora + 30 días y borra `termino`/`motivo_fin`); `DELETE /seguimientos/:id` (borra también su historial).

- [ ] **Step 1: Tests** (`describe("rutas")`): sin sesión 401; POST con texto de 2 o 201 caracteres → 400; POST válido → 201 y GET lo trae con `estado: "siguiendo"` y `vence` = creado + 30 días; el 21.º activo → 409 `limite` (uno apagado no cuenta); PATCH `{activo:false}` → `estado: "apagado"`; PATCH id inexistente → 404; DELETE quita fila e historial; un seguimiento con `vence` pasado sale `estado: "vencio"`.
- [ ] **Step 2:** `cd worker && npx vitest run test/seguimientos.test.ts` → FAIL.
- [ ] **Step 3:** Migración y rutas (`exigirSesion`, zod como en `mis-avisos.ts`).
- [ ] **Step 4:** Mismo comando → PASS.
- [ ] **Step 5:** Commit.

### Task 2: Revisión en el cron

**Files:**
- Modify: `worker/src/seguimientos.ts`, `worker/src/index.ts` (en `alCron`, después de `revisarImportantesIcloud`: `await revisarSeguimientos(env, programadoMs).catch((e) => console.error("seguimientos", e));`), `worker/src/claude-simulado.ts` (rama `cuerpo.system?.startsWith("Sigues correos")` → `{ seguimiento: null, titulo: "", que_paso: "", final: false }`)
- Test: `worker/test/seguimientos.test.ts` (`describe("revisión")`)

**Interfaces:**
- Consumes: `listar`, `inicioDelTexto`, `cuenta` (gmail.ts); `icloudListo`, `recientes` (icloud.ts); `cliente`, `claudeListo`, `MODELO`, `detieneLaVuelta`, `SinVeredicto` (importantes.ts); `enviarATodos`, `contarPorReenviar` (notificar.ts); `enSilencio`; `leerConfig`.
- Produces: `export async function revisarSeguimientos(env: Cloudflare.Env, ahoraMs: number): Promise<{ avisados: string[] }>`; `export const SISTEMA_SEGUIR` (empieza con "Sigues correos"); `export function consultaSeguir(activos: { id: number; texto: string }[], m: Mensaje, texto: string): string`.
- Salida de Claude (zod): `{ seguimiento: number | null, titulo: string, que_paso: string, final: boolean }`.

Orden por corrida: vencer los activos con `vence` < ahora (`activo` 0, `termino` = ahora, `motivo_fin` "Venció"); si no quedan activos o no `claudeListo`, salir. Juntar Gmail (si `cuenta`) e iCloud (si `icloudListo().listo`), descartar los que ya están en `seguimiento_correos` con `revisado` o con 3 intentos; los anteriores al `creado` más reciente de los activos se guardan como vistos sin Claude; iCloud sin texto y con menos de 30 min se salta sin guardar. Del más viejo al más nuevo, hasta 20: una llamada a Claude con todos los activos; guardar fila; si `seguimiento` es un id activo: push (salvo silencio) y si `final`, terminar el seguimiento con `motivo_fin` = `titulo`. `detieneLaVuelta` corta la corrida.

- [ ] **Step 1: Tests** con `CORREO_SIMULADO`/`CLAUDE_SIMULADO`, `encolarClaude` y filas en `icloud_correos` + `config.icloud_mac`:
  - sin activos → `peticionesClaude().length === 0`;
  - Claude contesta `{seguimiento: <id>, titulo: "🚚 Va en camino", que_paso: "…", final: false}` → fila con `seguimiento_id`, `avisado` no nulo, y el GET trae ese historial; segunda corrida no vuelve a llamar por ese correo;
  - `final: true` → seguimiento `estado: "termino"`, `motivo_fin` = título;
  - id 999 → sin `seguimiento_id` ni push;
  - correo con fecha anterior a `creado` → fila sin llamar a Claude;
  - en silencio (hora 23:00 CDMX) → fila con `seguimiento_id` y `avisado` nulo;
  - iCloud sin texto y 10 min de antigüedad → sin fila; con texto en la siguiente corrida → se revisa;
  - Claude con error 500 tres veces → `intentos` 3 y ya no se pide.
- [ ] **Step 2:** `npx vitest run test/seguimientos.test.ts` → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** `npx vitest run` (todo el Worker) → PASS; `npx tsc --noEmit` limpio.
- [ ] **Step 5:** Commit.

### Task 3: App — sección "Seguir correos" y botón "Seguir"

**Files:**
- Create: `app/js/seguimientos-logica.js`, `app/js/seguimientos.js`, `tests/app/seguimientos-logica.test.mjs`
- Modify: `app/js/mis-avisos.js` (pinta `seccionSeguimientos()` arriba de la lista), `app/js/correo.js` (botón "Seguir" en `botonesLector()`, Gmail e iCloud), `app/css/app.css` si hace falta, `app/sw.js` si lista archivos.

**Interfaces:**
- `export function borradorSeguir(de: { nombre?: string, correo?: string }, asunto: string): string` → `"<nombre o correo>: <asunto o (sin asunto)>"`, recortado a 200.
- `export function textoEstado(s, ahoraMs): string` → "Siguiendo · vence <d-mmm>", "Terminó: <motivo>", "Venció", "Apagado".
- `export const BORRADOR = "chasep.seguir-borrador"` (sessionStorage): el botón lo escribe y va a `#/mis-avisos`; la sección lo lee, llena el cuadro y lo borra.
- `export function seccionSeguimientos({ soloLectura }): { panel: HTMLElement, cargar(): Promise<void> }`

- [ ] **Step 1: Tests** de `borradorSeguir` (nombre, solo correo, asunto vacío, recorte a 200) y `textoEstado` (los cuatro estados).
- [ ] **Step 2:** `node --test tests/app/seguimientos-logica.test.mjs` → FAIL.
- [ ] **Step 3:** Implementar lógica, sección (cuadro "¿Qué correo sigo?", Guardar, lista con historial que abre `#/correo/<id>`, Apagar / Volver a seguir, Quitar con confirmación) y botón.
- [ ] **Step 4:** `node --test tests/app/` → PASS; revisar en el navegador local con `scripts/sesion-local.sh` (Mis avisos y un correo simulado).
- [ ] **Step 5:** Commit.

### Task 4: Documentar y verificar todo

- [ ] CLAUDE.md: entrada "Seguir correos" (rutas, cron, tablas) y en Depurar cómo revisar un seguimiento que no avisó.
- [ ] `cd worker && npx vitest run`, `node --test tests/app/`, `python3 -W error -X dev -m unittest discover -s watcher/tests` → todo PASS.
- [ ] `scripts/revisar-secretos.sh` → exit 0. Commit.
- [ ] Publicar solo con OK de Alejandro (fuera de ventanas, `regresar.sh --anotar`, migración 0033, Worker, app). Después: alta del seguimiento del pedido de Apple, `vigia.py terminar apple-pedido`, apagar la tarea `vigilancias-correo`.
