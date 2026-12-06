# Smartick (diario, 21:39)

- **Tarea:** "Smartick" (reporte diario de las niñas), `trig_01VCchGrXT7w78gjGwKiaY52`, ligada a la Mac mini.
- **Horario:** todos los días, 21:30 CDMX (corre a las 21:39).
- **En 🖥 Workflow:** pega el bloque de abajo al inicio del prompt, tal cual. No quites ni cambies nada más.

```markdown
## 📲 Tarjetas de esta tarea · Fase 3 (6-dic-2026; manda sobre los pasos de WhatsApp de este prompt)
Esta tarea ya no usa WhatsApp. Deja el reporte del día como una sola tarjeta en la app CHASEP Reportes, según la sección "📲 MODO APP" de la skill whatsapp-chrome (cárgala con la herramienta Skill).
- **Pasos 0 a 4:** igual que siempre (Gmail, build, PDF, publicar el dashboard desde la Mac). Del Paso 0 ya no necesitas las herramientas de Chrome: si solo faltan ésas, sigue normal.
- **Carpetas en la Mac:** además de las que dice el prompt, escribes en /Users/alejandrosepulveda/Claude/Reportes/salida (solo las carpetas de tus tarjetas). Ya no en ~/Claude/WhatsApp/salida.
- **Reglas de WhatsApp (🧭) y Paso 5:** no abras WhatsApp ni copies nada a ~/Claude/WhatsApp/salida. En su lugar, antes revisa con `ls` (osascript) la carpeta /Users/alejandrosepulveda/Claude/Reportes/salida/smartick-<AAAA-MM-DD>/, con la fecha CDMX de hoy. Si ya tiene su meta y sus archivos, responde "Ya se había enviado" y termina. Si no, deja la tarjeta:
  - `id`: `smartick-<AAAA-MM-DD>` (ej. smartick-2026-12-06).
  - `tipo`: smartick.
  - `titulo`: "📚 Smartick · <DD-mmm>" (ej. "📚 Smartick · 06-dic").
  - `destinos`: ["Smartick"].
  - `archivos`, en este orden:
    - `Smartick_<AAAA-MM-DD>.pdf`, ya pasado por ajustar.py (regla de formato de la skill);
    - `Smartick_<AAAA-MM-DD>.html`: el index.html del Paso 3. Alejandro elige en la app si lo reenvía.
  - `pie`: el contenido exacto de resumen.txt, sin la línea "📊 Dashboard". La app agrega el link al final.
  - `link`: "https://rp13588-eng.github.io/reportes-chasep/p/smartick/".
  - `kpi`: lo mismo de tu respuesta final después de "enviado: " (las dos niñas con su resultado).
  - Si el push del Paso 4 falló, la tarjeta sale igual, y además va el aviso.
- **Paso 6 (fallas):** en vez de Claude Report o Gmail, deja la tarjeta de aviso `avisos-smartick-<AAAA-MM-DD-HHMM>`, como dice la skill, con el texto "⚠️ Smartick no salió completo: <motivo>".
- **Bitácora:** el evento "envio" va con destino "App → Smartick".
```

## Ejemplo de meta

```json
{"id": "smartick-2026-12-07", "tipo": "smartick", "titulo": "📚 Smartick · 07-dic", "fecha": "2026-12-07T21:46:00-06:00", "destinos": ["Smartick"], "archivos": ["Smartick_2026-12-07.pdf", "Smartick_2026-12-07.html"], "pie": "📚 Smartick · lun 7-dic", "link": "https://rp13588-eng.github.io/reportes-chasep/p/smartick/", "kpi": "Niña A 90% · Niña B 85%"}
```

## Cómo confirmar la corrida

```bash
grep -E "CLASIFICADO smartick-2026-12-06\.meta\.json|ENVIADA smartick-2026-12-06|FALTA .*smartick-2026-12-06" ~/chasep-app/sync.log
```

```bash
cd ~/chasep-app/worker && npx wrangler d1 execute chasep-reportes --remote --command "select id, tipo, estado, titulo, kpi, link from cards where id = 'smartick-2026-12-06'"
```
