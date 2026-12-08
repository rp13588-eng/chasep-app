# Reporte de compras CHASEP (lunes a sábado, 17:52)

- **Tarea:** "Reporte Compras CHASEP", `trig_012CE4PTG9xzCkJgbVsEGtP9`.
- **Horario:** lunes, 17:52 CDMX. Al pegar el bloque de dashboards pasa a **lunes a sábado, 17:52** (decisión de Alejandro, 8-dic-2026: más margen para entrar al portal, "toda la semana"). De martes a sábado solo deja tarjeta el día que hay corte nuevo; si no, termina en silencio.
- **Desde el 8-dic-2026:** el corte sale del corte del portal Hycite que publica "CHASEP interno" el lunes en la mañana o, si ese día Alejandro no entró al portal, la mañana en que entre (reintenta a las 9:28 hasta el sábado), y del cierre de mes del día 1. Ya no depende de un correo. Con una sola entrada de Alejandro al portal salen CHASEP interno y Compras; Compras no abre el portal ni pide sesión.
- **En 🖥 Workflow:** el prompt de la tarea se reemplaza completo. El texto lo preparó la sesión "dashboards" y vive en su carpeta, fuera de este repo: `~/dashboards-chasep/pruebas/bloque-compras-portal-workflow.md` (trae además una línea para el aviso de las 9:13 y otra para CHASEP interno). Aquí ya no hay bloque para pegar: el paso 9 del LEEME quedó sustituido.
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

- **PDF:** una hoja, con `captura.py` sobre el link del corte. La caja del ranking enseña solo las primeras filas; el ranking completo va en el HTML y en el link.
- **HTML:** solo en el corte más nuevo y siempre con el link sin `#` (el archivo sin internet guarda el corte que abre el dashboard).
- **`link`:** la app lo agrega al final del pie y lo pone en "Abrir dashboard", con o sin `#per=…`.
- **Si Compras sale tarde** (otro día u otra hora), la tarjeta entra igual. En Estado cuenta, en amarillo ("llegó tarde"), para la corrida del lunes de esa semana.

## Ejemplos de meta

Corte semanal:

```json
{"id": "compras-2026-12-14", "tipo": "compras", "titulo": "🛒 Compras CHASEP · 14-dic", "fecha": "2026-12-14T18:10:00-06:00", "destinos": ["Reporte Compras CHASEP"], "archivos": ["Compras_CHASEP_2026-12-14.pdf", "Compras_CHASEP_2026-12-14.html"], "pie": "📊 *Reporte de compras CHASEP · corte 14 dic 2026*\nene-dic 2026 (al 14 dic) vs ene-dic 2025 (al 14 dic)\n📄 PDF del corte (vista general)", "texto_extra": "Filtros: *Periodo* · *Red* (CHASEP Global / CHASEP / MEJAB) · *Subterritorio* · *Compañía* · *Sucursal* · *Nivel* · *Distribuidor* · *Estado* · *Buscar distribuidor* (nombre o número). Botón \"Limpiar filtros\" para volver a todo.", "link": "https://rp13588-eng.github.io/reportes-chasep/", "kpi": "Compras ene-dic 2026 (al 14 dic): $100,000 USD (+5.0% vs año anterior)"}
```

Cierre de mes que sale junto con un semanal (link al corte exacto, sin HTML):

```json
{"id": "compras-2026-12", "tipo": "compras", "titulo": "🛒 Compras CHASEP · cierre de diciembre 2026", "fecha": "2027-01-04T18:05:00-06:00", "destinos": ["Reporte Compras CHASEP"], "archivos": ["Compras_CHASEP_2026-12.pdf"], "pie": "📊 *Reporte de compras CHASEP · corte 31 dic 2026*\nene-dic 2026 vs ene-dic 2025\n📄 PDF del corte (vista general)", "texto_extra": "Filtros: *Periodo* · *Red* (CHASEP Global / CHASEP / MEJAB) · *Subterritorio* · *Compañía* · *Sucursal* · *Nivel* · *Distribuidor* · *Estado* · *Buscar distribuidor* (nombre o número). Botón \"Limpiar filtros\" para volver a todo.", "link": "https://rp13588-eng.github.io/reportes-chasep/#per=data%2Fcompras%2F2026-12.json", "kpi": "Compras ene-dic 2026: $100,000 USD (+5.0% vs año anterior)"}
```

Las cifras de los ejemplos son ficticias.

## Cómo confirmar la corrida

```bash
grep -E "CLASIFICADO (compras|avisos-compras)-2026-12-14|ENVIADA (compras|avisos-compras)-2026-12-14|FALTA .*compras-2026-12-14" ~/chasep-app/sync.log
```

```bash
cd ~/chasep-app/worker && npx wrangler d1 execute chasep-reportes --remote --command "select id, tipo, estado, titulo, kpi, link from cards where id like 'compras-2026-12%' or id like 'avisos-compras-2026-12-14%'"
```
