# Pendientes del día · plan de trabajo

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Una lista "Pendientes" en la app (a mano, WhatsApp y correos que piden algo) que también sale en el resumen de las 6:00.

**Architecture:** Tabla `pendientes` en D1 (migración 0016) y rutas en `worker/src/pendientes.ts`. Los de WhatsApp llegan como tarjeta `tipo: "pendientes"` que `/ingest` convierte en filas, sin crear tarjeta. Los de correo no se guardan como filas: se calculan al pedir la lista (veredicto `pide` de Importantes + estrellas de Gmail, menos lo ya contestado o archivado). La app agrega `#/pendientes`, una fila en el inicio y una sección en `#/resumen`.

**Tech Stack:** Cloudflare Worker (Hono, TypeScript, D1, vitest con `@cloudflare/vitest-pool-workers`), PWA sin build (JS de módulos, `node --test`).

**Spec:** `docs/superpowers/specs/2026-12-13-pendientes-del-dia-design.md`

## Global Constraints
- Rama `pendientes`, desde `main` ya con la fase 2 publicada (migración 0015). Esta usa la 0016. Nada se publica sin el OK de Alejandro.
- El watcher no se toca (regla: cambios del watcher solo de martes en adelante).
- Cero nombres de personas en el repo (es público): los textos viven solo en D1. Ejemplos en pruebas y docs, inventados.
- La app no envía nada. Sin avisos al iPhone por los de WhatsApp.
- Diseño: azul CHASEP, blanco y plateado; nunca dorado. CSP de la app: sin estilos en línea (`h()` los rechaza; usar clases o `el.style.setProperty`).
- Texto ≤ 200 caracteres; hasta 300 abiertos. Correos: ventana de 14 días. Fechas cercanas: de mañana a 3 días.
- Las fechas se comparan con el día CDMX (`diaCdmx` de `worker/src/agenda.ts`), nunca con el día UTC.
- `git add` y `git commit` en llamadas separadas, con rutas explícitas; `scripts/revisar-secretos.sh` antes de cada commit. Commits terminan con `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus
1. **Mismo meta de WhatsApp otra vez después de palomear uno:** el palomeado sigue hecho y no reaparece (Task 2, prueba `reenviar el mismo meta respeta lo hecho y lo borrado`).
2. **Gmail desconectado o iCloud caído:** `GET /pendientes` responde igual con los de mano y WhatsApp, y `correo: "sin_conexion"` (Task 3, prueba `sin Gmail la lista sale igual`).
3. **Después de las 18:00 CDMX:** un pendiente que vence hoy no sale como vencido (Task 1, prueba `vence hoy en CDMX aunque en UTC ya sea mañana`).
4. **Un pie con líneas raras** (sin guion, fecha mal escrita, vacío): toma las que empiezan con "- " o "• ", una fecha mal escrita se queda en el texto y un pie sin líneas válidas responde 200 con 0, para que el watcher no reintente para siempre (Task 2, prueba `lineas raras del pie`).
5. **Un correo contestado desde el iPhone con Gmail:** sale de la lista en la siguiente consulta (Task 3, prueba `contestado o archivado sale de la lista`).

---

### Task 1: Tabla y lista a mano

**Files:**
- Create: `worker/migrations/0016_pendientes.sql`, `worker/src/pendientes.ts`, `worker/test/pendientes.test.ts`
- Modify: `worker/src/index.ts` (montar `pendientes` después de `historico`)

**Interfaces:**
- Produces:
  - Tabla `pendientes(id INTEGER PRIMARY KEY, texto TEXT NOT NULL, fecha_limite TEXT, origen TEXT NOT NULL CHECK (origen IN ('mano','whatsapp','correo')), origen_id TEXT, cuenta TEXT, creado TEXT NOT NULL, hecho TEXT, descartado TEXT)` con `UNIQUE (origen, origen_id, texto)`. En la misma migración, `correo_importancia` suma `pide INTEGER`, `que_pide TEXT`, `aviso INTEGER` (lo usa Task 3).
  - `type Pendiente = { id: string; texto: string; fecha_limite: string | null; origen: "mano" | "whatsapp" | "correo"; cuenta: "gmail" | "icloud" | null; ruta: string | null; hecho: string | null; vence: "vencido" | "hoy" | "pronto" | null }` (`id` es texto: el número de la fila, o `correo:<mensaje>` en Task 3).
  - `export function venceDe(fecha: string | null, hoy: string): Pendiente["vence"]` ("pronto" = de mañana a 3 días).
  - `export async function abiertos(env: Cloudflare.Env, ahoraMs: number): Promise<Pendiente[]>`: filas sin `hecho` ni `descartado`, ordenadas vencidos, hoy, con fecha (ascendente), sin fecha (más nuevos primero).
  - `export const pendientes = new Hono<Ambiente>()` con `GET /pendientes` → `{ abiertos: Pendiente[], hechos: Pendiente[] (últimos 7 días), correo: "ok" | "sin_conexion" }`, `POST /pendientes { texto, fecha_limite? }` → `201 { pendiente }`, `PATCH /pendientes/:id { hecho?, texto?, fecha_limite? }`, `DELETE /pendientes/:id`. Todo con sesión (como `/cards`).

- [ ] **Step 1: Pruebas que fallan** en `worker/test/pendientes.test.ts`:
  - `agrega, palomea y borra`: POST "Llamar a la oficina" con `fecha_limite: "2026-12-15"` → 201; GET lo trae en `abiertos`; PATCH `{hecho:true}` lo pasa a `hechos`; DELETE → 204 y ya no está.
  - `valida`: texto vacío o de 201 caracteres → 400; `fecha_limite: "15-12-2026"` → 400; sin sesión → 401; con 300 abiertos el 301 → 409.
  - `vence hoy en CDMX aunque en UTC ya sea mañana`: `venceDe("2026-12-13", diaCdmx(Date.parse("2026-12-14T03:00:00Z")))` es `"hoy"`; `venceDe("2026-12-12", "2026-12-13")` es `"vencido"`; `venceDe("2026-12-16", "2026-12-13")` es `"pronto"`; `venceDe("2026-12-20", "2026-12-13")` es `null`.
  - `orden`: vencido, hoy, con fecha y sin fecha salen en ese orden.
- [ ] **Step 2:** `cd worker && npx vitest run test/pendientes.test.ts` → FALLA (no existe el módulo).
- [ ] **Step 3:** Migración, `pendientes.ts` y montaje en `index.ts`. En esta tarea `correo` siempre es `"ok"` y no hay pendientes de correo.
- [ ] **Step 4:** `npx vitest run test/pendientes.test.ts` → PASA; `npx tsc --noEmit` limpio.
- [ ] **Step 5:** Commit "Pendientes: tabla y lista a mano".

### Task 2: Los de WhatsApp por `/ingest`

**Files:**
- Modify: `worker/src/pendientes.ts`, `worker/src/ingest.ts` (en `ingest.post("/ingest")`, después de `normalizar` y antes de `faltantes`)
- Create: `docs/pendientes/whatsapp.md`
- Test: `worker/test/pendientes.test.ts`

**Interfaces:**
- Consumes: tabla `pendientes` (Task 1).
- Produces:
  - `export function lineasDePendientes(pie: string): { texto: string; fecha_limite: string | null }[]`: toma las líneas que empiezan con `- ` o `• `; ` · vence AAAA-MM-DD` al final pasa a `fecha_limite` (una fecha inválida se queda en el texto); recorta a 200; sin repetidos.
  - `export async function guardarDeWhatsapp(env: Cloudflare.Env, metaId: string, pie: string, ahoraMs: number): Promise<number>`: borra las abiertas de ese `origen_id` que no estén en las líneas nuevas, inserta las nuevas con `INSERT … ON CONFLICT DO NOTHING` (las hechas o descartadas no reviven) y devuelve cuántas líneas tomó. Borrar uno de WhatsApp (`DELETE`) lo deja `descartado`.
  - `/ingest` con `tipo === "pendientes"`: llama `guardarDeWhatsapp` y responde `200 { ok: true, pendientes: n }`, sin crear tarjeta, sin aviso y sin anotar `llegadas`.

- [ ] **Step 1: Pruebas que fallan:**
  - `de whatsapp a la lista`: POST `/ingest` (token de ingesta) con `{ id: "pendientes-2026-12-13-2130", tipo: "pendientes", titulo: "Pendientes de WhatsApp", fecha, archivos: [], pie: "- Mandar el manual al líder\n- Pagar la renta · vence 2026-12-15" }` → 200 `pendientes: 2`; GET `/pendientes` trae los dos con `origen: "whatsapp"` y uno con `fecha_limite: "2026-12-15"`; `SELECT count(*) FROM cards WHERE id = 'pendientes-2026-12-13-2130'` es 0.
  - `reenviar el mismo meta respeta lo hecho y lo borrado`: después de palomear el primero y borrar el segundo, el mismo meta otra vez → los dos siguen fuera de `abiertos`; un tercer renglón nuevo sí entra; uno que se quitó del pie y seguía abierto desaparece.
  - `lineas raras del pie`: `lineasDePendientes("Hola\n-  \n• Uno\n- Dos · vence 2026-13-40\n- Uno")` es `[{texto:"Uno",fecha_limite:null},{texto:"Dos · vence 2026-13-40",fecha_limite:null}]`; un pie sin líneas válidas → 200 con `pendientes: 0`.
- [ ] **Step 2:** `npx vitest run test/pendientes.test.ts` → FALLA.
- [ ] **Step 3:** Código y `docs/pendientes/whatsapp.md` (texto para su chat principal: carpeta `~/Claude/Reportes/salida/pendientes-<AAAA-MM-DD-HHMM>/`, el `.meta.json` con el ejemplo de arriba, una línea por pendiente, sin nombres reales en el doc).
- [ ] **Step 4:** `npx vitest run` (todo el Worker) → PASA; `cd .. && python3 -W error -X dev -m unittest discover -s watcher/tests` → OK (el watcher acepta el meta sin cambios).
- [ ] **Step 5:** Commit "Pendientes: los de WhatsApp".

### Task 3: Correos que piden algo y estrellas

**Files:**
- Modify: `worker/src/importantes.ts` (`Veredicto`, `SISTEMA`, `clasificarYAvisar`), `worker/src/gmail.ts` (`Mensaje.aviso`, `listar`, nueva `estadoHilos`), `worker/src/icloud.ts` (nueva `respondidos`), `worker/src/gmail-simulado.ts` y el IMAP simulado de `icloud.ts` (lo que necesiten las pruebas), `worker/src/claude-simulado.ts` (el veredicto simulado trae `pide`), `worker/src/pendientes.ts`
- Test: `worker/test/pendientes.test.ts`, `worker/test/importantes.test.ts`

**Interfaces:**
- Consumes: `abiertos`, ruta `GET /pendientes` y `DELETE /pendientes/:id` (Task 1).
- Produces:
  - `Veredicto = { importante: boolean; razon: string; pide: boolean; que_pide: string }`. `SISTEMA` explica `pide` (alguien espera algo de Alejandro: una respuesta, un documento, una decisión) y `que_pide` (≤ 90 caracteres, a él: "Te pide el manual CHASEP"; vacío si no pide). Se guarda `pide = 1` solo si el correo no es aviso.
  - `Mensaje.aviso: boolean` = la etiqueta `CATEGORY_UPDATES` (Gmail); en iCloud siempre `false`.
  - `export async function estadoHilos(env: Cloudflare.Env, hilos: string[]): Promise<Map<string, { respondido_despues: (desdeIso: string) => boolean; en_recibidos: boolean }>>` (`GET /threads/{hilo}?format=minimal&fields=messages(labelIds,internalDate)`; respondido = un mensaje con `SENT` después de `desdeIso`; en recibidos = algún mensaje con `INBOX`). Hasta 30 hilos, en paralelo.
  - `export async function respondidos(env: Cloudflare.Env, ids: string[]): Promise<Set<string>>` (iCloud, `UID FETCH … (UID FLAGS)`, los que traen `\Answered`).
  - `export async function deCorreo(env: Cloudflare.Env, ahoraMs: number): Promise<{ lista: Pendiente[]; estado: "ok" | "sin_conexion" }>`: filas de `correo_importancia` con `pide = 1` de 14 días, más `listar(env, "is:starred newer_than:14d", null)`; quita los descartados (`pendientes` con `origen = 'correo'` y `origen_id` = mensaje), los respondidos y los que ya no están en Recibidos. `id: "correo:<mensaje>"`, `texto`: `que_pide` (o el asunto con "⭐ " para una estrella) + " · " + remitente, `cuenta`, `ruta: "#/correo/<mensaje>"`. Si Gmail o iCloud fallan (`SinGmail`, `ErrorGmail`, `SinIcloud`, `ErrorIcloud`), esa parte sale tal cual sin filtrar por respondidos y `estado: "sin_conexion"`.
  - `GET /pendientes` junta `deCorreo` después de los vencidos y los de hoy; `DELETE /pendientes/correo:<mensaje>` inserta la fila `descartado`.

- [ ] **Step 1: Pruebas que fallan:**
  - `importantes.test.ts › guarda pide y que_pide, y nunca en avisos`: con el veredicto simulado `{importante:false, razon:"…", pide:true, que_pide:"Te pide el manual"}` la fila queda `pide = 1`; el mismo correo con `aviso: true` queda `pide = 0`.
  - `contestado o archivado sale de la lista`: con Gmail simulado, un correo con `pide = 1` sale en `GET /pendientes`; cuando su hilo trae un mensaje `SENT` posterior, o ya no trae `INBOX`, deja de salir; en iCloud, con `\Answered`, deja de salir.
  - `estrella`: un correo con estrella de hace 3 días sale con texto que empieza con "⭐ "; uno de hace 20 días no.
  - `Ya no`: `DELETE /pendientes/correo:<id>` → 204 y no vuelve a salir.
  - `sin Gmail la lista sale igual`: sin Gmail conectado, GET responde 200 con los de mano y `correo: "sin_conexion"`.
- [ ] **Step 2:** `npx vitest run test/pendientes.test.ts test/importantes.test.ts` → FALLA.
- [ ] **Step 3:** Código.
- [ ] **Step 4:** `npx vitest run` → PASA; `npx tsc --noEmit` limpio.
- [ ] **Step 5:** Commit "Pendientes: correos que piden algo y estrellas".

### Task 4: Resumen de las 6:00, fechas cercanas y Pregúntale

**Files:**
- Modify: `worker/src/agenda.ts`, `worker/src/resumen.ts`, `worker/src/pregunta.ts`
- Test: `worker/test/resumen.test.ts`, `worker/test/pregunta.test.ts`

**Interfaces:**
- Consumes: `abiertos`, `deCorreo` (Tasks 1 y 3).
- Produces:
  - `export async function agendaProxima(env: Cloudflare.Env, ahoraMs: number, dias = 3): Promise<Agenda>` (de mañana 00:00 a `dias` días, CDMX; misma forma que `agendaDelDia`).
  - `Contenido.pendientes: { abiertos: number; lineas: { texto: string; ruta: string }[] }`, hasta 8 líneas en este orden: vencidos, de hoy, correos sin respuesta, eventos y pendientes de los próximos 3 días (los eventos como "Mar 15 · <título>").
  - `avisoDe` suma `cuenta(c.pendientes.abiertos, "pendiente", "pendientes")` a los conteos. Un resumen viejo guardado sin `pendientes` se sigue leyendo (la app lo trata como vacío).
  - En `armarContexto` (pregunta), un bloque "PENDIENTES:" con cada abierto (texto y fecha) después de la agenda.

- [ ] **Step 1: Pruebas que fallan:**
  - `resumen.test.ts › sección pendientes`: con un vencido, uno de hoy, un correo que pide algo y un evento pasado mañana, `contenido.pendientes.lineas` trae los cuatro en ese orden y `avisoDe(...).cuerpo` incluye "4 pendientes".
  - `resumen.test.ts › tope de 8`: con 12 abiertos, 8 líneas y `abiertos: 12`.
  - `pregunta.test.ts › sabe qué tengo pendiente`: el contexto de `armarContexto` incluye "PENDIENTES:" y el texto de un pendiente a mano.
- [ ] **Step 2:** `npx vitest run test/resumen.test.ts test/pregunta.test.ts` → FALLA.
- [ ] **Step 3:** Código.
- [ ] **Step 4:** `npx vitest run` → PASA; `npx tsc --noEmit` limpio.
- [ ] **Step 5:** Commit "Pendientes: en el resumen de las 6:00 y en Pregúntale".

### Task 5: La app

**Files:**
- Create: `app/js/pendientes.js`, `app/js/pendientes-logica.js`, `tests/app/pendientes-logica.test.mjs`
- Modify: `app/js/app.js` (ruta `pendientes`, título "Pendientes", marca la pestaña Inicio como en `resumen`), `app/js/inicio.js` (fila debajo de "Resumen de las 6:00"), `app/js/resumen.js` y `app/js/resumen-logica.js` (sección Pendientes), `app/sw.js` (los dos archivos nuevos), `app/css/app.css`
- Test: `tests/app/pendientes-logica.test.mjs`, `tests/app/resumen-logica.test.mjs`, `tests/app/sw.test.mjs` (ya revisa la lista del shell)

**Interfaces:**
- Consumes: `GET/POST/PATCH/DELETE /pendientes` (Tasks 1–3), `Contenido.pendientes` (Task 4).
- Produces:
  - `export function etiquetaOrigen(p): string` ("WhatsApp", "Gmail", "iCloud" o "").
  - `export function textoFila(abiertos: number, hoy: number): string` ("3 abiertos · 1 vence hoy"; sin nada: "Nada pendiente").
  - `export function textoVence(p, hoy: string): string` ("Venció ayer", "Vence hoy", "Vence el mar 15", "").
  - `export function fechaValida(s: string): boolean` (`AAAA-MM-DD` real).
  - Pantalla `#/pendientes`: caja de texto con fecha opcional y "Agregar"; lista con círculo para palomear; deslizar a la izquierda muestra "Borrar" (en los de correo, "Ya no"); etiqueta de origen; los de correo abren `p.ruta`; "Hechos (n)" plegado. Si `correo === "sin_conexion"`, una nota: "No pude revisar si ya contestaste algunos correos."

- [ ] **Step 1: Pruebas que fallan** en `tests/app/pendientes-logica.test.mjs`: `etiquetaOrigen({origen:"correo",cuenta:"icloud"})` es "iCloud"; `textoFila(3,1)` es "3 abiertos · 1 vence hoy"; `textoFila(0,0)` es "Nada pendiente"; `textoVence({fecha_limite:"2026-12-12"}, "2026-12-13")` es "Venció ayer"; `fechaValida("2026-02-30")` es false. Y en `resumen-logica.test.mjs`: un contenido sin `pendientes` no truena.
- [ ] **Step 2:** `node --test tests/app/` → FALLA.
- [ ] **Step 3:** Código y CSS (azul, blanco, plateado; sin estilos en línea).
- [ ] **Step 4:** `node --test tests/app/` → PASA. Vista previa local (`preview_start worker-importantes` y `app`, viewport móvil): agregar, palomear, borrar, ver la fila del inicio y la sección del resumen; sin errores de consola. Captura para Alejandro.
- [ ] **Step 5:** Commit "Pendientes: la app".

### Task 6: Cierre

**Files:**
- Modify: `PLAN.md` (bloque "Pendientes del día" con casillas y lo que falta), `CLAUDE.md` (rutas `/pendientes` y el tipo `pendientes` en el contrato)

- [ ] **Step 1:** Todas las pruebas: `cd worker && npx vitest run && npx tsc --noEmit`, `cd .. && node --test tests/app/`, `python3 -W error -X dev -m unittest discover -s watcher/tests`. Todo pasa.
- [ ] **Step 2:** `git diff main --stat` y `/usr/bin/grep` de nombres reales en lo nuevo (0); `scripts/revisar-secretos.sh` → 0.
- [ ] **Step 3:** Commit "Pendientes del día (sin publicar)". Sin push ni publicar: eso va con el OK de Alejandro (migración 0016 remota, Worker y app; el texto de `docs/pendientes/whatsapp.md` lo pasa él a su chat principal).
