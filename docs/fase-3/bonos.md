# Mis bonos y fondo NL (privado)

> **Se pega en Workflow el mismo día en que se publiquen las dos ramas `bonos-privado`:** la de chasep-app y la de
> hycite-reportes (commit 3b6cf5e de la sesión "dashboards", 14-dic-2026). Si el código de hycite-reportes sale
> antes, la tarea con el texto viejo todavía podría mandar al grupo el mensaje b) con lo que lea de `out/privado.json`.

Alejandro (14-dic-2026): "quiero que mis bonos y mi fdt estén en un archivo y html aparte y que sea privado.
Ese nunca quiero que se comparta con los equipos en ningún reporte". FDT = fondo Network Leader.

- **Tareas:** "CHASEP interno" (`trig_015894voRXKt5YPDJqeK9o2T`, corte semanal) y "Reporte HyCite" (parte A,
  cierre de mes `chasep_interno-cierre-<AAAA-MM>`, ver [`hycite.md`](hycite.md)).
- **En la app:** tipo `bonos` ("Mis bonos y fondo NL", migración 0018). De solo lectura: sin destinos aunque el
  meta traiga alguno, sin Reenviar, sin "Guardar en Fotos" y fuera de Pregúntale (`worker/src/privado.ts`).
- **Se pega en Workflow** después del bloque de [`chasep-interno.md`](chasep-interno.md) y, para el cierre,
  después del de [`hycite.md`](hycite.md).

```markdown
## 🔒 Bonos y fondo NL: privados (14-dic-2026; manda sobre lo de bonos de este prompt)
Los bonos y el fondo NL de Alejandro nunca van en lo que se reenvía al grupo "CHASEP interno": ni en el PDF, ni en el texto, ni en el HTML del dashboard. Van solo en su tarjeta privada.
- **Tarjeta del grupo (`chasep_interno-…`):**
  - El PDF es el que saca `scripts/pdf_reporte.py`: ya trae solo una página, sin bonos ni fondo. `build_data.py` y `parse_bonos.py` se corren igual que antes; lo privado queda en `out/`, que nunca se sube a GitHub (el commit sigue siendo solo de `data/`).
  - `texto_extra`: el texto a) y la parte "Filtros: …" del d). Sin el texto b) "💰 Bonos y fondo NL".
  - `pie`: el texto c) sin " · Pág. 2: bonos y fondo NL".
  - En la parte "Filtros: …" quita la frase final "Bonos y fondo NL: secciones propias con su selector de mes."
- **Tarjeta privada, en la misma corrida y después de la del grupo:**
  - Después de `pdf_reporte.py`, corre `cd /home/claude/hycite-reportes && python3 -I scripts/mis_bonos.py`. Deja en `out/` `Mis_Bonos_NL_<fecha del corte>.html` (abre sin internet) y `Mis_Bonos_NL_<fecha del corte>.pdf`, e imprime una línea JSON: {"html": …, "pdf": …, "kpi": …, "pie": …}. Los avisos de validación del corte también van ahí.
  - Revisa con `ls` (osascript) /Users/alejandrosepulveda/Claude/Reportes/salida/bonos-<AAAA-MM-DD del corte>/. Si ya tiene su meta y sus dos archivos, no la repitas.
  - Si no, deja la tarjeta: `id` `bonos-<AAAA-MM-DD del corte>` (en el cierre: `bonos-cierre-<AAAA-MM>`), `tipo` "bonos", `titulo` "🔒 Mis bonos y fondo NL · <DD-mmm>" (en el cierre: "🔒 Mis bonos y fondo NL · Cierre <mmm-aaaa>"), `archivos` ["Mis_Bonos_NL_<fecha>.pdf", "Mis_Bonos_NL_<fecha>.html"], `pie` y `kpi` tal cual vienen en esa línea JSON. Sin `destinos`, sin `link` y sin `texto_extra`.
  - Nunca copies esos archivos a hycite-reportes/data, ni los subas a GitHub, ni los pongas en otra tarjeta.
  - Si el comando falla (por ejemplo "ERROR: falta out/privado.json"), la tarjeta del grupo sale igual (sin bonos) y va el aviso `avisos-interno-<AAAA-MM-DD-HHMM>`: "⚠️ Mis bonos y fondo NL no salieron: <motivo>".
- **Bitácora:** el evento "envio" de la privada va con destino "App → Mis bonos (privado)".
```

## Ejemplo de meta (cifras ficticias)

```json
{"id": "bonos-2026-12-14", "tipo": "bonos", "titulo": "🔒 Mis bonos y fondo NL · 14-dic", "fecha": "2026-12-14T10:20:00-06:00", "archivos": ["Mis_Bonos_NL_2026-12-14.pdf", "Mis_Bonos_NL_2026-12-14.html"], "pie": "💰 Mis bonos y fondo NL · Corte al 14 de diciembre 2026\nBono noviembre 2026: $1,000 MXN (vs $900 de noviembre 2025)\nEstimado diciembre: $1,100 MXN\nAño 2026: $12,000 MXN (+5% vs ene–nov 2025)\nFondo NL al cierre de noviembre 2026: $2,000 MXN · entró $100 este mes", "kpi": "Bono noviembre: $1,000 MXN · Fondo NL: $2,000 MXN"}
```

## Cómo confirmar la corrida

```bash
grep -E "CLASIFICADO bonos-|ENVIADA bonos-" ~/chasep-app/sync.log | tail -4
```

```bash
cd ~/chasep-app/worker && npx wrangler d1 execute chasep-reportes --remote --command "select c.id, c.tipo, c.estado, (select count(*) from card_destinos d where d.card_id = c.id) as destinos from cards c where c.tipo = 'bonos' order by c.creado desc limit 3"
```

`estado` debe ser `aviso` y `destinos`, 0.
