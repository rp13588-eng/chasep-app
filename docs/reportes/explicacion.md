# Reportes con explicación (aprobada el 13-dic-2026; programada en la rama `explicacion`, sin publicar)

Encargo de Alejandro: que cada reporte llegue con 2 o 3 líneas de Claude Haiku que digan qué cambió y por qué. Usa la misma llave `ANTHROPIC_API_KEY` que Importantes. El ejemplo con datos reales no va aquí (el repo es público): se le mandó a Alejandro aparte.

## Regla principal: solo lo que está en el reporte
- Claude explica con los números que trae el reporte (y el corte anterior del mismo tipo). No agrega causas que el reporte no muestre.
- "Por qué" solo cuando el reporte lo desglosa. Ejemplo: "Forza bajó 12% por menos órdenes en Bosques" sale solo si el reporte trae las órdenes por sucursal. Si no las trae, Claude dice qué cambió y quién movió el total, sin inventar el motivo.
- Si no hay nada que explicar (un reporte sin cifras, o igual al anterior), no sale explicación.
- Lo que se le manda va como datos: Claude no sigue instrucciones escritas dentro del reporte.

## Qué reportes la llevan
| Tipo | Llega | Con qué compara |
|---|---|---|
| `budget` (miércoles X y domingo D) | ~9 al mes | el corte anterior (X contra D, D contra X) |
| `compras` | ~4 al mes | el corte anterior y el año pasado, que ya trae |
| `chasep_interno` | ~5 al mes | el corte anterior |
| `hycite` | ~4 al mes | el corte anterior |
| `icebreakers` | ~4 al mes | el mismo periodo de 2025, que ya trae |
| `bootcamp_corte` | ~4 al mes | el corte anterior |

No la llevan: TMR, invitaciones, grabaciones Zoom, avisos, el portal ni Smartick (no son cifras de negocio). Se puede sumar o quitar un tipo en una línea.

## De dónde salen los números
- De los archivos que la tarjeta ya trae en R2: el PNG del resumen (por ejemplo, "01 Global por subterritorio") o la primera página del PDF. Claude los lee directamente, sin pasarlos a texto.
- También el `kpi` y el `pie` del meta.json.
- Del corte anterior del mismo tipo se manda su `kpi` y su PNG de resumen, para decir qué cambió.
- Nada sale de otro lado: ni Drive ni el portal, y la tarea programada no cambia.

## Cómo funcionaría
1. Llega la tarjeta (`/ingest`). El cron siguiente (cada 10 min) la ve sin explicación y llama a `claude-haiku-5-5` con esfuerzo bajo y salida estructurada: `{ lineas: [2 o 3], cifras: [las cifras citadas, tal cual salen en el reporte] }`.
2. El Worker guarda las líneas en la tarjeta (columna nueva `cards.explicacion`, migración 0013). Si falla, lo reintenta hasta 3 veces y luego la deja sin explicación.
3. En la app, la explicación sale arriba del detalle de la tarjeta y como subtítulo en el inicio y la bandeja. Lleva un botón "No es correcto" que la oculta y la usa de ejemplo para la siguiente, igual que "No era" en Importantes.
4. No va en el pie que se reenvía por WhatsApp: es solo para Alejandro, salvo que él la copie.

## Costo estimado (Haiku 5.5: 0.10 USD por millón de tokens de entrada, 0.50 de salida)
- Por reporte: 2 imágenes (actual y anterior) ≈ 3,500 tokens, más texto e instrucciones ≈ 1,000, en total ~4,500 de entrada y ~500 de salida. Eso es ≈ 0.0007 USD.
- ~30 reportes al mes ≈ 0.02 USD. Con PDFs completos de varias páginas sigue abajo de 0.10 USD al mes.
- Junto con Importantes (~1 USD al mes), el tope mensual que puso Alejandro alcanza de sobra.

## Decisiones de Alejandro (13-dic-2026)
- Lista de tipos tal cual: Budget, Compras, CHASEP interno, HyCite, Icebreakers y Bootcamp.
- Solo en la app (detalle de la tarjeta); no va en el aviso del iPhone.

## Cómo quedó (rama `explicacion`)
- `worker/src/explicacion.ts`, tabla `card_explicacion` (migración 0013), en el cron después de Importantes. Hasta 3 reportes por vuelta, de los últimos 3 días, sin lo importado.
- Archivo que lee: la imagen del resumen ("global" o "resumen" en el nombre, hasta 3.5 MB), si no la primera imagen, si no el PDF (hasta 10 MB). Del corte anterior, el mismo criterio.
- Red contra cifras inventadas: cada número de 10 o más en las líneas tiene que estar en las cifras que Claude dijo leer, el KPI o el pie; si no, no se guarda y se reintenta (3 veces).
- `GET /cards/:id` trae `explicacion: { lineas, generado, opinion }` (solo la de la versión de archivos actual). `PATCH /cards/:id/explicacion { opinion: "no" | null }`: "No es correcto" / "Volver a mostrarla". Las 5 últimas marcadas como incorrectas del mismo tipo viajan como ejemplos.
- Pendiente para cuando se publique el inicio tipo Apple: la primera línea como subtítulo en el inicio.
