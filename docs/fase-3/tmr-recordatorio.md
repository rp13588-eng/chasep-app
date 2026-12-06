# The Mentor's Room · recordatorio del martes (9:00)

- **Tarea:** "The Mentor's Room · recordatorio martes 9:45 al grupo", `trig_011nbrEnBSubCwvJWTinskm4`. Activa; su primera corrida es el martes 8-dic.
- **Horario:** martes, 9:00 CDMX (Alejandro, 6-dic-2026: se adelanta desde las 9:45, para tener una hora antes de la conexión de las 10:00).
- **En 🖥 Workflow:** además de pegar el bloque, cambia el horario a `CRON_TZ=America/Mexico_City 0 9 * * 2` y el nombre a "… recordatorio martes 9:00 al grupo".
- **En 🖥 Workflow:** pega el bloque de abajo al inicio del prompt, tal cual. No quites ni cambies nada más.
- La tarea principal de The Mentor's Room (flyer, resumen y ponentes) está en `tmr.md`.

```markdown
## 📲 Tarjetas de esta tarea · Fase 3 (6-dic-2026; manda sobre los pasos de WhatsApp de este prompt)
Esta tarea ya no usa WhatsApp. Deja el recordatorio como una tarjeta en la app CHASEP Reportes, según la sección "📲 MODO APP" de la skill whatsapp-chrome (cárgala con la herramienta Skill). Alejandro lo reenvía a CHASEP GLOBAL desde la app. Las "Reglas de WhatsApp" de este prompt ya no aplican: no abras WhatsApp Web.
- **Paso 1:** la ToolSearch solo necesita `mcp__remote-devices__Control_your_Mac__osascript`, `mcp__remote-devices__device_commit_files` y `mcp__remote-devices__device_request_folder_access` (agrega las dos últimas). Las de Chrome ya no.
- **Paso 2:** igual que siempre (receptor, Llavero, datos del ponente, "Sin conexión hoy" y notif.grupo_martes).
- **Paso 3 (¿ya salió?):** no leas el grupo. Revisa con `ls` (osascript) /Users/alejandrosepulveda/Claude/Reportes/salida/tmr_recordatorio-<AAAA-MM-DD de la sesión>/. Si ya tiene su meta, ese recordatorio ya está en la app: registra el "mark" si falta (paso 5) y termina.
- **Paso 4:** en vez de escribirlo en WhatsApp, deja la tarjeta lo antes posible (corre a las 9:00; Alejandro la reenvía antes de las 10:00):
  - `id`: `tmr_recordatorio-<AAAA-MM-DD de la sesión>` (ej. tmr_recordatorio-2026-12-08).
  - `tipo`: tmr_recordatorio.
  - `titulo`: "⏰ TMR · Recordatorio · <DD-mmm>" (ej. "⏰ TMR · Recordatorio · 08-dic").
  - `destinos`: ["CHASEP GLOBAL"].
  - `archivos`: [] (solo texto, sin foto).
  - `pie`: el texto EXACTO del paso 4, con los [corchetes] ya llenos y los saltos de línea de verdad ("\n"; la línea en blanco es "\n\n"). Lleva la sala de Zoom, su ID y su código tal cual vienen en el prompt: es lo que necesita el grupo.
  - Sin `link`: la app ya pone el botón "Abrir dashboard" del Centro de control.
- **Paso 5:** registra el "mark" igual, con detail "En la app; Alejandro lo reenvía".
- **Paso 6:** ya no hay pestaña que cerrar.
- **Fallas** (lo que iba con PushNotification): deja la tarjeta de aviso `avisos-tmrrec-<AAAA-MM-DD-HHMM>`, como dice la skill, con "⚠️ No salió el recordatorio de The Mentor's Room al grupo: <motivo>" y su Recordatorio. PushNotification solo si la Mac mini no responde.
- **Respuesta final:** "Recordatorio en la app para CHASEP GLOBAL · [Nombre]" o el motivo de que no quedara.
- **Bitácora** (esta tarea no la tenía): registra la tarjeta como evento "envio" con destino "App → CHASEP GLOBAL", como dice la skill.
```

## Ejemplo de meta

```json
{"id": "tmr_recordatorio-2026-12-08", "tipo": "tmr_recordatorio", "titulo": "⏰ TMR · Recordatorio · 08-dic", "fecha": "2026-12-08T09:46:00-06:00", "destinos": ["CHASEP GLOBAL"], "archivos": [], "pie": "⏰ *Recordatorio · THE MENTOR'S ROOM*\nHoy martes a las 10:00 am hora CDMX\nMentor invitado: *Ana Torres* · Diamante · Colombia\nTema: *Seguimiento que cierra*\n\nConéctate aquí 👇\n<sala de Zoom>\nID <ID> · Código <código>\n\n¡En 15 minutos arrancamos! 🔥"}
```

## Cómo confirmar la corrida (martes 8-dic)

```bash
grep -E "CLASIFICADO tmr_recordatorio-2026-12-08\.meta\.json|ENVIADA tmr_recordatorio-2026-12-08|CLASIFICADO avisos-tmrrec-2026-12-08" ~/chasep-app/sync.log
```

```bash
cd ~/chasep-app/worker && npx wrangler d1 execute chasep-reportes --remote --command "select id, tipo, estado, titulo, creado from cards where id = 'tmr_recordatorio-2026-12-08'"
```
