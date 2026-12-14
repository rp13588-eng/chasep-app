# Pendientes del día (diseño, 13-dic-2026)

## Para qué
Alejandro quiere un solo lugar con lo que le toca hacer, para que nada se le pase, y verlo cada mañana en el resumen de
las 6:00. Sus palabras (vía sesión principal, 13-dic): una lista dentro de la app con sus pendientes, "los que anote él y
los que salgan de su WhatsApp cuando lo pida", y en el resumen "los correos que le piden algo y siguen sin respuesta, y
las fechas cercanas". Confirmó "Sí, armar diseño" y eligió "A: lista propia".

## Metas
- Pantalla **Pendientes** (`#/pendientes`): agregar (texto y fecha opcional), palomear y borrar.
- Entran solos: los de WhatsApp (cuando él lo pide a su chat principal) y los correos que le piden algo sin respuesta.
- Resumen de las 6:00: sección **Pendientes** con lo abierto, lo que vence y las fechas de los próximos 3 días.
- Pregúntale a Claude sabe qué tiene pendiente ("¿qué tengo pendiente?").

## Fuera (no-metas)
- Leer WhatsApp solo: sigue fuera ("Ok déjalo fuera"). Solo entra lo que su chat principal deja cuando él lo pide.
- Mandar recordatorios por su cuenta, contestar correos o escribir a nadie. La app no envía nada.
- Adeudos (fuera por ahora, PLAN.md) y pendientes de juntas de Plaud (idea 5, después).
- Tocar el watcher (regla: cambios del watcher solo de martes en adelante). Este diseño no lo necesita.

## Anti-metas (sería un fracaso aunque funcione)
- Una lista que se llena de ruido: publicidad o avisos automáticos convertidos en pendientes.
- Un pendiente de correo que sigue ahí después de contestarlo.
- Nombres o datos de personas en el repo público: los textos viven solo en D1.

## Caminos considerados
- **A · Lista propia (elegido).** Tabla `pendientes` en D1 y pantalla propia. No se mezcla con lo que hay que reenviar.
- **B · Tarjetas en la Bandeja** con "Marcar como hecha", como la del portal. Más rápido, pero infla "por reenviar" y
  mezcla dos cosas distintas. Descartado por Alejandro.
- **C · Google Tasks** con el mismo permiso de Google. Se vería en el iPhone, pero pide reconectar con un permiso nuevo y
  los de WhatsApp y correo igual tendrían que pasar por la app. No se propuso.

## Cómo funciona

### Datos (migración 0016)
`pendientes(id INTEGER PK, texto, fecha_limite NULL 'AAAA-MM-DD', origen 'mano'|'whatsapp'|'correo', origen_id NULL,
cuenta NULL 'gmail'|'icloud', creado, hecho NULL, descartado NULL)`. Índice único `(origen, origen_id, texto)` para no
duplicar. Límites: texto ≤ 200 caracteres; hasta 300 abiertos.

### Worker
- `GET /pendientes` (sesión): abiertos (ordenados: vencidos, con fecha, sin fecha) y hechos de los últimos 7 días.
- `POST /pendientes { texto, fecha_limite? }`, `PATCH /pendientes/:id { hecho?: bool, texto?, fecha_limite? }`,
  `DELETE /pendientes/:id` (borra los de mano y WhatsApp; uno de correo queda `descartado` para no volver a salir).
- **WhatsApp:** su chat principal deja una tarjeta normal en `~/Claude/Reportes/salida/pendientes-<AAAA-MM-DD-HHMM>/`
  con `tipo: "pendientes"`, `archivos: []` y un pendiente por línea en `pie` (`- <texto>`, opcional ` · vence AAAA-MM-DD`).
  El watcher la sube como cualquier tarjeta. En `POST /ingest`, el tipo `pendientes` no crea tarjeta: el Worker guarda
  cada línea en `pendientes` (origen `whatsapp`, `origen_id` = id del meta) y responde ok. El mismo id otra vez manda:
  sus líneas abiertas se reemplazan por las nuevas; las ya hechas o borradas no vuelven (borrar uno de WhatsApp lo deja
  `descartado`, no lo quita de la tabla). Texto para su chat principal: `docs/pendientes/whatsapp.md`.
- **Correos que piden algo:** Importantes (`worker/src/importantes.ts`) ya manda a Claude Haiku cada correo nuevo de
  Gmail e iCloud; su veredicto suma `pide: boolean` y `que_pide` (corto, "Te pide el manual CHASEP"). Basta `pide`; no
  hace falta que también sea importante. Qué correos cuentan (Alejandro, 13-dic: "Todo menos publicidad"): todo lo que
  revisa Importantes en Gmail menos Publicidad y Avisos (Notificaciones), y todo iCloud.
  Un correo de Gmail con estrella también es pendiente (la sección Pendientes son las estrellas), aunque Haiku no haya
  dicho que pide algo: al armar la lista se consultan las estrellas de los últimos 14 días. Un correo que pide algo
  aparece en la lista mientras no tenga respuesta: Gmail, la conversación no tiene un mensaje suyo (etiqueta `SENT`)
  después; iCloud, el correo no tiene `\Answered` (lo pone Mail de Apple al responder; contestado desde otro lado no se
  ve). Sale de la lista al contestar, al archivarlo, con "Ya no" o a los 14 días.
- **Fechas cercanas:** la agenda (`worker/src/agenda.ts`) además trae los eventos de mañana a 3 días; y los pendientes con
  `fecha_limite` en esos días o vencida.
- **Resumen de las 6:00** (`worker/src/resumen.ts`): `Contenido.pendientes = { abiertos: n, lineas: {texto, ruta}[] }`
  (hasta 8: vencidos, de hoy, correos sin respuesta, fechas de los próximos 3 días). El aviso del iPhone suma
  "N pendientes" a sus conteos. Sin Claude: es una lista, no un texto.
- **Pregúntale a Claude:** el contexto suma los pendientes abiertos (texto y fecha), igual que la agenda.

### App
- Inicio: debajo de "Resumen de las 6:00", una fila **Pendientes** con cuántos hay abiertos y cuántos vencen hoy; abre
  `#/pendientes`.
- `#/pendientes` (`app/js/pendientes.js`): caja para escribir uno (fecha opcional), la lista con círculo para palomear,
  deslizar a la izquierda para borrar (o "Ya no" en los de correo), y una etiqueta pequeña del origen (WhatsApp, Gmail,
  iCloud). Tocar uno de correo abre ese correo. "Hechos" plegado al final.
- Resumen (`#/resumen`): nueva sección Pendientes; cada línea abre su destino.
- Diseño: azul CHASEP, blanco y plateado.

## Decisiones mías (Alejandro puede cambiarlas)
- Se publica después de la fase 2 de Pregúntale (organigrama, entregas e histórico, migración 0015); va en la 0016.
- Basta que el correo pida algo; no tiene que ser también "importante".
- Una estrella en Gmail hace pendiente al correo.
- Formato de WhatsApp por líneas en `pie`, para no tocar el watcher.
- Los de WhatsApp no mandan aviso al iPhone: los pidió él y salen en la lista y a las 6:00.
- Los correos sin respuesta salen solos de la lista; a los 14 días dejan de contar.
- "Próximos 3 días" para las fechas cercanas.

## Lo que queda al constructor
Nombres de funciones, orden de la lista en detalle, textos vacíos, pruebas (Worker, app y el ejemplo de meta), CSS.
