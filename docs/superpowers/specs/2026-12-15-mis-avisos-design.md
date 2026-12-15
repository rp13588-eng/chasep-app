# Mis avisos (15-dic-2026, punto 6 de la Fila)

Pedido de Alejandro: avisos que configura él ("avísame si Henkem va abajo de 70 % del budget"): ver, cambiar y quitar.
Aprobó el diseño el 15-dic ("mis avisos si"); "Comparar fechas" queda en pausa.

## Para qué
Que la app le diga cuando un equipo cruza una cifra que a él le importa, sin tener que abrir cada reporte. Éxito: pone
el aviso una vez y le llega un push solo cuando hace falta. Fracaso aunque funcione: avisos repetidos todos los días,
avisos de prueba en su iPhone o una cifra distinta a la del reporte.

## Cómo lo usa
- **Ajustes › Mis avisos** (y la pantalla `#/mis-avisos`, también en los accesos rápidos del Inicio): la lista. Cada
  aviso en una línea ("Henkem · budget abajo de 70 %"), con interruptor (activo/pausado), Cambiar y Quitar, y debajo el
  último valor visto ("Último corte X10: 64 % · avisado 10 dic").
- **Nuevo aviso:** formulario corto: concepto, equipo (lista de los que existen para ese concepto), "abajo de" o
  "arriba de" y la cifra en %.
- **Desde Pregúntale:** "avísame si Henkem va abajo de 70 % del budget" → la respuesta trae la regla armada y el botón
  **Crear este aviso**. Nada se crea sin ese toque.

## Conceptos (todos en %)
| Concepto | Equipos | Valor | Dato nuevo |
|---|---|---|---|
| Budget | subterritorios y filas total del último corte de `hist_budget` | compras ÷ meta × 100 (igual que Líderes) | cada corte (`fecha` + `corte`) |
| Compras contra el año pasado | red (CHASEP Global, CHASEP, MEJAB), subterritorio, compañía | (m+p) ÷ (pm+pp) − 1, en % (igual que el Inicio y Pregúntale) | cada mes de `hist_hycite` |
| Financiamiento | red (`fin_territorio`) y subterritorio (Σ ord_fin ÷ Σ ord_tot de `fin_dist` por `hist_dist.sub`) | % | cada periodo |

Los nombres de equipos salen de D1; nunca van al repo.

## Cuándo avisa
- El cron (cada 10 min, `alCron`) revisa los avisos activos. Para cada uno toma el dato más reciente de su concepto.
- Avisa **una vez por corte o por mes**: si el dato más reciente cumple la condición y ese corte/mes aún no avisó.
  Un corte que no cumple no avisa; si el mes en curso se actualiza y empieza a cumplir, avisa esa vez y ya no repite
  en ese mes.
- En el silencio (22:00–6:00) no revisa: lo pendiente sale en la primera revisión después.
- Push: "🔔 Henkem · budget 64 %" / "Abajo de tu 70 % · corte X10", abre `#/mis-avisos`. Sale por `enviarATodos`.
- Si el equipo ya no existe en los datos, el aviso queda con nota "No encuentro a <equipo> en el último corte" y no avisa.

## Datos
- Migración 0023: `mis_avisos (id, concepto, por, equipo, condicion, cifra, activo, creado, ultimo_dato, ultimo_valor,
  ultimo_aviso, nota)`. `ultimo_dato` = el corte/mes del último aviso enviado.
- Rutas (sesión): `GET /mis-avisos` (lista + último valor), `GET /mis-avisos/equipos?concepto=` (para el formulario),
  `POST /mis-avisos`, `PATCH /mis-avisos/:id` (activo, condición, cifra, equipo), `DELETE /mis-avisos/:id`. Hasta 30
  avisos. Se valida que el equipo exista para ese concepto.
- Pregúntale: el esquema de respuesta suma `aviso: { pedido, concepto, por, equipo, condicion, cifra }`; el Worker lo
  valida contra los equipos que existen antes de devolverlo y la app pinta el botón.

## No toca
Pendientes, el resumen de las 6:00 ni Recordatorios (sesión chasep-app). Ni el watcher.

## Enfoques considerados
- **A (elegido): revisar en el cron cada 10 min** con el dato más reciente. Independiente de cómo entra cada fuente.
- B: revisar al entrar cada dato (`/ingest/historico`, financiero). Más inmediato, pero toca tres caminos de carga
  que no son míos y se pierde el "después del silencio".
- C: una tarea programada de Workflow que revise y deje tarjeta. Depende de la Mac y de Workflow; descartado.

## Decisiones mías (Alejandro puede corregir)
- Solo %; sin montos ni Icebreakers/Radiografía en esta versión.
- Una vez por corte/mes, no "cada vez que se actualiza".
- Máximo 30 avisos.
- En pantalla y en el push, cifras redondeadas a 1 decimal, igual que Líderes.
