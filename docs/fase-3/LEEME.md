# Fase 3 · Qué pegar en 🖥 Workflow y en qué orden

Cada paso se pega tal cual en el chat 🖥 Workflow, de uno en uno. Espera su confirmación antes de pegar el siguiente. Workflow lee cada archivo de este repo (es público) y aplica solo lo que dice.

## 8-dic-2026: tarjeta "Entrar al portal"

Se pega cualquier día antes del lunes 14-dic a las 9:28, fuera de las corridas de CHASEP interno y Reporte HyCite. Antes, en el iPhone, crea el atajo `Entrar al portal` (pasos en `portal.md`).

**18. CHASEP interno y Reporte HyCite: la tarjeta del portal en vez del aviso "inicia sesión"**

El texto completo para pegar está en [`portal.md`](portal.md), sección "En 🖥 Workflow". Va entero en el mensaje: no se baja de ningún link.

Cómo se confirma: el lunes que falte la sesión llega la tarjeta "🔐 Entra al portal Hycite" con su aviso; al entrar y llegar el corte, queda como hecha sola.

**19. Compras desde el corte del portal y reintento toda la semana (antes del lunes 14-dic, 9:28)**

Lo preparó la sesión "dashboards": `~/dashboards-chasep/pruebas/bloque-compras-portal-workflow.md` (prompt completo de Reporte Compras CHASEP, una línea del aviso de las 9:13, y horario y dos textos de CHASEP interno). Cambia el horario de dos tareas: CHASEP interno y Compras pasan a lunes a sábado (9:28 y 17:52). Ojo: desde el día en que se pega, a las 17:52 Compras publica el corte del portal que falte y deja su tarjeta real. Se pega completo en Workflow; con el paso 18 va en cualquier orden. Qué deja en la app: `compras.md`.

## 7-dic-2026: el HTML del dashboard junto con el PDF

Se pega después de las 19:25 del lunes 7-dic, para no tocar las corridas de Compras, Bootcamp e Icebreakers de ese día. Vale para todas las tareas con dashboard: no se cambia ningún bloque.

**16. La skill, otra vez (HTML del dashboard en cada tarjeta)**

```text
Cambia la skill whatsapp-chrome (aprobado por mí, 7-dic-2026): cada tarjeta de un reporte con dashboard debe traer, además del PDF, el dashboard en un solo archivo .html que abre sin internet. Reemplaza la sección completa «📲 MODO APP», desde su título «## 📲 MODO APP · CHASEP Reportes …» hasta la línea «Alejandro reenvía cada tarjeta desde la app CHASEP Reportes y la palomea ahí.» incluida, por el bloque de código markdown de https://raw.githubusercontent.com/rp13588-eng/chasep-app/main/docs/fase-3/skill-whatsapp-chrome.md, tal cual. No cambies nada más de la skill ni de las tareas: lo que los bloques de Smartick y Radiografía dicen de copiar el index.html ya lo anula la skill. Luego prueba la herramienta una sola vez, sin dejar tarjeta ni escribir nada en la Mac: mkdir -p /home/claude/aj && cd /home/claude/aj && curl -sLO https://raw.githubusercontent.com/rp13588-eng/chasep-app/main/tools/autocontenido.py && python3 autocontenido.py "https://rp13588-eng.github.io/reportes-chasep/p/icebreakers/" /tmp/prueba.html. Regístralo en la bitácora y confírmame en una línea, con la última línea que imprimió la herramienta (OK … o ERROR …).
```

Cómo se confirma: la siguiente tarjeta con dashboard (Smartick, 21:45) llega con dos archivos, el PDF y el .html, y en el detalle el .html sale con "Incluir al reenviar" encendido.

**17. Reporte HyCite: un solo PDF (antes del jueves 10-dic, 10:49)**

El PDF del crecimiento lo hace `tools/hycite/pdf.py` y luego `ajustar.py`; ya no se captura el dashboard con `captura.py` (el dashboard va en la tarjeta como HTML).

```text
Deja un solo generador de PDF en el Reporte HyCite (aprobado por mí, 7-dic-2026): el de tools/hycite/pdf.py, pasado por ajustar.py; ya no se usa captura.py en esa tarea. Haz tres cosas: 1) en la skill whatsapp-chrome, reemplaza otra vez la sección completa «📲 MODO APP», desde su título hasta la línea «Alejandro reenvía cada tarjeta desde la app CHASEP Reportes y la palomea ahí.» incluida, por el bloque de código markdown de https://raw.githubusercontent.com/rp13588-eng/chasep-app/main/docs/fase-3/skill-whatsapp-chrome.md, tal cual (cambió la regla de formato del Reporte HyCite); 2) en la tarea Reporte HyCite (trig_01D3z4UH5P5QwgdVNyqFM4ec), reemplaza el bloque «📲 Tarjetas de esta tarea · Fase 3» del inicio del prompt por el bloque de código markdown de https://raw.githubusercontent.com/rp13588-eng/chasep-app/main/docs/fase-3/hycite.md, tal cual, sin tocar el resto del prompt; 3) en el repo reportes-chasep, en tools/ajustar/README.md, quita "Crecimiento HyCite" de la línea de captura.py. Regístralo en la bitácora y confírmame en una línea.
```

## Fase 2 (6-dic-2026): la app ya avisa sola, se quita el Recordatorio

**15. La skill, otra vez (sin Recordatorio)**

```text
Cambia la skill whatsapp-chrome (Fase 2 de CHASEP Reportes, aprobada por mí): la app ya me avisa sola en el iPhone y la Mac, así que se quita el Recordatorio "Abre CHASEP Reportes". Reemplaza la sección completa «📲 MODO APP», desde su título «## 📲 MODO APP · CHASEP Reportes …» hasta la línea «Alejandro reenvía cada tarjeta desde la app CHASEP Reportes y la palomea ahí.» incluida, por el bloque de código markdown de https://raw.githubusercontent.com/rp13588-eng/chasep-app/main/docs/fase-3/skill-whatsapp-chrome.md, tal cual. No cambies nada más de la skill ni de las tareas: lo que sus bloques digan de "con Recordatorio" ya lo anula la skill. No borres la lista "📤 Reportes por enviar" ni sus recordatorios. Regístralo en la bitácora y confírmame en una línea.
```

## Hoy, en este orden

**1. La skill (vale para todas las tareas)**

```text
Cambia la skill whatsapp-chrome (Fase 3 de CHASEP Reportes, aprobada por mí). Reemplaza la sección completa «🚫 MODO PENDIENTES», desde su título hasta la línea «Alejandro reenvía cada carpeta desde su iPhone con el atajo…» incluida, por el bloque de código markdown de https://raw.githubusercontent.com/rp13588-eng/chasep-app/main/docs/fase-3/skill-whatsapp-chrome.md, tal cual. No cambies nada más de la skill. Regístralo en la bitácora y confírmame en una línea.
```

**2. Corte budget (hoy 17:05)**

```text
En la tarea Corte budget domingo y miércoles (trig_01PbrVHebAQVbd7mGMuv2QKN), pega al inicio del prompt el bloque de código markdown de https://raw.githubusercontent.com/rp13588-eng/chasep-app/main/docs/fase-3/budget.md, tal cual. No quites ni cambies nada más del prompt. Regístralo en la bitácora y confírmame en una línea.
```

**3. The Mentor's Room (cada 3 h desde las 9:40)**

```text
En la tarea The Mentor's Room · tarea única (trig_01B5uDsgZ9g2nDRNwPNEkb4D), pega al inicio del prompt el bloque de código markdown de https://raw.githubusercontent.com/rp13588-eng/chasep-app/main/docs/fase-3/tmr.md, tal cual. No quites ni cambies nada más del prompt. Regístralo en la bitácora y confírmame en una línea.
```

**4. Smartick (hoy 21:39)**

```text
En la tarea Smartick (trig_01VCchGrXT7w78gjGwKiaY52), pega al inicio del prompt el bloque de código markdown de https://raw.githubusercontent.com/rp13588-eng/chasep-app/main/docs/fase-3/smartick.md, tal cual. No quites ni cambies nada más del prompt. Regístralo en la bitácora y confírmame en una línea.
```

**5. Quincena (antes del 14-dic; hoy no correría: está sin la Mac y sin conectores)**

```text
Lee https://raw.githubusercontent.com/rp13588-eng/chasep-app/main/docs/fase-3/quincena.md. La Quincena que corre el 14-dic (trig_01KTJt779iohtMvnRgpiKPZV) se movió a un canal el 1-dic y quedó sin la Mac mini, sin conectores y sin modelo; tú no la ves. Haz esto: 1) reactiva la vieja (trig_01Dsf5jcqLySSYEhqpd52so5) con el mismo horario, ligada a la Mac mini y con sus conectores (si no se deja, crea una igual a la vieja); 2) pega al inicio de su prompt el bloque de código markdown de ese archivo, tal cual; 3) confírmame que quedó activa, en la Mac mini, a las 16:56 de los días 14, 18 y fin de mes. Regístralo en la bitácora.
```

Después, la del canal (`trig_01KTJt779iohtMvnRgpiKPZV`) se pausa para que no corran dos. Si Workflow no la ve, la pausas en la app de Claude.

## Antes del lunes 7-dic

**6. CHASEP interno (lunes 9:28)**

```text
En la tarea CHASEP interno (trig_015894voRXKt5YPDJqeK9o2T), pega al inicio del prompt el bloque de código markdown de https://raw.githubusercontent.com/rp13588-eng/chasep-app/main/docs/fase-3/chasep-interno.md, tal cual. No quites ni cambies nada más del prompt. Regístralo en la bitácora y confírmame en una línea.
```

**7. Radiografía (diario 10:40)**

```text
En la tarea Radiografía Hycite (trig_019C97kfvreh4pSCeetwsXkz), pega al inicio del prompt el bloque de código markdown de https://raw.githubusercontent.com/rp13588-eng/chasep-app/main/docs/fase-3/radiografia.md, tal cual. No quites ni cambies nada más del prompt. Regístralo en la bitácora y confírmame en una línea.
```

**8. Icebreakers (lunes a sábado 11:25 y 19:25)**

```text
En la tarea Icebreakers CHASEP + MEJAB (trig_013qfyjtt4vjqdSthQHGSYuA), pega al inicio del prompt el bloque de código markdown de https://raw.githubusercontent.com/rp13588-eng/chasep-app/main/docs/fase-3/icebreakers.md, tal cual. No quites ni cambies nada más del prompt. Regístralo en la bitácora y confírmame en una línea.
```

**9. Compras CHASEP (lunes 17:52)** · sustituido el 8-dic-2026: no se vuelve a pegar. El prompt de Compras se reemplaza completo con el texto de la sesión "dashboards" (ver `compras.md`); el link de abajo ya no trae bloque.

```text
En la tarea Reporte Compras CHASEP (trig_012CE4PTG9xzCkJgbVsEGtP9), pega al inicio del prompt el bloque de código markdown de https://raw.githubusercontent.com/rp13588-eng/chasep-app/main/docs/fase-3/compras.md, tal cual. No quites ni cambies nada más del prompt. Regístralo en la bitácora y confírmame en una línea.
```

**10. I-TEAM Bootcamp (lunes 18:40)**

```text
En la tarea I-TEAM Bootcamp · corte semanal (trig_017sXpGAambPJG8zWCut41QH), pega al inicio del prompt el bloque de código markdown de https://raw.githubusercontent.com/rp13588-eng/chasep-app/main/docs/fase-3/bootcamp.md, tal cual. No quites ni cambies nada más del prompt. Regístralo en la bitácora y confírmame en una línea.
```

## Antes del martes 8-dic

**11. TMR recordatorio del martes (pasa de 9:45 a 9:00)**

```text
En la tarea The Mentor's Room · recordatorio martes al grupo (trig_011nbrEnBSubCwvJWTinskm4), pega al inicio del prompt el bloque de código markdown de https://raw.githubusercontent.com/rp13588-eng/chasep-app/main/docs/fase-3/tmr-recordatorio.md, tal cual. No quites ni cambies nada más del prompt. Cambia su horario a los martes a las 9:00 CDMX (CRON_TZ=America/Mexico_City 0 9 * * 2) y su nombre a "… recordatorio martes 9:00 al grupo"; confírmame que quedó ligada a la Mac mini. Regístralo en la bitácora y confírmame en una línea.
```

## Después

**12. Reporte HyCite (jueves 10-dic, 10:49)**

```text
En la tarea Reporte HyCite (trig_01D3z4UH5P5QwgdVNyqFM4ec), pega al inicio del prompt el bloque de código markdown de https://raw.githubusercontent.com/rp13588-eng/chasep-app/main/docs/fase-3/hycite.md, tal cual. No quites ni cambies nada más del prompt. Regístralo en la bitácora y confírmame en una línea.
```

**13. Proyecto KOF (1-ene, 8:49)**

```text
En la tarea Reunión mensual Proyecto KOF (trig_012J11NyCHU3zVKhmTAKkiFX), pega al inicio del prompt el bloque de código markdown de https://raw.githubusercontent.com/rp13588-eng/chasep-app/main/docs/fase-3/kof.md, tal cual. No quites ni cambies nada más del prompt. Regístralo en la bitácora y confírmame en una línea.
```

**14. Tareas que se quedan pausadas, sin bloque**

```text
Confírmame que estas tareas siguen pausadas y no les pegues nada: Buenos días/agenda, Correos importantes (8:30 y 13/19), Tablero de pendientes de WhatsApp, Acciones Plaud (ejecutor), Respuestas de correo G# y Brindis (invitaciones). Si alguna está activa, dime cuál antes de pausarla. Regístralo en la bitácora.
```

## Sin bloque: se quedan pausadas

Buenos días/agenda, Correos importantes, Tablero de pendientes, Acciones Plaud (ejecutor), Respuestas de correo G# y Brindis (invitaciones). Ninguna vuelve a usar WhatsApp. Si alguna corre, la skill la deja sin enviar nada y lo suyo va a Avisos. Las notas de Plaud, si vuelven, van a Avisos.

Mientras una tarea activa no tenga su bloque, la skill igual la deja en la app, con un tipo y un pie genéricos.

## Ids de las tarjetas

| tipo | id | ejemplo |
|---|---|---|
| budget | `budget-<L>-<AAAA-MM-DD>` | `budget-D-2026-12-06` |
| quincena | `quincena-<AAAA-MM-DD de la columna>`; aguinaldo: `quincena-aguinaldo-<AAAA>` | `quincena-2026-12-15` |
| smartick | `smartick-<AAAA-MM-DD>` | `smartick-2026-12-06` |
| tmr_ponentes | `tmr_ponentes-<AAAA-MM-DD de la sesión>-<Nombre_Apellido>-<kind>` | `tmr_ponentes-2026-12-15-Ana_Torres-jueves` |
| kof | `kof-<AAAA-MM-DD>` | `kof-2027-01-01` |
| avisos | `avisos-<tarea>-<AAAA-MM-DD-HHMM>` | `avisos-budget-2026-12-06-1712` |
| otros | `otros-<tarea>-<AAAA-MM-DD-HHMM>` | `otros-hycite-2026-12-07-1043` |

`<tarea>` es una palabra: budget, bootcamp, tmr, tmrrec (recordatorio del martes), smartick, compras, interno, hycite, icebreakers, radiografia, quincena, kof o plaud (notas de Plaud, siempre como aviso).

## Cómo se confirma cada corrida

1. En `~/chasep-app/sync.log`: `CLASIFICADO <id>.meta.json` y luego `ENVIADA <id>`. Si sale `FALTA`, un archivo no llegó en 10 min.
2. En D1: `select id, tipo, estado, titulo from cards where id = '<id>'`.
3. En la app: destinos, pie y archivos.
