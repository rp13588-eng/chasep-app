# Reporte de compras CHASEP (lunes, 17:52)

- **Tarea:** "Reporte Compras CHASEP", `trig_012CE4PTG9xzCkJgbVsEGtP9`.
- **Horario:** lunes, 17:52 CDMX.
- **En 🖥 Workflow:** pega el bloque de abajo al inicio del prompt, tal cual. No quites ni cambies nada más.

```markdown
## 📲 Tarjetas de esta tarea · Fase 3 (6-dic-2026; manda sobre los pasos de WhatsApp de este prompt)
Esta tarea ya no usa WhatsApp. Cada corte queda como una tarjeta en la app CHASEP Reportes, según la sección "📲 MODO APP" de la skill whatsapp-chrome (cárgala con la herramienta Skill). Los bloques 🔄 y 🧭 ya no aplican: no abras WhatsApp Web.
- **Paso 0:** ya no necesitas las herramientas de Chrome: si solo faltan ésas, sigue normal (solo terminas si falta remote-devices).
- **Lo que no cambia:** Pasos 1 a 5 (correo de Vanessa, descarga, constructor, validación, publicar desde la Mac), marcar leídos los correos y la bitácora. En el Paso 5 ya no escribes en ~/Claude/WhatsApp/salida: en la Mac escribes en ~/Claude/Compras y en ~/Claude/Reportes/salida.
- **Paso 6.1 (PDF):** sigue la regla de formato de la skill. Si el corte nuevo es el que abre el dashboard (el primero de data/compras/index.json), usa captura.py. Si no, el script del Paso 6.1 tal cual, y pasa el PDF por ajustar.py. Revísalo igual (periodo correcto, nada cortado). Ya no lo copies a ~/Claude/WhatsApp/salida.
- **Pasos 6.2 a 6.5:** no abras el grupo. Antes, revisa con `ls` (osascript) /Users/alejandrosepulveda/Claude/Reportes/salida/compras-<id>/. Si ya tiene su meta y su PDF, responde "Ya se había enviado" y termina. Si no, deja la tarjeta:
  - `id`: `compras-<id del corte>` (ej. compras-2026-12-07). Con varios correos nuevos, una tarjeta por corte.
  - `tipo`: compras.
  - `titulo`: "🛒 Compras CHASEP · <DD-mmm del corte>" (ej. "🛒 Compras CHASEP · 07-dic").
  - `destinos`: ["Reporte Compras CHASEP"].
  - `archivos`: ["Compras_CHASEP_<id>.pdf"].
  - `pie`: el pie del Paso 6.3, tal cual (las 3 líneas, con sus saltos de línea).
  - `texto_extra`: del texto del Paso 6.4, solo la línea "Filtros: *Periodo* · …", tal cual. Sin "🔎 *Dashboard interactivo:*", sin el link y sin "[id: <id>]".
  - `link`: "https://rp13588-eng.github.io/reportes-chasep/" (el dashboard no acepta filtros en la URL). La app lo agrega al final del pie.
  - `kpi`: "Compras <periodo>: $<total_actual> USD (<variacion_pct>% vs año anterior)", con lo que imprimió build.py.
  - La línea "Enviado reporte de compras" a Claude Report ya no va: la tarjeta es la confirmación.
- **Paso 1.3 (no llegó el correo), Paso 3 (cambió el formato) y Paso 7 (fallas):** en vez de Claude Report y Gmail, deja la tarjeta de aviso `avisos-compras-<AAAA-MM-DD-HHMM>`, como dice la skill, con el mismo texto sin el "🤖 ". En el Paso 3 el aviso lleva Recordatorio (pide algo de Alejandro).
- **Respuesta final:** "Corte <id> publicado y en la app para Reporte Compras CHASEP", o lo demás igual.
- **Bitácora:** el evento "envio" va con destino "App → Reporte Compras CHASEP".
```

## Ejemplo de meta

```json
{"id": "compras-2026-12-07", "tipo": "compras", "titulo": "🛒 Compras CHASEP · 07-dic", "fecha": "2026-12-07T18:20:00-06:00", "destinos": ["Reporte Compras CHASEP"], "archivos": ["Compras_CHASEP_2026-12-07.pdf"], "pie": "📊 *Reporte de compras CHASEP · corte 7 dic 2026*\n1 al 30 nov 2026\n📄 PDF del corte (vista general)", "texto_extra": "Filtros: *Periodo* · *Premier* (CHASEP / MEJAB) · *Subterritorio* · *Compañía* · *Estado* · *Buscar distribuidor* (nombre o número). Botón \"Limpiar filtros\" para volver a todo.", "link": "https://rp13588-eng.github.io/reportes-chasep/", "kpi": "Compras nov 2026: $100.0k USD (+5.0% vs año anterior)"}
```

## Cómo confirmar la corrida

```bash
grep -E "CLASIFICADO (compras|avisos-compras)-2026-12-07|ENVIADA (compras|avisos-compras)-2026-12-07|FALTA .*compras-2026-12-07" ~/chasep-app/sync.log
```

```bash
cd ~/chasep-app/worker && npx wrangler d1 execute chasep-reportes --remote --command "select id, tipo, estado, titulo, kpi, link from cards where id like 'compras-2026-12-07%' or id like 'avisos-compras-2026-12-07%'"
```
