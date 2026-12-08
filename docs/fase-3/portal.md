# Tarjeta "Entrar al portal" (CHASEP interno 9:28 y día 1)

Cuando el portal Hycite pide iniciar sesión, la tarea deja esta tarjeta en vez del aviso "inicia sesión". Suena en el iPhone al llegar, trae el botón **Entrar al portal** (abre Jump Desktop) y queda **pendiente** hasta que Alejandro entra.

- **Tareas:** "CHASEP interno" (`trig_015894voRXKt5YPDJqeK9o2T`, lunes 9:28; con el reintento del 8-dic-2026, de lunes a sábado mientras no haya corte de la semana) y "Reporte HyCite" (`trig_01D3z4UH5P5QwgdVNyqFM4ec`, solo su Parte A del día 1).
- **Se cierra sola:** cuando llega una tarjeta `chasep_interno` (el corte de la semana o el cierre de mes). El Reporte HyCite y Compras no la cierran.
- **Una por día, una sola pendiente:** si Alejandro no entra, cada reintento deja la suya (`portal-<fecha>`), con su aviso y sus recordatorios. Al llegar la de un día nuevo, la anterior se cierra sola (en el detalle dice "Cerrada") y queda pendiente solo la más nueva; el corte cierra esa.
- **Recordatorios:** la app avisa otra vez a los 60 min y a las 3 h si sigue pendiente. Después sale en el resumen de las 6:00 hasta que se haga. La tarea ya no manda su recordatorio de los 60 min; su aviso de "dejé de esperar la sesión" sigue siendo una tarjeta de aviso.
- **Chrome al frente en el portal:** al llegar la tarjeta, y cada vez que se toca "Entrar al portal" (a cualquier hora), la Mac mini pone Chrome al frente en `distributors.hycite.com`, para que al entrar por Jump ya esté ahí. Lo hace el watcher; la tarea no cambia.
- **A mano:** en el detalle, "Marcar como hecha" (y el ✓ se puede quitar).
- **No cambia la espera de la tarea:** cuánto espera la sesión y cómo reintenta CHASEP interno y Compras lo decide cada tarea.

## Una sola vez en el iPhone: el atajo

El botón corre el atajo de iOS llamado exactamente `Entrar al portal`.

1. Abre **Atajos** y toca **+**.
2. Agrega la acción **Abrir app** y elige **Jump Desktop**.
3. Ponle de nombre `Entrar al portal` (igual, con mayúscula solo en la E) y guarda.

Si Atajos ofrece una acción propia de Jump Desktop para conectarse a una computadora, sirve en lugar de "Abrir app": lo que cuenta es el nombre del atajo.

## En 🖥 Workflow

Pega esto tal cual (un solo mensaje):

```text
Agrega la tarjeta "Entrar al portal" a dos tareas (aprobado por mí, 8-dic-2026). En CHASEP interno (trig_015894voRXKt5YPDJqeK9o2T) y en Reporte HyCite (trig_01D3z4UH5P5QwgdVNyqFM4ec), pega justo después del bloque «📲 Tarjetas de esta tarea · Fase 3» del inicio del prompt el bloque de abajo, tal cual. No quites ni cambies nada más del prompt ni de la skill. Regístralo en la bitácora y confírmame en una línea.

## 🔐 Tarjeta "Entrar al portal" (8-dic-2026; manda sobre lo que el bloque «📲 Tarjetas de esta tarea» dice del aviso de inicia sesión y de sus recordatorios)
Cuando el portal Hycite pida iniciar sesión (paso 3 de CHASEP interno; A3 de Reporte HyCite), en vez de la tarjeta de aviso `avisos-…` de "inicia sesión" deja UNA tarjeta del portal. Es una tarjeta como las de la sección "📲 MODO APP" de la skill whatsapp-chrome: su carpeta /Users/alejandrosepulveda/Claude/Reportes/salida/<id>/ con solo el <id>.meta.json.
- Antes revisa con `ls` (osascript) si esa carpeta ya existe con su meta. Si existe, no la repitas ni la reescribas.
- `id`: `portal-<AAAA-MM-DD>`, con la fecha CDMX de hoy (ej. portal-2026-12-14).
- `tipo`: portal.
- `titulo`: "🔐 Entra al portal Hycite".
- `fecha`: la hora CDMX de este momento, en ISO con zona.
- `archivos`: [].
- `kpi`: "<para qué> · ya está abierto en la Mac mini", con <para qué> = "Para CHASEP interno y Compras" (tarea CHASEP interno, cualquier día) o "Para el cierre de mes" (Reporte HyCite, día 1).
- No pongas `destinos`, `pie`, `texto_extra` ni `link`: la app pone el botón "Entrar al portal" y lo demás.
- No mandes el recordatorio de los 60 min: la app recuerda sola (a los 60 min y a las 3 h) mientras la tarjeta siga pendiente. El aviso de cuando dejas de esperar la sesión sí va, como tarjeta de aviso `avisos-…`, con el texto que diga el prompt.
- No la cierres, no la borres y no la vuelvas a escribir: la app la marca como hecha cuando llega la tarjeta del corte (`chasep_interno-…`).
- Lo demás no cambia: la ventana del portal abierta en la Mac, cómo detectas la sesión y cuánto la esperas, y los avisos `avisos-…` de fallas ("⚠️ … no salió completo").
```

## Ejemplo de meta

```json
{"id": "portal-2026-12-14", "tipo": "portal", "titulo": "🔐 Entra al portal Hycite", "fecha": "2026-12-14T09:30:00-06:00", "archivos": [], "kpi": "Para CHASEP interno y Compras · ya está abierto en la Mac mini"}
```

El link del botón no va en el meta: es el del tipo (`ATAJOS` en `worker/src/dashboards.ts`). Si un día el meta trae `link`, ese manda.

## Cómo confirmar la corrida

```bash
grep -E "CLASIFICADO portal-2026-12-14|ENVIADA portal-2026-12-14" ~/chasep-app/sync.log
```

```bash
cd ~/chasep-app/worker && npx wrangler d1 execute chasep-reportes --remote --command "select c.id, c.estado, c.recordatorios, d.marcado_en, d.marcado_por from cards c join card_destinos d on d.card_id = c.id where c.tipo = 'portal' order by c.creado desc limit 5"
```

`estado`: `por_reenviar` es pendiente y `reenviada` es hecha. `marcado_por`: `corte` (la cerró la llegada del corte) o `app` (a mano).
