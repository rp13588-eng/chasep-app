# Mis bonos y fondo NL (privado) · BORRADOR

> **Borrador (14-dic-2026).** Los comandos de hycite-reportes son los que propuso la sesión "dashboards"
> (`pdf_reporte.py` sin pág. 2, `mis_bonos.py`) y todavía no existen. No se pega en Workflow hasta que
> estén construidos y Alejandro dé su OK.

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
  - El PDF es el que saca `scripts/pdf_reporte.py` (ya solo trae la pág. 1).
  - `texto_extra`: el texto a) y la parte "Filtros: …" del d). Sin el texto b) "💰 Bonos y fondo NL".
  - `pie`: el texto c) sin " · Pág. 2: bonos y fondo NL".
  - En la parte "Filtros: …" quita la frase final "Bonos y fondo NL: secciones propias con su selector de mes."
- **Tarjeta privada, en la misma corrida y después de la del grupo:**
  - Corre `cd /home/claude/hycite-reportes && python3 -I scripts/mis_bonos.py --fecha <AAAA-MM-DD del corte>`. Deja en `out/` `Mis_Bonos_NL_<fecha>.pdf` y `Mis_Bonos_NL_<fecha>.html` e imprime la línea del `kpi` y el texto del `pie`.
  - Revisa con `ls` (osascript) /Users/alejandrosepulveda/Claude/Reportes/salida/bonos-<AAAA-MM-DD del corte>/. Si ya tiene su meta y sus dos archivos, no la repitas.
  - Si no, deja la tarjeta: `id` `bonos-<AAAA-MM-DD del corte>` (en el cierre: `bonos-cierre-<AAAA-MM>`), `tipo` "bonos", `titulo` "🔒 Mis bonos y fondo NL · <DD-mmm>" (en el cierre: "🔒 Mis bonos y fondo NL · Cierre <mmm-aaaa>"), `archivos` ["Mis_Bonos_NL_<fecha>.pdf", "Mis_Bonos_NL_<fecha>.html"], `pie` y `kpi` tal cual los imprime el comando. Sin `destinos`, sin `link` y sin `texto_extra`.
  - Nunca copies esos archivos a hycite-reportes/data, ni los subas a GitHub, ni los pongas en otra tarjeta.
  - Si el comando falla, la tarjeta del grupo sale igual (sin bonos) y va el aviso `avisos-interno-<AAAA-MM-DD-HHMM>`: "⚠️ Mis bonos y fondo NL no salieron: <motivo>".
- **Bitácora:** el evento "envio" de la privada va con destino "App → Mis bonos (privado)".
```

## Ejemplo de meta (cifras ficticias)

```json
{"id": "bonos-2026-12-14", "tipo": "bonos", "titulo": "🔒 Mis bonos y fondo NL · 14-dic", "fecha": "2026-12-14T10:20:00-06:00", "archivos": ["Mis_Bonos_NL_2026-12-14.pdf", "Mis_Bonos_NL_2026-12-14.html"], "pie": "🔒 *Mis bonos y fondo NL* · corte 14 dic 2026\nBono noviembre: $1,000 · Fondo NL: $2,000", "kpi": "Bono nov: $1,000 · Fondo NL: $2,000"}
```

## Cómo confirmar la corrida

```bash
grep -E "CLASIFICADO bonos-|ENVIADA bonos-" ~/chasep-app/sync.log | tail -4
```

```bash
cd ~/chasep-app/worker && npx wrangler d1 execute chasep-reportes --remote --command "select c.id, c.tipo, c.estado, (select count(*) from card_destinos d where d.card_id = c.id) as destinos from cards c where c.tipo = 'bonos' order by c.creado desc limit 3"
```

`estado` debe ser `aviso` y `destinos`, 0.
