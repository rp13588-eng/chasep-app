# CHASEP Oficina · contrato

App aparte (PWA `oficina/`, Pages `chasep-oficina`) para la administradora de la oficina Boulevares, en el mismo Worker. Ella captura la quincena y las rentas; Alejandro revisa y aprueba desde CHASEP Reportes (`#/oficina`). Plan: `docs/superpowers/plans/2026-12-14-oficina.md`. Maqueta: `docs/diseno/oficina.html`.

Reglas de siempre: dinero en **centavos enteros**, fechas `AAAA-MM-DD` en hora de la CDMX, momentos en ISO UTC. **Ningún dato real va en el repo** (nombres, sueldos, correo de ella, números de distribuidor): todo se captura en la app o vive en `~/chasep-app/estado/`.

## Acceso
- Equipo nuevo: Alejandro pide un código en Ajustes › Oficina (`POST /oficina/admin/codigo`, vence en 15 min, un solo uso). En la app de ella: código + nombre del equipo + PIN de 6 dígitos → `POST /oficina/alta` devuelve `equipo`, `secreto` (se guardan en `localStorage`) y un token.
- Entrar: `POST /oficina/entrar { equipo, secreto, pin }` → token de 12 h (en `sessionStorage`). La app pide el PIN otra vez tras 15 min oculta.
- 5 PIN equivocados bloquean el equipo; solo Alejandro lo desbloquea (`POST /oficina/admin/equipos/:id/desbloquear`). `DELETE /oficina/admin/equipos/:id` lo cierra (sesiones y push incluidos).
- Las sesiones de oficina son otra tabla (`oficina_sesiones`): un token de oficina no abre nada de CHASEP Reportes y viceversa. CORS: `/oficina/*` (menos `/oficina/admin/*`) solo desde `OFICINA_ORIGIN`; lo demás, desde `APP_ORIGIN`.
- Push de ella: `GET /oficina/vapid`, `POST` y `DELETE /oficina/suscribir` (mismas reglas que `/subscribe`).

## Rutas de ella (token de oficina)
- `GET /oficina/inicio`: nombre de la oficina y de ella, hoy, ensayo, la quincena de hoy y los ajustes que pidió Alejandro.
- `GET /oficina/quincenas/:id` (`AAAA-MM-1|2`): la quincena armada (`VistaQuincena`): nómina, gastos, caja, `faltan` y `totales`.
- `POST /oficina/quincenas/:id/nomina { persona_id, tipo, dias?, monto?, nota? }`: bono, falta, descuento, apoyo o préstamo. Una falta sin monto descuenta sueldo diario × días. `DELETE /oficina/nomina/:id`.
- `PUT /oficina/quincenas/:id/gastos/:concepto { monto | null, nota }`. Un variable que se aleja más del umbral (30 %) de su promedio de 3 meses pide nota.
- `POST /oficina/quincenas/:id/caja { tipo: deposito|gasto, concepto, monto, fecha }`, `DELETE /oficina/caja/:id`.
- Al enviar se guarda la foto de la quincena (`foto_json`): enviada y aprobada se muestran así aunque después cambie el catálogo.
- `POST /oficina/quincenas/:id/enviar`: 409 `{ faltan }` si falta algo; si ya estaba enviada, 200 sin avisar otra vez. Avisa a Alejandro una vez (en su silencio va a la cola).
- Catálogo: `GET /oficina/catalogo`; `POST`/`PATCH /oficina/personas[/:id]` (sueldo mensual con historial, `÷ 2` por quincena, prorrateo por días si entra o sale a media quincena), `/oficina/conceptos[/:id]` (bloque `fijo`, `variable`, `imss`, `impuestos` u `honorarios`; los fijos con monto y quincena), `/oficina/distribuidores[/:id]` (número, nombre, renta). Las bajas guardan fecha: nada se borra.
- Distribuidores: `GET /oficina/distribuidores/mes/:mes`, `POST /oficina/pagos`, `POST /oficina/multas { distribuidor_id, monto, motivo }`, `POST /oficina/cargos/:id/quitar { motivo }` (queda `quitar_pendiente` hasta que Alejandro decide).

## Rutas de Alejandro (su sesión de siempre)
- `GET /oficina/admin/resumen`: la enviada más reciente (o la última), con `cambios` contra la anterior (totales, altas, bajas, variaciones), `cobros` del mes, `pedidos` y `quitar_pendientes`. `GET /oficina/admin/quincenas/:id` igual para otra.
- `POST /oficina/admin/quincenas/:id/aprobar` (solo desde `enviada`; si no, 409). `POST …/ajuste { linea?, nota }`: pasa a `ajustes` y le avisa a ella.
- `GET /oficina/admin/quitar-pendientes`, `POST /oficina/admin/cargos/:id/quitar { aprobar }`.
- `GET`/`PUT /oficina/admin/ajustes`: nombre (1–40), administradora, su correo (vacío o válido), `dias_limite` 1–4, `dias_aviso` 2–10 y mayor que el límite, recargo, umbral 5–200 %, caja chica 5–90 %, `correo_activo`, `icloud_activo`, `ensayo`. **Apagar el ensayo borra** lo capturado en ensayo (quincenas con su captura, cargos y pagos); el catálogo se queda. Y fija `rentas_desde` (el mes en curso): antes de él no nacen rentas ni recargos, aunque alguien abra un mes viejo.
- `POST /oficina/admin/codigo`, `GET /oficina/admin/equipos` y los de desbloquear y cerrar (arriba).

## Con el token de ingesta (la Mac)
- `GET /ingest/recordatorios` y `POST /ingest/recordatorios/:uid/hecho`: el watcher crea en Recordatorios de iCloud lo que deja el Worker (`recordatorios_orden`; osascript con el texto como argumento). Tabla genérica: sirve también para otros recordatorios.
- `POST /ingest/oficina/cargar`: el histórico de los Sheets (`tools/oficina/cargar-sheets.mjs <historico.json> [--sucursal <id>]`; los JSON viven en `~/chasep-app/estado/`: `oficina-historico.json` (Boulevares) y `oficina-historico-zentrika.json`, que no se manda sin `--sucursal`). El cuerpo acepta `sucursal` (1 si no viene; 404 si no existe). Crea personas (por nombre), sueldos, conceptos (por nombre y bloque) y quincenas `aprobada` con `cargada = 1`, `totales_json` y gastos. Recargar no duplica. 409 si ya hay una quincena real capturada (no ensayo, no cargada, y con captura o ya mandada; una vacía creada al abrir la app no cuenta) o si choca con una de ensayo (`choca`). El script no manda si hay nombres que no cuadran entre hojas, un 29 de febrero que no existe o un concepto que falta.

## Sucursales (migración 0021, 15-dic-2026)
- Cada fila de `oficina_ajustes` es una sucursal (id 1 = Boulevares; Zentrika se crea en Ajustes › Oficina › "Agregar sucursal", nace en ensayo). Todo lo capturado lleva su `sucursal`: personas, conceptos, distribuidores, quincenas (PK `sucursal, id`), nómina, gastos, caja, cargos, pagos y ajustes pedidos. El ensayo, los días, el correo, las rentas y los avisos van por sucursal.
- Ella: las rutas de su token toman la sucursal de `X-Sucursal`; sin él, la primera de su equipo; una que su equipo no tiene da 403 `{ error: "sucursal" }`. `GET /oficina/sucursales` → `{ sucursales, actual }`. Con más de una, la app pone el selector arriba. Un mismo equipo lleva varias: `POST /oficina/alta { codigo, equipo, secreto }` (sin PIN) suma la sucursal del código y se queda con su PIN (Catálogo › "Agregar otra sucursal"); secreto malo → 401 sin gastar el código. Tabla `oficina_equipo_sucursales`.
- Alejandro: las rutas `/oficina/admin/*` aceptan `?s=<id>` (1 si no viene; una que no existe, 404): resumen, quincenas, aprobar, ajuste, ajustes, código y quitar pendientes. `GET /oficina/admin/sucursales` (una fila por sucursal con `quincena`, `por_revisar` y `quitar_pendientes`) y `POST /oficina/admin/sucursales { nombre }`. En la app, `#/oficina/<id>` (la 1 es `#/oficina`), una tarjeta por sucursal en el Inicio y una fila en Finanzas.
- Avisos: las claves de `oficina_hechos` de la sucursal 1 siguen igual; las demás llevan `s<id>:`. El push a ella va solo a los equipos de esa sucursal; el recordatorio de iCloud usa uid `oficina-s<id>-<quincena>`.
- Renta de distribuidores por nivel: DJ `renta_dj` ($9,000); cualquier otro (N1–N4, BLUE, ROYAL, PNL) `renta_autorizado` ($10,000). Por sucursal en `PUT /oficina/admin/ajustes`. Un cobro aparte de la renta: `POST /oficina/multas { tipo: "adicional", … }` (cargo `adicional`, se puede pedir quitar como una multa).

## Archivo de distribuidores (padrón)
- El Sheet de distribuidores de Drive (pestañas CHASEP y MEJAB; columnas por encabezado: ID_Distribuidor, Nombre, NIVEL, SUCURSAL). Su id va en D1 (`oficina_config.padron_archivo`), nunca en el repo; se pone con `PUT /oficina/admin/padron { archivo }` (link o id). Cada sucursal dice cómo la llama el archivo (`padron_clave`: BOULEVARES; Zentrika = BOSQUES).
- Se lee con el Google ya conectado en Ajustes › Correo, con el permiso de solo lectura de hojas (`spreadsheets.readonly`; hay que reconectar una vez). El cron lo lee una vez al día desde las 7:00 (`padron:<fecha>`); `POST /oficina/admin/padron/actualizar` lo lee ya. Si falla (sin_archivo, sin_permiso, google_N, sin_filas) se queda el padrón anterior. `GET /oficina/admin/padron` → `{ archivo, permiso, estado, n }`. Respaldo desde la Mac: `POST /ingest/oficina/padron { filas }` (token de ingesta).
- Ella: `GET /oficina/padron/:numero` (nombre, nivel, sucursal, renta sugerida, `otra_sucursal`; 404 si no está) y `GET /oficina/padron` (`faltan`: los de su sucursal sin dar de alta; `revisar`: dados de alta que el archivo ya no trae o pone en otra). Dar de alta con solo `numero` llena nombre, nivel y renta del archivo. Nadie se da de alta solo: generaría rentas.

## Fechas de cada quincena
Del 1 al 15 y del 16 al último. Se paga el 15 o el último (el viernes antes si cae en fin de semana). Límite: `dias_limite` (3) días antes del pago; aviso: `dias_aviso` (5) días antes.

## Cron (`*/10`, `revisarOficina`)
Cada envío sale **una vez por clave** (`oficina_hechos`): se aparta, se manda y, si falla, se suelta para el siguiente disparo. Un push que no llegó a ningún equipo cuenta como fallo. Cada disparo crea la renta del mes (y los días 1 a 3 la del anterior): las rentas no dependen de qué pantallas se abren. En ensayo no sale nada salvo el cálculo de recargos.
- Días 1 a 3 (el 1 desde las 9:00): recargo fijo (`recargo`, $2,500) a cada renta del mes anterior sin pagar; push a Alejandro `recargo:<mes>`.
- Quincena en borrador o ajustes:
  - del día de aviso (desde las 9:00) a la víspera del límite: push a ella (`aviso5`) y **correo a ella desde el Gmail de Alejandro** (`aviso5correo`, si `correo_activo` y hay correo). El correo no lleva montos.
  - el día límite: push a ella a las 9:00 y a las 15:00 (`limite9`, `limite15`).
  - del día siguiente al límite al pago: push a Alejandro "No llegó" (`nollego`) y recordatorio en sus Recordatorios de iCloud (`icloud`, si `icloud_activo`).
- Silencio de Alejandro (22:00–6:00): sus avisos van a `oficina_avisos_cola` y salen después.

## Tablas (migraciones 0018 y 0021)
`oficina_ajustes` (una fila por sucursal), `oficina_equipo_sucursales`, `oficina_padron`, `oficina_config`, `oficina_codigos`, `oficina_equipos`, `oficina_sesiones`, `oficina_suscripciones`, `oficina_personas`, `oficina_sueldos`, `oficina_conceptos`, `oficina_distribuidores`, `oficina_quincenas` (`estado` borrador → enviada → ajustes | aprobada; `ensayo`, `cargada`, `totales_json`), `oficina_nomina`, `oficina_gastos`, `oficina_caja`, `oficina_cargos` (renta, multa, recargo; `quitar_pendiente`), `oficina_pagos` (`ensayo`), `oficina_ajustes_pedidos`, `oficina_hechos`, `oficina_avisos_cola` y `recordatorios_orden`.

## Publicar
`scripts/publicar-oficina.sh` (proyecto Pages `chasep-oficina`, `--seco` para armar sin desplegar). Secreto nuevo: ninguno (usa los de Gmail y push que ya existen). Variable `OFICINA_ORIGIN` en `worker/wrangler.toml` (`https://chasep-oficina.pages.dev`).
