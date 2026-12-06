# I-TEAM Bootcamp · corte semanal (lunes, 18:40)

- **Tarea:** "I-TEAM Bootcamp · corte semanal (lunes 6 pm)", `trig_017sXpGAambPJG8zWCut41QH`.
- **Horario:** lunes, 18:40 CDMX.
- **En 🖥 Workflow:** pega el bloque de abajo al inicio del prompt, tal cual. No quites ni cambies nada más.

```markdown
## 📲 Tarjetas de esta tarea · Fase 3 (6-dic-2026; manda sobre los pasos de WhatsApp de este prompt)
Esta tarea ya no usa WhatsApp. Deja el corte como una sola tarjeta para los 3 grupos en la app CHASEP Reportes, según la sección "📲 MODO APP" de la skill whatsapp-chrome (cárgala con la herramienta Skill). Alejandro la reenvía a cada grupo desde la app.
- **Lo que no cambia:** Pasos 1 a 8 (correo de Vanessa, Sheets, cálculo, PNG, página pública desde la Mac y PDF), el correo marcado como leído y los agentes en paralelo. Del Paso 0 ya no necesitas las herramientas de Chrome: si solo faltan ésas, sigue normal.
- **¿Ya salió?** Después del Paso 0, revisa con `ls` (osascript) la carpeta /Users/alejandrosepulveda/Claude/Reportes/salida/bootcamp_corte-<AAAA-MM-DD>/, con la fecha CDMX de hoy. Si ya tiene su meta y todos sus archivos, responde "Ya se había enviado" y termina. Si falta algo, escribe solo lo que falte.
- **Paso 9:**
  - 9.1 (SendUserFile) y 9.2 (copia en ~/Claude/Bootcamp): igual que siempre.
  - 9.3: ya no copies nada a ~/Claude/WhatsApp/salida.
  - 9.4 (vista previa en Claude Report) y 9.6 (mensaje de cierre): ya no van.
  - 9.5 (grupos): no abras ni leas los grupos. Solo si hubo corte (Paso 1 OK), deja la tarjeta:
    - `id`: `bootcamp_corte-<AAAA-MM-DD>` (ej. bootcamp_corte-2026-12-07).
    - `tipo`: bootcamp_corte.
    - `titulo`: "🏕️ I-TEAM Bootcamp · <DD-mmm>" (ej. "🏕️ I-TEAM Bootcamp · 07-dic").
    - `destinos`, en este orden: ["Forza A & Arlissa Oficial", "DAMARO $47,000 MERC", "HENKEM DISTRIBUIDORES"].
    - `archivos`, en orden: `Bootcamp_corte_<AAAA-MM-DD>.png`, `Bootcamp_corte_<AAAA-MM-DD>_2.png` (si existe) y `Bootcamp_reporte_<AAAA-MM-DD>.pdf`, ya pasado por ajustar.py (regla de formato de la skill).
    - `pie`: "Socios, envío corte al día de hoy para nuestro Bootcamp!! Un abrazo y excelente semana", tal cual. Sin la línea "Página con el detalle": la app agrega el link al final.
    - `link`: "https://rp13588-eng.github.io/reportes-chasep/p/iteam-bootcamp/#avance" (abre la pestaña Avance; la página siempre muestra el último corte).
    - `kpi`: "Registrados <n> · Calificados 🟢 <n> · 🔵 <n> · Meta compras <mes>: FORZA <x>% · DAMARO <x>% · HENKEM <x>% · ARLISSA <x>%", con las cifras de la vista previa del 9.4.
    - Nunca el texto de "Para revisar" en la tarjeta.
- **Avisos** (lo que iba a Claude Report): deja la tarjeta de aviso `avisos-bootcamp-<AAAA-MM-DD-HHMM>`, como dice la skill, con el mismo texto sin "🤖 ":
  - Paso 1: no llegó el correo de Vanessa a las 21:00, falta un reporte o las fechas no cuadran. Si armaste el PDF solo con Registro, va en `archivos` del aviso. Sin corte no hay tarjeta para los grupos.
  - "Para revisar": si no dice "nada", un aviso "🏕️ I-TEAM Bootcamp · Corte al <d mmm>" con los hallazgos.
  - Fallas (push de la página, permisos, archivos): "⚠️ Corte Bootcamp: <motivo>".
- **Lista de registrados para Vane Oficina:** esta tarea no la manda. Si Alejandro la pide, es otra tarjeta: `bootcamp_registrados-<AAAA-MM-DD>`, tipo bootcamp_registrados, destinos ["Vane Oficina"].
- **Reglas:** en la Mac también escribes en /Users/alejandrosepulveda/Claude/Reportes/salida (solo la carpeta de la tarjeta), y ya no en ~/Claude/WhatsApp/salida. Plan B (correo): solo si la Mac mini no responde, como dice el Paso 0.
- **Respuesta final:** en vez de "grupos: <n>/3", "tarjeta en la app (3 grupos)".
- **Bitácora:** el evento "envio" va con destino "App → Forza A & Arlissa Oficial · DAMARO $47,000 MERC · HENKEM DISTRIBUIDORES". La publicación de la página se registra como siempre.
```

## Ejemplo de meta

```json
{"id": "bootcamp_corte-2026-12-07", "tipo": "bootcamp_corte", "titulo": "🏕️ I-TEAM Bootcamp · 07-dic", "fecha": "2026-12-07T19:20:00-06:00", "destinos": ["Forza A & Arlissa Oficial", "DAMARO $47,000 MERC", "HENKEM DISTRIBUIDORES"], "archivos": ["Bootcamp_corte_2026-12-07.png", "Bootcamp_corte_2026-12-07_2.png", "Bootcamp_reporte_2026-12-07.pdf"], "pie": "Socios, envío corte al día de hoy para nuestro Bootcamp!! Un abrazo y excelente semana", "link": "https://rp13588-eng.github.io/reportes-chasep/p/iteam-bootcamp/#avance", "kpi": "Registrados 10 · Calificados 🟢 1 · 🔵 2 · Meta compras dic: FORZA 50% · DAMARO 50% · HENKEM 50% · ARLISSA 50%"}
```

Aviso de "Para revisar":

```json
{"id": "avisos-bootcamp-2026-12-07-1920", "tipo": "avisos", "titulo": "⚠️ I-TEAM Bootcamp · Para revisar · 07-dic", "fecha": "2026-12-07T19:20:00-06:00", "archivos": [], "pie": "🏕️ I-TEAM Bootcamp · Corte al 7 dic\nPara revisar: Luis Mora aparece en dos folios (posible duplicado)"}
```

## Cómo confirmar la corrida

```bash
grep -E "CLASIFICADO (bootcamp_corte-2026-12-07\.meta\.json|avisos-bootcamp)|ENVIADA (bootcamp_corte-2026-12-07|avisos-bootcamp)|FALTA .*bootcamp_corte-2026-12-07" ~/chasep-app/sync.log
```

```bash
cd ~/chasep-app/worker && npx wrangler d1 execute chasep-reportes --remote --command "select id, tipo, estado, titulo, kpi, link from cards where id = 'bootcamp_corte-2026-12-07' or id like 'avisos-bootcamp-2026-12-07%'"
```
