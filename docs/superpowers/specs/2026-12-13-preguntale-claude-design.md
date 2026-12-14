# Pregúntale a Claude (versión A) — diseño corto

13-dic-2026. OK de Alejandro: "Probemos con la A". Se arma en la rama `preguntale-claude`, sin publicar.

## Para qué
Que Alejandro le pregunte a la app en sus palabras ("¿Cómo va FORZA en el budget?", "¿Qué tengo hoy?", "¿Ya llegó compras?")
y le conteste en segundos con lo que ya hay en la app, diciendo de qué reporte sacó cada dato.

## Qué hace
- En el inicio, una caja "Pregúntale a Claude" bajo el acceso al resumen. Escribe, toca "Preguntar" y la respuesta sale
  ahí mismo con "De:" y los links a los reportes o correos de donde salió.
- `POST /pregunta { texto }` (sesión). Claude Haiku 5.5 (`claude-haiku-5-5`), effort low, salida estructurada
  `{ respuesta, fuentes, sin_datos }`.
- Datos que lee (solo texto, sin abrir PDF ni imágenes):
  - la última tarjeta de cada tipo de los últimos 40 días (sin importadas): título, fecha, KPI, pie y la explicación de Claude;
  - lo pendiente: reportes que no llegaron en las últimas 24 h y lo que está por reenviar;
  - los correos importantes de los últimos 7 días (remitente, asunto y razón; nunca el cuerpo);
  - la agenda de hoy y de mañana (si Calendar está conectado);
  - la fecha y hora de CDMX.

## Reglas
- Solo cifras que están en esos datos (la misma red `sinRespaldo` de la explicación y el resumen). Si una cifra no
  está, no se muestra la respuesta: sale "No pude contestar con datos seguros".
- Si los datos no alcanzan, lo dice (`sin_datos`) y sugiere qué reporte abrir.
- No envía nada, no cambia nada, no busca en internet. Las preguntas no se guardan.
- Respuesta corta: hasta 4 oraciones, sin marcas de formato.

## Enfoques considerados
- **A (elegido):** solo texto. 3–5 s, ~US$0.002 por pregunta.
- B: además abre el PDF o la imagen del reporte. 20–60 s, 3–5 veces más caro. Queda para después si faltan detalles.
- C: Claude elige qué reportes leer con herramientas. Más piezas y más lento; no hace falta con A.

## Lo que decide quien lo construye
Orden y forma del texto de contexto, el texto exacto de errores y el estilo de la caja (azul y plateado, como el inicio).
