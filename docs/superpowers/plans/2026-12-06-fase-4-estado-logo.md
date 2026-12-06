# Fase 4 · Estado y Logo (6-dic-2026) · Plan de implementación

> **Para agentes:** se ejecuta en esta sesión (superpowers:executing-plans), tarea por tarea. Las casillas `- [ ]` llevan el avance.

**Meta:** una pantalla "Estado" que dice si cada reporte llegó a su hora (y avisa si no llegó), y el logo CHASEP en el ícono, la pantalla de carga y el encabezado.

**Arquitectura:** el Worker anota cada llegada por `/ingest` en una tabla nueva (`llegadas`) y guarda los horarios en una fila nueva de `config`. Un cron aparte, cada 10 min, compara lo esperado con lo que llegó. La app lee `GET /estado` y edita los horarios con `PUT /horarios`. El logo es solo `app/`.

**Stack:** el del repo (Worker TypeScript + Hono + D1, PWA sin build, pruebas con Vitest y `node --test`). Los íconos se generan con Swift (CoreGraphics), que ya trae macOS.

**Encargo:** mensaje de Alejandro del 6-dic-2026 (Fase 4, puntos 1 y 5) y sus ajustes del mismo día.

## Reglas globales

- Rama `fase-4`. Los commits del Logo van primero, para publicarlo solo (`main` avanza hasta ahí).
- Nada del watcher se toca hoy. `~/Claude` es de solo lectura.
- No publicar ni reiniciar: hoy 16:45–17:45 y 21:15–22:00. **Estado se publica después de las 17:50** (Alejandro): el Budget D de hoy corre con la versión actual.
- Antes de publicar: `scripts/regresar.sh --anotar`. Después: watcher corriendo (`launchctl print`), tarjeta de prueba por `/ingest` que llega y avisa, y borrarla.
- "Vigilar" encendido en todos los tipos con horario (Alejandro: los 14 bloques ya están en Workflow).
- Azul CHASEP, blanco y plateado. Nunca dorado. Sin estilos en línea (CSP).
- El resumen de las 7:00 conserva su comportamiento; solo suma las faltas detectadas en silencio.

## Decisiones

1. **Llegada:** cada `POST /ingest` que no sea importación inserta `(card_id, tipo, en)` en `llegadas`. No sirve `actualizado` (también cambia al editar el pie) ni `creado` (Icebreakers usa el mismo id a las 11:25 y a las 19:25). La migración llena `llegadas` con lo que ya existe: `creado`, o `generado` si la tarjeta fue importada.
2. **Horario:** uno por tipo, en la fila `horarios` de `config`: `{ "desde": ISO, "tipos": Horario[] }`.
   `Horario = { tipo: string, vigilar: boolean, cada: "semana" | "mes", dias: number[], horas: string[] }`.
   En `semana`, `dias` es 0 = domingo … 6 = sábado. En `mes`, 1–31, y −1 = último, −2 = penúltimo. `horas` es "HH:MM" en CDMX (UTC−6 fijo), de 1 a 4. Un tipo sin entrada no tiene horario.
3. **Corrida esperada:** cada combinación día + hora. La llegada de una corrida es la primera de su tipo desde 60 min antes de su hora y antes de la corrida siguiente.
4. **Semáforo** (tolerancia fija de 30 min):
   - `verde`: llegó hasta 30 min después de su hora.
   - `amarillo`: llegó más tarde, o ya pasó su hora y todavía no llega.
   - `rojo`: pasaron 30 min y no llegó.
   - `gris`: sin horario, sin vigilar, o la corrida es anterior a `desde` (lo de antes de vigilar no se califica).
5. **Aviso de falta:** el cron revisa la última corrida esperada de cada tipo vigilado. Si es posterior a `desde`, pasaron entre 30 min y 24 h, no hay llegada y no está en `faltas`, la anota y manda "⚠️ No llegó <nombre>" con el cuerpo "Se esperaba a las HH:MM", `url: "#/estado"` y `tag: "falta-<tipo>"`. En silencio la anota con `avisada = NULL`; el resumen de las 7:00 agrega "N no llegó / no llegaron" con sus nombres y las marca avisadas (se salta las que ya llegaron).
6. **Cron:** uno solo, `*/10 * * * *` (en vez del de cada hora). Cada disparo corre `revisarFaltas`; el del minuto 0 corre además `resumenDeLas7`, igual que antes. Con dos crons, a la hora en punto llegarían dos eventos y el resumen podría salir doble.
7. **`desde`:** `2026-12-06T23:05:00Z` (hoy 17:05 CDMX), fijo en la migración: el Budget D de hoy ya cuenta.
   Además, cada horario lleva su propio `desde` (opcional), que pone el Worker en `PUT /horarios` cuando el horario es nuevo, cambian sus días u horas o se enciende "Vigilar" (`conDesde`). Se vigila desde lo más tarde de los dos (`desdeDe`). Sin esto, mover una hora dejaba fuera de su ventana una llegada real y avisaba "No llegó" de una corrida que nadie esperaba.
   Entre dos horas del mismo tipo debe caber la tolerancia más 60 min (`validarHorarios`): con menos, una llegada dentro de la tolerancia contaría para la corrida siguiente y la falta de la primera no se revisaría.
   Cada horario puede traer `tolerancia` (minutos, de 30 a 240; sin el campo, 30) y, si es por semana, `excepto` (días del mes en que no corre). En Ajustes › Horarios: "Tolerancia" y "No corre si cae en".
   `faltas.avisada` se llena después de mandar el aviso; si el envío falla, la falta queda para el resumen de las 7:00.
8. **Horarios precargados** (de `docs/fase-3/`), con `vigilar: true` menos Icebreakers (solo deja tarjeta cuando hay corte nuevo). CHASEP interno y HyCite: `tolerancia` 120. CHASEP interno: `excepto` [1]:

   | tipo | cada | dias | horas |
   |---|---|---|---|
   | budget | semana | 0, 3 | 17:05 |
   | chasep_interno | semana | 1 | 09:28 |
   | compras | semana | 1 | 17:52 |
   | bootcamp_corte | semana | 1 | 18:40 |
   | icebreakers | semana | 1–6 | 11:25, 19:25 |
   | tmr_recordatorio | semana | 2 | 09:00 |
   | smartick | semana | 0–6 | 21:39 |
   | hycite | mes | 1, 10, 20 | 10:49 |
   | quincena | mes | 14, −2 | 16:56 |
   | kof | mes | 1 | 08:49 |

   Sin horario: radiografia (solo deja tarjeta si hay una nueva), tmr_flyer, tmr_resumen, tmr_ponentes, bootcamp_registrados, invitaciones, avisos y otros.
9. **Ícono:** el emblema del logo (sin la palabra CHASEP) de `reportes-chasep/tools/hycite/logo_chasep.png`, copiado a `app/icons/logo-chasep.png`. Opción A (color sobre blanco) u opción B (blanco y plateado sobre azul); elige Alejandro. El encabezado y la pantalla de carga usan el logo a color sobre el fondo claro de la app.

## Qué puede fallar (cada punto tiene su prueba)

1. **Reenvío en silencio de Smartick** (21:39 + 30 = 22:09): la falta no suena; sale en el resumen de las 7:00, y no sale si la tarjeta llegó de madrugada.
2. **Mismo id dos veces al día** (Icebreakers): la corrida de las 19:25 cuenta su propia llegada, no la de las 11:25.
3. **Faltas viejas:** al publicar no se avisa nada anterior a `desde`, ni una falta de hace más de 24 h, ni dos veces la misma.
4. **Fin de mes:** penúltimo día en meses de 28, 30 y 31; un día 31 en un mes de 30 no genera corrida.
5. **`PUT /horarios` con basura** (tipo que no existe, hora "25:00", día 9 en semana, lista vacía): 400 con el campo, y lo guardado no cambia.

---

## Tarea 1 · Logo: íconos, pantalla de carga y encabezado

**Archivos:** crea `scripts/iconos.swift`, `app/icons/logo-chasep.png`, `app/icons/emblema.png`; cambia `scripts/iconos.sh`, `app/icons/icon-*.png`, `app/icons/icono.svg` (se quita; el favicon pasa a PNG), `app/index.html`, `app/css/app.css`, `app/js/ui.js`, `app/js/bandeja.js`, `app/js/bloqueo.js`, `app/sw.js`, `tests/app/sw.test.mjs`.

- [ ] `scripts/iconos.swift <logo> <salida> <A|B>` escribe `icon-180.png`, `icon-192.png`, `icon-512.png`, `icon-512-maskable.png` (emblema al 50 % del lado, dentro de la zona segura) y `emblema.png` (emblema a color, 256 px de alto).
- [ ] Pantalla de carga: `index.html` trae dentro de `#principal` un bloque `.carga` con el emblema y "CHASEP Reportes"; la primera vista lo reemplaza. Es lo que se ve mientras baja el JS.
- [ ] Encabezado: `marca()` en `ui.js` devuelve `<img class="marca" src="icons/emblema.png" alt="CHASEP">`; va en el encabezado de la bandeja y en el bloqueo.
- [ ] `sw.js`: la lista del shell lleva los archivos nuevos y ya no `icons/icono.svg`. Prueba: cada archivo de `ARCHIVOS_SHELL` existe en `app/`.
- [ ] `node --test tests/app/` en verde; revisión visual en el navegador (iPhone y Mac); commit.

## Tarea 2 · Worker: horarios y corridas (funciones puras)

**Archivos:** crea `worker/src/horarios.ts`, `worker/test/horarios.test.ts`.

**Produce:**
```ts
export type Horario = { tipo: string; vigilar: boolean; cada: "semana" | "mes"; dias: number[]; horas: string[] };
export type Horarios = { desde: string; tipos: Horario[] };
export const TOLERANCIA_MS = 30 * 60_000;
export const ANTICIPO_MS = 60 * 60_000;
export function ultimaCorrida(h: Horario, ahoraMs: number): number | null;   // la más reciente ≤ ahora (busca 62 días atrás)
export function proximaCorrida(h: Horario, ahoraMs: number): number | null;  // la primera > ahora (62 días adelante)
export type Semaforo = "verde" | "amarillo" | "rojo" | "gris";
export function semaforo(esperadaMs: number | null, llegadaMs: number | null, ahoraMs: number, desdeMs: number): Semaforo;
export function validarHorarios(valor: unknown, idsDeTipo: string[]): Horario[]; // lanza ErrorValidacion (config.ts)
export async function leerHorarios(db: D1Database): Promise<Horarios>;
```

- [ ] Pruebas primero: budget un domingo 17:04 / 17:05 / 17:06 CDMX; icebreakers entre 11:25 y 19:25; domingo sin icebreakers; quincena penúltimo día en feb-2027 (27), abr (29) y dic (30); día 31 en junio no existe; `semaforo` en sus cuatro colores y en el borde exacto de los 30 min; `validarHorarios` con cada caso del punto 5 de "Qué puede fallar".
- [ ] Implementar, pruebas en verde, commit.

## Tarea 3 · Worker: llegadas, `GET /estado`, `PUT /horarios`

**Archivos:** crea `worker/migrations/0006_estado.sql`, `worker/src/estado-tareas.ts`, `worker/test/estado-tareas.test.ts`; cambia `worker/src/ingest.ts` (una sentencia más en el lote), `worker/src/index.ts`.

**Migración:** tablas `llegadas (card_id TEXT NOT NULL, tipo TEXT NOT NULL, en TEXT NOT NULL)` con índice `(tipo, en)`, y `faltas (tipo TEXT NOT NULL, esperada TEXT NOT NULL, detectada TEXT NOT NULL, avisada TEXT, PRIMARY KEY (tipo, esperada))`; llenado de `llegadas`; fila `horarios` de `config`.

**Produce:**
```ts
// GET /estado (con sesión)
type FilaEstado = {
  tipo: string; nombre: string; horario: Horario | null;
  ultima: { id: string; titulo: string; en: string } | null;   // última llegada del tipo
  esperada: string | null; llegada: string | null; proxima: string | null;
  semaforo: Semaforo;
};
type RespuestaEstado = { ahora: string; filas: FilaEstado[] };  // en el orden de los tipos de la config
// PUT /horarios (con sesión): cuerpo { tipos: Horario[] } → 200 { tipos } · 400 { error, campo }
export async function llegadaDe(db: D1Database, tipo: string, esperadaMs: number, proximaMs: number | null): Promise<string | null>;
```

- [ ] Pruebas primero: un ingest nuevo y uno repetido dejan dos llegadas; una importación, ninguna; `GET /estado` sin sesión da 401; con sesión trae los 18 tipos, `gris` sin horario, `verde` con llegada a tiempo, `rojo` sin llegada; Icebreakers con el mismo id a las 11:27 y sin llegada a las 19:25 queda `rojo` a las 20:00; `PUT /horarios` guarda y `GET /estado` lo refleja; `PUT` inválido da 400 y no cambia nada; `GET /config` y `PUT /config` siguen igual.
- [ ] Implementar, `npx vitest run` completo en verde, commit.

## Tarea 4 · Worker: cron de faltas y resumen de las 7:00

**Archivos:** cambia `worker/src/notificar.ts`, `worker/src/index.ts`, `worker/wrangler.toml`; crea `worker/test/faltas.test.ts`.

**Produce:** `export async function revisarFaltas(env: Cloudflare.Env, ahoraMs: number): Promise<string[]>` (los tipos que anotó).

- [ ] Pruebas primero: falta a los 31 min → una fila en `faltas` y un push; segunda corrida del cron → nada nuevo; a los 29 min → nada; llegada dentro de la ventana → nada; corrida anterior a `desde` → nada; más de 24 h → nada; `vigilar: false` → nada; en silencio → fila con `avisada` NULL y sin push; `resumenDeLas7` con una falta pendiente la incluye y la marca; con la tarjeta ya llegada no la incluye; sin faltas, el resumen da exactamente lo mismo que antes.
- [ ] Implementar, `npx vitest run` completo en verde, commit.

## Tarea 5 · App: pantalla Estado y Horarios en Ajustes

**Archivos:** crea `app/js/estado.js`, `tests/app/estado.test.mjs`; cambia `app/js/app.js` (pestaña y ruta), `app/js/rutas.js`, `app/js/ajustes.js` (sección "Horarios"), `app/js/logica.js` (textos), `app/css/app.css`, `app/sw.js`.

- [ ] `logica.js`: `textoHorario(h)` ("Dom y mié · 17:05", "Días 1, 10 y 20 · 10:49", "Día 14 y penúltimo · 16:56"), `textoSemaforo(fila, ahoraMs)` ("Llegó a tiempo · 17:12", "Llegó tarde · 18:20", "Se espera desde las 17:05", "No llegó · se esperaba a las 17:05", "Sin horario", "Sin vigilar"), `cuandoProxima(iso, ahoraMs)` ("hoy 19:25", "mañana 9:28", "mié 9-dic 17:05"). Con pruebas.
- [ ] `vistaEstado()`: encabezado "Estado", una fila por tipo con punto de color (más texto: el color nunca va solo), nombre, última tarjeta (toca y abre la tarjeta), texto del semáforo y próxima corrida. Primero los rojos y amarillos. Sin red: "Sin conexión" con botón Reintentar.
- [ ] Ajustes › Horarios: por tipo, interruptor "Vigilar", "Cada semana / Cada mes / Sin horario", días (botones D L M X J V S, o texto "1, 10, 20, penúltimo") y horas ("11:25, 19:25"). Guarda con `PUT /horarios`; un 400 marca el campo. En solo lectura, deshabilitado.
- [ ] Pestaña "Estado" entre Historial y Ajustes; `#/estado` en `rutas.js`; `js/estado.js` en el shell de `sw.js`.
- [ ] `node --test tests/app/` en verde; revisión en el navegador contra el Worker local, en 375 px y en 1280 px; commit.

## Tarea 6 · Cierre y publicación (después de las 17:50)

- [ ] Revisión del diff completo de la rama y `scripts/revisar-secretos.sh --rango main`.
- [ ] CLAUDE.md (rutas nuevas, cron, depurar "No llegó"), PLAN.md (Fase 4, tabla Estado) y README si aplica.
- [ ] Antes: en D1 de producción, la tarjeta del Budget D de hoy existe y su `creado` es de hoy después de las 16:05 CDMX (la migración llena `llegadas` con `creado`; si la tarjeta se actualizó sobre un id viejo, saldría un "No llegó Budget" falso).
- [ ] `scripts/regresar.sh --anotar` (anota también el cron); migración remota y, enseguida, `wrangler deploy` (en ese orden y sin pausa: sin la tabla `faltas` el Worker nuevo da 500 en `/estado`, y lo que llegue entre la migración y el deploy no queda en `llegadas`); `scripts/publicar-app.sh`.
- [ ] Watcher corriendo; tarjeta de prueba por `/ingest` (llega, avisa, sale en Estado) y borrarla, junto con su fila de `llegadas`.
- [ ] Informe en ≤10 líneas.
