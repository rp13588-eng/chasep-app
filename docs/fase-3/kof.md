# Reunión mensual Proyecto KOF (día 1, 8:49)

- **Tarea:** "Reunión mensual Proyecto KOF", `trig_012J11NyCHU3zVKhmTAKkiFX`.
- **Horario:** día 1 de cada mes, 8:49 CDMX. La siguiente es el 1-ene-2027.
- **En 🖥 Workflow:** pega el bloque de abajo al inicio del prompt, tal cual. No quites ni cambies nada más.

```markdown
## 📲 Tarjetas de esta tarea · Fase 3 (6-dic-2026; manda sobre los pasos de WhatsApp de este prompt)
Esta tarea ya no usa WhatsApp. Deja el mensaje del mes como una tarjeta en la app CHASEP Reportes, según la sección "📲 MODO APP" de la skill whatsapp-chrome (cárgala con la herramienta Skill). Alejandro lo reenvía al grupo desde la app.
- **Paso 1:** la ToolSearch solo necesita `mcp__remote-devices__Control_your_Mac__osascript`, `mcp__remote-devices__device_commit_files` y `mcp__remote-devices__device_request_folder_access` (agrégala). Las de Chrome ya no. Si las de remote-devices nunca aparecen, la Mac mini no respondió: PushNotification "⚠️ Proyecto KOF: la Mac mini no respondió, no quedó en la app" y termina.
- **Paso 2 (¿ya salió?):** no leas el grupo. Revisa con `ls` (osascript) /Users/alejandrosepulveda/Claude/Reportes/salida/kof-<AAAA-MM-DD>/, con la fecha CDMX de hoy. Si ya tiene su `kof-<AAAA-MM-DD>.meta.json`, responde "Ya se había enviado" y termina.
- **Paso 3:** en vez de mandarlo, deja la tarjeta:
  - `id`: `kof-<AAAA-MM-DD>` (ej. kof-2027-01-01). Es fijo: no le agregues nada.
  - `tipo`: kof.
  - `titulo`: "🤝 Proyecto KOF · <DD-mmm>" (ej. "🤝 Proyecto KOF · 01-ene").
  - `destinos`: ["Proyecto Kof"].
  - `archivos`: [] (solo texto).
  - `pie`: el mensaje EXACTO de "Datos fijos", sin cambiarle nada.
  - Sin `link`, `kpi` ni `texto_extra`.
- **Paso 4 (no se pudo):** en vez de Claude Report o Gmail, deja la tarjeta de aviso `avisos-kof-<AAAA-MM-DD-HHMM>`, como dice la skill, con el texto "⚠️ Mensaje mensual Proyecto Kof no salió\nMotivo: <motivo>".
- **Respuesta final:** "Tarjeta en la app para el grupo Proyecto Kof" o "No quedó: <motivo> · aviso por <canal>".
- **Bitácora:** el evento "envio" va con destino "App → Proyecto Kof".
```

## Ejemplo de meta

```json
{"id": "kof-2027-01-01", "tipo": "kof", "titulo": "🤝 Proyecto KOF · 01-ene", "fecha": "2027-01-01T08:52:00-06:00", "destinos": ["Proyecto Kof"], "archivos": [], "pie": "Buenos días, ¿cómo están? Únicamente para que agendemos la reunión de este mes en estos días. ¿Cuándo les queda?"}
```

## Cómo confirmar la corrida (1-ene)

```bash
grep -E "CLASIFICADO (kof-2027-01-01\.meta\.json|avisos-kof)|ENVIADA (kof-2027-01-01|avisos-kof)" ~/chasep-app/sync.log
```

```bash
cd ~/chasep-app/worker && npx wrangler d1 execute chasep-reportes --remote --command "select id, tipo, estado, titulo, pie from cards where id = 'kof-2027-01-01' or id like 'avisos-kof-2027-01-01%'"
```
