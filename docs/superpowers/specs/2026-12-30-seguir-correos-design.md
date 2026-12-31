# Seguir correos — diseño (30-dic-2026)

## Por qué
Alejandro quiere pedirle a la app, desde la app, que le siga un tema en sus correos ("pedido de Apple: envío, retraso,
entrega") y le avise cuando llegue algo. Hoy eso lo hacen las vigilancias con Spark (`tools/vigia.py`, tarea programada
`vigilancias-correo`): dependen de que Spark y la app de Claude estén abiertas en la Mac mini, solo se agregan desde un
chat, y el 29/30-dic se les pasó el correo "Tu envío va en camino" porque Spark no contestaba.

## Metas
- Pedir un seguimiento escribiéndolo en la app, o desde un correo con un botón "Seguir".
- Que la app lea cada correo nuevo de Gmail e iCloud y avise por push cuando uno toca un seguimiento.
- Que se apague solo al llegar el correo final (entregado, cancelado…) o a los 30 días.
- Reemplazar las vigilancias con Spark.

## No metas
- Sin recordatorios en Recordatorios de iCloud (él lo pidió para el pedido de Apple; vale para todos).
- No contesta, mueve, archiva ni marca nada en ningún correo.
- No busca hacia atrás: un seguimiento nuevo vigila desde que se crea (lo que ya llegó, él ya lo vio).

## Anti-metas
- Que un mismo correo avise dos veces, o que avise un correo que no es del tema (falso positivo con push).
- Que una falla de esta revisión afecte a Importantes, Pendientes o el resumen.
- Gastar llamadas a Claude cuando no hay seguimientos activos.

## Enfoques considerados
- **A. Agregarlo a la misma pregunta de Importantes** (`clasificar` en `worker/src/importantes.ts`): sin costo extra,
  pero mezcla los dos y solo ve lo que Importantes ve (Gmail sin Promociones ni Social, y sin lo filtrado).
- **B. Revisión aparte (elegido por Alejandro):** solo corre con seguimientos activos; compara cada correo nuevo contra
  todos ellos en una llamada a Claude Haiku; ve también Promociones, Social y lo que el filtro deja fuera. Unos
  centavos al día.
- C. Mis avisos libres: solo ven correos importantes; descartado.

## Cómo se ve
- Mis avisos (`#/mis-avisos`, campana) trae una sección nueva **"Seguir correos"**: un cuadro ("¿Qué correo sigo?",
  3 a 200 caracteres) y la lista de seguimientos: texto, estado (Siguiendo / Terminó: <motivo> / Venció), y su
  historial (fecha, cuenta, qué pasó; tocar abre el correo en `#/correo/<id>`). Botones: Apagar / Volver a seguir y
  Quitar.
- En el lector de cada correo (Gmail e iCloud), un botón **"Seguir"** que abre Mis avisos con el cuadro lleno con
  "<remitente>: <asunto>" para que él lo ajuste y lo guarde.
- Push: título de Claude ("🚚 Apple: tu pedido va en camino", ≤ 80) y cuerpo con qué pasó (≤ 200), `url` al correo,
  `tag` `seguir-<id>-<mensaje>`. Respeta el silencio de 22:00 a 6:00: lo de la noche queda en el historial sin push
  (decisión de diseño; él puede pedir que suene).

## Reglas
- Hasta 20 seguimientos activos (409 `limite`).
- Cada correo nuevo se revisa una sola vez (tabla de vistos); con error de Claude, hasta 3 intentos como Importantes.
- Un correo toca a lo más un seguimiento (el que Claude elija); si es el correo final (`final: true`), el seguimiento
  pasa a terminado con ese motivo después de avisar.
- A los 30 días de creado, si no terminó, queda "Venció" (sin push).
- Remitentes que se hacen pasar por otro (dominio raro) no cuentan: va en las instrucciones a Claude, como en vigia.
- Primer arranque: los correos que ya estaban cuando se creó el seguimiento no avisan (se marcan vistos sin llamar a
  Claude si son anteriores a la creación del seguimiento más nuevo).

## Cómo se arma (decidido)
- Migración 0033: tabla `seguimientos` (id, texto, creado, activo, termino, motivo_fin, vence) y `seguimiento_correos`
  (mensaje PK, cuenta gmail|icloud, revisado, intentos, error, seguimiento_id NULL, titulo, que_paso, final, avisado).
- `worker/src/seguimientos.ts`: rutas con sesión `GET`/`POST /seguimientos`, `PATCH /seguimientos/:id`
  (`{ activo }`), `DELETE /seguimientos/:id`; y `revisarSeguimientos(env, ahoraMs)` en `alCron` después de Importantes,
  con su propio `.catch`.
- Gmail: consulta propia `newer_than:1d -in:spam -in:trash -in:sent` (sin el filtro de "no entran"). iCloud: los de
  `icloud_correos` de las últimas 24 h (lo sube la Mac mini). Hasta 20 correos por corrida, del más viejo al más nuevo.
- Claude Haiku 5.5 (`MODELO` de importantes) con salida estructurada `{ seguimiento: id|null, titulo, que_paso, final }`;
  un id que no sea de un seguimiento activo se ignora.
- App: `app/js/seguimientos.js` + lógica pura `seguimientos-logica.js` (con pruebas en `tests/app/`), sección en
  `mis-avisos.js`, botón en el lector de correo.
- Al publicar: el pedido de Apple en curso se da de alta como seguimiento, la vigilancia `apple-pedido` se termina
  (`vigia.py terminar`) y la tarea programada `vigilancias-correo` se apaga. `tools/vigia.py` queda, sin uso.

## Lo que decide quien lo construye
- Textos exactos de la pantalla, el prompt de Claude y el orden de la lista.
- Cómo se cuentan las consultas a D1 (ya en Workers Paid: 1000 por invocación).
