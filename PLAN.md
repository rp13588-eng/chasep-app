# CHASEP Reportes · Plan maestro

> **Para agentes:** este es el plan maestro y la fuente de verdad de las decisiones.
> - Antes de programar una fase, escribe su plan detallado con superpowers:writing-plans en `docs/superpowers/plans/` y pide OK a Alejandro.
> - Marca el avance con las casillas `- [ ]`.
> - Al cerrar cada paso, actualiza la tabla **Estado**.

**Meta:** todo lo que las tareas programadas mandaban por WhatsApp llega a una PWA en el iPhone y la Mac de Alejandro, lista para reenviar con un toque.

**Arquitectura:** Mac mini (watcher con launchd) → Worker `POST /ingest` → R2 (archivos) + D1 (tarjetas, marcas y ajustes) → Web Push → PWA en Cloudflare Pages, que lee la API.

**Stack:**
- PWA en HTML/CSS/JS, sin build.
- Cloudflare Workers en TypeScript con wrangler, más D1 y R2 (plan gratis).
- Watcher en Python 3.9 (solo librería estándar) con launchd.

**Documentos:**
- Encargo original: `docs/ENCARGO.md`.
- Diagnóstico: `docs/CHASEP-Reportes-Paso-1.md`.
- Si algo choca con el encargo, manda este plan.

## Estado

| Paso | Estado |
|---|---|
| Paso 1 · Diagnóstico, plan y diseños | ✅ Aprobado el 3-dic-2026, con los cambios de abajo |
| Paso 2 · Cuenta de Cloudflare | ✅ Terminado el 3-dic-2026 |
| Fase 1 · App, watcher e importación | ✅ Terminada el 6-dic-2026 (plan en `docs/superpowers/plans/2026-12-03-fase-1.md`). En producción: Worker, watcher en launchd en la Mac mini, app en Cloudflare Pages e importación real (215 tarjetas). Prueba en iPhone y Mac el 5-dic: un PDF nuevo llegó en 102 s. Revisión de secretos de todo el historial: limpia. El desbloqueo automático y los 15 min funcionan en el iPhone (6-dic) |
| Fase 3 · Texto para las tareas (va antes que la 2) | En curso desde el 6-dic-2026 (plan en `docs/superpowers/plans/2026-12-06-fase-3.md`). El watcher ya lee solo `~/Claude/Reportes/salida`. Los textos para 🖥 Workflow están en `docs/fase-3/`; pasos 16 (HTML) y 17 (HyCite, un PDF) hechos por Workflow el 7-dic. Ya llegaron a la app por el camino nuevo: Budget D (6-dic), CHASEP interno, Icebreakers, TMR ponentes, Bootcamp corte, Smartick y Avisos (7-dic). Faltan por ver: Compras (no llegó el 7-dic), HyCite (10-dic), Budget X (9-dic), TMR (8-dic), Quincena (14-dic), Radiografía y KOF |
| Fase 2 · Avisos, silencio, 6:00 y Vanessa | Publicada el 6-dic-2026 (ver su sección) |
| Fase 4 · Mejoras (Estado, Logo, Búsqueda en PDF, Comparar, KPIs) | En curso desde el 6-dic-2026 (plan de hoy en `docs/superpowers/plans/2026-12-06-fase-4-estado-logo.md`). Publicado: Logo y Estado (6-dic); imágenes como foto, HTML del dashboard y equipo recordado (7-dic). En producción al 8-dic 00:25: app `038d1e4`, Worker `facb094a`, migración 0008, cron `*/10` (tarjeta "Entrar al portal"). Falta: que Alejandro confirme en WhatsApp real que las imágenes llegan como foto; Búsqueda, Comparar y KPIs (martes 8-dic, con su OK) |
| Forma de trabajar (7-dic-2026) | Ver su sección. Prueba de punta a punta en entorno de prueba: lista (`scripts/prueba-e2e.py`, pasa). Avisos con la sesión "dashboards": primer aviso mandado el 7-dic. Candados en `.claude/settings.local.json`: activos desde el 7-dic 23:15 (OK de Alejandro); probados con comandos de ejemplo y disparando en vivo |

**Fechas clave:**
- Mar 8-dic, 9:00: TMR recordatorio. Ese día, con OK: Búsqueda en PDF, Comparar y KPIs.
- Mié 9-dic, 17:05: corte Budget X.
- Jue 10-dic, 10:49: Reporte HyCite, primera corrida con un solo PDF (`pdf.py` + `ajustar.py`).
- Lun 14-dic, 16:56: Quincena. Antes hay que ligarla a la Mac mini, con sus conectores.
- Después del 14-dic: revisar si el repo pasa a privado (hoy sigue público por decisión de Alejandro).

## Forma de trabajar (encargo del 7-dic-2026)

1. **Ventanas sin publicar ni reiniciar el watcher (CDMX):** domingo 16:45–17:45 (Budget D); lunes 9:00–10:00 (CHASEP interno), 11:00–11:45 (Icebreakers) y 17:30–19:15 (Compras y Bootcamp); martes 8:45–9:30 (TMR); diario 21:15–22:00 (Smartick). Desde el 8-dic-2026, por el reintento de toda la semana: martes a sábado 17:30–18:30 (Compras), y martes a sábado 9:15–12:45 solo mientras falte el corte de CHASEP interno de esa semana (el candado lo revisa en la carpeta de salida y en la lista de cortes de `hycite-reportes`; si no puede saberlo, respeta la ventana).
2. **Antes de publicar:** `python3 scripts/prueba-e2e.py` y luego `scripts/regresar.sh --anotar`.
   - La prueba de punta a punta (meta.json → watcher → tarjeta → aviso) corre en un entorno de prueba que se arma y se borra solo: Worker local con D1 y R2 temporales, el watcher de verdad sobre una carpeta temporal y un receptor local en lugar del servicio de push. Token y llaves se inventan en cada corrida.
   - **Nunca** se crean tarjetas ni avisos de prueba en producción: nada de prueba llega al iPhone. Reemplaza la "tarjeta de prueba por `/ingest`" que se mandaba después de publicar.
3. **Después de publicar:** `GET /salud`, la versión del Worker, que el watcher siga corriendo, y esperar la siguiente tarjeta real.
4. **Candados** (hooks de Claude Code, solo en `.claude/settings.local.json`; no se suben). Frenan: publicar o reiniciar el watcher dentro de una ventana, publicar sin regreso anotado en los últimos 30 min, escribir en `~/Claude`, y un commit o push que no pase `scripts/revisar-secretos.sh`. El de claves solo mira `git commit` y `git push` y falla cerrado (`onFailure: block`): si la revisión truena o se pasa del tiempo, no hay commit. El de `~/Claude` deja leer. Son una red, no una pared: leen el texto del comando. Activos desde el 7-dic-2026 23:15; el script es `.claude/candados.py` (fuera de git).
5. **Sesión "dashboards"** (`~/dashboards-chasep`, repo `reportes-chasep`): se le avisa directo cuando cambie `tools/autocontenido.py`, los links por tipo (`worker/src/dashboards.ts`) o el contrato del meta; ella avisa antes de mover una ruta `p/…`, cambiar cómo carga datos una página o el nombre de los archivos que deja una tarea. Sus avisos se atienden al llegar.

## Decisiones

### Del encargo (siguen vigentes)
- **Usuario y equipos:** solo Alejandro usa la app.
  - iPhone: Safari → "Agregar a pantalla de inicio".
  - Mac: Safari → "Agregar al Dock".
  - Avisos en los dos.
- **Hosting:** Cloudflare Pages (`chasep-app.pages.dev`), publicado con `scripts/publicar-app.sh`; el repo sigue público en GitHub (`rp13588-eng/chasep-app`).
- **Cloudflare gratis:**
  - 1 Worker: API, Web Push, página de Vanessa y cron.
  - D1: índice, ajustes y suscripciones.
  - R2: PDF, PNG y HTML. Se guarda todo y nunca se borra.
- **Confidencialidad:** nada es confidencial; también entran nómina, gastos y aguinaldo.
- **Una tarjeta por envío:** junta todos los archivos y textos del mismo envío.
- **Bloqueo con Face ID / Touch ID al abrir:** passkey WebAuthn verificada por el Worker; si la Mac no tiene Touch ID, pide su contraseña. **Equipo recordado (decisión de Alejandro, 7-dic-2026; reemplaza la de los 15 min del 5-dic):** un equipo que ya entró abre directo, sin Face ID / Touch ID, ni al abrir ni en Ajustes. Face ID solo para dar de alta un equipo o para volver a entrar si se le cerró la sesión. La sesión no vence sola: se cierra desde Ajustes › Dispositivos ("Sesiones abiertas").
  - Sin sesión válida nadie escribe en la API.
  - Los archivos se sirven por una URL larga imposible de adivinar.
- **Silencio de 22:00 a 6:00 CDMX:** lo que llegue se junta en un solo aviso a las 6:00. Lo manda el disparo del minuto 0 del cron `*/10 * * * *` (el principal), en la primera hora después del silencio. El horario se cambia en Ajustes; al inicio era hasta las 7:00 y quedó en 6:00 el 5-dic-2026.
- **Historial inicial:** últimos 30 días.
- **Reenviar:** hoja de compartir del sistema con los archivos y el pie copiado al portapapeles.
  - Respaldo: descargar los archivos y copiar el pie.
  - Nunca links wa.me.
- **Diseño:** azul CHASEP, blanco y plateado. Nunca dorado. Primero iPhone, y que también se vea bien en la Mac.

### Aprobadas en el Paso 1 (3-dic-2026)
1. **Diseño:** A · Mosaico F como base, con esto de B.
   - Paleta y tipografía de A: fondo #E9EDF3, paneles blancos con radio de 24 px, Outfit + Plus Jakarta Sans, azul #1E5EFF, navy #0E2350, plateado #5B6880.
   - Filtros arriba: Todo · Por reenviar · Reenviados · Avisos.
   - Contador "N por reenviar" en la bandeja, y como badge del ícono (Badging API).
   - Check ✓ por destino. Las tarjetas con varios grupos (Bootcamp) muestran "1 de 3" hasta completar.
   - Al terminar el menú Compartir de Reenviar, ese destino se marca ✓ solo. Se puede desmarcar.
   - Botón para alternar entre vista mosaico y vista lista por día (estilo Mail).
   - Si una tarjeta lleva más de 24 h sin reenviar, se marca en rojo y entra en el aviso de las 6:00.
   - Las marcas se guardan en D1, así que son iguales en iPhone y Mac.
2. **Budget lunes/jueves:** se quita.
   - El tipo Budget acepta **cualquier letra de corte** (D, X, J, L…), porque hay cortes extra (ej. J19).
   - También acepta los nombres nuevos de `~/Claude/Reportes/salida` (`01 Global por subterritorio X02.png`, etc.).
3. **Vigilar `~/Claude/Reportes/salida`:** sí, con sus subcarpetas (el X02 está en `p4/`).
4. **Invitaciones y Plaud:**
   - Las 172 invitaciones ya enviadas entran como "ya enviado" y solo se ven en Historial.
   - Las futuras usan el tipo nuevo "Invitaciones".
   - Las notas de Plaud van a Avisos (6-dic-2026; antes: Acciones Plaud en "Otros").
5. **Orden de fases:** Paso 2 → Fase 1 → Fase 3 → Fase 2. La Fase 3 empieza por Budget D/X y Quincena (corre el 14-dic), y luego sigue con el resto.
6. **Tarjeta en R2:** sí, la pone Alejandro.
7. **X02** (corte del 2-dic, nunca enviado): al importarlo queda "por reenviar" (no "ya enviado") y hay que avisarle.
8. **Carpeta del proyecto:** `~/chasep-app` guarda el repo, el `sync.log` y el estado del watcher.
   - `~/Claude` queda 100 % de solo lectura.
   - Esto reemplaza el "salvo ~/Claude/chasep-app" del encargo.
9. **Origen propio para la app (5-dic-2026):** la app pasa de GitHub Pages a Cloudflare Pages (`https://chasep-app.pages.dev`), porque `rp13588-eng.github.io` lo comparten otras páginas, que podrían pedir la passkey o tocar las copias de la app. GitHub Pages solo sirve una página de mudanza (`mudanza/`).
10. **Archivos nuevos en una tarjeta ya reenviada (5-dic-2026):** si una tarjeta con algún ✓ recibe un archivo nuevo (un SHA-256 que no tenía; renombrar o copiar con otro nombre no cuenta), vuelve a "por reenviar" (y a la bandeja, si estaba fuera) con la marca "cambió después de reenviar" (`cambio_tras_reenvio`), y la app lo avisa en la bandeja. Se quitan todos sus ✓; volver a marcar todos los destinos la deja "reenviada" y borra la marca. Para que pase menos, el watcher espera 30 s tras cada archivo o texto nuevo antes de publicar la tarjeta (la importación no espera). La app manda la `version_archivos` que vio al marcar ✓: si la tarjeta cambió en medio, el Worker responde 409 y no guarda la marca.

### Técnicas (mías; Alejandro puede corregirlas)
- **PWA:** sin paso de build (HTML, CSS y módulos JS). `scripts/publicar-app.sh` publica `app/` en Cloudflare Pages.
- **Worker:** en TypeScript con wrangler. Pruebas con Vitest en el entorno de Workers; passkeys con `@simplewebauthn/server`.
- **Watcher:** un proceso de Python que revisa cada 15 s (launchd con KeepAlive), solo con la librería estándar. Guarda su estado en SQLite, en `~/chasep-app/estado/`.
- **Carpetas de trabajo** (Bootcamp, Icebreakers, Smartick, Budget-CHASEP, hycite_corte, Mentors-Room): solo entra lo que coincide con un tipo. "Otros" aplica solo a las carpetas de salida.
- **Importación:**
  - La fecha de la tarjeta sale del nombre del archivo.
  - El estado sale de cuándo se generó el envío por primera vez:
    - antes del 3-dic a las 9:09 CDMX = "ya enviado";
    - después = "por reenviar".
- **Alta de cada equipo:** un código de un solo uso, guardado en el Llavero, para registrar su passkey.
- **Sesión:** token bearer, porque Safari bloquea las cookies de terceros; se guarda en `localStorage` y no vence sola (equipo recordado); el Worker anota equipo y último uso de cada sesión. Los 15 min solo cuentan para la entrada sin red (solo lectura).
- **Sin conexión:** desbloqueo local y solo lectura.
- **Llavero:** el token de ingesta va en el servicio `chasep-reportes`, cuenta `ingest`.

## Tipos de envío (configuración inicial, editable en Ajustes)

| Tipo | Va para | Archivos (patrón) | Pie sugerido |
|---|---|---|---|
| Budget (cualquier corte: D, X, J, L…) | LÍDERES BUDGET - POR 88% CRECIMIENTO | `V*_Global_Subterritorios_<L><dd>.png`, `Corte_Budget_CHASEP_<L><dd>*.pdf`; en Reportes/salida: `NN <nombre> <L><dd>.png` y `NN Corte Budget CHASEP <L><dd> (PDF completo).pdf`; `caption.txt`, `whatsapp.txt` | caption.txt como pie de la imagen; whatsapp.txt como texto aparte |
| Compras CHASEP | Reporte Compras CHASEP | `Compras_CHASEP_*.pdf` | 📊 *Reporte de compras CHASEP · corte <fecha>* / <periodo> / 🔎 Dashboard: <link> |
| CHASEP interno | CHASEP interno | `Reporte_CHASEP_interno_*.pdf` | 📄 *Reporte CHASEP interno* · corte <fecha> / 🔎 Dashboard: <link> |
| Reporte HyCite | Reporte HyCite | `Compras_HyCite_*.pdf`, `Reporte_Hycite_CHASEP_*.pdf` | 📄 *Reporte HyCite · Compras por año* · corte <fecha> / 🔎 Dashboard: <link> |
| Icebreakers | Icebreakers | `Icebreakers_CHASEP_MEJAB_corte_*.pdf` | Resumen del corte / 🔎 Dashboard: <link> |
| Radiografía | Radiografía | `Radiografia_CHASEP_corte_*.pdf` | Resumen de la Radiografía |
| I-TEAM Bootcamp corte | Forza A & Arlissa Oficial · DAMARO $47,000 MERC · HENKEM DISTRIBUIDORES | `Bootcamp_corte_*.png`, `Bootcamp_reporte_*.pdf` | Socios, envío corte al día de hoy para nuestro Bootcamp!! Un abrazo y excelente semana / Página con el detalle: <link> |
| Bootcamp registrados | Vane Oficina | `Bootcamp_registrados_*.pdf` | (editable) |
| TMR flyer del lunes | CHASEP GLOBAL | `Flyer_*.png`, `tmr-*.png`, `<fecha>.png` (tmr-flyers, Mentors-Room/flyers) | Texto del flyer que genera la tarea |
| TMR recordatorio martes 9:00 | CHASEP GLOBAL | Solo texto | Texto aprobado que genera la tarea |
| TMR resumen del martes | CHASEP GLOBAL | `The_Mentors_Room_*.pdf` | 🎙️ *THE MENTOR'S ROOM* · Resumen… |
| TMR mensajes a ponentes | Cada ponente (una tarjeta por persona) | Texto (a veces con flyer) | Plantilla que genera la tarea |
| Smartick | Smartick | `Smartick_*.pdf` (+ `Smartick_*.html`, `resumen.txt`) | Resumen del día / 📊 Dashboard: <link> |
| Proyecto KOF (día 1) | Proyecto Kof | Solo texto | Buenos días, ¿cómo están? Únicamente para que agendemos la reunión de este mes en estos días. ¿Cuándo les queda? |
| Quincena (nómina, gastos, aguinaldo) | Vane Oficina | `Nomina_*`, `Gastos_*`, `Aguinaldo_*` (png/pdf) | Vane, te comparto nómina y gastos de la <etiqueta>. ¿Me confirmas si está correcto? Gracias 🙏 + link de confirmación |
| **Invitaciones** (nuevo) | La persona del nombre del archivo (una tarjeta por persona) | `Invitacion_Brindis_*.png`, `Invitacion_Cena_VIP_*.png` | (editable) |
| Avisos para mí | — (solo lectura, sin Reenviar) | Solo texto | Fallas y lo que iba a Claude Report; notas de Plaud |
| Otros | (editable) | Archivo nuevo que no encaje (solo en carpetas de salida) | Nombre del archivo |

Cuando una tarjeta va a varios grupos (Bootcamp), lleva un Reenviar y un ✓ por grupo, y muestra "1 de 3" hasta completar.

## Carpetas vigiladas

Desde la Fase 3 (6-dic-2026), el watcher lee solo una carpeta:

| Carpeta | Qué entra |
|---|---|
| `~/Claude/Reportes/salida` (con subcarpetas) | Todos los tipos, más "Otros". Cada tarea deja ahí su tarjeta en `<id>/`, primero `<id>.meta.json` y luego sus archivos |

- Hasta el 6-dic también leía `~/Claude/WhatsApp/salida`, `~/Claude/WhatsApp/Reportes-Budget`, `~/Claude/Quincenas`, `~/Claude/Compras`, `~/whatsapp-mcp/tmr-flyers`, `~/Claude/Mentors-Room`, `~/Claude/Bootcamp`, `~/Claude/Icebreakers`, `~/Claude/Smartick`, `~/Claude/Budget-CHASEP` y `~/Claude/hycite_corte`.
- Ahí se quedan los originales de las tareas, que armaban tarjetas repetidas. `CARPETAS` (en `watcher/tipos.py`) las sigue listando para `importar.py`.

**Siempre se ignoran:**
- `.DS_Store` y archivos temporales;
- los `*.json` internos (avance, participantes, montos, estado, data);
- los archivos a medio escribir: se espera a que su tamaño no cambie en 10 s.

**Extensiones que entran:** pdf, png, jpg, jpeg, html y txt, más `*.meta.json`.

## Contrato `<envío>.meta.json`

```json
{
  "id": "budget-X-2026-12-09",
  "tipo": "budget",
  "titulo": "Corte budget miércoles",
  "fecha": "2026-12-09T17:05:00-06:00",
  "destinos": ["LÍDERES BUDGET - POR 88% CRECIMIENTO"],
  "archivos": ["V3_Global_Subterritorios_X09.png", "Corte_Budget_CHASEP_X09_2026-12-09.pdf"],
  "pie": "…",
  "texto_extra": "…",
  "link": "https://…",
  "kpi": "Budget X: 92% · +4 pts vs D",
  "confirmacion": false
}
```

- **Dónde va:** en la misma carpeta que sus archivos. Si existe, manda sobre las reglas por tipo.
- **`id`:** mismo `id` = misma tarjeta. Un meta nuevo o un archivo reescrito la actualizan; no crean otra.
- **`destinos`:** uno o varios. Cada destino tiene su propio Reenviar y su ✓.
- **Envío de solo texto:** `"archivos": []` y el texto en `pie`.
- **`confirmacion: true`:** agrega el link `/q/<token>` para Vanessa.
- **Campos opcionales:** `texto_extra`, `link` y `kpi`.
- **README:** trae un ejemplo por tipo.

## Datos (D1) y rutas del Worker

**Tablas:**
- `cards`: id, tipo, titulo, fecha, pie, texto_extra, link, kpi, confirmacion, estado, creado, actualizado, importado, version_archivos, cambio_tras_reenvio.
- `card_archivos`: card_id, sha256, nombre, mime, bytes, r2_key, token_url, orden.
- `card_destinos`: card_id, destino, marcado_en, marcado_por. Guarda el ✓ de cada destino; una tarjeta queda "reenviada" cuando todos sus destinos tienen ✓.
- `config`: tipos, destinos, pies, interruptores y silencio. Una fila JSON por clave.
- `passkeys`, `sesiones`, `dispositivos` (suscripción push por equipo), `quincena_tokens` y `avisos_pendientes`.

**Rutas:**

| Ruta | Quién la usa | Fase |
|---|---|---|
| `POST /ingest` · `GET`/`PUT /ingest/archivos/:sha` | Watcher (token del Llavero) | 1 |
| `GET /salud` · `GET /salud-sesion` (esta con sesión) | App y pruebas | 1 |
| `GET /cards` (filtro, texto, tipo, fechas, cursor) · `GET /cards/:id` | App con sesión | 1 |
| `PATCH /cards/:id` (pie editado, ✓ por destino; con `version_archivos`, 409 si la tarjeta cambió) | App con sesión | 1 |
| `GET` / `PUT /config` | App con sesión | 1 |
| `/auth/*` (alta y entrada con passkey) | App | 1 |
| `GET /auth/sesiones` · `DELETE /auth/sesiones/:id` (sesiones abiertas; equipo recordado) | App con sesión | 4 |
| `GET /f/:token` (archivo por URL larga) | App | 1 |
| `POST /subscribe` · `DELETE /subscribe/:id` · `POST /push/prueba` | App con sesión | 2 |
| `GET` / `POST /q/:token` (página de Vanessa) | Vanessa | 2 |
| Cron `*/10 * * * *` (faltas y recordatorio del portal; el disparo del minuto 0, además, el resumen de las 6:00 CDMX) | — | 2 |
| Cron `5-59/10 * * * *` (avisos libres de Mis avisos; sin publicar; la cuenta admite 5 crons) | — | 2 |

## Estructura del repo (`~/chasep-app`)

```
CLAUDE.md · PLAN.md · README.md (contrato meta.json + ejemplo por tipo)
docs/      ENCARGO.md · CHASEP-Reportes-Paso-1.md · superpowers/plans/
app/       PWA: index.html, manifest.webmanifest, sw.js, js/, css/, icons/
mudanza/   página de mudanza que sirve GitHub Pages (la app vive en Cloudflare Pages)
scripts/   publicar-app.sh · regresar.sh · prueba-e2e.py · alta-equipo.sh · revisar-secretos.sh · sesion-local.sh · iconos.sh (+ iconos.swift, logo-chasep.png)
worker/    wrangler.toml, src/, migrations/, test/
watcher/   chasep_watcher.py, tipos.py, agrupar.py, importar.py, tests/, com.chasep.reportes.watcher.plist
tests/app/ pruebas de la PWA (node --test)
.github/workflows/pages.yml (solo mudanza/)
Fuera de git: sync.log, estado/, .wrangler/, node_modules/, .dev.vars
```

## Fases

### Paso 2 · Cuenta de Cloudflare (la crea Alejandro)
- [x] Guiarlo pantalla por pantalla: alta gratis en dash.cloudflare.com y verificación del correo. Yo no creo la cuenta ni meto datos de pago.
- [x] Activar R2: Alejandro pone la tarjeta. No cobra nada hasta 10 GB.
- [x] Instalar node, wrangler y gh con Homebrew.
- [x] Alejandro corre `wrangler login` y `gh auth login`.
- [x] Crear con wrangler:
  - el Worker `chasep-reportes`;
  - la base D1 `chasep-reportes`;
  - el bucket R2 `chasep-reportes-archivos`.
- [x] Generar el token de ingesta, guardarlo solo en el Llavero y cargarlo como secreto del Worker.
- [x] Informe en ≤10 líneas y OK para la Fase 1.

**Resultado (3-dic-2026):**
- **Herramientas (Homebrew):** node 26.14.0, wrangler 4.170.0 y gh 2.106.0. La telemetría de wrangler está apagada.
- **Sesiones:**
  - gh: cuenta `rp13588-eng`, con el token en el Llavero y permisos `repo`, `read:org`, `gist` y `workflow`.
  - wrangler: OAuth en `~/Library/Preferences/.wrangler/config/default.toml`, fuera del repo pero no en el Llavero.
- **Cloudflare:**
  - Subdominio de la cuenta: `chasep13588.workers.dev`.
  - Worker `chasep-reportes`: https://chasep-reportes.chasep13588.workers.dev. Hoy es provisional: solo responde `/ping` para probar el token. La Fase 1 lo reemplaza.
  - D1 `chasep-reportes`: id `300b2897-097b-487c-9672-4aeacffe9fe7`, región WNAM.
  - R2 `chasep-reportes-archivos`.
  - Secreto del Worker `INGEST_TOKEN`: el mismo token del Llavero (64 caracteres hex).
- **Pruebas:**
  - `/ping` responde 200 con el token del Llavero, y 401 sin token o con uno falso.
  - D1 responde a `select 1`.
  - El bucket aparece en `wrangler r2 bucket list`.

**Para la Fase 1:**
- **User-Agent del watcher:** workers.dev aplica Browser Integrity Check, que no se puede apagar. Python 3.9 con su User-Agent por defecto recibe 403 (error 1010), así que el watcher debe mandar uno propio, por ejemplo `chasep-watcher/1.0`.
- **git:** no tiene `user.name` ni `user.email` globales, y su ayudante de credenciales es `osxkeychain`. Antes del primer push:
  - correr `gh auth setup-git`;
  - firmar los commits con el correo noreply de GitHub, porque el repo es público.
- **D1:** el `database_id` va en `worker/wrangler.toml`; no es secreto.

### Fase 1 · App, watcher e importación
Antes de empezar: plan detallado en `docs/superpowers/plans/` y OK de Alejandro.
- [x] **1. Repo y publicación:**
  - repo `rp13588-eng/chasep-app` con la estructura de arriba y `.gitignore`;
  - `app/` publicada en Cloudflare Pages (`chasep-app.pages.dev`) con `scripts/publicar-app.sh`; GitHub Pages solo sirve `mudanza/`.
- [x] **2. Worker base** (con pruebas):
  - migraciones de D1;
  - `POST /ingest`, idempotente por SHA-256;
  - archivos a R2 y `GET /f/:token`.
- [x] **3. Passkeys** (con pruebas):
  - alta con código de un solo uso;
  - entrada con Face ID / Touch ID y sesión;
  - sin sesión no se escribe.
- [x] **4. API de tarjetas** (con pruebas):
  - `GET /cards`: filtros, búsqueda por texto, tipo y fechas, y contador "por reenviar";
  - `GET /cards/:id`;
  - `PATCH /cards/:id`: pie editado y ✓ por destino;
  - `GET` / `PUT /config`.
- [x] **5. Watcher** (con pruebas):
  - carpetas y exclusiones;
  - reglas por tipo (Budget con cualquier letra);
  - espera de tamaño estable (10 s);
  - SHA-256 y `.meta.json`;
  - agrupación de 10 min;
  - cola con reintentos y `sync.log`;
  - token del Llavero y launchd.
- [x] **6. Importación de 30 días:**
  - primero en seco (conteo por tipo y lista de tarjetas) para que Alejandro lo revise;
  - luego la real: las 172 invitaciones como "ya enviado" (solo en Historial) y el X02 como "por reenviar".
- [x] **7. PWA (diseño A + extras de B):**
  - bloqueo con Face ID / Touch ID;
  - **bandeja:**
    - en cada tarjeta: punto de nuevo, tipo, fecha, "Va para", miniatura y KPI;
    - filtros, contador y badge;
    - vista mosaico ↔ lista por día;
    - rojo cuando lleva más de 24 h sin reenviar;
  - **detalle:**
    - visor de PDF, PNG y HTML;
    - pie editable y Copiar pie;
    - Reenviar por destino: archivos precargados, pie al portapapeles, ✓ al terminar, opción de desmarcar y respaldo de descarga;
    - "1 de 3" en tarjetas con varios grupos;
  - **Historial** con búsqueda por texto, tipo y fechas;
  - **Ajustes:** tipos, destinos, pies, interruptores y silencio;
  - **sin conexión:** bandeja y últimas 50 tarjetas.
- [x] **8. Cierre:**
  - [x] instalar y probar en iPhone y Mac: Face ID / Touch ID, Reenviar a WhatsApp y Ajustes sincronizados (8.1 Paso 3, con Alejandro, 5-dic-2026);
  - [x] README con el contrato y un ejemplo por tipo (los 18);
  - [x] CLAUDE.md al día;
  - [x] revisión de secretos con git de todo el historial (6-dic-2026, limpia);
  - [x] informe en ≤10 líneas que incluya el aviso del X02.

### Fase 3 · Texto para las tareas (antes de la Fase 2)
Para cada tipo, doy el bloque exacto que Alejandro agrega al prompt de su tarea desde 🖥 Workflow: dónde guardar, qué `.meta.json` escribir, y que deje de mandar a WhatsApp. Yo no modifico tareas.
**Regla para todos los bloques:** la tarea escribe el `.meta.json` **antes** que los archivos, con el pie dentro. Así el watcher no agrupa los archivos por reglas antes de ver el meta.

**Decisiones (aprobadas por Alejandro el 6-dic-2026, con cambios):**
1. **Un solo cambio en la skill `whatsapp-chrome`:** "🚫 MODO PENDIENTES" pasa a "📲 MODO APP" (`docs/fase-3/skill-whatsapp-chrome.md`). Desde el 3-dic, MODO PENDIENTES manda sobre el prompt de cada tarea.
2. **Un bloque corto por tarea,** "📲 Tarjetas de esta tarea", al inicio del prompt. No se quita nada más: los bloques 🔄 y 🧭 se quedan, porque MODO APP manda sobre ellos y traen el perfil de Chrome que usan HyCite y Compras.
3. **El watcher lee solo `~/Claude/Reportes/salida`,** con todos los tipos (ver Carpetas vigiladas).
4. **Smartick:** su copia diaria pasa a ser su tarjeta, `smartick-<fecha>`; se acaba el "Otros" diario.
5. **Aviso de cada tarjeta mientras llega la Fase 2:**
   - un Recordatorio urgente, "Abre CHASEP Reportes", en la lista "📤 Reportes por enviar", con el título y el destino en el cuerpo;
   - sin PushNotification por tarjeta y sin copia a iCloud;
   - con la Fase 2 se quita también el Recordatorio.
6. **Avisos para Alejandro** (lo que iba a "Claude Report"): tarjeta "Avisos"; si piden algo de él, también el Recordatorio.
7. **Dashboards (requisito nuevo):**
   - La tarjeta con dashboard muestra el botón "Abrir dashboard" y el pie sugerido termina con "🔎 Dashboard interactivo: <link>", para reenviarlo junto con el PDF.
   - Si la tarea genera un .html, va en la misma tarjeta y se elige al reenviar si se manda.
   - Cada tarea pone en el `link` de su meta el link exacto del corte, con filtros si aplica.
   - Mientras tanto, y para las 215 tarjetas que ya existen, cada tipo usa este link (verificados el 6-dic, los 8 responden):

     | Tipo | Link |
     |---|---|
     | Compras CHASEP | https://rp13588-eng.github.io/reportes-chasep/ |
     | CHASEP interno | https://rp13588-eng.github.io/hycite-reportes/ |
     | Reporte HyCite | https://rp13588-eng.github.io/reportes-chasep/p/crecimiento-hycite/ |
     | Icebreakers | https://rp13588-eng.github.io/reportes-chasep/p/icebreakers/ |
     | Radiografía | https://rp13588-eng.github.io/reportes-chasep/p/radiografia/ |
     | I-TEAM Bootcamp (corte y registrados) | https://rp13588-eng.github.io/reportes-chasep/p/iteam-bootcamp/ |
     | Smartick | https://rp13588-eng.github.io/reportes-chasep/p/smartick/ |
     | The Mentor's Room | https://rp13588-eng.github.io/reportes-chasep/p/mentors-room/ |

   - Budget, Quincena y KOF van sin link.
   - **The Mentor's Room:** su link es el "Centro de control" de Alejandro, no un dashboard para el grupo. Queda solo como botón para él y no va en el pie que se reenvía a CHASEP GLOBAL, hasta que Alejandro diga otra cosa.
8. **Prioridades:**
   - primero el Budget D del 6-dic (antes de las 17:05) y la Quincena (ligarla a la Mac mini antes del 14-dic);
   - después el resto de las tareas;
   - al terminar la Fase 3 sigue la Fase 2.

- [ ] 1. Budget D/X: cualquier letra; el pie va en el meta o en `caption.txt` / `whatsapp.txt`.
- [ ] 2. Quincena: corre el 14-dic; `confirmacion: true`.
- [ ] 3. Bootcamp corte y registrados.
- [ ] 4. TMR: flyer, recordatorio, resumen y mensajes a ponentes.
- [ ] 5. Compras CHASEP (hoy no deja su PDF en disco), CHASEP interno, HyCite, Icebreakers, Radiografía y Smartick.
- [ ] 6. Proyecto KOF y Avisos para mí (fallas y notas de Plaud).
- [ ] 7. Confirmar cada uno con su siguiente corrida (que llegue a la app) e informe en ≤10 líneas.
- [x] 8. Watcher: lee solo `~/Claude/Reportes/salida`, con todos los tipos (commit 83d9d75, 6-dic-2026).
- [x] 9. Dashboards en la app: botón, link al final del pie, HTML que se elige al reenviar y link por tipo para las tarjetas que no traen el suyo (commit 69236de, publicado el 6-dic-2026).
- [ ] 10. Quincena ligada a la Mac mini, con sus conectores, antes del 14-dic.

Textos de las casillas 1 a 6: listos en `docs/fase-3/` (6-dic-2026, commits 00a6fda, 0f95a68, 6d65a79, b30f5e9 y c7f58dd). Cada casilla se marca cuando Workflow lo pegó y su siguiente corrida llegó a la app. Sin bloque y pausadas: Buenos días/agenda, Correos importantes, Tablero de pendientes, Acciones Plaud (ejecutor), Respuestas de correo G# y Brindis.

Decisiones de Alejandro (6-dic-2026, antes de pegar nada en Workflow):
- **Ninguna tarea vuelve a usar WhatsApp**, ni para leer: solo dejan tarjetas en la app.
- **Mensajes de solo texto** (TMR recordatorio, TMR ponentes, KOF): tarjeta con el texto listo para copiar.
- **Notas de Plaud:** a Avisos.
- **Sin bloque, pausadas:** Buenos días/agenda, Correos importantes, Tablero de pendientes, Acciones Plaud (ejecutor), Respuestas de correo G# y Brindis (invitaciones).
- **TMR recordatorio:** se adelanta a las 9:00 los martes.
- **Icebreakers "con venta":** congelado por ahora. El Paso 3 leía el PDF de Ivan en WhatsApp y se salta; queda el último PDF guardado.
- **Repo público:** se reescribió el historial para quitar los nombres de sus hijas y de los ponentes.

Pendiente:
- **HyCite, Parte B:** la skill pide captura.py para "Crecimiento HyCite", pero el prompt arma el PDF con un script. Se revisa con la primera corrida.

### Fase 2 · Avisos, silencio, 6:00 y Vanessa
- **Estado (6-dic-2026):** publicada (Worker y app, migraciones 0004 y 0005, cron cada hora). Avisos activos en iPhone y Mac; el aviso de prueba llegó a los dos. Página de Vanessa probada en producción con `quincena-prueba-2026-12-06` (fuera de la bandeja). La skill ya no crea el Recordatorio (LEEME, paso 15). Falta ver en vivo el resumen de las 6:00 y un aviso por cambio tras reenviar. Plan: `docs/superpowers/plans/2026-12-06-fase-2.md`; decisiones y pendientes menores: `…-fase-2-registro.md`.
- [x] Web Push en iPhone y Mac:
  - llaves VAPID como secretos;
  - `POST /subscribe` por equipo;
  - ver o quitar equipos en Ajustes;
  - botón "Enviar aviso de prueba".
- [ ] Cada aviso:
  - muestra título + KPI (o solo el título si no hay KPI);
  - abre la tarjeta al tocarlo;
  - respeta los interruptores por tipo;
  - actualiza el badge.
- [ ] Una tarjeta que cambia después de reenviarse también avisa con push.
- [ ] Silencio de 22:00 a 6:00: los avisos se acumulan. El disparo del minuto 0 del cron, en la primera hora después del silencio, manda un solo aviso que también incluye las tarjetas con más de 24 h sin reenviar.
- [x] Página de Vanessa `/q/<token>`:
  - única por quincena, de un solo uso, vence a los 7 días;
  - muestra los dashboards y los botones "Está correcto" / "Hay que corregir" (con comentario);
  - avisa "✅ Vanessa confirmó la quincena del <fecha>" o "✏️ Vanessa pide corrección: <comentario>", y queda marcado en la tarjeta.
- [x] Informe en ≤10 líneas.

### Fase 4 · Mejoras (encargo del 6-dic-2026)
Cada mejora va en la rama `fase-4`, con pruebas, y se publica por separado con el OK de Alejandro. Reglas para no interrumpir las corridas: ver "Forma de trabajar" (ventanas sin publicar; prueba de punta a punta en entorno de prueba y `regresar.sh --anotar` antes; nada de prueba en producción).

- [x] **5. Logo e ícono CHASEP** (publicado el 6-dic-2026, commit `59d91c7`): ícono de la app, pantalla de carga y encabezado con el logo de `reportes-chasep`. Alejandro eligió la opción A (emblema a color sobre blanco); se regenera con `scripts/iconos.sh`.
  - En el iPhone, el ícono y la pantalla de carga nuevos salen al quitar la app de la pantalla de inicio y volver a agregarla.
- [x] **1. Pantalla "Estado"** (publicada el 6-dic-2026 a las 17:52, commit `cc21bb7`, migración 0006, cron cada 10 min; el Budget D de ese día llegó bien a las 17:08): una fila por tipo con su última tarjeta, la próxima corrida y el semáforo; horarios editables en Ajustes; aviso "⚠️ No llegó <reporte>" a los 30 min, que respeta el silencio.
  - Decisiones: una llegada es cada `POST /ingest` (tabla `llegadas`); un horario por tipo en la fila `horarios` de `config`; tolerancia de 30 min, que cada horario puede cambiar; cron cada 10 min; no se vigila nada anterior al 6-dic a las 17:05, ni lo anterior al último cambio de cada horario.
  - Ajustes de Alejandro (6-dic): "Vigilar" encendido en los tipos con horario menos Icebreakers (solo deja tarjeta si hay corte nuevo); CHASEP interno y HyCite con 2 h de tolerancia (esperan a que él entre al portal); CHASEP interno no se espera el lunes que cae en día 1 (ese día corre el cierre mensual de HyCite).
  - Sin horario: Radiografía (solo deja tarjeta si hay una nueva), TMR flyer, resumen y ponentes, Bootcamp registrados, Invitaciones, Avisos y Otros.
- [ ] **6. Imágenes como foto en WhatsApp** (encargo del 7-dic-2026; publicado ese día, commit `11c867b`; la casilla se cierra cuando Alejandro confirme en WhatsApp real que llegan como foto): una tarjeta con imágenes y PDF se reenvía en dos hojas, "Reenviar imágenes" (solo las imágenes, en su orden) y "Reenviar PDF" (PDF y HTML, con el pie copiado); juntas, WhatsApp manda las imágenes como archivo. El destino se marca cuando ya salieron las dos (o con "Marcar como reenviado"). La bandeja manda esas tarjetas al detalle.
  - Ajustes › Reenviar: "Mandar las imágenes como JPEG" (por equipo; apagado). Las reduce a 4096 px de lado mayor.
  - "Guardar imágenes en Fotos": una app web no escribe en Fotos; abre la hoja solo con las imágenes y, si no hay hoja, una galería para guardarlas una por una.
  - Falta que Alejandro confirme en su iPhone que en WhatsApp llegan como foto.
- [x] **7. HTML del dashboard junto con el PDF** (encargo del 7-dic-2026; app publicada el 7-dic, commit `3e8ccd2`, y skill hecha por Workflow; el Smartick del 7-dic ya llegó con su HTML de `autocontenido.py`, 65 KB). TMR se queda con el botón solo (su página es el Centro de control); Bootcamp lleva una foto fija del avance.
  - `tools/autocontenido.py <link> <salida.html>`: deja el dashboard en un solo archivo que abre sin internet (librerías, tipografías y datos adentro) y guarda la vista ya dibujada para los visores sin JavaScript. Si no se dibuja sin internet, da `ERROR` y no escribe nada.
  - App (publicada el 7-dic): el .html va con el PDF; en el detalle, "Incluir al reenviar" sale encendido y se puede apagar.
  - Skill: `docs/fase-3/LEEME.md`, paso 16. Hecho por Workflow el 7-dic: dejó «📲 MODO APP» con el HTML a las 21:46 (en tarjeta, junto con el paso 17) y a las 22:35 confirmó que la skill guardada es idéntica al bloque vigente; su prueba de `autocontenido.py` con Icebreakers dio OK (1710 KB). Bitácora: `cambios/20261208-0346-hycite-pdf` y `cambios/20261208-0435-skill-html`.
  - Tarjetas de la semana: `chasep_interno-2026-12-07`, `icebreakers-2026-12-06` y `bootcamp_corte-2026-12-07` ya traen su HTML (directo a R2 y D1, sin reabrirlas). Compras del 7-dic no llegó (la app avisó "No llegó" a las 18:30); cuando corra con la skill nueva, traerá su HTML sola.
  - Límites: en CHASEP interno los bonos siguen pidiendo PIN e internet; Compras lleva el periodo que abre (otro periodo pide internet).
  - Reporte HyCite (crecimiento): un solo PDF, el de `tools/hycite/pdf.py` pasado por `ajustar.py`; sin `captura.py` (lo eligió Alejandro el 7-dic al ver los dos lado a lado). Paso 17 de `docs/fase-3/LEEME.md`: hecho por Workflow el 7-dic a las 21:46 (skill, bloque de la tarea y README de `ajustar` en `reportes-chasep`, commit `6d4a488`; bitácora `cambios/20261208-0346-hycite-pdf`). La tarea ya trae completo el bloque de `docs/fase-3/hycite.md`.
- [x] **8. Equipo recordado** (encargo del 7-dic-2026, publicado esa noche): la app entra directo en los equipos ya dados de alta; la sesión no vence y se cierra desde Ajustes › Dispositivos › "Sesiones abiertas" (equipo, último uso, "Cerrar"). Migración `0007_sesiones_recordadas.sql` (solo agrega `equipo` y `ultimo_uso`). Cerrar una sesión no quita los avisos de ese equipo ("Quitar" va aparte). Lo que queda expuesto: quien tenga el iPhone o la Mac desbloqueados abre la app sin más.
- [x] **9. Tarjeta "Entrar al portal"** (encargo del 7-dic-2026, noche; publicada el 8-dic 00:25): para los lunes 9:30 (CHASEP interno) y el día 1 (cierre de mes), con un botón que abre Jump Desktop hacia la Mac mini.
  - [x] Botón: una tarjeta cuyo `link` es `jump://…` muestra "Abrir Jump Desktop" en el detalle (lista cerrada de esquemas; commit `4fbc227`, app publicada el 7-dic 23:57; el Worker no cambió).
  - Link: lo documentado por Jump Desktop es `jump://?host=<IP o nombre>&protocol=rdp|fluid|vnc` (conexiones manuales). No hay forma documentada de abrir por URL una computadora guardada con Jump Desktop Connect. En prueba en el iPhone de Alejandro: A `jump://` (abre la app) y B `jump://?host=<nombre de la Mac mini>.local&protocol=fluid` (directo, solo en la misma red). Tarjetas `prueba-jump-a` y `prueba-jump-b` (sin aviso; se borran al terminar la prueba).
  - Pruebas en su iPhone (7-dic): A "url incorrecto"; C (VNC) abre Jump pero pide usuario y contraseña de la Mac; D "conexión denegada". Ningún link abre la conexión guardada, así que eligió el atajo de iOS ("Sí, con atajo", 8-dic).
  - [x] Tipo `portal` (commit `038d1e4`, migración `0008_portal.sql`, Worker `facb094a`): una pendiente, no un envío. Su único destino ("Portal Hycite") es el paso por hacer: sin ✓ cuenta como por reenviar (ícono, roja a las 24 h, resumen de las 6:00) y con ✓ queda hecha. Avisa al crearse; el cron recuerda a los 60 min y a las 3 h (`worker/src/portal.ts`).
  - [x] Se marca sola cuando llega un `/ingest` de tipo `chasep_interno` (corte semanal o cierre de mes) que no sea importación. HyCite no la cierra (sale del correo y el día 1 puede llegar antes) ni Compras. A mano: "Marcar como hecha".
  - [x] Botón "Entrar al portal": `shortcuts://run-shortcut?name=Entrar%20al%20portal` (`ATAJOS` en `worker/src/dashboards.ts`); el meta no lleva `link`. Un link que no es http ya no agrega la línea del dashboard al pie.
  - Decisión de Alejandro (7-dic, sobre "No llegó Compras"): "quiero ver el aviso y quiero tener mas margen para poderme meter al portal. y que leas las compras. entonces quiero que quede cmo pendiente hasta que yo me meta". El aviso "No llegó" se queda; la espera más larga y el reintento de CHASEP interno y Compras son de las tareas (lo lleva la sesión "dashboards").
  - [x] Atajo `Entrar al portal` creado en el iPhone y probado por Alejandro el 8-dic ("Prueba D y 'Entrar al portal' funcionan desde el iPhone"). El bloque de `docs/fase-3/portal.md` ya está en las tareas CHASEP interno y Reporte HyCite (visto en sus prompts el 8-dic, 20:20). El watcher puso Chrome al frente a las 20:59 (`PORTAL orden de la app: pestaña al frente`): el permiso de macOS quedó aceptado.
  - [x] Tarjetas `prueba-jump-a/b/c/d` borradas de producción el 8-dic, 21:07, a pedido de Alejandro (directo en D1: `cards` y sus `card_destinos`; no tenían archivos ni venían del watcher).
  - [ ] Falta: ver la primera tarjeta real del portal (lunes 14-dic, si falta la sesión).
  - Compras desde el corte del portal (8-dic, lo hizo la sesión "dashboards"; aquí solo documentos y pruebas): Compras ya no lee el correo, arma su corte con lo que publica CHASEP interno. El prompt completo nuevo está en `~/dashboards-chasep/pruebas/bloque-compras-portal-workflow.md` y lo pega Alejandro en Workflow (paso 19 del LEEME). `docs/fase-3/compras.md` quedó como contrato de la tarjeta, sin bloque para pegar. La app no cambió: ids `compras-<AAAA-MM-DD>` y `compras-<AAAA-MM>`, dos tarjetas el mismo lunes y `link` con `#per=…` ya funcionan (prueba en `worker/test/dashboards.test.ts`). Lunes sin corte: no hay tarjeta y la app avisa "No llegó Compras" (él pidió verlo).
  - Reintento toda la semana (8-dic; decisión de Alejandro que reportó "dashboards": "Toda la semana"). Al pegar el bloque, CHASEP interno y Compras pasan a lunes a sábado (9:28 y 17:52): de martes a sábado solo trabajan si falta el corte de la semana. La app no cambió y ya lo aguanta (pruebas en `worker/test/portal.test.ts` y `estado-tareas.test.ts`): un solo corte cierra todas las tarjetas del portal pendientes; lo que llega tarde cuenta en amarillo para el lunes y el "No llegó" sigue saliendo solo el lunes. Decidido por Alejandro el 8-dic ("Sí, que la tarjeta del portal de un día nuevo cierre sola la del día anterior"; "Sí, anota las ventanas"): (a) la tarjeta del portal de un día nuevo cierra la anterior que siga pendiente (`marcado_por` = `portal`; en el detalle dice "Cerrada", no "Ya entraste"), así queda una sola pendiente; (b) ventanas nuevas en "Forma de trabajar" y en los candados. Publicado el 8-dic 10:05: app `a43d44d`, Worker `df8d4666`, sin migración; `/salud` ok y watcher corriendo. Regreso: Worker `facb094a`, app `038d1e4`.
  - Chrome al frente en el portal (8-dic; Alejandro: "Que cuando yo entre por Jump, Chrome ya esté al frente en distributors.hycite.com: la tarea lo abre antes de avisarme, y si toco el botón fuera de horario también se abre"; "Sí, constrúyelo"). El watcher (`watcher/portal.py`) trae al frente la pestaña del portal, o abre una en el perfil `Default` (el de las tareas: `~/Claude/portal-aviso/aviso.applescript`), en dos momentos: antes de mandar una tarjeta `portal` y cuando la app lo pide (`POST /portal/abrir` → `GET /ingest/portal`, que el watcher lee cada 5 s). La orden es solo una hora; la dirección va fija en el watcher. La tarea no cambia. Publicado el 8-dic 10:50: app `f58c2da`, Worker `589f6d29`, watcher reiniciado; `/salud` ok. Regreso: Worker `df8d4666`, app `a43d44d`. Falta: que Alejandro acepte en la Mac el permiso de macOS para controlar Chrome y probarlo con él.
  - Botón fijo en Ajustes (8-dic; Alejandro: "Sí, agrégalo"). Panel "Portal Hycite", arriba de Ajustes: el mismo botón "Entrar al portal" de la tarjeta (atajo de iOS + orden a la Mac), para cuando no hay tarjeta del portal. Solo app; el Worker y el watcher no cambian. Publicado el 8-dic 11:03: app `6a33af8`. Regreso: app `f58c2da`.
  - Avisos sin `kpi` (8-dic; Alejandro: "La tarjeta de Plaud de hoy llegó vacía"; "Sí, en la app"). El meta de Plaud solo trae `titulo` y `pie`: la base lo guardó completo, pero la bandeja y el push solo muestran el `kpi`. Ahora un aviso sin `kpi` lleva las primeras líneas de su pie (sin marcas de WhatsApp ni la línea que es solo un link) en el push y en el campo `resumen` de `GET /cards`, que la app pinta en la tarjeta y en la fila (`resumenAviso`, `worker/src/pie.ts`). Con `kpi` no cambia nada. Publicado el 8-dic 19:07: app `8ff3200`, Worker `fdb2609f`; `/salud` ok. Regreso: Worker `589f6d29`, app `6a33af8`. Falta verlo con el siguiente aviso real (el push solo se puede ver ahí).
  - Link de un aviso como botón (8-dic; Alejandro: "Sí, como botón"). Un aviso sin `link` trae su link escrito en el pie, que en el detalle es un cuadro de texto. Ahora el primer link http(s) del pie sale debajo como botón azul "Abrir link" (`linkDeAviso`, `app/js/logica.js`); solo en avisos y solo si la tarjeta no trae ya su link. Solo app. Publicado el 8-dic 19:21: app `bb3b931`. Regreso: app `8ff3200`.
  - "Marcar como enviado" (8-dic; Alejandro: "botón 'Marcar como enviado', siempre visible en cada destino, que ponga el ✓ sin compartir nada y baje el badge… 'Marcar todo como enviado'… Que en Historial quede 'marcado a mano'"). En el detalle, cada destino pendiente lleva el botón; con dos o más por marcar hay "Marcar todo como enviado", que pregunta antes. La marca va con `destino.a_mano` y queda `marcado_por` = `mano`: detalle, bandeja e Historial dicen "Marcado a mano" ("N a mano" si solo algunos destinos); "Quitar marca" la deshace. En una tarjeta de imágenes y PDF con una parte ya compartida, el mismo botón cuenta como reenviado desde la app. La tarjeta del portal sigue con "Marcar como hecha". Publicado el 8-dic 20:50: app `fe9a22a`, Worker `7ca30da8-aa3b-4afe-a6e7-64a2d1d35123`. Regreso: Worker `fdb2609f-541b-446c-bffb-1faa049c633b`, app `bb3b931`. Falta verlo en el iPhone.
  - Grabaciones de Zoom (10-dic; Alejandro pidió pasarlas de aviso a tarjeta normal). Campo nuevo `link_boton` en el meta (texto del botón del `link` en vez de "Abrir dashboard", hasta 40 caracteres; con él, el pie no lleva la línea del dashboard) y tipo `zoom` ("Grabaciones Zoom", sin destinos: "Reenviar" abre la hoja de compartir y marca la tarjeta). Publicado el 10-dic, 11:21: migración 0009, Worker `b4c33a02-49ea-468a-bebe-e5dedb633a8a`, app `48e10bf`, watcher reiniciado (lee `link_boton`). Regreso: Worker `7ca30da8-aa3b-4afe-a6e7-64a2d1d35123`, app `fe9a22a`. Falta: que Workflow cambie la tarea "Acciones Plaud" (`tipo: "zoom"`, `destinos: []`, `link`, `link_boton: "Ver grabación"`) y ver la primera tarjeta real.
- [x] **10. Agrupar tarjetas por reporte** (encargo del 12-dic-2026; Alejandro: "Sí a las 3"). Publicado el 12-dic, 16:25: migración 0010, Worker `18922414-fd9d-4af6-88b8-610982ddabf3`, app `3c78836`; `/salud` ok, watcher corriendo (no cambió). Regreso: Worker `b4c33a02-49ea-468a-bebe-e5dedb633a8a`, app `48e10bf` (la migración 0010 no estorba al Worker anterior). Falta verlo en el iPhone. En Todo y mosaico, debajo del panel navy, van sueltas las por reenviar y luego un botón por reporte: nombre, cuántas tarjetas hay en la bandeja, fecha y título de la última, y "N por reenviar" o "N nuevas". Los botones se ordenan por lo más reciente. Al tocar uno se abre `#/reporte/<grupo>`: sus tarjetas por día, de la más nueva a la más vieja, con "Cargar más"; el "Regresar" del detalle vuelve a ese reporte. Los filtros, la vista de lista, el detalle y el Historial no cambian; la fila "Avisos para mí" pasa a ser su botón.
  - Decisiones de Alejandro (12-dic): TMR con botón propio; KOF en Otros; las por reenviar también sueltas arriba; agrupar solo en Todo y mosaico.
  - Grupos (migración `0010_grupos.sql`, campo `grupo` de cada tipo en la config; Ajustes no lo edita y lo conserva): Smartick; Reportes CHASEP (budget, compras, chasep_interno, icebreakers, radiografía, quincena); Reportes HyCite (hycite y portal); TMR (flyer, recordatorio, resumen, ponentes); Bootcamp (corte, registrados); Grabaciones Zoom; Invitaciones; Avisos para mí; Otros (otros, kof y cualquier tipo sin grupo).
  - Worker: `GET /cards?tipo=a,b` acepta varios tipos (hasta 20) y `GET /bandeja/resumen` da por tipo cuántas hay en la bandeja, sin ver, por reenviar y la última. La app junta los tipos por grupo (`gruposBandeja`).
  - Al publicar: migración 0010 y Worker antes que la app (la app nueva necesita `/bandeja/resumen`; el Worker nuevo no rompe la app de hoy).
- [ ] **4. Buscar dentro de los PDF** (martes 8-dic, toca el watcher).
- [ ] **3. Comparar cortes** (martes 8-dic).
- [ ] **2. Portada con KPIs del día** (martes 8-dic, al final: requiere cambiar las tareas en Workflow).

### Correo (encargo del 12-dic-2026, después del 10 de la Fase 4)
Pestaña nueva "Correo" con el Gmail de Alejandro (Gmail API, OAuth de Google), aparte de lo que ya funciona. Rama aparte, plan y dudas antes de programar, y nada publicado sin su OK.

**Decisiones de Alejandro (12-dic-2026, "Sí, así"), que cambian dos reglas solo para el Correo:**
1. **La app sí envía correo:** solo al responder desde la pestaña Correo, y siempre después de que Alejandro ve a quién va y el texto completo y lo confirma. Nada se envía, archiva ni borra sin su confirmación. El resto de la app sigue sin enviar nada.
2. **El permiso de Gmail vive cifrado en el Worker de Cloudflare,** no en el Llavero: así el correo funciona desde el iPhone con la Mac apagada. Nunca va en el código ni en el repo.
3. **Cuenta @gmail.com y app de Google en producción sin verificar:** Google muestra un aviso la primera vez, pero no pide volver a entrar cada 7 días (eso pasa en modo prueba).
4. **"Leer aquí" no marca como leído:** solo el botón "Marcar leído".
5. **Trabajo:** la lista de remitentes y dominios la aprueba Alejandro y llega aparte.

**Partes** (se publican las cuatro juntas; Alejandro pidió prepararlo el 12-dic: "Sí, prepárala"):
- [ ] **1. Conectar Gmail y bandeja de solo lectura** (rama `correo`, sin publicar). Pestaña "Correo" entre Bandeja e Historial: "Conectar Gmail", cuatro secciones (Trabajo, Pendientes, Publicidad, Avisos) y filtros 7 / 30 días y "Solo no leídos". Ajustes › Correo: cuenta conectada, "Desconectar Gmail" (pregunta antes) y la lista de Trabajo. Migración `0011_correo.sql`. Probado con Gmail simulado (pruebas del Worker y vista previa en celular y Mac).
  - Secciones (búsquedas de Gmail, `consultaGmail` en `worker/src/gmail.ts`): Trabajo = remitentes y dominios de la lista, en Recibidos; Pendientes = con estrella, en cualquier carpeta y sin límite de días (es la lista de por hacer; decisión mía); Publicidad = Promociones; Avisos = Notificaciones y Redes sociales. Lo de Trabajo no sale en Publicidad ni en Avisos. Lo que no cae en ninguna (correo personal en Principal) no se ve en la app.
  - Lista de Trabajo aprobada por Alejandro el 12-dic ("Va así"): está en `estado/correo-trabajo.json` (fuera del repo) y se carga en D1 al publicar. Las direcciones salieron de vistas previas de Gmail: revisarlas contra correos reales al conectar.
  - Al publicar: Alejandro hace antes los pasos de `docs/correo/google-cloud.md` (proyecto, cliente OAuth y `wrangler secret put`). Luego migración 0011, Worker, app y la lista de Trabajo en D1.
- [ ] **2. Acciones por correo:** Leer aquí (imágenes de internet bloqueadas hasta "Mostrar imágenes"; no marca leído), Abrir en Gmail, Marcar leído, Pendiente (estrella) y Archivar (con confirmación).
  - Hecha en la rama `correo` (12-dic-2026), sin publicar. Probada con Gmail simulado (pruebas del Worker y vista previa en celular y Mac).
  - Leer aquí: `#/correo/<id>`. El cuerpo lo sirve el Worker (`GET /correo/ver/:id`, firma de 15 min) dentro de un iframe, con su propia CSP: sin scripts, formularios ni imágenes de internet hasta "Mostrar imágenes". Adjuntos: solo nombre y tamaño ("se abren en Gmail"). Leer no lo marca leído.
  - Marcar leído / no leído y Archivar actúan sobre la conversación; Pendiente pone la estrella al correo abierto y "Quitar de Pendientes" la quita de toda la conversación. Archivar pregunta antes y deja "Deshacer" 8 s (lo regresa al Recibidos).
- [ ] **3. En bloque:** en Publicidad y Avisos, seleccionar varios y archivar o mandar a la papelera, con confirmación y "Deshacer". "Darme de baja" abre el correo en Gmail.
  - Hecha en la rama `correo` (12-dic-2026), sin publicar. Probada con Gmail simulado (pruebas del Worker y vista previa en celular y Mac).
  - "Seleccionar" (solo Publicidad y Avisos): tocar una fila la marca; "Todas" / "Ninguna", "Archivar", "Papelera" y "Cancelar". Las dos acciones preguntan antes con el número de conversaciones; al terminar, "Deshacer" 8 s (Papelera: las saca y las regresa al Recibidos). Lo que no se pudo queda seleccionado.
  - Papelera = la de Gmail, que la vacía sola a los 30 días: la app nunca borra para siempre. Van de 20 en 20 (`POST /correo/lote`).
  - "Darme de baja" (en el lector, en Publicidad y Avisos o si el correo trae List-Unsubscribe): abre el correo en Gmail, donde sale "Anular suscripción" junto al remitente. La app no se da de baja por su cuenta.
- [ ] **4. Responder:** escribe, toca Enviar, ve a quién va, el asunto y el texto completo, y solo se envía al confirmar.
  - Hecha en la rama `correo` (12-dic-2026), sin publicar. Probada con Gmail simulado (pruebas del Worker y vista previa en celular y Mac); nada salió a nadie.
  - En el lector: "Responder" → escribe → "Revisar antes de enviar" (Para, Cc, Asunto "Re: …" y el texto completo) → "Sí, enviar" o "Corregir". Sin Deshacer: ya enviada no se puede. "Cancelar" guarda lo escrito mientras siga en ese correo.
  - A quién va lo arma el Worker con el original: Reply-To o remitente; "Responder a todos" agrega en Cc a los de Para y Cc (sin la propia cuenta). La app manda los destinatarios que mostró y el Worker solo envía si son los mismos (si no, 409 y no sale nada).
  - Solo texto, en la misma conversación (In-Reply-To y References); sin adjuntos ni el correo citado.

**Publicado el 12-dic-2026, 22:10** (las cuatro partes; Alejandro: "Sí, publícalo ya"): migración 0011, Worker `a39f0553-84ef-497e-be01-aaf71088f0ed`, app `be305bb` (con `privacidad.html`, que Pages sirve en `/privacidad`), lista de Trabajo en D1 (3 dominios, 12 remitentes) y app de Google "En producción" (sin verificar; marca con página principal, privacidad y dominios `chasep13588.workers.dev` y `chasep-app.pages.dev`). `/salud` ok, `/correo/estado` sin sesión da 401, watcher corriendo. Regreso: `scripts/regresar.sh --worker 790e4880-8cc0-426c-a52a-448a4c795c30 --cron "*/10 * * * *" --app 3c78836` (790e4880 es el Worker de hoy con los secretos ya puestos; la migración 0011 no le estorba). Falta: que Alejandro conecte Gmail y revise Trabajo con correos reales; ver en el iPhone el lector, Deshacer de Papelera y la primera respuesta real.

**Para publicar** (preparado el 12-dic-2026: pruebas del Worker 317, app 299 y watcher 237; `prueba-e2e.py` pasa; `revisar-secretos.sh --rango origin/main` limpio). Fuera de las ventanas y con el OK de Alejandro:
- Google Cloud, 12-dic 20:45 (lo hice en su Chrome, con él): proyecto `chasep-correo`, Gmail API activada, pantalla de permiso ("CHASEP Reportes", externos; él aceptó la política de datos) y `gmail.modify` guardado. Falta: pasarla a producción, que Google no deja sin página principal y política de privacidad (`app/privacidad.html`, nueva; va con el Correo y el paso 5 de la guía va después de publicar), y el cliente OAuth con los secretos. Alejandro eligió esperar a producción en vez de modo prueba ("hoy no me importa quedarme sin correo").
1. Hecho el 12-dic 21:55: cliente OAuth "Worker CHASEP" creado (lo hice en su Chrome; él copió el secreto) y los tres secretos puestos por Alejandro; `wrangler secret list` los muestra y `/salud` sigue ok. Antes: pasos 6 y 7 de `docs/correo/google-cloud.md` (proyecto, cliente OAuth y los tres `wrangler secret put`). Yo reviso con `npx wrangler secret list` que estén `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` y `CORREO_CLAVE`. Sin ellos también se puede publicar: la pestaña dice "Falta configurar Google en el Worker".
2. `correo` a `main` (avance rápido), `scripts/revisar-secretos.sh --rango origin/main` y push.
3. `python3 scripts/prueba-e2e.py` y `scripts/regresar.sh --anotar`.
4. Migración 0011 remota (solo crea `correo_cuenta` y `correo_oauth`, y la lista de Trabajo vacía; no estorba al Worker de hoy), luego `npx wrangler deploy` y al final `scripts/publicar-app.sh`.
5. Paso 5 de la guía (marca y "Publicar app" en Google), con `privacidad.html` ya en línea.
6. Lista de Trabajo: `cd worker && npx wrangler d1 execute chasep-reportes --remote --file ../estado/correo-trabajo.sql` (fuera del repo; 3 dominios y 12 remitentes, validados con las reglas del `PUT /correo/trabajo`). Se puede editar después en Ajustes › Correo.
7. Después: `GET /salud`, `GET /correo/estado` sin sesión da 401, watcher corriendo. Alejandro: Correo › Conectar Gmail (paso 8), revisar que Trabajo traiga lo que debe y probar Responder con un correo suyo.
- Regreso: Worker y app de hoy (`18922414-fd9d-4af6-88b8-610982ddabf3` y `3c78836`; lo anota `regresar.sh`). Si se regresa el Worker y luego se vuelve a publicar, revisar con `wrangler secret list` que sigan los tres secretos.

**Importantes (encargo del 12-dic-2026, opción C; Alejandro eligió Claude Haiku 5.5 el 12-dic, 22:55: "Si haniku").** Diseño: `docs/correo/importantes.md`. Publicado el 12-dic-2026.
- [x] Worker: el cron clasifica el correo nuevo (Recibidos de 24 h, sin Promociones ni Redes sociales, hasta 20 por vuelta) con `claude-haiku-5-5`, esfuerzo bajo y salida estructurada. Avisa cada importante (en silencio, al resumen de las 6:00); la primera vuelta no avisa. Migración `0012_importantes.sql`; `GET /correo/importantes` y `PATCH /correo/importantes/:id`; el veredicto en el detalle; Claude simulado (`CLAUDE_SIMULADO`).
- [x] App: "Importantes" es la primera sección del Correo (con la razón de Claude) y el lector trae "¿Era importante? Sí era / No era".
- [x] `app/privacidad.html`: qué se manda a Anthropic y qué guarda la app (términos de Anthropic revisados el 13-dic: la API no entrena y borra a los 30 días).
- [x] Alejandro: cuenta en platform.claude.com, créditos y tope mensual, y la llave `ANTHROPIC_API_KEY` (12-dic, 23:10).
- [x] Publicado el 12-dic, 23:13, con su OK ("Sí, publica Importantes"): prueba-e2e pasó, migración 0012 remota, Worker `cafdc214-52be-4761-aac7-12c036865b7b`, app `7fb9750`. Regreso: `scripts/regresar.sh --worker 93d9f4d6-3963-48df-818d-fc93c0403b5d --cron "*/10 * * * *" --app be305bb` (D1 no; la tabla nueva no estorba). Costo estimado con Haiku: alrededor de 1 USD al mes con 100 correos al día.

**Reportes con explicación (encargo del 12-dic-2026; aprobada el 13-dic: Budget, Compras, CHASEP interno, HyCite, Icebreakers y Bootcamp, solo en la app).** Diseño: `docs/reportes/explicacion.md`. Publicado el 13-dic-2026.
- [x] Worker: `worker/src/explicacion.ts` en el cron (después de Importantes), tabla `card_explicacion` (migración 0013), `PATCH /cards/:id/explicacion` y `explicacion` en `GET /cards/:id`. Solo cifras del reporte; la red rechaza números sin respaldo.
- [x] App: bloque "Qué cambió" en el detalle con "No es correcto" / "Volver a mostrarla".
- [x] Prueba con Haiku real el 13-dic (llave de pruebas del Llavero, servicio `chasep-reportes`, cuenta `anthropic`): 5 reportes reales, cifras revisadas contra los cortes. HyCite sin probar (no había reporte local).
- [x] Publicado el 13-dic, 00:00, con su OK ("Sí, publica explicación"): prueba-e2e pasó, migración 0013 remota, Worker `dc9a18d3-5666-407b-aec6-6de30c67b102`, app `6b36042`. Regreso: `scripts/regresar.sh --worker 6bb94e7f-f4b9-4fff-b334-f87d8befc1b7 --cron "*/10 * * * *" --app 7fb9750` (D1 no; la tabla nueva no estorba).
- [ ] Ver la primera explicación real: el corte Budget D13 (domingo 13-dic, ~17:00).
- [x] La primera línea va bajo el KPI de cada tema en el inicio (`explicacion_breve` en `GET /cards`).

**Inicio tipo Apple (encargo del 12-dic-2026; maqueta aprobada: "Me gusta, síguele", "Sí, pásalo a la app").** Maqueta: `docs/diseno/inicio-apple.html`. Publicado el 13-dic-2026.
- [x] `#/inicio` es la entrada: saludo, tres números de hoy (por reenviar, correos importantes de hoy, portal) y una tarjeta por tema (Ventas, Correo, Equipo, Finanzas) con su KPI y la primera línea de "Qué cambió". Historial sale de la barra; se abre con "Buscar" o desde el pie del inicio.
- [x] Publicado el 13-dic, 00:05, con su OK ("Publica el inicio Apple"): prueba-e2e pasó, Worker `e912cb3e-8de2-40ba-8c92-38577d41f31b`, app `a57de4a`. Regreso: `scripts/regresar.sh --worker dc9a18d3-5666-407b-aec6-6de30c67b102 --cron "*/10 * * * *" --app 6b36042`.
- [ ] Que Alejandro lo vea en su iPhone (la app se actualiza sola al volver a abrirla; si no, cerrarla y abrirla de nuevo).

**Ajustes del 13-dic-2026 (rama `ajustes-app`; OK para publicar: "Sí, publícalo").**
- [x] Correo en dos pestañas, Gmail e iCloud. iCloud por IMAP, solo lectura, con contraseña de app (secretos `ICLOUD_USUARIO` e `ICLOUD_CLAVE_APP`), también en Importantes.
- [x] Deslizar a la derecha marca leído (o no leído) en el correo real: Gmail quita UNREAD (permiso `gmail.modify` de siempre) e iCloud pone `\Seen`.
- [x] Cada reporte muestra solo su tipo; un grupo muestra un botón por tipo. "Abrir dashboard" va hasta arriba.
- [x] Cifras en color (verde alto, ámbar medio, rojo bajo; ritmo: ≥100 verde, 90–99 ámbar, <90 rojo).
- [x] Publicado el 13-dic, 00:38: prueba-e2e pasó, Worker `8c9a78b5-23e2-4dd6-8f6f-a2adcba32a75`, app `4a4a80c`. Regreso: `scripts/regresar.sh --worker e912cb3e-8de2-40ba-8c92-38577d41f31b --cron "*/10 * * * *" --app a57de4a`.
- [x] iCloud real: el cron de las 00:40 entró y clasificó 18 correos de las últimas 24 h (9 importantes, 0 errores; primera vuelta sin avisos).
- [ ] Que Alejandro deslice un correo real y lo vea leído en Gmail / Mail.
- [x] Arreglos del correo (OK: "Sí, publícalo"), publicados el 13-dic 01:02: "Solo no leídos" y bolita también en Importantes (Gmail e iCloud), e iCloud lee todas las carpetas menos Enviados, Borradores, Papelera y No deseado (sección "Todos"). Worker `27af5c74-2ff3-4e3e-aad9-05e463c9e6d7`, app `327cd43`. Regreso: `scripts/regresar.sh --worker 8c9a78b5-23e2-4dd6-8f6f-a2adcba32a75 --cron "*/10 * * * *" --app 4a4a80c`. El cron de las 01:10 leyó INBOX y dos carpetas más: una propia y "Blocked" (remitentes bloqueados), sin errores.
- [x] "Blocked" ya no se lee (su OK: "Sí, quítala"); Worker `09a59045-c0f3-4ba3-b2d8-c83d3713b3b5`, publicado el 13-dic 01:16 (la app no cambió). Regreso: `scripts/regresar.sh --worker 27af5c74-2ff3-4e3e-aad9-05e463c9e6d7 --cron "*/10 * * * *" --app 327cd43`.
- [x] Responder = leído en Gmail (OK: "Sí, publícalo"), publicado el 13-dic 09:50: al enviar la respuesta desde la app, la conversación queda sin UNREAD. Worker `89fb94cb-3794-4264-bce4-573c7ea62938`, app `bbb7819`. Regreso: `scripts/regresar.sh --worker 09a59045-c0f3-4ba3-b2d8-c83d3713b3b5 --cron "*/10 * * * *" --app 327cd43`.
- [x] iCloud: respondido (\Answered) = leído, y el cron le pone \Seen (OK: "Publica los dos"), publicado el 13-dic 09:50, solo el Worker: `7f1bd935-d5c9-4dd1-b834-6de1c1cd0aaf` (app sigue en `bbb7819`). Regreso: `scripts/regresar.sh --worker 89fb94cb-3794-4264-bce4-573c7ea62938 --cron "*/10 * * * *" --app bbb7819`.

**Resumen de las 6:00 (13-dic-2026; OK: "Sí, sin adeudos"; publicar: "Y si publica el resumen de las 6:00").** Diseño: `docs/superpowers/specs/2026-12-13-resumen-6am-design.md`.
- [x] Worker: `resumen.ts` (Ventas con Claude Haiku: Budget, el mes, HyCite y el subterritorio más atrás, solo con cifras de los reportes; si falla, los KPI), Correo importante desde el resumen anterior, Agenda (`agenda.ts`, Calendar solo lectura) y Urgente (faltas de 24 h, por reenviar, portal, quincena y cierre de mes). Migración `0014_resumen.sql`; `GET /resumen`. Si armarlo truena, sale el resumen de conteos de antes.
- [x] App: `#/resumen` (lo abre el aviso), acceso desde el inicio y "Conectar de nuevo" en Ajustes › Correo cuando falta el permiso de la agenda.
- [x] Pruebas: Worker 363, app 322; vista previa local con datos de ejemplo.
- [ ] Alejandro: activar Calendar en Google Cloud (`docs/correo/agenda.md`, parte 1).
- [x] Publicado el 13-dic, 13:01: prueba-e2e pasó, migración 0014 en producción, Worker `741d5b6c-eaea-4068-b722-b8d475d1d6b7`, app `7e149e3`; `/salud` ok, watcher corriendo. Regreso: `scripts/regresar.sh --worker 7f1bd935-d5c9-4dd1-b834-6de1c1cd0aaf --cron "*/10 * * * *" --app bbb7819`.
- [x] Alejandro activó Calendar y reconectó (13-dic, 19:48): el permiso `calendar.readonly` quedó guardado. Falta ver la agenda en el primer resumen real (14-dic, 6:00).

**Pregúntale a Claude, versión A (13-dic-2026; OK: "Probemos con la A"; publicar: "Va, las dos").** Diseño: `docs/superpowers/specs/2026-12-13-preguntale-claude-design.md`. Caja en el inicio → `POST /pregunta` (`worker/src/pregunta.ts`): Haiku contesta solo con texto de la app (última tarjeta de cada tipo, pendientes, correos importantes, agenda de hoy y mañana) y dice de dónde sacó el dato. Sin migración.
- [x] Publicado el 13-dic, 20:10: prueba-e2e pasó, Worker `259d4c7c-df4b-490d-9f31-ba276389badc`, app `cd5a9ff`; `/salud` ok, watcher corriendo. Regreso: `scripts/regresar.sh --worker 741d5b6c-eaea-4068-b722-b8d475d1d6b7 --cron "*/10 * * * *" --app 7e149e3`.

**Pregúntale a Claude, fase 2: organigrama y entregas (13-dic-2026; OK: "Va, las dos"; rama `entregas-organigrama`; publicada el 13-dic-2026 a las 22:00: Worker 4540420c, app 2692af5).** Diseño: `docs/superpowers/specs/2026-12-13-entregas-organigrama-design.md`.
- [x] Worker: `GET`/`PUT /organigrama` (D1 `config.organigrama`, nunca en el repo) y `entregas` en `POST /pregunta` (archivos `[A#]` de cada reporte, máx. 4, sin inventados).
- [x] App: Ajustes › Organigrama; bajo la respuesta, cada archivo con "Ver", "Compartir" y "Abrir el reporte". Probado en local: "Dame el reporte de Damaro" entrega `03 DAMARO D06.png`.
- [x] Histórico y comparativos (13-dic; sus palabras: "lo que busco es que se tenga todo el histórico"). Diseño: `docs/superpowers/specs/2026-12-13-historico-comparativos-design.md`. Migración 0015 (tablas `hist_*`), `PUT /ingest/historico` y `comparativo` en `POST /pregunta`: Claude dice qué comparar, el Worker hace las cuentas. `watcher/historico.py` sube Hycite (ene–dic 2026 por distribuidor), budget (33 cortes desde el Sheet), Icebreakers, Radiografía y Crecimiento, cada hora y solo lo que cambió. La app pinta la tabla y la comparte como imagen. Probado en local con los datos reales: "DAMARO contra FORZA".
- [x] Publicado (OK: "Ahora igual"; 13-dic-2026, 22:00): migración 0015 remota, Worker 4540420c, app 2692af5. Histórico cargado a mano una vez (`python3 watcher/historico.py`: Hycite 1,603 filas, budget 33 cortes). Regreso: `scripts/regresar.sh --worker 259d4c7c-df4b-490d-9f31-ba276389badc --cron "*/10 * * * *" --app cd5a9ff`.
- [ ] Reiniciar el watcher (martes 15-dic o después, con su OK) para que suba el histórico cada hora.
- [ ] Alejandro: escribir su organigrama en Ajustes y pegar en Workflow `docs/historico/budget-workflow.md`.
- [ ] Probar con el Claude real: "dame el reporte de Damaro", por líder y por red, y comparativos (equipo contra equipo, mes contra mes, una compañía sola).
- [ ] Ver costo y calidad con preguntas reales (`wrangler tail`: línea `pregunta {usage}`).
- [ ] Ver el primer resumen real a las 6:00 y su costo en Claude.
- [ ] Después: pendientes de juntas (Plaud, idea 5). Adeudos: fuera por ahora.

### Pendientes del día (13-dic-2026)
Lista "Pendientes" en la app (a mano, WhatsApp y correos que piden algo), también en el resumen de las 6:00 y en Pregúntale. Sus palabras: "A: lista propia", "Todo menos publicidad", "Sí, apruebo", "Con revisor por paso". Diseño: `docs/superpowers/specs/2026-12-13-pendientes-del-dia-design.md`. Rama `pendientes`, fusionada en main y publicada el 13-dic-2026 a las 23:04 (OK: "Sí, publícalo"): migración 0016, Worker 56075648, app c4afa19.
- [x] Migración 0016 y lista a mano (`worker/src/pendientes.ts`).
- [x] WhatsApp: `/ingest` tipo `pendientes` convierte el pie en filas, sin tarjeta (`pendientes-datos.ts`); texto para Workflow en `docs/pendientes/whatsapp.md`.
- [x] Correo: los que piden algo (`pide`) y las estrellas, calculados al pedir; "Ya no" por conversación; tope de llamadas a Gmail (`pendientes-correo.ts`).
- [x] Resumen de las 6:00 y Pregúntale (bloque PENDIENTES, correos solo de D1).
- [x] App: `#/pendientes`, fila en el Inicio y sección en `#/resumen`.
- [x] Pruebas: Worker 411, app 336, watcher 240, tools 21; tsc limpio; secretos 0.
- [x] Publicado (13-dic-2026, 23:04): migración 0016 remota, Worker 56075648, app c4afa19. Regreso: `scripts/regresar.sh --worker 4540420c-21c0-4c8f-9ed7-89f3065966af --cron "*/10 * * * *" --app 2692af5`.
- [ ] Alejandro pega `docs/pendientes/whatsapp.md` en su chat principal.
- Decidido por Alejandro (13-dic-2026, "Como recomiendas"):
  - [x] Estrella: el correo con estrella lleva "★" (U+2605, texto en el color de la fila, nunca el emoji amarillo) en vez de "⭐" (`pendientes-correo.ts`). Los avisos de Importantes y del resumen conservan su "⭐".
  - [x] Círculo: los de correo no llevan círculo; solo deslizar a la izquierda ("Ya no") y tocar para abrir. Manuales y de WhatsApp lo conservan (`llevaCirculo`, `pendientes-logica.js`).
  - [x] Aviso de las 6:00: "1 urgente · 5 pendientes" (singular y plural); sin pendientes, sigue "N pendientes urgentes" (`avisoDe`, `resumen.ts`).

### Inicio Ventas y diseño (14-dic-2026)
Bloque Ventas en el Inicio y propuestas de diseño 3 a 8. Spec: `docs/superpowers/specs/2026-12-14-inicio-ventas-y-diseno-design.md`; plan: `docs/superpowers/plans/2026-12-14-inicio-ventas-y-diseno.md`. Publicado el 14-dic-2026 a las 00:50 (Worker 22de1640, app 5635b42; un solo commit en main). Regreso: `scripts/regresar.sh --worker 56075648-dd7c-4e19-b2cc-528f1720c49e --cron "*/10 * * * *" --app c4afa19`.
- [x] Worker: `GET /inicio/ventas` (budget, portal CHASEP/MEJAB/global y HyCite), cada bloque `null` si no hay datos (`worker/src/inicio-ventas.ts`).
- [x] Inicio: bloque Ventas debajo de "Pregúntale a Claude", cifras que se tocan y abren su reporte, "Actualizado hh:mm" (`app/js/ventas-logica.js`).
- [x] Barra: Inicio, Bandeja, Correo, Pendientes, Ajustes; Estado pasa a Ajustes; eventos del resumen abren Google Calendar.
- [x] Modo claro / oscuro: Ajustes › Apariencia (Automático, Claro, Oscuro; `tema.js`, `tema-temprano.js`).
- [x] Esqueleto de carga (`esqueleto()`) en lugar de "Cargando…".
- [x] Pendientes: Deshacer al quitar (cola de 5 s, `colaQuitar`).
- [x] CLAUDE.md y PLAN.md al día.
- [x] Revisión final y OK de Alejandro (14-dic). Tarjeta azul: la cifra media en azul, no en ámbar. MEJAB no va en el Budget por ahora.
- [x] Publicar (fuera de las ventanas, con `scripts/regresar.sh --anotar` antes y `prueba-e2e.py`).
- [x] Después de publicar: `GET /salud` ok, `/inicio/ventas` 401 sin sesión, watcher corriendo; datos de los tres bloques en D1/R2 (budget D13 28.2 % y 32.4 %).
- [ ] En el iPhone: barra de estado en oscuro y Deshacer al cerrar la app.

### Ajustes de reportes (14-dic-2026)
Pedido de Alejandro desde su chat principal; maquetas aprobadas el 14-dic ("Sí, las 4"). Rama `ajustes-reportes`, sin publicar.
- [x] Budget: al abrirlo, compromiso contra archivado por subterritorio (CHASEP Directo arriba).
- [x] Icebreakers: por subterritorio, el mes y el año contra el mismo periodo del año anterior (del `data.json` del dashboard).
- [x] TMR y Bootcamp: secciones propias en el Inicio, debajo de Ventas.
- [x] HyCite: solo del correo "Mexico Purchase Growth", con todo México y el ranking de territorios; CHASEP y MEJAB del portal quedan en "CHASEP · portal" (el CHASEP interno). La mezcla era de presentación: el bloque HyCite mostraba las mismas filas CHASEP, MEJAB y CHASEP Global que el del portal.
- [x] Publicado el 14-dic-2026 08:20 (Worker 31ea1ea8, app 1b461e3; sin migración ni watcher). Regreso: Worker 22de1640, app 5635b42.
- [ ] Revisar en el iPhone con datos reales.

### Parámetros financieros (14-dic-2026)
Sección nueva con los indicadores de HyCite Servicios Financieros (financiamiento, reserva, morosidad 0-30 y 31+, cesiones y mark up) por territorio, subterritorio, compañía y distribuidor, con CHASEP, MEJAB y CHASEP Global, comparación contra otro mes y "En riesgo" del correo de fortalecimiento. Maqueta aprobada y OK para construir y publicar el 14-dic-2026. Contrato: `docs/financiero/contrato.md`.
- [x] Worker: lector de xlsx, lectura de los 4 formatos, tablas (migración 0017), `GET /financiero`, carga y lectura de Gmail en el cron.
- [x] App: pantalla `#/financiero` desde el tema Finanzas del Inicio.
- [x] Histórico cargado el 14-dic-2026 (may-2025 a sep-2026, MEJAB feb–jun 2026, fortalecimiento may–oct 2026, pivote 2020–2025 y la gráfica 2023–2025): 42 meses CHASEP, 5 MEJAB, 4,009 filas por distribuidor y 500 de riesgo.
- [x] Publicado el 14-dic-2026 08:37 (migración 0017, Worker 4bc3fb2d, app 7a73be5). Regreso: `scripts/regresar.sh --worker 31ea1ea8-a1ce-406b-9c76-bfcb144f1032 --cron "*/10 * * * *" --app 1b461e3`.
- [ ] Revisar en el iPhone con datos reales.
- Faltan en Gmail: dic 2025, ene, jul, ago, oct y nov 2026 de CHASEP y jul–nov 2026 de MEJAB (salen como "no ha llegado"). El Excel de junio 2026 de CHASEP trae distribuidores de otro territorio: se usan las cifras de la imagen.

## Fila (14-dic-2026; cada una con maqueta primero y sin publicar hasta su OK)
1. [x] "Entrar al portal" también saca el corte (rama `portal-corte`, commit 9825686; falta publicar y que Workflow aplique `docs/fase-3/portal-corte.md`).
2. [x] (publicado el 14-dic-2026 a las 19:23: Worker fe76a58c, app 31c5ea6) Líderes: una tarjeta por subterritorio (budget, compras del portal, financiero) y "Preparar mensaje". Los nombres de `hist_sub` y `hist_budget` no coinciden (HL AVANTRA / AVANTRA, HL IMPACT / H IMPACT, HL VENTURE / VENTURES, CYCLICO / CICLYCO, JONPHILIP / JOHN PHILIP): va con una tabla que los junta. Los líderes de cada uno, fuera del repo. "Preparar mensaje" adjunta, si él quiere, la imagen y el PDF del último corte y una imagen de la tarjeta del líder (hoja de compartir).
3. [x] (Enviar sin confirmar publicado el 14-dic-2026 a las 19:23: Worker fe76a58c, app 31c5ea6; las fotos o PDF en la respuesta siguen pendientes) Correo: al tocar Enviar en una respuesta sale sin pedir confirmación (Para y Cc a la vista, 5 s para Deshacer) y la app regresa sola a la bandeja; el respondido ya no queda en ella. La respuesta puede llevar fotos o PDF del equipo.
4. [x] (publicado el 14-dic-2026 a las 19:23, app 31c5ea6) Inicio: las tarjetas de tema en dos columnas parejas, sin huecos.
5. [x] Recordatorios de iCloud: tarjeta nueva; los vencidos salen en Pendientes del día y se palomean ahí; lo que agregue sale en "Por venir" (próximos 3 días). **Publicado el 14-dic-2026 a las 23:05** (migración 0022, Worker 5dad9a7d, app 7c91d8e; watcher 99a46ef, osascript en su propio hilo). **Falta:** que la Mac mini tenga permiso para controlar Recordatorios (la primera lectura se cortó a los 90 s; si con permiso sigue lenta, acelerar la lectura).
6. [x] **→ chasep app 2** (decisión de Alejandro, 14-dic-2026 22:40) **Publicado el 14-dic-2026 a las 23:55 (migración 0023, Worker 7ecd6b6b, app be34d9b; con «Budget vs ritmo» además del budget); diseño en `docs/superpowers/specs/2026-12-15-mis-avisos-design.md`.** Avisos que configura él ("avísame si <sub> va abajo de 70 % del budget"): ver, cambiar y quitar.
6b. [x] **Avisos inteligentes** (**publicado el 16-dic-2026 a las 14:15**, OK: "Del 2. Publícalo": migración 0024, Worker `ada11a90-08c5-435d-a90f-ca6f3cd1ca0b`, app `acb0723`, los dos crons puestos; prueba-e2e pasó. Regreso: `scripts/regresar.sh --worker e684ae04-dbfc-4abc-b497-36ee5d30200b --cron "*/10 * * * *" --app c0d4a46`). Spec: `docs/superpowers/specs/2026-12-15-avisos-inteligentes-design.md`. Alejandro pide un aviso en sus palabras ("¿De qué te aviso?"): Claude lo vuelve regla exacta cuando cabe o aviso libre, que vigila con Claude Haiku cuando llega algo nuevo y en la revisión de las 8:00; solo suena al pasar de "no se cumple" a "se cumple", con "No era esto" por si se equivoca. Hasta 50 avisos entre reglas y libres; Mis bonos no se vigila. Falta ver con avisos reales qué tan bien juzga Claude. Reglas juntas en un solo push cuando suenan 2 o más (**publicado el 16-dic-2026 a las 22:01**, Worker `c4d7a8e6-e637-4723-8801-5b376f1b9bf7`, commit `f84374f`, sin cambio de app ni migración; regreso: `scripts/regresar.sh --worker ada11a90-08c5-435d-a90f-ca6f3cd1ca0b --cron "*/10 * * * *" --cron "5-59/10 * * * *" --app acb0723`). Así se publicó:
   - fusionar primero `origin/main` en la rama y volver a correr las pruebas;
   - nuevo cron `5-59/10 * * * *`: la cuenta admite 5 crons como máximo, revisar que haya lugar antes;
   - `scripts/regresar.sh --anotar` antes de publicar y leer `estado/regreso.txt`: debe traer **solo** `--cron "*/10 * * * *"`, porque hoy producción tiene un solo cron. No agregar el segundo a mano: el Worker de antes no distingue crons y correría `alCron` el doble de veces;
   - en este orden: migración 0024 (solo agrega columnas), el Worker y, enseguida, la app (la app vieja leería un libre como regla);
   - después: `GET /salud` y ver que los dos crons estén puestos (panel de Cloudflare, el Worker › Settings › Triggers). La fila `config.mis_avisos_libres` aparece hasta que hay un libre activo, y su cursor solo se mueve cuando una revisión sale bien, no cada 10 min (`CLAUDE.md`, Depurar, "Un aviso libre no sonó").
7. [ ] **→ chasep app 2** (decisión de Alejandro, 14-dic-2026 22:40; sin avance previo en ninguna rama) **En pausa (14-dic-2026 22:45, Alejandro): él avisa si hace falta conforme use la app.** Pregúntale a Claude: comparar fechas de cualquier concepto, mes y equipo.
8. [ ] "CHASEP Oficina" (proyecto nuevo, 14-dic): PWA aparte con PIN para la administradora, en el mismo Worker. **Construido el 14-dic en la rama `oficina`** (sesión "chasep app 2"; maqueta `docs/diseno/oficina.html`, plan `docs/superpowers/plans/2026-12-14-oficina.md`, contrato `docs/oficina/contrato.md`): Worker (acceso con PIN, quincena, catálogo, distribuidores, cron de avisos, revisión, carga del histórico), app de ella (`oficina/`) y revisión en la app de Alejandro (`#/oficina`, Ajustes › Oficina). Respuestas de Alejandro: una oficina (Boulevares, nombre editable), sueldo mensual ÷ 2, fijos y variables, renta de distribuidores con límite a fin de mes y recargo de $2,500, aviso por app y por correo desde su Gmail (única excepción), Recordatorios de iCloud, reemplaza los Sheets el 1-ene-2027 (primera quincena real el 15-ene), límite 3 días antes del pago, IMSS, impuestos y honorarios por separado. **Publicado el 14-dic-2026 a las 20:30** (migración 0018, Worker 9e9ce7ef, apps e0c6255 en chasep-app y chasep-oficina; watcher reiniciado; arranca en ensayo). **Falta:** poner nombre y correo de ella, generar el código de su equipo, cargar el histórico y ensayar la 2ª quincena de diciembre; el 1-ene apaga el ensayo.
   - [x] **Sucursales (publicado el 14-dic-2026 a las 22:15: migración 0021, Worker 38b69df3, apps e8128aa; Zentrika = sucursal 2 en ensayo, histórico cargado, archivo de distribuidores en D1; regreso anotado: Worker 998c156b + app 88bbbc3, pero tras la 0021 regresar solo el Worker rompe Oficina; falta que Alejandro reconecte Google y toque "Leer ahora"):** maqueta `docs/diseno/oficina-sucursales.html`, plan `docs/superpowers/plans/2026-12-15-oficina-sucursales.md`. Alejandro: "si a las 3" (una administradora puede llevar las dos con un código de cada una; renta y mantenimiento de Zentrika por adelantado como fijos de la 2ª quincena con "cubre el mes siguiente"; ensayo por sucursal), alta de distribuidores ligada al archivo de Drive (DJ $9,000; autorizado, BLUE o ROYAL $10,000; un extra va como otro ingreso) y "Sí, a las dos" al plan. Hecho: Worker (migración 0021, padrón, `?s=`/`X-Sucursal`), las dos apps y el histórico 2026 de Zentrika (22 quincenas, cuadra al centavo con el CONTROL; JSON fuera del repo). **Para publicar (con su OK):** migración 0021 remota, crear Zentrika en Ajustes › Oficina (poner `padron_clave` BOSQUES), cargar su histórico con `--sucursal <id>`, poner el link del archivo y que Alejandro reconecte Google en Ajustes › Correo. **Ojo al publicar:** desplegar el Worker justo después de aplicar la 0021 (el Worker de antes no funciona con la PK nueva de quincenas): después de la 0021, `regresar.sh --worker <anterior>` solo no basta; regresar Oficina pediría deshacer la migración.

## Terminado cuando

Del encargo:
- [x] La app se instala en iPhone (pantalla de inicio) y en Mac (Dock), y abre con Face ID / Touch ID.
- [x] Aparecen los envíos de los últimos 30 días, agrupados por envío y sin duplicados.
- [ ] Un PDF nuevo en `~/Claude/Reportes/salida` aparece en la app y avisa en menos de 2 minutos. (Hasta la Fase 3 era `~/Claude/WhatsApp/salida`.)
- [ ] Un aviso entre 10 pm y 6 am no suena y llega agrupado a las 6:00 am.
- [x] Reenviar abre WhatsApp con el archivo y el pie queda copiado, en iPhone y en Mac.
- [x] Un cambio en Ajustes en el iPhone se ve en la Mac.
- [x] La página de Vanessa funciona una sola vez y avisa.
- [x] Funciona sin conexión con lo último guardado.
- [x] README y CLAUDE.md completos; ningún secreto en el repo.

Agregados en el Paso 1:
- [ ] El contador y el badge "N por reenviar" son iguales en iPhone y Mac.
- [ ] Al cerrar Compartir, el destino queda ✓ y se puede desmarcar. Bootcamp muestra "1 de 3".
- [ ] La vista alterna entre mosaico y lista por día.
- [ ] Una tarjeta con más de 24 h sin reenviar se ve en rojo y entra en el aviso de las 6:00.
- [ ] Budget reconoce cualquier letra de corte y los nombres de `~/Claude/Reportes/salida`.
- [x] El X02 aparece como "por reenviar" y las 172 invitaciones solo en Historial.

## Revisión: lo que más puede fallar
Cada punto lleva su prueba en la fase que lo toca.
1. **Duplicados:** la misma tarea corre dos veces, un archivo está copiado en dos carpetas, o el `.meta.json` llega después de los archivos. Debe quedar una sola tarjeta.
2. **Archivos a medio escribir o pesados** (los PDF del budget pesan varios MB): no se suben hasta que el tamaño deja de cambiar durante 10 s.
3. **Sin internet o con el Worker caído:** hay una cola local con reintentos, y al reintentar no se duplica nada.
4. **Nombres con espacios, acentos y paréntesis**, como `08 Corte Budget CHASEP X02 (PDF completo).pdf` (además, macOS guarda los acentos en NFD): se clasifican bien y se comparten con su nombre.
5. **Cancelar el menú Compartir no marca ✓** (AbortError). En iOS los archivos se precargan antes del toque.

## Riesgos
- **Entre la Fase 1 y la Fase 2 no hay avisos push:** hay que abrir la app; el contador dice cuántos faltan. El X02 se avisa al cerrar la Fase 1 y entra en el primer aviso de las 6:00.
- **Badge:** el badge del ícono necesita permiso de notificaciones, así que queda completo con la Fase 2.
- **iPhone:** Safari solo comparte archivos que ya estén descargados al momento del toque. Por eso se precargan al abrir la tarjeta.
- **Mac:** falta probar que WhatsApp aparezca en el menú Compartir. Si no aparece, queda la descarga con el pie copiado.
- **Hasta aplicar la Fase 3:** las tareas siguen en MODO PENDIENTES. Sus carpetas en `Reportes/salida` llegan con el tipo del nombre del archivo y sin pie.
- **Lo que se deje a mano en `~/Claude/WhatsApp/salida` ya no llega** (desde el 6-dic). Para que llegue, va en `~/Claude/Reportes/salida`.
- **Fuera de alcance:** lo que dependía de leer WhatsApp: Tablero Pendientes, comandos G# y Salud · WhatsApp en línea.
