# Reporte HyCite (días 1, 10 y 20, 10:49)

- **Tarea:** "Reporte HyCite", `trig_01D3z4UH5P5QwgdVNyqFM4ec`.
- **Horario:** días 1, 10 y 20 de cada mes, 10:49 CDMX. El día 1 hace la Parte A (cierre de mes, grupo "CHASEP interno") y la B; los días 10 y 20, solo la B.
- **En 🖥 Workflow:** pega el bloque de abajo al inicio del prompt, tal cual. No quites ni cambies nada más.
- **Desde el 8-dic-2026:** el aviso de login del portal (A3 b) y su recordatorio los sustituye la tarjeta "Entrar al portal" (bloque aparte, en [`portal.md`](portal.md), que se pega después de este).

```markdown
## 📲 Tarjetas de esta tarea · Fase 3 (6-dic-2026; manda sobre los pasos de WhatsApp de este prompt)
Esta tarea ya no usa WhatsApp. Cada parte deja su tarjeta en la app CHASEP Reportes, según la sección "📲 MODO APP" de la skill whatsapp-chrome (cárgala con la herramienta Skill). El perfil "Tu Chrome" ya no se usa; el perfil "Alejandro" sigue para el portal Hycite y Gmail web.
- **Lo que no cambia:** A0 a A8 (portal, datos, build, publicar desde la Mac y PDF), B1 a B6 (correo, extractor, build, PDF y publicar desde la Mac), el correo marcado como leído, los agentes en paralelo, el SendUserFile y el SendUserMessage de A10.
- **Carpetas en la Mac y Reglas:** también escribes en /Users/alejandrosepulveda/Claude/Reportes/salida (solo las carpetas de tus tarjetas). Ya no copies nada a ~/Claude/WhatsApp/salida (A8 y B7 b).
- **Parte A · A9 (grupo "CHASEP interno"):** no abras ni leas el grupo. Revisa con `ls` (osascript) /Users/alejandrosepulveda/Claude/Reportes/salida/chasep_interno-cierre-<AAAA-MM del mes cerrado>/. Si ya tiene su meta y sus archivos, ya está en la app: no lo repitas. Si no, deja la tarjeta:
  - `id`: `chasep_interno-cierre-<AAAA-MM>` (ej. chasep_interno-cierre-2026-12).
  - `tipo`: chasep_interno.
  - `titulo`: "📊 CHASEP interno · Cierre <mmm-AAAA>" (ej. "📊 CHASEP interno · Cierre dic-2026").
  - `destinos`: ["CHASEP interno"].
  - `archivos`: [`Reporte_Hycite_CHASEP_<fecha>_cierre.pdf`], el `file` de A8, ya pasado por ajustar.py (regla de formato de la skill).
  - `pie`: el pie de A9 c), tal cual.
  - `texto_extra`: los mensajes A9 a) y b), ya llenos, y luego de A9 d) solo la parte "Filtros: …" hasta el final, tal cual y separados por una línea en blanco. Sin "🔎 *Dashboard interactivo:*" ni el link: la app agrega el link al final del pie.
  - `link`: "https://rp13588-eng.github.io/hycite-reportes/" (no acepta filtros en la URL).
  - `kpi`: "Compras <mes>: $<x> (<%> vs <año pasado>)", la primera cifra de A9 a).
- **Parte B · B2 (duplicados) y B7 (grupo "Reporte HyCite"):** no abras ni leas el grupo. Revisa con `ls` (osascript) /Users/alejandrosepulveda/Claude/Reportes/salida/hycite-<AAAA-MM-DD>/, con la fecha CDMX de hoy. Si ya tiene su meta y sus archivos, termina la Parte B. Si falta algo, escribe solo lo que falte. Si no existe, deja la tarjeta:
  - `id`: `hycite-<AAAA-MM-DD>` (ej. hycite-2026-12-10).
  - `tipo`: hycite.
  - `titulo`: "📈 Reporte HyCite · <DD-mmm>" (ej. "📈 Reporte HyCite · 10-dic").
  - `destinos`: ["Reporte HyCite"]. Nunca "Reporte crecimiento Hycite".
  - `archivos`: [`Compras_HyCite_CHASEP_13588_MEJAB_29365_<cutDate>.pdf`], el `file` de B5 (el de tools/hycite/pdf.py), ya pasado por ajustar.py (regla de formato de la skill). No uses captura.py en esta tarea. Si el PDF falló, `archivos` es [] y va el aviso.
  - `pie`: el pie de B7 b), tal cual.
  - `texto_extra`: el mensaje de B7 a) ("📈 *Reporte HyCite*", una línea en blanco y la salida de `build.py summary`) sin sus dos últimas líneas ("Dashboard con filtros…" y el link); luego una línea en blanco y, de B7 c), solo la parte "Filtros: …" hasta el final, tal cual. Sin "🔎 *Dashboard interactivo:*" ni el link.
  - `link`: "https://rp13588-eng.github.io/reportes-chasep/p/crecimiento-hycite/" (no acepta filtros en la URL).
  - `kpi`: "CHASEP + MEJAB año a la fecha: <±x%>", la línea "• CHASEP + MEJAB" del summary.
- **Avisos** (lo que iba a Claude Report o PushNotification): deja la tarjeta de aviso `avisos-hycite-<AAAA-MM-DD-HHMM>`, como dice la skill, con el mismo texto sin "🤖 ":
  - A3 b) (login del portal): el aviso "🔐 *Cierre de mes Hycite*: …" tal cual. La ventana en la Mac (A3 a) sigue igual. A los 60 min, el recordatorio de A3 c) es otro aviso.
  - A7 (sin permiso de push), B4 a B6 (fallas) y B8 (fallas): "⚠️ *Reporte HyCite no salió completo*\nMotivo: <motivo>".
  - Ya no mandes la línea "📊 Enviado Reporte HyCite…" de B8, ni la PushNotification de A10 ni el correo de respaldo: las tarjetas ya están en la app.
  - PushNotification solo si la Mac mini no responde (Paso 0) o para el permiso de carpeta en la Mac, como ya dice el prompt.
- **Bitácora:** cada tarjeta es un evento "envio": "App → Reporte HyCite" y, el día 1, "App → CHASEP interno".
```

## Ejemplos de meta

Parte B (días 1, 10 y 20):

```json
{"id": "hycite-2026-12-10", "tipo": "hycite", "titulo": "📈 Reporte HyCite · 10-dic", "fecha": "2026-12-10T11:40:00-06:00", "destinos": ["Reporte HyCite"], "archivos": ["Compras_HyCite_CHASEP_13588_MEJAB_29365_2026-12-10.pdf"], "pie": "📄 *Reporte HyCite · Compras por año* · corte 10 dic 2026\nCompras en USD · 2022–2026, detalle mensual y CHASEP + MEJAB", "texto_extra": "📈 *Reporte HyCite*\n\n📊 *Crecimiento de compras HyCite México* · corte 10 dic 2026\nCompras en USD\n\n*Año a la fecha*\n• CHASEP + MEJAB: +5.0%\n\nFiltros: *Periodo* · *Territorios* · *Ordenar*", "link": "https://rp13588-eng.github.io/reportes-chasep/p/crecimiento-hycite/", "kpi": "CHASEP + MEJAB año a la fecha: +5.0%"}
```

Parte A (solo el día 1):

```json
{"id": "chasep_interno-cierre-2026-12", "tipo": "chasep_interno", "titulo": "📊 CHASEP interno · Cierre dic-2026", "fecha": "2027-01-01T12:10:00-06:00", "destinos": ["CHASEP interno"], "archivos": ["Reporte_Hycite_CHASEP_2027-01-01_cierre.pdf"], "pie": "📄 *Reporte CHASEP interno · Cierre diciembre 2026*\nPág. 1: compras, ventas y subterritorios · Pág. 2: bonos y fondo NL", "texto_extra": "📊 *CHASEP interno · Compras y ventas*\nCierre de diciembre 2026 (USD)\n\n💰 *CHASEP interno · Bonos y fondo NL*\nCierre de diciembre 2026 (MXN)\n\nFiltros: *Corte* · *Mes* · *Compras* · *Subterritorio*", "link": "https://rp13588-eng.github.io/hycite-reportes/", "kpi": "Compras diciembre: $0.00 (+5% vs 2025)"}
```

Aviso del portal:

```json
{"id": "avisos-hycite-2027-01-01-1052", "tipo": "avisos", "titulo": "🔐 Cierre de mes Hycite · 01-ene", "fecha": "2027-01-01T10:52:00-06:00", "archivos": [], "pie": "🔐 *Cierre de mes Hycite*: inicia sesión en el portal Hycite. Ya está abierto en la Mac.\nYo detecto la sesión y saco el reporte solo."}
```

## Cómo confirmar la corrida

```bash
grep -E "CLASIFICADO (hycite-2026-12-10\.meta\.json|avisos-hycite)|ENVIADA (hycite-2026-12-10|avisos-hycite)|FALTA .*hycite-2026-12-10" ~/chasep-app/sync.log
```

```bash
cd ~/chasep-app/worker && npx wrangler d1 execute chasep-reportes --remote --command "select id, tipo, estado, titulo, kpi, link from cards where id = 'hycite-2026-12-10' or id like 'avisos-hycite-2026-12-10%'"
```

El día 1 (1-ene), además:

```bash
cd ~/chasep-app/worker && npx wrangler d1 execute chasep-reportes --remote --command "select id, tipo, estado, titulo, kpi from cards where id = 'chasep_interno-cierre-2026-12'"
```
