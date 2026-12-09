# Reporte HyCite (días 1, 10 y 20, 10:49)

- **Tarea:** "Reporte HyCite", `trig_01D3z4UH5P5QwgdVNyqFM4ec`.
- **Horario:** días 1, 10 y 20 de cada mes, 10:49 CDMX. El día 1 hace la Parte A (cierre de mes, grupo "CHASEP interno") y la B; los días 10 y 20, solo la B.
- **En 🖥 Workflow:** el bloque de abajo es el que está al inicio del prompt de la tarea (comprobado contra la tarea el 8-dic-2026, 20:20, después de los 17 cambios de la sesión "dashboards" que Workflow aplicó ese día). Las cifras reales de los ejemplos no van en este repo, que es público: aquí son ficticias.
- **`kpi` y `pie` (8-dic-2026):** llevan la línea de las tres redes, "CHASEP Global <periodo>: $… (±x%) · CHASEP: $… (±x%) · MEJAB: $… (±x%)"; la app pone en grande lo que va antes del primer " · ".
  - **Parte B (Reporte HyCite):** "CHASEP Global ene-nov: …", compras de los meses cerrados del año. La imprime `tools/hycite/build.py linea` (repo reportes-chasep); el pie lleva además el periodo que da `build.py periodo`.
  - **Parte A (cierre de CHASEP interno):** el `kpi` es el mes cerrado, "CHASEP Global nov: …" (`scripts/pdf_reporte.py --linea-mes`, repo hycite-reportes), y el acumulado del año va en el `pie` (`--linea`).
  - Si un guion no da la línea, el `kpi` queda solo con CHASEP Global, el pie va sin esas líneas y sale el aviso `avisos-hycite-…`.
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
    - + `Reporte_Hycite_CHASEP_<fecha>_cierre.html`: el dashboard autocontenido de `autocontenido.py` (regla "HTML del dashboard" de la skill), justo después del PDF; nunca el index.html. Si falla, la tarjeta sale sin HTML y el motivo va en el aviso.
  - `pie`: el pie de A9 c), tal cual.
  - `texto_extra`: los mensajes A9 a) y b), ya llenos, y luego de A9 d) solo la parte "Filtros: …" hasta el final, tal cual y separados por una línea en blanco. Sin "🔎 *Dashboard interactivo:*" ni el link: la app agrega el link al final del pie.
  - `link`: "https://rp13588-eng.github.io/hycite-reportes/" (va sin "#": abre el corte más nuevo con la vista general).
  - `kpi`: la línea que imprime `cd /home/claude/hycite-reportes && python3 -I scripts/pdf_reporte.py --linea-mes` (córrelo después del A6; no usa Playwright ni escribe nada), tal cual (ej. "CHASEP Global nov: $10,000 (+5.0%) · CHASEP: $7,000 (+4.0%) · MEJAB: $3,000 (+7.5%)"). Son las compras del MES cerrado, con premiums, de las tres redes, cada una con su variación contra el mismo mes del año anterior; lo grande lleva el mes ("nov") y la app pone en grande lo que va antes del primer " · ". El acumulado del año no va aquí: va en el pie (A9 c). No la armes a mano ni la recalcules. Si lo que imprime no es una sola línea que empieza con "CHASEP Global " y trae " · CHASEP: " y " · MEJAB: " (termina con ERROR, o el repo todavía no trae `--linea-mes`), usa "CHASEP Global <mmm del mes cerrado>: $<compras del mes con premiums> (<%>)" con la primera cifra de A9 a) y avisa con la tarjeta `avisos-hycite-<AAAA-MM-DD-HHMM>`: "⚠️ CHASEP interno no salió completo: la tarjeta va sin CHASEP y MEJAB por separado (<motivo>)".
- **Parte B · B2 (duplicados) y B7 (grupo "Reporte HyCite"):** no abras ni leas el grupo. Revisa con `ls` (osascript) /Users/alejandrosepulveda/Claude/Reportes/salida/hycite-<AAAA-MM-DD>/, con la fecha CDMX de hoy. Si ya tiene su meta y sus archivos, termina la Parte B. Si falta algo, escribe solo lo que falte. Si no existe, deja la tarjeta:
  - `id`: `hycite-<AAAA-MM-DD>` (ej. hycite-2026-12-10).
  - `tipo`: hycite.
  - `titulo`: "📈 Reporte HyCite · <DD-mmm>" (ej. "📈 Reporte HyCite · 10-dic").
  - `destinos`: ["Reporte HyCite"]. Nunca "Reporte crecimiento Hycite".
  - `archivos`: [`Compras_HyCite_CHASEP_13588_MEJAB_29365_<cutDate>.pdf`], el `file` de B5 (el de tools/hycite/pdf.py), ya pasado por ajustar.py (regla de formato de la skill). No uses captura.py en esta tarea. Si el PDF falló, `archivos` es [] y va el aviso.
    - + `Compras_HyCite_CHASEP_13588_MEJAB_29365_<cutDate>.html`: el dashboard autocontenido de `autocontenido.py` (regla "HTML del dashboard" de la skill), justo después del PDF; nunca el index.html. Si falla, la tarjeta sale sin HTML y el motivo va en el aviso.
  - `pie`: el pie de B7 b), tal cual.
  - `texto_extra`: el mensaje de B7 a) ("📈 *Reporte HyCite*", una línea en blanco y la salida de `build.py summary`) sin sus dos últimas líneas ("Dashboard con filtros…" y el link); luego una línea en blanco y, de B7 c), solo la parte "Filtros: …" hasta el final, tal cual. Sin "🔎 *Dashboard interactivo:*" ni el link.
  - `link`: "https://rp13588-eng.github.io/reportes-chasep/p/crecimiento-hycite/" (va sin "#": abre CHASEP Global, año a la fecha).
  - `kpi`: la línea que imprime `python3 tools/hycite/build.py linea` (en la misma carpeta donde corres el summary de B7 a), tal cual (ej. "CHASEP Global ene-nov: $100,000 (+5.0%) · CHASEP: $70,000 (+4.0%) · MEJAB: $30,000 (+7.5%)"). Son las compras de los meses cerrados del año, de las filas 13588 y 29365 del reporte de HyCite, cada red con su variación contra los mismos meses del año anterior; lo grande lleva de qué meses es ("ene-nov") y la app pone en grande lo que va antes del primer " · ". No la armes a mano ni la recalcules. Si lo que imprime no es una sola línea que empieza con "CHASEP Global " y trae " · CHASEP: " y " · MEJAB: " (termina con ERROR, o el repo todavía no trae `linea`), usa "CHASEP Global año a la fecha: <±x%>" con la línea "• CHASEP Global" del summary (si el summary todavía dice "• CHASEP + MEJAB", esa), deja el pie sin sus líneas segunda y tercera y avisa con la tarjeta `avisos-hycite-<AAAA-MM-DD-HHMM>`: "⚠️ Reporte HyCite no salió completo: la tarjeta va sin CHASEP y MEJAB por separado (<motivo>)".
- **Avisos** (lo que iba a Claude Report o PushNotification): deja la tarjeta de aviso `avisos-hycite-<AAAA-MM-DD-HHMM>`, como dice la skill, con el mismo texto sin "🤖 ":
  - A3 b) (login del portal): el aviso "🔐 *Cierre de mes Hycite*: …" tal cual. La ventana en la Mac (A3 a) sigue igual. A los 60 min, el recordatorio de A3 c) es otro aviso.
  - A7 (sin permiso de push), B4 a B6 (fallas) y B8 (fallas): "⚠️ *Reporte HyCite no salió completo*\nMotivo: <motivo>".
  - Ya no mandes la línea "📊 Enviado Reporte HyCite…" de B8, ni la PushNotification de A10 ni el correo de respaldo: las tarjetas ya están en la app.
  - PushNotification solo si la Mac mini no responde (Paso 0) o para el permiso de carpeta en la Mac, como ya dice el prompt.
- **Bitácora:** cada tarjeta es un evento "envio": "App → Reporte HyCite" y, el día 1, "App → CHASEP interno".
```

## Textos de A9 y B7 que usan las tarjetas

Están más abajo en el prompt de la tarea, no en el bloque. Aquí van tal cual, para saber de dónde salen `pie` y `texto_extra`:

Parte A (A9):

```text
a) "📊 *CHASEP interno · Compras y ventas*\nCierre de <mes aaaa> · CHASEP Global (USD)\n\n*Compras*\n• Mes: $<x> (<%> vs <año pasado>) · solo mercancía $<x> (<%>)\n• Año: $<x> (<%>) · solo mercancía $<x> (<%>)\n\n*Ventas*\n• Mes: $<x> (<%>)\n• Año: $<x> (<%>)\n\n🔴 *Subterritorios >10% abajo (compras)*\nMes: <lista>\nAño: <lista>"
c) El PDF con pie "📄 *Reporte CHASEP interno · Cierre <mes aaaa>*\n<el acumulado del año por red: la línea que imprime `cd /home/claude/hycite-reportes && python3 -I scripts/pdf_reporte.py --linea`, tal cual; ej. CHASEP Global ene-nov: $100,000 (+5.0%) · CHASEP: $70,000 (+4.0%) · MEJAB: $30,000 (+7.5%); si no imprime una sola línea que empieza con "CHASEP Global " y trae " · CHASEP: " y " · MEJAB: ", el pie va sin esta línea>\nPág. 1: compras, ventas y subterritorios · Pág. 2: bonos y fondo NL"
```

El texto d) de A9 (filtros) es el mismo d) de [`chasep-interno.md`](chasep-interno.md).

Parte B (B7):

```text
b) El PDF con pie "📄 *Reporte HyCite · Compras por año* · corte <d mmm aaaa>\nCompras <lo que imprime `python3 tools/hycite/build.py periodo`, tal cual; ej. ene-nov 2026 vs 2025> (meses cerrados)\n<la línea de las tres redes, la misma del `kpi`>\nPDF en USD · <primer año>–<año actual>, detalle mensual y CHASEP Global"
c) "🔎 *Dashboard interactivo:*\nhttps://rp13588-eng.github.io/reportes-chasep/p/crecimiento-hycite/\nFiltros: *Periodo* (Un mes · Entre meses con Desde/Hasta · Año a la fecha) · *Territorios* (CHASEP Global · CHASEP · MEJAB · México completo · Limpiar, o agrega territorios uno por uno) · *Ordenar* por Diferencia, Crecimiento, Director de territorio o Participación nacional · *Vista* (Copiar link y vistas guardadas). Secciones: compras por mes, crecimiento acumulado, historia por año y contexto nacional."
```

En la página, el atajo "Limpiar" de *Territorios* pasó a "Quitar todos" (dashboards, 8-dic-2026); el texto de la tarea todavía dice "Limpiar".

## Ejemplos de meta

Parte B (días 1, 10 y 20):

```json
{"id": "hycite-2026-12-10", "tipo": "hycite", "titulo": "📈 Reporte HyCite · 10-dic", "fecha": "2026-12-10T11:40:00-06:00", "destinos": ["Reporte HyCite"], "archivos": ["Compras_HyCite_CHASEP_13588_MEJAB_29365_2026-12-10.pdf", "Compras_HyCite_CHASEP_13588_MEJAB_29365_2026-12-10.html"], "pie": "📄 *Reporte HyCite · Compras por año* · corte 10 dic 2026\nCompras ene-nov 2026 vs 2025 (meses cerrados)\nCHASEP Global ene-nov: $100,000 (+5.0%) · CHASEP: $70,000 (+4.0%) · MEJAB: $30,000 (+7.5%)\nPDF en USD · 2022–2026, detalle mensual y CHASEP Global", "texto_extra": "📈 *Reporte HyCite*\n\n📊 *Crecimiento de compras HyCite México* · corte 10 dic 2026\nCompras en USD\n\n*Año a la fecha*\n• CHASEP Global: +5.0%\n\nFiltros: *Periodo* (Un mes · Entre meses con Desde/Hasta · Año a la fecha) · *Territorios* (CHASEP Global · CHASEP · MEJAB · México completo · Limpiar, o agrega territorios uno por uno) · *Ordenar* por Diferencia, Crecimiento, Director de territorio o Participación nacional · *Vista* (Copiar link y vistas guardadas). Secciones: compras por mes, crecimiento acumulado, historia por año y contexto nacional.", "link": "https://rp13588-eng.github.io/reportes-chasep/p/crecimiento-hycite/", "kpi": "CHASEP Global ene-nov: $100,000 (+5.0%) · CHASEP: $70,000 (+4.0%) · MEJAB: $30,000 (+7.5%)"}
```

Parte A (solo el día 1):

```json
{"id": "chasep_interno-cierre-2026-12", "tipo": "chasep_interno", "titulo": "📊 CHASEP interno · Cierre dic-2026", "fecha": "2027-01-01T12:10:00-06:00", "destinos": ["CHASEP interno"], "archivos": ["Reporte_Hycite_CHASEP_2027-01-01_cierre.pdf", "Reporte_Hycite_CHASEP_2027-01-01_cierre.html"], "pie": "📄 *Reporte CHASEP interno · Cierre diciembre 2026*\nCHASEP Global ene-dic: $100,000 (+5.0%) · CHASEP: $70,000 (+4.0%) · MEJAB: $30,000 (+7.5%)\nPág. 1: compras, ventas y subterritorios · Pág. 2: bonos y fondo NL", "texto_extra": "📊 *CHASEP interno · Compras y ventas*\nCierre de diciembre 2026 · CHASEP Global (USD)\n\n*Compras*\n• Mes: $10.0k (+5% vs 2025) · solo mercancía $9.0k (+4%)\n\n💰 *CHASEP interno · Bonos y fondo NL*\nCierre de diciembre 2026 (MXN)\n\n• Bono diciembre (último estado de cuenta): $1.0k\n\nFiltros: *Corte* (arriba, cambia de semana o cierre) · *Periodo* (mes, año a la fecha, semana del corte, varios meses o rango de meses) · *Comparar contra* (año pasado / periodo anterior) · *Compras* (solo mercancía / con premiums) · *Subterritorio*, *Compañía* y *Sucursal* (se pueden elegir varios) · *Red* (CHASEP Global / CHASEP / MEJAB). *Rankings y alertas* con semáforo ajustable. *Copiar link* y *Vistas guardadas* para volver a la misma vista; *PDF de esta vista* para descargarla. En Distribuidores: buscar por nombre o número y filtro de actividad (con / sin actividad / nuevos). Bonos y fondo NL: secciones propias con su selector de mes.", "link": "https://rp13588-eng.github.io/hycite-reportes/", "kpi": "CHASEP Global dic: $10,000 (+5.0%) · CHASEP: $7,000 (+4.0%) · MEJAB: $3,000 (+7.5%)"}
```

Las cifras de los ejemplos son ficticias.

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
