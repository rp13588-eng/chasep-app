# CHASEP interno (lunes a sábado, 9:28)

- **Tarea:** "CHASEP interno", `trig_015894voRXKt5YPDJqeK9o2T`.
- **Horario:** lunes a sábado, 9:28 CDMX (8-dic-2026). El lunes hace el corte de la semana. De martes a sábado es la segunda oportunidad: solo hace el corte si esa semana todavía no hay uno (Alejandro no había entrado al portal); si ya salió, termina en silencio. El día 1 no corre el corte (lo manda Reporte HyCite) y un día 10 o 20 que no sea lunes, tampoco (a las 10:49 Reporte HyCite usa el portal).
- **En 🖥 Workflow:** el bloque de abajo es el que está al inicio del prompt de la tarea (comprobado contra la tarea el 8-dic-2026, 20:20, después de los 17 cambios de la sesión "dashboards" que Workflow aplicó ese día). Dos cosas no van en este repo, que es público: el `deviceId` del perfil de Chrome (aquí `<deviceId>`) y las cifras reales de los ejemplos (aquí son ficticias).
- **`kpi` y `pie` (8-dic-2026):** llevan la línea de las tres redes, "CHASEP Global al <d mmm>: $… (±x%) · CHASEP: $… (±x%) · MEJAB: $… (±x%)": compras del año a la fecha, con premiums, del mismo corte, cada red con su variación contra el año anterior. La imprime `scripts/pdf_reporte.py --linea` del repo hycite-reportes; la tarea la copia tal cual. La app pone en grande lo que va antes del primer " · ". Si el guion no la da, el `kpi` queda en "CHASEP Global al <d mmm>: $… (±x%)", el pie va sin esa línea y sale el aviso `avisos-interno-…`.
- **Paso 6 bis (temporal):** en la misma entrada al portal arma los dos cortes que le faltan al historial del dashboard (cierre de octubre, `2026-11-01`, y corte del `2026-11-16`) con `build_data.py --solo-historial`. No deja tarjeta de ellos. Cuando las dos fechas estén en `data/historial/index.json`, el paso ya no hace nada y se puede quitar del prompt.
- **Desde el 8-dic-2026:** el aviso de "inicia sesión" y sus recordatorios los sustituye la tarjeta "Entrar al portal" (bloque aparte, en [`portal.md`](portal.md), que se pega después de este).

```markdown
## 📲 Tarjetas de esta tarea · Fase 3 (6-dic-2026; manda sobre los pasos de WhatsApp de este prompt)
Esta tarea ya no usa WhatsApp. El corte semanal queda como una sola tarjeta en la app CHASEP Reportes, según la sección "📲 MODO APP" de la skill whatsapp-chrome (cárgala con la herramienta Skill). El portal Hycite va en el perfil normal de Chrome "Alejandro" (deviceId `<deviceId>`); no abras WhatsApp Web ni cambies al perfil "Tu Chrome".
- **Lo que no cambia:** el día 1, pasos 1, 2 y 4 a 7 (portal, descargas, build, validación, publicar desde la Mac) y la bitácora. En la Mac escribes en ~/Downloads/Hycite, ~/Claude/HycitePortal y ~/Claude/Reportes/salida; ya no en ~/Claude/WhatsApp/salida.
- **Paso 3 (sesión del portal):** a), c) y d) igual, salvo los mensajes. En vez de Claude Report, PushNotification y Gmail, cada mensaje (el de inicia sesión, el recordatorio de los 60 min y el de las 3 h) es una tarjeta de aviso `avisos-interno-<AAAA-MM-DD-HHMM>`, como dice la skill, con el mismo texto sin el "🤖 ".
- **Pasos 6 y 7 (validación o push fallan):** en vez de Claude Report y PushNotification, la tarjeta de aviso `avisos-interno-<AAAA-MM-DD-HHMM>` con el mismo texto. Si el push falla, sigue con los pasos 8 y 9 igual.
- **Paso 8:** el PDF y su revisión, SendUserFile y SendUserMessage igual. Pasa el PDF por ajustar.py (regla de formato de la skill). Ya no lo copies a ~/Claude/WhatsApp/salida ni mandes la PushNotification corta: la tarjeta avisa.
- **Paso 9:** no abras el grupo. Antes, revisa con `ls` (osascript) /Users/alejandrosepulveda/Claude/Reportes/salida/chasep_interno-<AAAA-MM-DD del corte>/. Si ya tiene su meta y su PDF, responde "Ya se había enviado" y termina. Si no, deja la tarjeta:
  - `id`: `chasep_interno-<AAAA-MM-DD del corte>` (la `--fecha` del paso 6; ej. chasep_interno-2026-12-07).
  - `tipo`: chasep_interno.
  - `titulo`: "📊 CHASEP interno · <DD-mmm>" (ej. "📊 CHASEP interno · 07-dic").
  - `destinos`: ["CHASEP interno"].
  - `archivos`: ["Reporte_Hycite_CHASEP_<fecha>.pdf"], el `file` del paso 8, ya ajustado. Si el PDF falló, [] y además va el aviso.
    - + `Reporte_Hycite_CHASEP_<fecha>.html`: el dashboard autocontenido de `autocontenido.py` (regla "HTML del dashboard" de la skill), justo después del PDF; nunca el index.html. Si falla, la tarjeta sale sin HTML y el motivo va en el aviso.
  - `pie`: el texto c) del paso 9, tal cual.
  - `texto_extra`: los textos a) y b), y luego del d) solo la parte "Filtros: …" hasta el final, tal cual y separados por una línea en blanco. Sin "🔎 *Dashboard interactivo:*" y sin el link.
  - `link`: "https://rp13588-eng.github.io/hycite-reportes/" (va sin "#": así abre el corte más nuevo con la vista general; el corte se elige arriba, en *Corte*). La app lo agrega al final del pie.
  - `kpi`: la línea que imprime `cd /home/claude/hycite-reportes && python3 -I scripts/pdf_reporte.py --linea` (córrelo después del paso 6; no usa Playwright ni escribe nada), tal cual (ej. "CHASEP Global al 7 dic: $100,000 (+5.0%) · CHASEP: $70,000 (+4.0%) · MEJAB: $30,000 (+7.5%)"). Son las compras del año a la fecha, con premiums, de las tres redes del mismo corte, cada una con su variación contra el año anterior; lo grande lleva hasta qué día llega ("al 7 dic") y la app pone en grande lo que va antes del primer " · ". No la armes a mano ni la recalcules. Si lo que imprime no es una sola línea que empieza con "CHASEP Global " y trae " · CHASEP: " y " · MEJAB: " (termina con ERROR, o el repo todavía no trae `--linea`), usa "CHASEP Global al <d mmm del corte>: $<compras del año con premiums> (<%>)" con las cifras del texto a), deja el pie sin la línea de las redes y avisa con la tarjeta `avisos-interno-<AAAA-MM-DD-HHMM>`: "⚠️ CHASEP interno no salió completo: la tarjeta va sin CHASEP y MEJAB por separado (<motivo>)".
  - Si algo de la tarjeta falla, el aviso `avisos-interno-<AAAA-MM-DD-HHMM>` con "⚠️ CHASEP interno no salió completo: <motivo>".
- **Bitácora:** el evento "envio" va con destino "App → CHASEP interno".
```

## Textos del paso 9 que usa la tarjeta

Están más abajo en el prompt de la tarea, no en el bloque. Aquí van tal cual, para saber de dónde salen `pie` y `texto_extra`:

```text
a) "📊 *CHASEP interno · Compras y ventas*\nCorte al <d de mes aaaa> · CHASEP Global (USD)\n\n*Compras*\n• <Mes> (al día <d>): $<x> (<%> vs <año pasado>) · solo mercancía $<x> (<%>)\n• Año: $<x> (<%>) · solo mercancía $<x> (<%>)\n\n*Ventas*\n• Mes: $<x> (<%>)\n• Año: $<x> (<%>)\n\n🔴 *Subterritorios >10% abajo (compras)*\nMes: <lista>\nAño: <lista>"
c) El PDF con pie: "📄 *Reporte CHASEP interno* · corte <d mmm aaaa>\n<la línea de las tres redes, la misma del `kpi`>\nPág. 1: compras, ventas y subterritorios · Pág. 2: bonos y fondo NL"
d) "🔎 *Dashboard interactivo:*\nhttps://rp13588-eng.github.io/hycite-reportes/\nFiltros: *Corte* (arriba, cambia de semana o cierre) · *Periodo* (mes, año a la fecha, semana del corte, varios meses o rango de meses) · *Comparar contra* (año pasado / periodo anterior) · *Compras* (solo mercancía / con premiums) · *Subterritorio*, *Compañía* y *Sucursal* (se pueden elegir varios) · *Red* (CHASEP Global / CHASEP / MEJAB). *Rankings y alertas* con semáforo ajustable. *Copiar link* y *Vistas guardadas* para volver a la misma vista; *PDF de esta vista* para descargarla. En Distribuidores: buscar por nombre o número y filtro de actividad (con / sin actividad / nuevos). Bonos y fondo NL: secciones propias con su selector de mes."
```

## Ejemplos de meta

Corte semanal:

```json
{"id": "chasep_interno-2026-12-07", "tipo": "chasep_interno", "titulo": "📊 CHASEP interno · 07-dic", "fecha": "2026-12-07T10:15:00-06:00", "destinos": ["CHASEP interno"], "archivos": ["Reporte_Hycite_CHASEP_2026-12-07.pdf", "Reporte_Hycite_CHASEP_2026-12-07.html"], "pie": "📄 *Reporte CHASEP interno* · corte 7 dic 2026\nCHASEP Global al 7 dic: $100,000 (+5.0%) · CHASEP: $70,000 (+4.0%) · MEJAB: $30,000 (+7.5%)\nPág. 1: compras, ventas y subterritorios · Pág. 2: bonos y fondo NL", "texto_extra": "📊 *CHASEP interno · Compras y ventas*\nCorte al 7 de diciembre 2026 · CHASEP Global (USD)\n\n*Compras*\n• Diciembre (al día 7): $10.0k (+5% vs 2025) · solo mercancía $9.0k (+4%)\n\n💰 *CHASEP interno · Bonos y fondo NL*\nCorte al 7 de diciembre 2026 (MXN)\n\n• Bono noviembre (último estado de cuenta): $1.0k\n\nFiltros: *Corte* (arriba, cambia de semana o cierre) · *Periodo* (mes, año a la fecha, semana del corte, varios meses o rango de meses) · *Comparar contra* (año pasado / periodo anterior) · *Compras* (solo mercancía / con premiums) · *Subterritorio*, *Compañía* y *Sucursal* (se pueden elegir varios) · *Red* (CHASEP Global / CHASEP / MEJAB). *Rankings y alertas* con semáforo ajustable. *Copiar link* y *Vistas guardadas* para volver a la misma vista; *PDF de esta vista* para descargarla. En Distribuidores: buscar por nombre o número y filtro de actividad (con / sin actividad / nuevos). Bonos y fondo NL: secciones propias con su selector de mes.", "link": "https://rp13588-eng.github.io/hycite-reportes/", "kpi": "CHASEP Global al 7 dic: $100,000 (+5.0%) · CHASEP: $70,000 (+4.0%) · MEJAB: $30,000 (+7.5%)"}
```

Las cifras de los ejemplos son ficticias.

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
