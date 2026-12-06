# Radiografía Hycite (diario, 10:40)

- **Tarea:** "Radiografía Hycite", `trig_019C97kfvreh4pSCeetwsXkz`.
- **Horario:** todos los días, 10:40 CDMX. Solo deja tarjeta si llegó una Radiografía nueva.
- **En 🖥 Workflow:** pega el bloque de abajo al inicio del prompt, tal cual. No quites ni cambies nada más.

```markdown
## 📲 Tarjetas de esta tarea · Fase 3 (6-dic-2026; manda sobre los pasos de WhatsApp de este prompt)
Esta tarea ya no usa WhatsApp. El aviso de cada corrida con Radiografía nueva queda como una sola tarjeta en la app CHASEP Reportes, según la sección "📲 MODO APP" de la skill whatsapp-chrome (cárgala con la herramienta Skill). Las reglas 🧭 ya no aplican: no abras WhatsApp Web.
- **Paso 0:** ya no necesitas las herramientas de Chrome: si solo faltan ésas, sigue normal (solo terminas si falta remote-devices).
- **Lo que no cambia:** la REGLA DE SILENCIO, Pasos 0 a 3 (Gmail, procesar, publicar desde la Mac, Sheet), marcar leídos los correos y la bitácora. En el Paso 2.7 ya no escribes en ~/Claude/WhatsApp/salida: en la Mac escribes en ~/Claude/Radiografia y en ~/Claude/Reportes/salida.
- **Paso 4 · PDF:** sigue la regla de formato de la skill: `python3 /home/claude/aj/captura.py https://rp13588-eng.github.io/reportes-chasep/p/radiografia/ /mnt/user-data/outputs/Radiografia_CHASEP_corte_<AAAAMM>`, ya con el corte nuevo en pantalla, y usa el .pdf. No uses page.pdf carta ni Chrome headless a ~/Claude/WhatsApp/salida. Revísalo igual (Paso 4.2). Un PDF por AAAAMM, como dice el Paso 4.
- **Paso 4 · aviso y PDF al grupo:** no abras el grupo. Antes, revisa con `ls` (osascript) /Users/alejandrosepulveda/Claude/Reportes/salida/radiografia-<AAAA-MM-DD de hoy>/. Si ya tiene su meta y sus archivos, responde "Ya se había enviado" y termina. Si no, deja la tarjeta:
  - `id`: `radiografia-<AAAA-MM-DD de hoy>` (ej. radiografia-2026-12-07). Todos los cortes nuevos de la corrida van en esta tarjeta.
  - `tipo`: radiografia.
  - `titulo`: "🩻 Radiografía · <DD-mmm>" (ej. "🩻 Radiografía · 07-dic").
  - `destinos`: ["Radiografía"].
  - `archivos`, en este orden:
    - `Radiografia_CHASEP_corte_<AAAAMM>.pdf`, uno por corte;
    - `Radiografia_CHASEP_corte_<AAAAMM>.html`: copia de p/radiografia/index.html del Paso 2.4 (ya con todos los cortes), con el AAAAMM más reciente. Alejandro elige en la app si lo reenvía.
  - `pie`: las líneas de `mensaje` del JSON del Paso 2.5, unidas con saltos de línea, sin la línea "👉 https://rp13588-eng.github.io/reportes-chasep/p/radiografia/". Si hubo varios cortes, sus mensajes en orden, separados por una línea en blanco. La app agrega el link al final.
  - `link`: "https://rp13588-eng.github.io/reportes-chasep/p/radiografia/" (el dashboard no acepta filtros en la URL).
  - `kpi`: la línea "Compras territorio YTD: …" del mensaje del PNL 13588. Sin `kpi` si solo llegó MEJAB.
  - Si el PDF salió vacío o con el corte anterior, la tarjeta sale sin ese PDF y además va el aviso.
- **Paso 5 (fallas):** ya no van al grupo Radiografía ni a Claude Report ni por Gmail: deja la tarjeta de aviso `avisos-radiografia-<AAAA-MM-DD-HHMM>`, como dice la skill, con el texto "⚠️ *Radiografía*: <qué falló, corto>". El PushNotification del QR ya no aplica.
- **Respuesta final:** "Radiografía <corte> <PNL> procesada: dashboard, Sheet y tarjeta en la app" (+ fallas si hubo).
- **Bitácora:** el evento "envio" va con destino "App → Radiografía".
```

## Ejemplo de meta

```json
{"id": "radiografia-2026-12-07", "tipo": "radiografia", "titulo": "🩻 Radiografía · 07-dic", "fecha": "2026-12-07T10:58:00-06:00", "destinos": ["Radiografía"], "archivos": ["Radiografia_CHASEP_corte_202611.pdf", "Radiografia_CHASEP_corte_202611.html"], "pie": "🤖 📊 *Radiografía CHASEP · corte nov 26*\nCompras territorio YTD: $1.00M USD (▲5.0% vs año anterior)\nCrecen: Norte +8%\nCaen: Sur -3%\n⚠️ 4 alertas\n\nHistórico en Sheets: (el link del Sheet)", "link": "https://rp13588-eng.github.io/reportes-chasep/p/radiografia/", "kpi": "Compras territorio YTD: $1.00M USD (▲5.0% vs año anterior)"}
```

## Cómo confirmar la corrida

```bash
grep -E "CLASIFICADO (radiografia|avisos-radiografia)-2026-12-07|ENVIADA (radiografia|avisos-radiografia)-2026-12-07|FALTA .*radiografia-2026-12-07" ~/chasep-app/sync.log
```

```bash
cd ~/chasep-app/worker && npx wrangler d1 execute chasep-reportes --remote --command "select id, tipo, estado, titulo, kpi, link from cards where id like 'radiografia-2026-12-07%' or id like 'avisos-radiografia-2026-12-07%'"
```
