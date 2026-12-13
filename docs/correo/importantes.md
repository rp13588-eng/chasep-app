# Correo › Importantes (diseño)

Rama `importantes`. No se publica sin el OK de Alejandro.

## Para qué

Alejandro no quiere revisar todo el correo para saber si algo lo necesita. Lo que pidió: una sección "Importantes" donde solo caigan los correos que de verdad importan, con un aviso al iPhone.

## Qué hace

1. **Cada 10 min** (el cron que ya existe), si Gmail está conectado y existe la llave de Claude:
   - Busca los correos nuevos del Recibidos de las últimas 24 h, sin Promociones ni Redes sociales.
   - Se salta los que ya clasificó. Son hasta 20 por vuelta, para que el costo tenga tope.
2. **Por cada correo nuevo** le manda a Claude solo esto: remitente, asunto y el inicio del texto (hasta ~1,500 caracteres).
   - Claude contesta `{ importante: sí/no, razon: "una línea" }`, con salida estructurada.
   - Ejemplo de razón: "Te piden autorizar un pago antes del viernes".
3. **Criterios por omisión:**
   - Pagos, bancos y cobros.
   - Líderes del equipo y gente de la lista de Trabajo (esa lista se lee de D1; no va en el repo).
   - Hycite / Royal Prestige.
   - Alguien que espera respuesta de Alejandro.

   No cuentan los boletines, las notificaciones automáticas ni las promociones.
4. **Aprende:** cada correo trae los botones "Sí era" / "No era". Las últimas ~30 respuestas viajan como ejemplos en cada consulta, así Claude se ajusta a su criterio sin reentrenar nada.
5. **Avisos:**
   - Un push por cada importante. Título "⭐ <remitente>" y, como texto, la razón. Abre el correo en la app.
   - En silencio (22:00–6:00) no suena: los importantes de la noche salen en el resumen de las 6:00.
   - La primera vuelta solo clasifica, no avisa nada de lo que ya estaba antes de encender la función. Así no llega una avalancha.
6. **App:**
   - En Correo, una sección nueva "Importantes", la primera.
   - Cada fila trae la razón en una línea.
   - Al abrir el correo se ve el mismo lector de siempre, más "¿Era importante? Sí era / No era".

## Qué se guarda

En D1, tabla `correo_importancia` (migración 0012): id del mensaje y del hilo, remitente, asunto, fecha, importante, razón, modelo, cuándo se clasificó, su respuesta (sí/no) y si ya se avisó.

El texto del correo no se guarda. Se manda a Claude y se descarta.

## Privacidad

Se actualiza `app/privacidad.html` (también se envía en el formulario de Google, en las secciones "Qué hace con tu Gmail" y "Con quién se comparte"):

- El remitente, el asunto y el inicio de los correos nuevos se mandan a la API de Anthropic (Claude) solo para clasificarlos.
- La app guarda solo el veredicto y la razón.
- Antes de publicar se verifica, en los términos vigentes de Anthropic, qué dicen sobre entrenamiento y sobre cuánto tiempo se retienen los datos de la API. Se escribe tal cual.

## Piezas técnicas

- `@anthropic-ai/sdk` en el Worker, con el secreto `ANTHROPIC_API_KEY`. Lo pone Alejandro con `wrangler secret put`, fuera de las ventanas.
- `worker/src/importantes.ts`: clasificar, guardar y avisar. El cron lo llama después de las faltas y del portal; si falla, el resumen sale igual.
- Rutas, con sesión:
  - `GET /correo/importantes?dias=7|30`.
  - `PATCH /correo/importantes/:id { opinion: "si" | "no" | null }`.
- `resumenDeLas7` suma "N correos importantes".
- En local, `CLAUDE_SIMULADO=1` contesta sin llamar a Anthropic, igual que `CORREO_SIMULADO`. Las pruebas no gastan nada.
- Sin llave, o si Claude se niega o falla, el correo queda sin clasificar y se reintenta en la siguiente vuelta, con un máximo de 3 intentos. La app no se rompe.

## Lo que decide Alejandro

- El modelo, que cambia el costo (ver el reporte).
- El tope de gasto mensual en la consola de Anthropic.
