# Icebreakers CHASEP + MEJAB (lunes a sábado, 11:25 y 19:25)

- **Tarea:** "Icebreakers CHASEP + MEJAB", `trig_013qfyjtt4vjqdSthQHGSYuA`.
- **Horario:** lunes a sábado, 11:25 y 19:25 CDMX.
- **En 🖥 Workflow:** pega el bloque de abajo al inicio del prompt, tal cual. No quites ni cambies nada más.

```markdown
## 📲 Tarjetas de esta tarea · Fase 3 (6-dic-2026; manda sobre los pasos de WhatsApp de este prompt)
Esta tarea ya no usa WhatsApp. Cada corte nuevo queda como una tarjeta en la app CHASEP Reportes, según la sección "📲 MODO APP" de la skill whatsapp-chrome (cárgala con la herramienta Skill). Las reglas 🧭 ya no aplican: no abras WhatsApp Web.
- **Paso 0:** ya no necesitas las herramientas de Chrome: si solo faltan ésas, sigue normal (solo terminas si falta remote-devices).
- **Lo que no cambia:** Pasos 1, 2, 4, 5 y 6 (repo, correo de Hycite, construir, validar, publicar desde la Mac), los agentes en paralelo, marcar leídos los IcebreakerCounts y la bitácora. En el Paso 6 ya no escribes en ~/Claude/WhatsApp/salida: en la Mac escribes en ~/Claude/Icebreakers y en ~/Claude/Reportes/salida.
- **Paso 3 (PDF de Ivan en "Premiers México 🇲🇽 2026"):** es una lectura de WhatsApp: sáltalo. NUEVO_IVAN = no; el "con venta" se queda con el último PDF de Ivan guardado en state.json. Dilo en la respuesta final: "PDF de Ivan no revisado (MODO APP)".
- **Paso 7 · PDF:** sigue la regla de formato de la skill: `python3 /home/claude/aj/captura.py https://rp13588-eng.github.io/reportes-chasep/p/icebreakers/ /mnt/user-data/outputs/Icebreakers_CHASEP_MEJAB_corte_<AAAA-MM-DD>`, ya con el corte nuevo en pantalla, y usa el .pdf. No uses page.pdf carta ni Chrome headless a ~/Claude/WhatsApp/salida. Revísalo igual (Paso 7.2).
- **Paso 7 · mensaje y PDF al grupo:** no abras el grupo. Antes, revisa con `ls` (osascript) /Users/alejandrosepulveda/Claude/Reportes/salida/icebreakers-<AAAA-MM-DD del corte>/. Si ya tiene su meta y su PDF, responde "Ya se había enviado" y termina. Si no, deja la tarjeta:
  - `id`: `icebreakers-<AAAA-MM-DD del corte>` (la fecha de "Corte al …"; ej. icebreakers-2026-12-07).
  - `tipo`: icebreakers.
  - `titulo`: "🧊 Icebreakers · <DD-mmm del corte>" (ej. "🧊 Icebreakers · 07-dic").
  - `destinos`: ["Icebreakers"].
  - `archivos`: ["Icebreakers_CHASEP_MEJAB_corte_<AAAA-MM-DD>.pdf"]. Si el PDF salió vacío o con el corte anterior, `archivos` es [], la tarjeta sale igual con el texto y además va el aviso.
  - `pie`: el mensaje del Paso 7 tal cual (el texto de `ice.py summary`, la línea en blanco y la línea "Filtros: …"), sin la línea "🔎 *Dashboard:* …". La app agrega el link al final.
  - `link`: "https://rp13588-eng.github.io/reportes-chasep/p/icebreakers/" (el dashboard no acepta filtros en la URL).
  - `kpi`: "CHASEP <n> · MEJAB <n> · año <n>", lo mismo de la respuesta final.
- **Paso 8 · IDs sin clasificar:** en vez de Claude Report, deja la tarjeta de aviso `avisos-icebreakers-<AAAA-MM-DD-HHMM>`, como dice la skill, con el mismo texto sin el "🤖 " y con Recordatorio. Para no repetirlo, revisa con `ls` las carpetas avisos-icebreakers-* de los últimos 7 días: si el meta de alguna ya trae el mismo texto, no lo dejes otra vez.
- **Paso 8 · fallas:** en vez de Claude Report y Gmail, deja la tarjeta de aviso `avisos-icebreakers-<AAAA-MM-DD-HHMM>` con el texto "⚠️ *Icebreakers no salió completo*: <motivo>". Si en la misma corrida hay varios avisos, van juntos en una sola tarjeta de aviso, separados por una línea en blanco. El PushNotification del QR ya no aplica.
- **Bitácora:** el evento "envio" va con destino "App → Icebreakers".
```

## Ejemplos de meta

Corte nuevo:

```json
{"id": "icebreakers-2026-12-07", "tipo": "icebreakers", "titulo": "🧊 Icebreakers · 07-dic", "fecha": "2026-12-07T11:40:00-06:00", "destinos": ["Icebreakers"], "archivos": ["Icebreakers_CHASEP_MEJAB_corte_2026-12-07.pdf"], "pie": "🧊 *Icebreakers CHASEP + MEJAB* · Corte al 7 dic 2026\nCHASEP 10 · MEJAB 5 · año 150\n\nFiltros: *Año* · *Mes* · *Premier* (CHASEP / MEJAB) · *Subterritorio* · *Compañía* · *Sucursal* · *Nivel* · *Distribuidor* (nombre o ID) · bajas y sin clasificar. Botón *Descargar PDF* para bajar la vista filtrada.", "link": "https://rp13588-eng.github.io/reportes-chasep/p/icebreakers/", "kpi": "CHASEP 10 · MEJAB 5 · año 150"}
```

IDs sin clasificar:

```json
{"id": "avisos-icebreakers-2026-12-07-1140", "tipo": "avisos", "titulo": "⚠️ Icebreakers · 07-dic", "fecha": "2026-12-07T11:40:00-06:00", "archivos": [], "pie": "⚠️ *Icebreakers*: estos IDs no están en tu hoja DISTRUBUCIONES CHASEP & MEJAB: 100001 (2), 100002 (1). Agrégalos para que salgan en su subterritorio."}
```

## Cómo confirmar la corrida

```bash
grep -E "CLASIFICADO (icebreakers|avisos-icebreakers)-2026-12-07|ENVIADA (icebreakers|avisos-icebreakers)-2026-12-07|FALTA .*icebreakers-2026-12-07" ~/chasep-app/sync.log
```

```bash
cd ~/chasep-app/worker && npx wrangler d1 execute chasep-reportes --remote --command "select id, tipo, estado, titulo, kpi, link from cards where id like 'icebreakers-2026-12-07%' or id like 'avisos-icebreakers-2026-12-07%'"
```
