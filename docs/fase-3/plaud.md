# Acciones Plaud (entregables listos) · BORRADOR

> **Borrador (14-dic-2026), maqueta en la rama `plaud-entregables`.** No se pega en Workflow hasta que Alejandro
> apruebe la maqueta y se publique la migración 0020 (tipo `plaud` y campo `acciones`) y el watcher que lo lee.

Alejandro (14-dic-2026): que la app haga con sus grabaciones de Plaud lo que hizo su asistente con la reunión del
14-dic. Ahí vio que le pidieron dos listas para el brindis y las preparó sin que él lo pidiera. Que no se envíe nada:
todo pasa por su OK.

- **Tarea:** "Acciones Plaud" (pausada desde el 6-dic; hoy sus notas llegan como avisos `avisos-plaud-…`).
- **Acciones previstas** (Alejandro, 14-dic: "que vengan también acciones previstas ya nada más para lanzar"): lo que
  nadie pidió, pero Claude ve que va a hacer falta (un recordatorio antes del evento, un agradecimiento, el seguimiento
  de un acuerdo). Van arriba, en "Listo para lanzar", con su porqué y el botón **Lanzar** (la hoja de compartir).
- **En la app:** tipo `plaud` ("Acciones Plaud", migración 0020), de solo lectura, en su propio botón de la bandeja.
  El detalle trae arriba "Lo que te pidieron". Cada acción muestra quién la pidió y para cuándo, y lleva un chip:
  "Listo para revisar" o "Falta". Debajo van sus entregables con estos botones:
  - **Abrir**;
  - **Copiar texto** (si trae borrador);
  - **Compartir…**: la hoja del sistema; Alejandro elige a quién o cancela;
  - **A Pendientes**: la acción pasa a su lista, con fecha si `para` es una fecha.

```markdown
## 🎙️ Acciones Plaud · entregables listos (manda sobre lo de Plaud de este prompt)
Por cada grabación nueva de Plaud deja UNA tarjeta en la app (tipo "plaud"), no un aviso. No mandes nada a nadie: ni WhatsApp, ni correo, ni mensajes. Todo lo revisa Alejandro.
1. **Lee la grabación** (resumen y transcripción) y saca cada cosa que le pidieron a Alejandro o que quedó a su cargo: qué es, quién lo pidió y para cuándo, si se dijo. No inventes pedidos ni fechas.
2. **Prepara el entregable** de cada una cuando se pueda armar con lo que ya hay: datos de sus reportes, sus correos, su Drive o lo que se dijo en la grabación. Por ejemplo, una lista en PDF, un resumen o un borrador de mensaje. Si un dato no está, no lo inventes: esa acción va como "falta" y dice qué hace falta.
3. **Deja la tarjeta** en ~/Claude/Reportes/salida/plaud-<AAAA-MM-DD-HHMM de la grabación>/: primero el meta y luego sus archivos (la minuta y los entregables). Si la carpeta ya tiene su meta, no la repitas.
   - `id`: `plaud-<AAAA-MM-DD-HHMM>`; `tipo`: "plaud"; `titulo`: "🎙️ <tema corto> · <DD-mmm>".
   - `archivos`: la minuta en PDF y luego cada entregable (nombres sin espacios).
   - `pie`: una línea con el tema de la reunión. `kpi`: "<n> acciones · <m> listas para revisar" (si hay previstas: "<p> listas para lanzar · <n> acciones").
   - `acciones`: una por pedido, en el orden en que salieron. Cada una lleva `texto` (≤ 200), `pidio` (≤ 80), `para` (AAAA-MM-DD o un texto corto como "esta semana") y `estado` ("listo" o "falta"). Si está lista: `entregables`, con los nombres de sus archivos en `archivos`, y/o `borrador`, el texto listo para copiar. Si falta: `falta`, qué hace falta (≤ 200).
   - Sin `destinos` y sin `link`.
4. **Adelántate (acciones previstas):** piensa qué va a necesitar Alejandro por lo que se habló aunque nadie lo haya pedido: un recordatorio antes de una fecha que se acordó, un agradecimiento a quien participó, el seguimiento de un compromiso, el aviso al equipo de una decisión. Déjalo listo para lanzar: el mensaje redactado (`borrador`) y/o el archivo. Va en `acciones` con `origen: "prevista"` y `por_que` (≤ 200: qué de la grabación lo hace necesario). Máximo 5 y solo las que de verdad sirvan; si no hay ninguna clara, no inventes.
5. Si la grabación no trae pedidos para Alejandro, deja la tarjeta con `acciones: []`, la minuta y `kpi`: "Sin pendientes para ti".
```

## Ejemplo de meta (datos ficticios)

```json
{"id": "plaud-2026-12-14-1621", "tipo": "plaud", "titulo": "🎙️ Coordinación del brindis · 14-dic", "fecha": "2026-12-14T16:21:00-06:00",
 "archivos": ["Minuta_2026-12-14_Coordinacion.pdf", "Lista_ingreso_por_apellido.pdf", "Lista_VIP.pdf"],
 "pie": "Reunión de coordinación: invitados VIP, presentación y logística del brindis.", "kpi": "4 acciones · 3 listas para revisar",
 "acciones": [
  {"texto": "Recordatorio del brindis a los invitados VIP", "origen": "prevista", "por_que": "El brindis es el viernes 18; conviene recordarlo el jueves.", "para": "2026-12-17", "estado": "listo", "borrador": "¡Hola! Te recordamos el brindis de mañana…"},
  {"texto": "Lista de ingreso por apellido para el brindis", "pidio": "Persona Uno", "para": "2026-12-18", "estado": "listo", "entregables": ["Lista_ingreso_por_apellido.pdf"]},
  {"texto": "Lista VIP con mesas", "pidio": "Persona Dos", "para": "2026-12-18", "estado": "listo", "entregables": ["Lista_VIP.pdf"]},
  {"texto": "Mensaje para confirmar asistencia de los VIP", "pidio": "Persona Uno", "para": "esta semana", "estado": "listo", "borrador": "Hola, te confirmo que estás en la lista VIP del brindis…"},
  {"texto": "Cotizar el audio para la presentación", "pidio": "Persona Dos", "estado": "falta", "falta": "No hay proveedores ni presupuesto en los reportes; dime con quién cotizar."}
 ]}
```

## Falta antes de publicar

- El watcher tiene que pasar `acciones` del meta al `/ingest` (`watcher/meta.py`), y hay que reiniciarlo.
- La migración 0020 en remoto, y avisarle a la sesión "dashboards" del campo nuevo del meta.
