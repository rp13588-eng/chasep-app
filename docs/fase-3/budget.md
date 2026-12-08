# Corte budget (domingo y miércoles, 17:05)

- **Tarea:** "Corte budget domingo y miércoles", `trig_01PbrVHebAQVbd7mGMuv2QKN`.
- **Horario:** domingo (letra D) y miércoles (letra X), 17:05 CDMX.
- **En 🖥 Workflow:** el de abajo es el bloque vigente de la tarea, tal cual (lo confirmó Workflow el 8-dic-2026). No hay nada que pegar.

```markdown
## 📲 Tarjetas de esta tarea · Fase 3 (6-dic-2026; manda sobre los pasos de WhatsApp de este prompt)
Esta tarea ya no usa WhatsApp. Deja el corte como una sola tarjeta en la app CHASEP Reportes, según la sección "📲 MODO APP" de la skill whatsapp-chrome (cárgala con la herramienta Skill).
- **Paso 2 (¿ya salió?):** no leas el grupo.
  - Revisa con `ls` (osascript) la carpeta /Users/alejandrosepulveda/Claude/Reportes/salida/budget-<L>-<AAAA-MM-DD>/, con la fecha CDMX de hoy.
  - Si ya tiene su `budget-<L>-<AAAA-MM-DD>.meta.json`, responde "Ya se había enviado" y termina. Así no se repiten el histórico ni los CSV de Drive.
- **Pasos 5c, 5d y 5e:** en vez de la carpeta para el atajo, Pendientes y el Recordatorio, deja la tarjeta:
  - `id`: `budget-<L>-<AAAA-MM-DD>` (ej. budget-D-2026-12-06).
  - `tipo`: budget.
  - `titulo`: "💰 Budget <L> · <DD-mmm>" (ej. "💰 Budget D · 06-dic").
  - `destinos`: ["LÍDERES BUDGET - POR 88% CRECIMIENTO"].
  - `archivos`: las imágenes y el PDF con los nombres de la regla "Corte de budget" de la skill:
    - primero `01 Global por subterritorio <C>.png`;
    - luego `NN <SUB> <C>.png`, con HLC GLOBAL al final;
    - al último, `Corte Budget CHASEP <C> (PDF completo).pdf`.
  - `pie`: el contenido exacto de ~/corte/caption.txt.
  - `texto_extra`: el contenido exacto de ~/corte/whatsapp.txt. Las advertencias de validación nunca van ahí: van en tu respuesta final.
  - `kpi`: la línea "CHASEP DIRECTO" de whatsapp.txt, sin asteriscos.
  - Sin `link`.
- **Paso 5a:** guarda `estado_corte.json` como siempre.
- **Pasos 5b, 5f, 5g y 5h:** igual que siempre (PDF, CSV a Drive, histórico y SendUserFile). Ya no copies nada a ~/Claude/WhatsApp/salida.
- **Paso 6 (si no salió):** en vez de Claude Report y Gmail, deja la tarjeta de aviso `avisos-budget-<AAAA-MM-DD-HHMM>`, como dice la skill.
  - El texto es: "⚠️ Corte budget <L> no salió: <motivo corto y exacto>. Escríbele a Claude en el chat 🖥 Workflow: corre el corte <L>".
  - Si la tarjeta salió pero el PDF falló, el aviso es "⚠️ Corte budget <L>: salió sin PDF (<motivo>)".
- **Bitácora:** el evento "envio" va con destino "App → LÍDERES BUDGET - POR 88% CRECIMIENTO".
```

## Ejemplo de meta

```json
{"id": "budget-D-2026-12-06", "tipo": "budget", "titulo": "💰 Budget D · 06-dic", "fecha": "2026-12-06T17:14:00-06:00", "destinos": ["LÍDERES BUDGET - POR 88% CRECIMIENTO"], "archivos": ["01 Global por subterritorio D06.png", "02 NORTE D06.png", "03 SUR D06.png", "04 HLC GLOBAL D06.png", "Corte Budget CHASEP D06 (PDF completo).pdf"], "pie": "📊 CORTE BUDGET CHASEP D06", "texto_extra": "Día 6 de 31: a la fecha se espera el 19% del compromiso", "kpi": "CHASEP DIRECTO: 50.0% · ritmo 260%", "confirmacion": false}
```

## Cómo confirmar la corrida

```bash
grep -E "CLASIFICADO budget-D-2026-12-06\.meta\.json|ENVIADA budget-D-2026-12-06|FALTA .*budget-D-2026-12-06" ~/chasep-app/sync.log
```

```bash
cd ~/chasep-app/worker && npx wrangler d1 execute chasep-reportes --remote --command "select id, tipo, estado, titulo, kpi from cards where id = 'budget-D-2026-12-06'"
```
