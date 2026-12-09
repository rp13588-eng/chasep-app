# Reporte de compras CHASEP (lunes a sábado, 17:52)

- **Tarea:** "Reporte Compras CHASEP", `trig_012CE4PTG9xzCkJgbVsEGtP9`.
- **Horario:** lunes a sábado, 17:52 CDMX (decisión de Alejandro, 8-dic-2026: más margen para entrar al portal, "toda la semana"). De martes a sábado solo deja tarjeta el día que hay corte nuevo; si no, termina en silencio.
- **Desde el 8-dic-2026:** el corte sale del corte del portal Hycite que publica "CHASEP interno" el lunes en la mañana o, si ese día Alejandro no entró al portal, la mañana en que entre (reintenta a las 9:28 hasta el sábado), y del cierre de mes del día 1. Ya no depende de un correo. Con una sola entrada de Alejandro al portal salen CHASEP interno y Compras; Compras no abre el portal ni pide sesión.
- **En 🖥 Workflow:** el prompt de la tarea se reemplazó completo el 8-dic-2026 y esa noche recibió los 2 cambios de `kpi` y `pie` (comprobado contra la tarea el 8-dic-2026, 20:20, después de los 17 cambios de la sesión "dashboards" que Workflow aplicó ese día). El texto lo preparó la sesión "dashboards" y vive en su carpeta, fuera de este repo: `~/dashboards-chasep/pruebas/bloque-compras-portal-workflow.md` (trae además una línea para el aviso de las 9:13 y otra para CHASEP interno). Aquí ya no hay bloque para pegar: el paso 9 del LEEME quedó sustituido.
- **Se pega junto con** el bloque de la tarjeta "Entrar al portal" ([`portal.md`](portal.md)); no se pisan y van en cualquier orden.

## Qué deja la tarea en la app

| Caso | Tarjeta |
|---|---|
| Día con corte nuevo del portal (lunes, o de martes a sábado si el lunes no hubo sesión) | `compras-<AAAA-MM-DD>` (la fecha del corte del portal), con PDF y HTML. |
| Cierre de mes | `compras-<AAAA-MM>` (el mes que cierra). Puede llegar el mismo día 1 a las 17:52, sin esperar al lunes. |
| Cierre y semanal el mismo día | Dos tarjetas `compras`. El cierre lleva en `link` la vista de ese corte (`…/reportes-chasep/#per=data%2Fcompras%2F<id>.json`) y va sin HTML. |
| Lunes sin corte del portal | Ninguna tarjeta (solo una alerta en la bitácora de Workflow). La app avisa "⚠️ No llegó Compras CHASEP" pasada su tolerancia: Alejandro pidió seguir viéndolo. |
| Martes a sábado sin corte | Nada: ni tarjeta ni alerta. La app no avisa (su horario en Ajustes › Horarios sigue siendo el lunes). |
| Falla, o distribuidores sin clasificar | Tarjeta de aviso `avisos-compras-<AAAA-MM-DD-HHMM>`. |

- **`kpi`:** el texto de "linea_redes" de ese corte en el JSON que imprime `build.py` (repo reportes-chasep), tal cual: "CHASEP Global al 7 dic: $… (±x%) · CHASEP: $… (±x%) · MEJAB: $… (±x%)" en un corte semanal y "CHASEP Global ene-nov: …" en un cierre de mes. Son las compras del año a la fecha de las tres redes del mismo corte, cada una con su variación contra el año anterior. La app pone en grande lo que va antes del primer " · ".
- **`pie`:** cuatro líneas: el título con la fecha del corte, `<periodo> vs <periodo_comparativo>`, la misma línea de las tres redes y "📄 PDF del corte (vista general)".
- **Si "linea_redes" no viene:** el `kpi` queda en "CHASEP Global <periodo>: $… (±x%)", el pie va en tres líneas, sin la de las redes, y sale además el aviso `avisos-compras-…` ("la tarjeta del corte <id> salió sin CHASEP y MEJAB por separado"). El corte sí se publica.
- **`texto_extra`:** una sola línea con los filtros del dashboard, tal cual la del ejemplo de abajo.
- **PDF:** una hoja, con `captura.py` sobre el link del corte. La caja del ranking enseña solo las primeras filas; el ranking completo va en el HTML y en el link.
- **HTML:** solo en el corte más nuevo y siempre con el link sin `#` (el archivo sin internet guarda el corte que abre el dashboard).
- **`link`:** la app lo agrega al final del pie y lo pone en "Abrir dashboard", con o sin `#per=…`.
- **Si Compras sale tarde** (otro día u otra hora), la tarjeta entra igual. En Estado cuenta, en amarillo ("llegó tarde"), para la corrida del lunes de esa semana.

## Ejemplos de meta

Corte semanal:

```json
{"id": "compras-2026-12-14", "tipo": "compras", "titulo": "🛒 Compras CHASEP · 14-dic", "fecha": "2026-12-14T18:10:00-06:00", "destinos": ["Reporte Compras CHASEP"], "archivos": ["Compras_CHASEP_2026-12-14.pdf", "Compras_CHASEP_2026-12-14.html"], "pie": "📊 *Reporte de compras CHASEP · corte 14 dic 2026*\nene-dic 2026 (al 14 dic) vs ene-dic 2025 (al 14 dic)\nCHASEP Global al 14 dic: $100,000 (+5.0%) · CHASEP: $70,000 (+4.0%) · MEJAB: $30,000 (+7.5%)\n📄 PDF del corte (vista general)", "texto_extra": "Filtros: *Periodo* (corte publicado, semana, mes, varios meses sumados, rango de mes a mes o año a la fecha; se compara contra el año pasado o contra el periodo anterior) · *Red* (CHASEP Global / CHASEP / MEJAB) · *Subterritorio* · *Compañía* · *Sucursal* · *Nivel* · *Distribuidor* · *Estado* · *Buscar distribuidor* (nombre o número). Puedes elegir varios a la vez y se suman como un grupo. *Rankings y alertas*: top y bottom 5, 10 o 20, quién subió y quién bajó (en dólares o en %), y semáforo azul / plateado / rojo que filtra la tabla al tocarlo. *Copiar link* comparte la vista tal como la tienes y *PDF de esta vista* la saca con la tabla completa. Botón \"Limpiar filtros\" para volver a todo. En el archivo sin internet no están el periodo *Semana* ni los cortes publicados anteriores; lo demás sí.", "link": "https://rp13588-eng.github.io/reportes-chasep/", "kpi": "CHASEP Global al 14 dic: $100,000 (+5.0%) · CHASEP: $70,000 (+4.0%) · MEJAB: $30,000 (+7.5%)"}
```

Cierre de mes que sale junto con un semanal (link al corte exacto, sin HTML):

```json
{"id": "compras-2026-12", "tipo": "compras", "titulo": "🛒 Compras CHASEP · cierre de diciembre 2026", "fecha": "2027-01-04T18:05:00-06:00", "destinos": ["Reporte Compras CHASEP"], "archivos": ["Compras_CHASEP_2026-12.pdf"], "pie": "📊 *Reporte de compras CHASEP · corte 31 dic 2026*\nene-dic 2026 vs ene-dic 2025\nCHASEP Global ene-dic: $100,000 (+5.0%) · CHASEP: $70,000 (+4.0%) · MEJAB: $30,000 (+7.5%)\n📄 PDF del corte (vista general)", "texto_extra": "Filtros: *Periodo* (corte publicado, semana, mes, varios meses sumados, rango de mes a mes o año a la fecha; se compara contra el año pasado o contra el periodo anterior) · *Red* (CHASEP Global / CHASEP / MEJAB) · *Subterritorio* · *Compañía* · *Sucursal* · *Nivel* · *Distribuidor* · *Estado* · *Buscar distribuidor* (nombre o número). Puedes elegir varios a la vez y se suman como un grupo. *Rankings y alertas*: top y bottom 5, 10 o 20, quién subió y quién bajó (en dólares o en %), y semáforo azul / plateado / rojo que filtra la tabla al tocarlo. *Copiar link* comparte la vista tal como la tienes y *PDF de esta vista* la saca con la tabla completa. Botón \"Limpiar filtros\" para volver a todo. En el archivo sin internet no están el periodo *Semana* ni los cortes publicados anteriores; lo demás sí.", "link": "https://rp13588-eng.github.io/reportes-chasep/#per=data%2Fcompras%2F2026-12.json", "kpi": "CHASEP Global ene-dic: $100,000 (+5.0%) · CHASEP: $70,000 (+4.0%) · MEJAB: $30,000 (+7.5%)"}
```

Las cifras de los ejemplos son ficticias.

## Cómo confirmar la corrida

```bash
grep -E "CLASIFICADO (compras|avisos-compras)-2026-12-14|ENVIADA (compras|avisos-compras)-2026-12-14|FALTA .*compras-2026-12-14" ~/chasep-app/sync.log
```

```bash
cd ~/chasep-app/worker && npx wrangler d1 execute chasep-reportes --remote --command "select id, tipo, estado, titulo, kpi, link from cards where id like 'compras-2026-12%' or id like 'avisos-compras-2026-12-14%'"
```
