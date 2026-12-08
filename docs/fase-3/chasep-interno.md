# CHASEP interno (lunes, 9:28)

- **Tarea:** "CHASEP interno", `trig_015894voRXKt5YPDJqeK9o2T`.
- **Horario:** lunes, 9:28 CDMX. El día 1 no corre el corte (lo manda Reporte HyCite).
- **En 🖥 Workflow:** pega el bloque de abajo al inicio del prompt, tal cual. No quites ni cambies nada más.
- **Desde el 8-dic-2026:** el aviso de "inicia sesión" y sus recordatorios los sustituye la tarjeta "Entrar al portal" (bloque aparte, en [`portal.md`](portal.md), que se pega después de este).

```markdown
## 📲 Tarjetas de esta tarea · Fase 3 (6-dic-2026; manda sobre los pasos de WhatsApp de este prompt)
Esta tarea ya no usa WhatsApp. El corte semanal queda como una sola tarjeta en la app CHASEP Reportes, según la sección "📲 MODO APP" de la skill whatsapp-chrome (cárgala con la herramienta Skill). Las reglas 🧭 y el 🛟 PLAN B ya no aplican, y del bloque 🔄 solo sigue valiendo el perfil normal "Alejandro" para el portal Hycite (con su deviceId de ese bloque). No abras WhatsApp Web ni cambies al perfil "Tu Chrome".
- **Lo que no cambia:** el día 1, pasos 1, 2 y 4 a 7 (portal, descargas, build, validación, publicar desde la Mac) y la bitácora. En la Mac escribes en ~/Downloads/Hycite, ~/Claude/HycitePortal y ~/Claude/Reportes/salida; ya no en ~/Claude/WhatsApp/salida.
- **Paso 3 (sesión del portal):** a), c) y d) igual, salvo los mensajes. En vez de Claude Report, PushNotification y Gmail, cada mensaje (el de inicia sesión, el recordatorio de los 60 min y el de las 3 h) es una tarjeta de aviso `avisos-interno-<AAAA-MM-DD-HHMM>`, como dice la skill, con el mismo texto sin el "🤖 " y con Recordatorio.
- **Pasos 6 y 7 (validación o push fallan):** en vez de Claude Report y PushNotification, la tarjeta de aviso `avisos-interno-<AAAA-MM-DD-HHMM>` con el mismo texto. Si el push falla, sigue con los pasos 8 y 9 igual.
- **Paso 8:** el PDF y su revisión, SendUserFile y SendUserMessage igual. Pasa el PDF por ajustar.py (regla de formato de la skill). Ya no lo copies a ~/Claude/WhatsApp/salida ni mandes la PushNotification corta: la tarjeta avisa.
- **Paso 9:** no abras el grupo. Antes, revisa con `ls` (osascript) /Users/alejandrosepulveda/Claude/Reportes/salida/chasep_interno-<AAAA-MM-DD del corte>/. Si ya tiene su meta y su PDF, responde "Ya se había enviado" y termina. Si no, deja la tarjeta:
  - `id`: `chasep_interno-<AAAA-MM-DD del corte>` (la `--fecha` del paso 6; ej. chasep_interno-2026-12-07).
  - `tipo`: chasep_interno.
  - `titulo`: "📊 CHASEP interno · <DD-mmm>" (ej. "📊 CHASEP interno · 07-dic").
  - `destinos`: ["CHASEP interno"].
  - `archivos`: ["Reporte_Hycite_CHASEP_<fecha>.pdf"], el `file` del paso 8, ya ajustado. Si el PDF falló, [] y además va el aviso.
  - `pie`: el texto c) del paso 9, tal cual.
  - `texto_extra`: los textos a) y b), y luego del d) solo la parte "Filtros: …" hasta el final, tal cual y separados por una línea en blanco. Sin "🔎 *Dashboard interactivo:*" y sin el link.
  - `link`: "https://rp13588-eng.github.io/hycite-reportes/" (el dashboard no acepta filtros en la URL: el corte se elige arriba, en *Corte*). La app lo agrega al final del pie.
  - `kpi`: "Compras mes <%> · año <%> vs <año pasado>", con los porcentajes con premiums del texto a).
  - Si algo de la tarjeta falla, el aviso `avisos-interno-<AAAA-MM-DD-HHMM>` con "⚠️ CHASEP interno no salió completo: <motivo>".
- **Bitácora:** el evento "envio" va con destino "App → CHASEP interno".
```

## Ejemplos de meta

Corte semanal:

```json
{"id": "chasep_interno-2026-12-07", "tipo": "chasep_interno", "titulo": "📊 CHASEP interno · 07-dic", "fecha": "2026-12-07T10:15:00-06:00", "destinos": ["CHASEP interno"], "archivos": ["Reporte_Hycite_CHASEP_2026-12-07.pdf"], "pie": "📄 *Reporte CHASEP interno* · corte 7 dic 2026\nPág. 1: compras, ventas y subterritorios · Pág. 2: bonos y fondo NL", "texto_extra": "📊 *CHASEP interno · Compras y ventas*\nCorte al 7 de diciembre 2026 (USD)\n\n*Compras*\n• Diciembre (al día 7): $100.0k (+5% vs 2025) · solo mercancía $90.0k (+4%)\n\n💰 *CHASEP interno · Bonos y fondo NL*\nCorte al 7 de diciembre 2026 (MXN)\n\n• Bono noviembre (último estado de cuenta): $10.0k\n\nFiltros: *Corte* (arriba, cambia de semana o cierre) · *Mes* · *Compras* (solo mercancía / con premiums) · *Subterritorio* · *Compañía* · *Premier* (CHASEP + MEJAB / CHASEP / MEJAB) · *Sucursal*.", "link": "https://rp13588-eng.github.io/hycite-reportes/", "kpi": "Compras mes +5% · año +3% vs 2025"}
```

Aviso de sesión del portal:

```json
{"id": "avisos-interno-2026-12-07-0930", "tipo": "avisos", "titulo": "🔐 CHASEP interno · 07-dic", "fecha": "2026-12-07T09:30:00-06:00", "archivos": [], "pie": "🔐 *CHASEP interno*: inicia sesión en el portal Hycite. Ya está abierto en la Mac.\nYo detecto la sesión y saco el reporte solo."}
```

## Cómo confirmar la corrida

```bash
grep -E "CLASIFICADO (chasep_interno|avisos-interno)-2026-12-07|ENVIADA (chasep_interno|avisos-interno)-2026-12-07|FALTA .*chasep_interno-2026-12-07" ~/chasep-app/sync.log
```

```bash
cd ~/chasep-app/worker && npx wrangler d1 execute chasep-reportes --remote --command "select id, tipo, estado, titulo, kpi, link from cards where id like 'chasep_interno-2026-12-07%' or id like 'avisos-interno-2026-12-07%'"
```
