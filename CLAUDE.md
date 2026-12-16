Responde siempre en español, directo y breve.
Proyecto: CHASEP Reportes (PWA). Sigue el prompt inicial y el CLAUDE.md del repo.
Nunca borres, muevas ni renombres archivos en ~/Claude (solo lectura).
Nunca envíes nada por WhatsApp, correo ni a terceros.
Cero secretos en el repo; credenciales solo en el Llavero de macOS.
Diseño: azul CHASEP, blanco y plateado. Nunca dorado.
Pide mi OK antes de empezar cada fase.

---

# CHASEP Reportes

PWA personal de Alejandro Sepúlveda (CHASEP 13588). Todo lo que sus tareas programadas mandaban por WhatsApp llega aquí, a su iPhone y su Mac, y él lo reenvía con un toque.

## Dónde está todo
- **`PLAN.md`:** decisiones aprobadas, fases con casillas, estado y fechas clave. Léelo al empezar y sigue desde la primera casilla abierta. Si algo choca con el encargo, manda PLAN.md.
- **`docs/ENCARGO.md`:** el prompt inicial completo, tal cual (3-dic-2026).
- **`docs/CHASEP-Reportes-Paso-1.md`:** diagnóstico del Paso 1.
- **[`docs/MAPA-REPORTES-CHASEP.md`](docs/MAPA-REPORTES-CHASEP.md):** mapa de todos los reportes (del chat 🖥 Workflow, 7-dic-2026): tarea, scripts, repo y dónde se cambia cada cosa. Léelo antes de tocar el formato, los filtros o los textos de un reporte. Solo está en esta Mac: no va a GitHub (el repo es público y el mapa trae un correo e ids de Drive).
- **`~/chasep-app`:** carpeta del proyecto. Aquí viven el repo, `sync.log` y `estado/`.
- **`~/Claude`:** solo lectura. Ahí no se escribe nada.

## Reglas de trabajo
- **La app no envía nada:** prepara cada envío para que Alejandro lo reenvíe. Nunca links wa.me.
  - Excepción (14-dic-2026): el aviso de 5 días de CHASEP Oficina a la administradora sale desde el Gmail de Alejandro. Es el único correo que manda el sistema.
- **No modificar tareas programadas:** Alejandro aplica los cambios desde su chat "🖥 Workflow".
- **Lo que hace Alejandro, no yo:** crear cuentas, poner datos de pago, `wrangler login` y `gh auth login`.
- **Antes de cada push:** revisar con git que no haya secretos (`git diff --cached`; buscar tokens y llaves).
- **Pruebas de punta a punta:** solo antes de publicar y en el entorno de prueba (`python3 scripts/prueba-e2e.py`). Nunca tarjetas ni avisos de prueba en producción: nada de prueba llega al iPhone de Alejandro.
- **Publicar:** fuera de las ventanas y con `scripts/regresar.sh --anotar` antes (PLAN.md, "Forma de trabajar"). Después: `GET /salud`, watcher corriendo y la siguiente tarjeta real.
- **Sesión "dashboards"** (`~/dashboards-chasep`): avísale directo cuando cambie `tools/autocontenido.py`, `worker/src/dashboards.ts` o el contrato del meta, y atiende sus avisos.
- **Al terminar cada fase:** reportar qué hice, cómo lo probé y qué falta, en máximo 10 líneas, y luego pedir OK.

## Arquitectura
Mac mini (watcher con launchd, Python 3.9) → Worker `POST /ingest` (token del Llavero) → R2 (archivos) + D1 (tarjetas, marcas ✓ y ajustes) → Web Push (Fase 2) → PWA en Cloudflare Pages que lee la API.
- **PWA:** carpeta `app/`, publicada en https://chasep-app.pages.dev/ (Cloudflare Pages, proyecto `chasep-app`). Las passkeys usan el RP ID `chasep-app.pages.dev`.
  - Se publica con `scripts/publicar-app.sh`. GitHub Pages solo sirve la página de mudanza (`mudanza/`).
  - Inicio (publicado el 13-dic-2026; bloque Ventas, barra nueva, Apariencia, cuadros grises y Deshacer publicados el 14-dic-2026: Worker 22de1640, app 5635b42): `#/inicio` es la pantalla de entrada (`app/js/inicio.js`): saludo, tres números de hoy, "Pregúntale a Claude" y una tarjeta por tema (Ventas, The Mentor's Room, I-TEAM Bootcamp, Correo, Equipo, Finanzas; `TEMAS` en `app/js/inicio-logica.js` dice qué tipo va en cuál). Bajo el KPI de cada tema va la primera línea de "Qué cambió" (`explicacion_breve` de `GET /cards`).
  - Ventas en el Inicio: debajo de "Pregúntale a Claude", tres bloques de `GET /inicio/ventas`: Budget (Directo y Global), CHASEP · portal (filas CHASEP, MEJAB y CHASEP Global; Mes y Año con % contra el año anterior; es el CHASEP interno) y HyCite · México (solo del correo "Mexico Purchase Growth": total de México y los tres primeros lugares más CHASEP y MEJAB, resaltados). Cada bloque abre su reporte, los KPIs de los otros temas abren el suyo, las cifras van tabulares y bajo la fecha del saludo dice "Actualizado hh:mm". Lógica pura en `app/js/ventas-logica.js`; un bloque sin datos no se pinta.
  - Barra de abajo: Inicio, Bandeja, Correo, Pendientes y Ajustes. Estado ya no tiene pestaña: vive en Ajustes › "Estado de los reportes". Historial se abre con "Buscar" de la bandeja o desde el pie del inicio. Las filas de eventos del resumen abren Google Calendar en ese día.
  - Apariencia: modo claro u oscuro en Ajustes › Apariencia (Automático, Claro, Oscuro). Se guarda por equipo en `localStorage` (`chasep.tema`; un valor raro cuenta como Automático) y se pone como `data-tema` en `<html>`; `app/js/tema-temprano.js` lo aplica antes del primer pintado y `app/js/tema.js` lo cambia en vivo. Los colores que dependen del tema son variables de `app.css`.
  - TMR y Bootcamp en el Inicio (14-dic-2026; `app/js/secciones-logica.js`): salen de los títulos y KPIs de sus tarjetas. TMR: la próxima sesión (del flyer más reciente, "… · Flyer · <ponente> · <dd-mmm>"), lo que ya salió para ella (✓ si ya se reenvió) y el resumen de la última. Bootcamp: registrados, calificados y meta de compras por compañía del último corte (`kpi`), y el último registro. Un título o KPI que no se entiende se muestra tal cual.
  - Encabezados de reporte (publicados el 14-dic-2026 con TMR, Bootcamp y HyCite · México: Worker 31ea1ea8, app 1b461e3; `app/js/encabezado-logica.js` y `encabezado.js`): al abrir Budget, Icebreakers o HyCite, arriba de sus tarjetas, lo de `GET /reporte/encabezado/:tipo`.
  - Accesos rápidos (publicados el 14-dic-2026 a las 22:35, app d46743a; `accesosInicio` en `app/js/inicio-logica.js`): debajo de los tres números, siempre a la vista: Plaud (`#/plaud`), Mis bonos (`#/bonos`) y una por sucursal de CHASEP Oficina (`#/oficina/<id>`), con una nota (nuevas, quincena por revisar, cargos por quitar, en ensayo, al día); en azul si hay algo pendiente.
  - Pantallas Plaud y Mis bonos (publicadas el 14-dic-2026 a las 23:00: Worker dfb587d7, app be68855; `app/js/minutas.js`, `worker/src/minutas.ts`): `#/plaud` muestra las últimas 10 minutas (`GET /plaud/minutas`: tarjetas `plaud` con sus acciones y las que antes llegaban como aviso `avisos-plaud-minuta-…`; una `-v2` tapa a la de antes y la tarjeta `plaud` tapa al aviso de la misma grabación). `#/bonos` abre el último reporte interactivo dentro de la app (`GET /bonos/ultimo`: HTML, PDF y cortes anteriores), con "Actualizado al <día del corte>"; el marco va sin atributo `sandbox` (el aislamiento lo da la CSP del Worker). Para completar las 10 con acciones: `docs/fase-3/plaud-ultimas-10.md` (una vez, en Workflow). Un acceso con algo nuevo usa la clase `con-aviso` (con `aviso` chocaba con el aviso flotante y se salía de la rejilla).
  - Recordatorios de iCloud (publicado el 14-dic-2026 a las 23:05: migración 0022, Worker 5dad9a7d, app 7c91d8e, watcher 99a46ef; `worker/src/recordatorios-icloud.ts`, `app/js/recordatorios.js`, `watcher/recordatorios_icloud.py`): la Mac mini lee la app Recordatorios con `osascript -l JavaScript` (los datos van solo como argumentos; corre en su propio hilo para no detener el watcher) cada 5 min: lo pendiente con fecha hasta 4 días adelante, de todas las listas, y lo sube a `POST /ingest/recordatorios/lista` (foto completa, tabla `icloud_recordatorios`). Salen en Pendientes (vencidos y de hoy; "Por venir · 3 días"), en el resumen de las 6:00, en `#/recordatorios` y en el acceso ⏰ del Inicio. Palomear (`PATCH /pendientes/rec:<id>`) deja una acción que el watcher aplica en menos de un minuto (`GET /ingest/recordatorios/acciones`); "Deshacer" la cancela o reabre. "Nuevo recordatorio" (`POST /recordatorios`) usa `recordatorios_orden` (lo crea `watcher/recordatorio.py`). Necesita que macOS deje controlar Recordatorios (Ajustes del Sistema › Privacidad y seguridad › Automatización). Log: `grep RECORDATORIOS ~/chasep-app/sync.log`.
  - Cargando: `esqueleto()` (`app/js/lista.js`) pinta cuadros grises en vez de "Cargando…".
  - Pendientes › Deshacer: palomear guarda al momento y su "Deshacer" lo reabre (`hecho: false`); "Quitar" espera 5 s antes del `DELETE` (`colaQuitar` en `app/js/pendientes-logica.js`) y si se cambia de ruta o la página se oculta, el `DELETE` sale una sola vez, con `keepalive`.
- **Worker:** carpeta `worker/`, con TypeScript y wrangler.
  - Worker `chasep-reportes`, D1 `chasep-reportes` y R2 `chasep-reportes-archivos`, en el plan gratis.
- **Watcher:** carpeta `watcher/`, servicio launchd `com.chasep.reportes.watcher`.
  - Log en `~/chasep-app/sync.log`.
  - Estado en `~/chasep-app/estado/`.
  - Desde la Fase 3 solo vigila `~/Claude/Reportes/salida/`: cada tarjeta en su carpeta `<id>/`, primero el `<id>.meta.json` y luego sus archivos. Si falta uno, a los 10 min sale con lo que hay y el log dice `FALTA`. Lo que se pega en cada tarea está en `docs/fase-3/` (empieza por `LEEME.md`).
  - Espera 30 s tras el último cambio de una tarjeta antes de mandarla (`ESPERA_ENVIO_S`).
  - Al agrupar, van primero los sueltos con fecha en el nombre, luego los reservados por un meta y al final los sueltos sin fecha.
  - Una tarjeta ya reenviada que recibe un SHA nuevo vuelve a "por reenviar" con "Cambió después de reenviar" (PLAN.md, decisión 10).
  - Corte pedido desde la app (`watcher/corte.py`, publicado el 14-dic-2026 a las 19:16: Worker 7a65d776, app 628fea5): con una orden `corte: true`, deja `estado/corte-pedido.json` y le pide al Claude Code de la Mac (`claude -p`, solo RemoteTrigger, con la sesión de Alejandro en el Llavero) que corra la tarea de `estado/portal-corte.json` si no está corriendo ya; un pedido cada 10 min a lo más. Una vez al día revisa esa sesión y, si vence en 3 días o menos, deja el aviso `avisos-claude-sesion-<fecha>` con el comando para renovarla.
  - Chrome al frente en el portal (`watcher/portal.py`, 8-dic-2026): antes de mandar una tarjeta `portal` y cuando la app lo pide, trae al frente la pestaña de `distributors.hycite.com` (sin recargarla) o abre una en el perfil `Default`. La dirección y el perfil van fijos ahí. Pide a macOS, una vez, permiso para controlar Google Chrome; sin él abre una pestaña nueva cada vez.

- **CHASEP Oficina** (publicada el 14-dic-2026 a las 20:30: migración 0018, Worker 9e9ce7ef, apps e0c6255; en ensayo hasta el 1-ene-2027; contrato en `docs/oficina/contrato.md`): PWA aparte para la administradora (carpeta `oficina/`, https://chasep-oficina.pages.dev/, Pages `chasep-oficina` en Pages clásica: se creó con `--force`, `scripts/publicar-oficina.sh`), en este mismo Worker (`worker/src/oficina/`, migración 0018).
  - Ella entra con código de alta + PIN de 6 dígitos (5 fallos bloquean el equipo; solo Alejandro lo desbloquea) y captura la quincena: nómina armada sola con bonos, faltas y descuentos, gastos fijos, variables (nota si se alejan del promedio), caja chica, IMSS, impuestos y honorarios; y las rentas, multas y recargos ($2,500) de los distribuidores. Sesiones y CORS aparte: su token no abre nada de CHASEP Reportes.
  - Alejandro revisa en `#/oficina` (tarjeta arriba en el Inicio cuando hay algo; fila en Finanzas): Aprobar, Pedir ajuste y Quitar/Dejar cargos. Ajustes › Oficina: nombre, administradora y su correo, días, correo, iCloud, ensayo, código de equipo nuevo y equipos.
  - Cron: aviso 5 días antes del pago (push y correo a ella), recordatorios el día límite, "No llegó" a Alejandro con recordatorio en sus Recordatorios de iCloud (lo crea el watcher, `watcher/recordatorio.py`), recargos los días 1 a 3. Modo ensayo: no sale nada y al apagarlo se borra lo capturado.
  - Histórico de los Sheets: `node tools/oficina/cargar-sheets.mjs` (JSON en `~/chasep-app/estado/oficina-historico.json`, fuera del repo; Zentrika: `oficina-historico-zentrika.json` con `--sucursal <id>`).
  - Sucursales (publicado el 14-dic-2026 a las 22:15: migración 0021, Worker 38b69df3, apps e8128aa; Zentrika es la sucursal 2, en ensayo, con su histórico 2026 cargado): Boulevares (id 1) y Zentrika, cada una con su ensayo, días, rentas y avisos. Ella cambia de sucursal arriba (`X-Sucursal`) y suma otra con un código en el mismo equipo; Alejandro ve una tarjeta por sucursal y `#/oficina/<id>` (rutas admin con `?s=`). Alta de distribuidores por número desde el archivo de Drive (padrón; id en D1, permiso `spreadsheets.readonly` del Google ya conectado): DJ $9,000, los demás niveles $10,000; un cobro extra va como ingreso `adicional`. Quincenas del histórico (publicado el 14-dic-2026 a las 22:40: Worker f2b21478, app ff77de3): se ven con sus totales y gastos cargados, sin nómina armada con el catálogo de hoy; Sueldos y Caja chica dicen "Del histórico".

- **Mis bonos y fondo NL** (publicado el 14-dic-2026 a las 20:40: migración 0019, Worker 351860a8, app a40d69f; `worker/src/privado.ts`): tipo `bonos`, privado. Sin destinos aunque el meta traiga alguno, sin Reenviar ni "Guardar en Fotos", y Pregúntale no lo lee. Texto para Workflow en `docs/fase-3/bonos.md`: se pega el día en que sale la rama `bonos-privado` de hycite-reportes (sesión "dashboards").

- **Acciones Plaud** (publicado el 14-dic-2026 a las 22:00: migración 0020, Worker 998c156b, app 88bbbc3, watcher reiniciado; `app/js/plaud.js` y `plaud-logica.js`): tipo `plaud`, de solo lectura. El campo `acciones` del meta (hasta 30, validado en `validar-ingest.ts`; el watcher lo pasa tal cual) trae `{ texto, pidio?, para?, estado: listo|falta, entregables?, borrador?, falta?, origen?: pedido|prevista, por_que? }`. Columna `cards.acciones`; sin el campo, una actualización conserva las de antes. El detalle trae arriba "Listo para lanzar" (las previstas, con **Lanzar** = hoja de compartir) y "Lo que te pidieron" (Abrir, Copiar texto, Compartir…, A Pendientes). Texto para Workflow: `docs/fase-3/plaud.md` (la tarea "Acciones Plaud" sigue pausada hasta que Alejandro lo pegue).

## Rutas del Worker
- `GET /salud`: sin sesión; responde `{ ok: true }`.
- `GET /salud-sesion`: exige sesión.
- `POST /ingest`
- `GET` y `PUT /ingest/archivos/:sha`: el watcher sube cada archivo a R2 (el `GET`, y `HEAD`, dicen si ya está). Con el token de ingesta.
- `GET /cards` y `GET /cards/:id`. `tipo` acepta varios separados por coma (`tipo=budget,compras`, hasta 20).
- `GET /bandeja/resumen` (sesión): por tipo, cuántas tarjetas hay en la bandeja (`n`), sin ver (`nuevos`), por reenviar y la última. Con él, la bandeja (Todo y mosaico) pinta un botón por reporte: los tipos se juntan por su `grupo` de la config (migración 0010; sin grupo, "Otros"; Ajustes no lo edita). Cada botón abre `#/reporte/<grupo>` (`app/js/reporte.js`).
- `PATCH /cards/:id/explicacion` (publicado el 13-dic-2026): `{ opinion: "no" | null }`, el "No es correcto" de la explicación de Claude (Reportes con explicación, `docs/reportes/explicacion.md`; `worker/src/explicacion.ts`, migración 0013). `GET /cards/:id` trae `explicacion`.
- `PATCH /cards/:id`: pie y ✓ por destino. Con `destino.a_mano: true` la marca queda como puesta a mano (`marcado_por` = `mano`): es el botón "Marcar como enviado" del detalle, que pone el ✓ sin compartir nada; el Historial dice "Marcado a mano" y "Quitar marca" la deshace. Con `version_archivos` responde 409 si la tarjeta ya no está en esa versión (recibió archivos nuevos).
- `GET` y `PUT /config`
- `/auth/*`: passkeys (alta con código, entrada, salir) y `POST /auth/alta-codigo`, que pide el código de un equipo nuevo.
- `GET /auth/sesiones` y `DELETE /auth/sesiones/:id`: las sesiones abiertas (equipo, último uso) y cerrar una. Equipo recordado (7-dic-2026): una sesión no vence sola (`expira` = `9999-12-31…`) y la app entra directo, sin Face ID / Touch ID, mientras la tenga guardada; se cierra desde Ajustes › Dispositivos.
- `GET /f/:token`: archivos.
- `POST /portal/abrir` (sesión) y `GET /ingest/portal` (token de ingesta): la orden de "abrir el portal". La app la deja al tocar "Entrar al portal" y el watcher la lee cada 5 s para poner Chrome al frente en el portal de la Mac mini. Es solo una hora: no lleva dirección ni comando. Con `{ corte: true }` (lo normal desde el 14-dic-2026; Ajustes trae "Solo abrir el portal") pide además el corte: `GET /ingest/portal` responde `corte: true` y el watcher arranca la tarea CHASEP interno (`watcher/corte.py`, `docs/fase-3/portal-corte.md`).
- `GET /estado`: una fila por tipo con su última tarjeta, la corrida esperada, la próxima y el semáforo (Fase 4).
- `PUT /horarios`: el horario esperado de cada tipo (`{ tipos: [{ tipo, vigilar, cada, dias, horas, tolerancia?, excepto? }] }`); un tipo que no venga queda sin horario. `tolerancia`: minutos que se espera antes de dar la falta (30 si no viene; CHASEP interno y HyCite, 120). `excepto`: en un horario por semana, días del mes en que no corre (CHASEP interno: `[1]`). Un horario que cambia (o al que se le enciende "Vigilar") cuenta desde ese momento: su corrida anterior queda en gris y no avisa. Entre dos horas del mismo tipo debe caber su tolerancia más una hora.
- Correo (Gmail API, desde el 12-dic-2026; ver `PLAN.md`, sección "Correo", y `docs/correo/google-cloud.md`). Todas con sesión menos la vuelta de Google:
  - `GET /correo/estado`: `{ configurado, conectado, correo, conectado_en }`.
  - `POST /correo/conectar`: el link a la pantalla de permiso de Google (`gmail.modify`, PKCE, state de un solo uso que vence en 10 min).
  - `GET /correo/oauth/callback`: la vuelta de Google; guarda el permiso cifrado (AES-GCM con el secreto `CORREO_CLAVE`) en `correo_cuenta` y muestra una página simple.
  - `POST /correo/desconectar`: lo revoca en Google y lo borra.
  - `GET` y `PUT /correo/trabajo`: dominios y remitentes de la sección Trabajo (`config.correo_trabajo`). La lista real no va al repo.
  - `GET /correo/mensajes?seccion=trabajo|pendientes|publicidad|avisos&dias=7|30&no_leidos=1&pagina=…`: hasta 20 por página, uno por conversación. 409 si Gmail no está conectado (o Google ya no acepta el permiso).
  - `GET /correo/mensajes/:id`: un correo (para, cc, adjuntos, `imagenes_remotas`) y `ver`, el link firmado (15 min) a su cuerpo. Leerlo no lo marca leído.
  - `GET /correo/ver/:id?f=…&imagenes=1`: sin sesión, con la firma. El cuerpo en una página con su propia CSP (sin scripts; imágenes de internet solo con `imagenes=1`); la app lo pone en un iframe (`frame-src` en `app/index.html`).
  - `PATCH /correo/hilos/:hilo`: `{ leido?, estrella?, recibidos?, mensaje? }`. Leído y Recibidos (archivar / deshacer) van sobre la conversación; `estrella: true` pide `mensaje`. 404 si ya no existe.
  - `POST /correo/lote`: `{ hilos: [hasta 20], accion: archivar|recibidos|papelera|sacar_papelera }` → `{ hechos, fallidos }`. Papelera de Gmail (se vacía sola a los 30 días); `recibidos` y `sacar_papelera` son los Deshacer. El detalle trae `baja` (List-Unsubscribe) para "Darme de baja".
  - `POST /correo/responder`: `{ id, texto, todos?, para, cc }`. Responde en la conversación, solo texto. Los destinatarios los arma el Worker con el original (el detalle los trae en `respuesta`); si no son los que la app mostró, 409 y no envía. En la app (14-dic-2026), "Enviar" no pregunta: Para y Cc van a la vista, la app regresa a la bandeja sin esa conversación y la respuesta sale a los 5 s, con "Deshacer" (si la app se va al fondo, sale en ese momento con `keepalive`).
  - Importantes (publicado el 12-dic-2026; `docs/correo/importantes.md`): el cron manda remitente, asunto y el inicio de cada correo nuevo a Claude Haiku 5.5 (`worker/src/importantes.ts`), que dice si es importante y por qué. Un aviso por importante (en silencio, al resumen). `GET /correo/importantes?dias=7|30` y `PATCH /correo/importantes/:id { opinion: "si"|"no"|null }`; el detalle trae `importancia`. Tabla `correo_importancia` (migración 0012). Secreto `ANTHROPIC_API_KEY`; en local, `CLAUDE_SIMULADO:1` (o `preview_start worker-importantes`, que también simula Gmail y deja disparar el cron con `/__scheduled`).
  - iCloud por IMAP (publicado el 13-dic-2026, Worker 8c9a78b5, app 4a4a80c; `worker/src/icloud.ts` e `imap.ts`): solo lectura con la contraseña de app de Apple (secretos `ICLOUD_USUARIO` e `ICLOUD_CLAVE_APP`; la dirección no va al repo). `GET /correo/icloud/estado`, `GET /correo/icloud/mensajes?dias=7|30&no_leidos=1&pagina=<uid>`, `GET /correo/icloud/mensajes/:id` (ids `ic-<UIDVALIDITY>-<UID>` en el Recibidos e `ic-x<carpeta en hex>-<UIDVALIDITY>-<UID>` en otra carpeta; `esIdIcloud` va igual en `worker/src/icloud.ts` y en `app/js/correo-logica.js`: hasta el 16-dic-2026 la app no conocía el segundo y pedía esos correos a Gmail; arreglado en Worker e684ae04, app c0d4a46) y `PATCH /correo/icloud/mensajes/:id { leido }`. El cron pasa los de las últimas 24 h por Importantes; `GET /correo/importantes?cuenta=gmail|icloud`. En la app, Correo tiene pestañas Gmail e iCloud y deslizar una fila a la derecha la marca leída. En local, `ICLOUD_SIMULADO:1` (o `CORREO_SIMULADO:1`) simula el servidor IMAP.
  - Secretos: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` y `CORREO_CLAVE`. En local, `wrangler dev --var CORREO_SIMULADO:1` (o `preview_start worker-correo`) simula a Google con correos inventados (`worker/src/gmail-simulado.ts`).
- Pendientes del día (publicado el 13-dic-2026, Worker 56075648, app c4afa19; `worker/src/pendientes.ts`, migración 0016; `docs/pendientes/whatsapp.md`):
  - `GET /pendientes` (sesión): abiertos a mano y de WhatsApp (hasta 300) y los de correo, calculados al pedir (veredicto `pide` de Importantes + estrellas de Gmail, 14 días, menos lo ya contestado o archivado). Sin Gmail, o si Gmail o iCloud tardan más de 6 s, responde con lo de D1 y `correo: "sin_conexion"`. Lo que ve contestado o archivado queda en `correo_importancia.resuelto`: Pregúntale y el resumen de las 6:00 leen solo D1 (sin llamar a Gmail ni a iCloud) y no lo listan.
  - `POST /pendientes`: uno a mano (texto ≤ 200, `fecha_limite?` AAAA-MM-DD).
  - `PATCH /pendientes/:id` (id numérico): hecho / reabrir, texto y fecha. `DELETE /pendientes/:id`: borra uno; con `correo:<id>` es "Ya no" (el correo sale de la lista, sin deshacer).
  - `POST /ingest` con `tipo: "pendientes"` (token de ingesta): no crea tarjeta; cada línea del pie que empieza con "- " o "• " es un pendiente de WhatsApp. Mismo `id` otra vez no reabre lo palomeado ni lo borrado; un texto que ya entró de WhatsApp en los últimos 14 días (con cualquier `id`) no se repite. Un pie sin líneas válidas responde 200 con 0.
- `GET /inicio/ventas` (sesión; `worker/src/inicio-ventas.ts`): el bloque Ventas del Inicio. `budget` (último corte de `hist_budget`: CHASEP DIRECTO y GLOBAL, con `avance`), `portal` (último mes de `hist_mes`: mes y año, CHASEP, MEJAB (por `hist_sub.red`) y global, actual `m+p` contra anterior `pm+pp`) y `hycite` (`historico/crecimiento.json` de R2: CHASEP = 13588, MEJAB = 29365 y global = suma; sin el 29365, MEJAB va en cero; mes `cur` y año hasta `cur`). Cada bloque sale `null` si no tiene datos o falla, sin tumbar a los otros; `pct` es `null` si el anterior es 0.
- `GET /reporte/encabezado/:tipo` (sesión; `worker/src/encabezados.ts`, 14-dic-2026): `budget`, `icebreakers` o `hycite` (otro, 404); `{ tipo, datos }` con `datos: null` si no hay datos o falla.
  - `budget`: último corte de `hist_budget`; CHASEP DIRECTO como total y, por subterritorio (sin las filas TOTAL), compromiso (`meta`) contra `archivado`; sin archivado, `pct` null y la app dice cuánto lleva en compras.
  - `icebreakers`: el `data.json` público del dashboard (caché de 10 min). Por subterritorio, mes y año (enero al mes del corte) contra el mismo periodo del año anterior, con la regla del dashboard: el mes abierto se compara con `prev_same`.
  - `hycite`: `historico/crecimiento.json`; total de México (todos) y el ranking por el año ("Otros", id `OTROS`, sin director asignado, cuenta en el total y va sin lugar, igual que en el dashboard de crecimiento; el corporativo 10358 es un director más). `GET /inicio/ventas` usa lo mismo para `hycite.total` y `hycite.destacados`.
- Mis avisos (publicado el 14-dic-2026 a las 23:55: migración 0023, Worker 7ecd6b6b, app be34d9b; `worker/src/mis-avisos.ts` y `mis-avisos-datos.ts`, `app/js/mis-avisos.js`): reglas de Alejandro ("avísame si ALFA va abajo de 70 % del budget"), hasta 30. Conceptos en %: `budget` (compras ÷ meta del último corte, por subterritorio), `ritmo` (ese % ÷ el % del mes ya pasado al día del corte, `esperadoAl` de Líderes; 100 = al ritmo; 15-dic-2026, Alejandro pidió "las dos"), `compras` (crecimiento contra el mismo mes del año anterior en `hist_hycite`; por red, subterritorio o compañía) y `financiamiento` (`fin_territorio` por red; Σ financiadas ÷ Σ totales de `fin_dist` por subterritorio). `GET`/`POST /mis-avisos`, `GET /mis-avisos/equipos?concepto=`, `PATCH`/`DELETE /mis-avisos/:id` (cambiar la regla deja avisar otra vez). El cron (cada 10 min, nada en el silencio) manda un push por corte o mes en que se cumple (`ultimo_dato`); un equipo que ya no está deja `nota`. Pregúntale arma el aviso (campo `aviso`) y la app lo crea con "Crear este aviso". En la app: `#/mis-avisos`, Ajustes › Mis avisos y el acceso 🔔 del Inicio.
- `GET /lideres` (sesión; `worker/src/lideres.ts`; publicado el 14-dic-2026 a las 19:23 con el Enviar sin confirmar del correo y el Inicio parejo: Worker fe76a58c, app 31c5ea6): Inicio › Equipo › Líderes (`app/js/lideres.js`). Una fila por subterritorio del último corte de `hist_budget` (sin las filas TOTAL), del más avanzado al más atrasado: `pct` = compras / meta, `estado` `ritmo` (pct ≥ % del mes ya pasado al día del corte), `cerca` (≥ 80 % de eso) o `atrasado`; `portal` del año y del mes (`hist_hycite` por `hist_dist.sub`; `NOMBRE_PORTAL` junta los nombres del budget con los del portal). Cada ficha trae el mensaje listo y "Preparar mensaje" (hoja de compartir, con las imágenes del último budget si se piden). `GET` y `PUT /lideres/nombres`: los líderes de cada subterritorio, en `config.lideres_nombres` (nunca en el repo).
- Parámetros financieros (publicado el 14-dic-2026: Worker 4bc3fb2d, app 7a73be5; revisión de cifras publicada a las 10:01: Worker 7837a734, app 6c342b7; `worker/src/financiero.ts`, `financiero-lectura.ts` y `xlsx.ts`, migración 0017; contrato y fórmulas en `docs/financiero/contrato.md`):
  - `GET /financiero` (sesión): todo lo leído (territorio por mes, filas por distribuidor, riesgo, la estructura de `hist_dist` y los correos vistos); la app arma filtros y comparaciones.
  - Fuentes: los correos "Informe de Financiamiento <Mes> <Año> - … 13588/29365" (Excel en formatos A, B, C o pivote) y "… fortalecimiento de su red | MX … 13588" (riesgo por distribuidor). El cron (minuto 30 de cada hora) lee de Gmail, de uno en uno, los de los últimos 45 días que falten (`fin_correos`).
  - `POST /ingest/financiero/procesar` `{ max?, todo? }` y `POST /ingest/financiero/cargar` (token de ingesta): leer ya, o subir lo leído en la Mac. El histórico se carga con `node tools/financiero/cargar-historico.mjs <indice.json>` (el índice y las cifras de las imágenes viven fuera del repo). Lo leído a mano (`fuente` imagen o grafica) no lo pisa una lectura posterior del Excel.
- CHASEP Oficina: `/oficina/*` con el token de oficina (alta, entrar, inicio, quincenas, nómina, gastos, caja, catálogo, distribuidores, pagos, multas, push), `/oficina/admin/*` con la sesión de Alejandro (resumen, aprobar, ajuste, ajustes, código, equipos, cargos por quitar), `POST /ingest/oficina/cargar` y `GET`/`POST /ingest/recordatorios…` con el token de ingesta. Detalle en `docs/oficina/contrato.md`.
- Cron `*/10 * * * *`: cada disparo revisa los reportes que no llegaron ("⚠️ No llegó <reporte>", una vez por corrida) y recuerda la tarjeta del portal si sigue pendiente (a los 60 min y a las 3 h); el del minuto 0 corre además el resumen de las 6:00 (sale en la primera hora después del silencio).
- Fase 2: `POST /subscribe`, `GET` y `POST /q/:token` (página de Vanessa).

## Contrato `<envío>.meta.json`
```json
{ "id": "budget-X-2026-12-09", "tipo": "budget", "titulo": "Corte budget miércoles", "fecha": "2026-12-09T17:05:00-06:00", "destinos": ["LÍDERES BUDGET - POR 88% CRECIMIENTO"], "archivos": ["V3_Global_Subterritorios_X09.png", "Corte_Budget_CHASEP_X09_2026-12-09.pdf"], "pie": "…", "texto_extra": "…", "link": "https://…", "kpi": "Budget X: 92% · +4 pts vs D", "confirmacion": false }
```
- Si existe, manda sobre las reglas por tipo.
- `link_boton` (10-dic-2026): texto del botón del `link` en vez de "Abrir dashboard" ("Ver grabación"), hasta 40 caracteres; con él, el pie sugerido no lleva la línea del dashboard (`textoBotonLink` en `app/js/logica.js`, columna `cards.link_boton`).
- Tipo `zoom` ("Grabaciones Zoom", migración 0009): grabaciones de Zoom con su minuta, sin destinos fijos. Con `destinos: []` (y en `otros`, `invitaciones` y `tmr_ponentes`) el Worker guarda el destino "Elegir al reenviar": el botón dice solo "Reenviar", abre la hoja de compartir y al terminar marca la tarjeta como reenviada.
- `link` y HTML: si falta `link`, el Worker usa el del tipo (`worker/src/dashboards.ts`) y el detalle agrega "🔎 Dashboard interactivo: <link>" al final del pie sugerido (TMR solo lleva el botón; un pie editado no se toca). El `.html` del dashboard va en `archivos` de la misma tarjeta, después del PDF: lo arma `tools/autocontenido.py` (un solo archivo que abre sin internet) y se reenvía con el PDF; en el detalle se puede apagar con "Incluir al reenviar". TMR no lleva HTML.
- Mismo `id` = misma tarjeta: se actualiza.
- Avisos (tipos de solo lectura, `estado` `aviso`): el texto va en `pie`. Si no traen `kpi`, la bandeja y el push muestran las primeras líneas del pie, sin marcas de WhatsApp ni la línea del link (`resumenAviso` en `worker/src/pie.ts`; campo `resumen` de `GET /cards`). Si no traen `link`, el primer link http(s) escrito en el pie sale en el detalle como botón "Abrir link" (`linkDeAviso` en `app/js/logica.js`).
- Tipo `portal` ("Entrar al portal", 8-dic-2026): una pendiente para Alejandro, no un envío. La tarea la deja cuando el portal Hycite pide sesión, con `id` `portal-<AAAA-MM-DD>`, `archivos: []` y sin `destinos`, `pie` ni `link`. El botón "Entrar al portal" corre el atajo de iOS de ese nombre (`ATAJOS` en `worker/src/dashboards.ts`); la app solo abre `jump://…` y `shortcuts://run-shortcut?…`. Queda pendiente (cuenta como "por reenviar") hasta que llega una tarjeta `chasep_interno`, que la marca sola (`worker/src/portal.ts`), o hasta "Marcar como hecha". Con el reintento diario hay una por día: la de un día nuevo cierra la anterior que siga pendiente, así que solo una queda pendiente. Sin tarjeta, el mismo botón está fijo en Ajustes › Portal Hycite (`ATAJO_PORTAL` en `app/js/logica.js`, igual al de `ATAJOS`). Texto para Workflow: `docs/fase-3/portal.md`.
- Los ejemplos por tipo están en `README.md`.

## Llavero (macOS)
- **Token de ingesta:** servicio `chasep-reportes`, cuenta `ingest`. Se lee con `security find-generic-password -s chasep-reportes -a ingest -w`.
- Ningún secreto va en archivos del repo ni en texto plano.

## Comandos
```bash
cd ~/chasep-app/worker && npx wrangler deploy
cd ~/chasep-app/worker && npx wrangler d1 migrations apply chasep-reportes --remote
cd ~/chasep-app/worker && npx wrangler tail
cd ~/chasep-app/worker && npx vitest run
cd ~/chasep-app && node --test tests/app/
cd ~/chasep-app && python3 -W error -X dev -m unittest discover -s watcher/tests
cd ~/chasep-app && python3 -W error -X dev -m unittest discover -s tools/tests
python3 tools/autocontenido.py <link del dashboard> <salida.html>   # el dashboard en un solo archivo que abre sin internet
python3 scripts/prueba-e2e.py    # ANTES de publicar: meta.json → watcher → tarjeta → aviso, en un entorno de prueba que se borra solo
scripts/publicar-app.sh          # publica app/ (HEAD, ya en origin/main) en Cloudflare Pages
scripts/publicar-app.sh --seco   # arma y verifica, sin desplegar
scripts/publicar-app.sh --commit <sha>   # publica un commit anterior (ya en origin/main)
scripts/regresar.sh --anotar     # ANTES de publicar: deja en estado/regreso.txt el comando de regreso
scripts/regresar.sh --worker <version-id> --cron "<expresión>" --app <commit>   # regresa Worker, su cron y la app en un minuto (D1 no)
scripts/revisar-secretos.sh      # diff en etapa; con --rango <rev> revisa el historial
tail -f ~/chasep-app/sync.log
```

## Watcher en launchd
- **Instalar:** copia el plist y arráncalo.
  ```bash
  cp ~/chasep-app/watcher/com.chasep.reportes.watcher.plist ~/Library/LaunchAgents/
  launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.chasep.reportes.watcher.plist
  ```
- **Reiniciar:** `launchctl kickstart -k gui/$(id -u)/com.chasep.reportes.watcher` (también para que lea un token nuevo del Llavero).
- **Estado:** `launchctl print gui/$(id -u)/com.chasep.reportes.watcher`.
- **Quitar:** `launchctl bootout gui/$(id -u)/com.chasep.reportes.watcher`.
- Los errores de arranque van a `~/chasep-app/estado/launchd.log`; lo demás, a `sync.log`.
- El watcher no manda nada hasta que exista la marca `importacion_hecha`.

## Importación (una sola vez)
- **Hecha el 5-dic-2026:** 215 tarjetas (10 por reenviar y 205 reenviadas; de ellas, 172 son invitaciones solo en Historial). No se repite.
- **Para ver qué haría:** `python3 watcher/importar.py --seco [--excluir <id>]` escribe `estado/importacion-seco.txt` y no envía nada.
- **La real:** `python3 watcher/importar.py --real [--excluir <id>]`. Es idempotente: mismos ids y SHA, sin duplicados.

## Alta de equipos
- `scripts/alta-equipo.sh` pide al Worker un código de un solo uso (vence en 15 min) y lo guarda en el Llavero (servicio `chasep-reportes`, cuenta `alta`). **Lo corre Alejandro en su pestaña Terminal:** imprime el código, que es una credencial; una sesión no lo corre ni lo repite.
- En el equipo nuevo, la app pide ese código y un nombre para el equipo; confirma con Face ID o Touch ID.
- `scripts/sesion-local.sh` crea una sesión solo para el D1 local (nunca producción), para revisar la app sin Face ID.

## Depurar
- **No llega una tarjeta:** revisa en este orden.
  1. `sync.log`: ¿la vio?, ¿la clasificó?, ¿hubo error de red?
  2. `cd ~/chasep-app/worker && npx wrangler tail`: ¿llegó a `/ingest`?
  3. D1: `cd ~/chasep-app/worker && npx wrangler d1 execute chasep-reportes --remote --command "select id, tipo, estado from cards order by creado desc limit 10"`.
- **Tarjeta duplicada:** revisa el SHA-256 en `estado/` y el `id` del `.meta.json`.
- **Una tarjeta vuelve a "por reenviar":** recibió un archivo con otro SHA-256. Mira `cambio_tras_reenvio` y `version_archivos` en `cards`, y el `sync.log` del watcher: `CLASIFICADO <nombre> tipo=… card=<id>` y luego `ENVIADA <id>`. SUBIDO solo sale si R2 no tenía ese SHA, así que no sirve de traza.
- **El watcher no manda nada:** ¿corre (`launchctl print`)? ¿existe la marca `importacion_hecha`? ¿hay 401 por un token rotado? Reinicia con `kickstart`.
- **Sale "⚠️ No llegó" y sí llegó (o al revés):** mira `llegadas` (una fila por cada `/ingest`) y `faltas` en D1, y el horario del tipo en Ajustes › Horarios. Una llegada cuenta para una corrida desde 60 min antes de su hora; pasada la tolerancia del tipo (30 min, o la de su horario) sin llegada se anota la falta. Icebreakers va sin vigilar: solo deja tarjeta cuando hay corte nuevo. `select * from faltas order by esperada desc limit 10`.
- **Un equipo vuelve a pedir Face ID / Touch ID:** se le cerró la sesión (Ajustes › Dispositivos › "Sesiones abiertas", o "Cerrar sesión") o el Worker ya no la reconoce (401). Mira `select substr(token_hash,1,16), equipo, creado, ultimo_uso from sesiones`. La sesión local vive en `localStorage` (`chasep.sesion`).
- **Las imágenes llegan a WhatsApp como archivo:** una tarjeta con imágenes y PDF se reenvía en dos hojas ("Reenviar imágenes" y "Reenviar PDF"); si aun así llegan como archivo, enciende Ajustes › Reenviar › "Mandar las imágenes como JPEG" (se guarda por equipo). Respaldo: "Guardar imágenes en Fotos" en el detalle. Lo ya compartido de cada destino vive en `localStorage` (`chasep.partes-enviadas`).
- **La tarjeta del portal no se cerró sola (o se cerró antes de tiempo):** solo la cierra un `/ingest` de tipo `chasep_interno` que no sea importación. `select c.id, c.estado, c.recordatorios, d.marcado_en, d.marcado_por from cards c join card_destinos d on d.card_id = c.id where c.tipo = 'portal' order by c.creado desc limit 5` (`marcado_por`: `corte`, `app` o `portal`, que es la que cerró la tarjeta de un día después). Si el botón no abre nada, falta en el iPhone el atajo `Entrar al portal` (`docs/fase-3/portal.md`).
- **Al entrar por Jump, Chrome no está al frente en el portal:** `grep PORTAL ~/chasep-app/sync.log`. `PORTAL orden de la app: pestaña al frente` o `pestaña nueva (…)` dice qué hizo; `sin permiso para controlar Chrome` es el permiso de macOS (Ajustes del Sistema › Privacidad y seguridad › Automatización); si no hay línea, la orden no llegó (¿sesión de la app?, ¿watcher corriendo?). Una orden de más de 2 min no se corre.
- **"Entrar al portal" no sacó el corte:** `grep CORTE ~/chasep-app/sync.log`. `ARRANCADA` la arrancó, `YA CORRE` ya corría, `falta portal-corte.json` no hay id de la tarea, `no encontré Claude Code` o un `ERROR` de Claude (¿sesión vencida? `"<claude de la app>" auth status`). Si la tarea arrancó pero se detuvo por "el corte de esta semana ya salió", falta en Workflow el bloque de `docs/fase-3/portal-corte.md`.
- **Un pendiente de WhatsApp no aparece:** `grep CLASIFICADO ~/chasep-app/sync.log` (tipo `pendientes`) y `select * from pendientes where origen='whatsapp' order by creado desc limit 10` en D1. Si la línea no empieza con "- " o "• ", no cuenta.
- **El bloque Ventas no sale o sale viejo:** prueba `GET /inicio/ventas` con sesión; cada bloque (`budget`, `portal`, `hycite`) sale `null` si no tiene datos. `hist_budget` solo se actualiza tras reiniciar el watcher y que Workflow aplique el paso 5g; `historico/crecimiento.json` (R2) trae HyCite y debe incluir el año actual. Un año anterior en 0 se pinta "—".
- **Un encabezado de reporte no sale:** prueba `GET /reporte/encabezado/<tipo>` con sesión; `datos: null` es que la fuente no tiene datos (budget: `hist_budget`; icebreakers: el `data.json` del dashboard; hycite: `crecimiento.json`). Icebreakers se ve hasta 10 min tarde por la caché.
- **Parámetros financieros no muestra un mes:** `select id, tipo, red, periodo, estado, detalle from fin_correos order by llego desc limit 10` en D1. `sin_excel`: el correo no traía Excel; `error`: el Excel cambió de formato (ver `detalle`); sin fila: el correo no ha llegado o su asunto no dice "Informe de Financiamiento" / "fortalecimiento de su red". `{ leidos: [], faltan: 0 }` es que no hay correos por leer de los últimos 45 días (Gmail responde 200 con el cuerpo vacío; hasta el 15-dic-2026 eso tronaba el cron, arreglado en el Worker e625d123). Para leer ya: `POST /ingest/financiero/procesar` con el token. Un mes con `dist_dudoso` trae distribuidores de otro territorio (el Excel de junio 2026): se muestran las cifras de la imagen y no hay detalle por distribuidor.
- **No llega el push (Fase 2):** usa "Enviar aviso de prueba" en Ajustes › Dispositivos y revisa el horario de silencio (22:00–6:00).
