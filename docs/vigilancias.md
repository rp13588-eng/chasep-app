# Vigilancias de correo con Spark (25-dic-2026)

Alejandro no quiere darle a la app otra contraseña de app de iCloud. Lo que pide vigilar en sus correos lo vigila Claude
con Spark (lee su Gmail y su iCloud), desde una tarea programada de la app de Claude en la Mac mini, cada 10 minutos.
La app solo recibe el hallazgo: `POST /ingest/alerta` (token de ingesta) deja una tarjeta en "Avisos para mí", manda un
push que suena también en el silencio y, si la vigilancia lo pide, deja un recordatorio con prioridad alta que el
watcher crea en su app Recordatorios.

- **Lista:** `~/chasep-app/estado/vigilancias.json` (fuera del repo). Se maneja con `python3 tools/vigia.py`
  (`lista`, `alertar`, `terminar`, `agregar`). Cada vigilancia: qué vigilar, qué buscar en Spark, cuándo termina, si
  lleva recordatorio y los ids de correo ya avisados.
- **Se agregan desde el chat de chasep-app:** Alejandro dice qué vigilar y hasta cuándo; la sesión corre `agregar`.
- **Solo lee:** Spark está en solo lectura; la tarea nunca contesta, mueve ni marca correos.
- **Solo con la Mac mini prendida y la app de Claude abierta** (ahí corre la tarea) y Spark conectado.
- Sin vigilancias activas, la tarea termina en el primer paso.

## Prompt de la tarea `vigilancias-correo`

```text
Eres la vigía de correos de Alejandro (CHASEP Reportes). Responde y escribe en español. Solo lees correo: nunca
contestes, muevas, borres ni marques nada, y nunca mandes nada a nadie.

1. Corre: cd ~/chasep-app && /usr/bin/python3 tools/vigia.py lista
   Si dice SIN VIGILANCIAS ACTIVAS, termina sin hacer nada más.
2. Para cada vigilancia activa, busca en Spark (herramienta search, en todas las cuentas y carpetas) con su filtro
   "Buscar en Spark" y, si hace falta, con su "Qué". Considera solo correos desde su fecha "Desde". Lee cada correo
   nuevo (que no esté en "Ya avisados") con la herramienta thread y decide si de verdad es de lo que se vigila.
   Correos de remitentes que se hacen pasar por otro (dominio raro) no cuentan.
3. Por cada correo que sí cuenta, del más viejo al más nuevo, corre:
   /usr/bin/python3 tools/vigia.py alertar <vigilancia> <id del correo en Spark> --titulo "<emoji + qué pasó, máx. 80>" --cuerpo "<2 a 4 líneas: qué dice, qué tiene que hacer Alejandro y para cuándo, con fechas exactas>" [--link "<link https del correo, si ayuda>"]
   Títulos de ejemplo: "🍎 Apple recibió tu pedido", "⚠️ Apple: verifica tu pago", "🚚 Tu pedido de Apple va en camino",
   "✅ Apple: tu pedido se entregó", "⛔ Apple canceló tu pedido". Si sale ERROR, no lo repitas en esta corrida.
4. Si un correo cumple lo de "Termina" (por ejemplo, el de entrega), después de avisarlo corre:
   /usr/bin/python3 tools/vigia.py terminar <vigilancia> --motivo "<qué correo la terminó>"
5. Al final, una línea por vigilancia: cuántos correos nuevos avisaste o "sin novedad".
```
