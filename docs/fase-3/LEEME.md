# Fase 3 · Qué pegar en 🖥 Workflow y en qué orden

Cada paso se pega tal cual en el chat 🖥 Workflow, de uno en uno. Espera su confirmación antes de pegar el siguiente. Workflow lee cada archivo de este repo (es público) y aplica solo lo que dice.

## Hoy, antes de las 17:05

**1. La skill** (vale para todas las tareas):

```text
Cambia la skill whatsapp-chrome (Fase 3 de CHASEP Reportes, aprobada por mí). Reemplaza la sección completa «🚫 MODO PENDIENTES», desde su título hasta la línea «Alejandro reenvía cada carpeta desde su iPhone con el atajo…» incluida, por el bloque de código markdown de https://raw.githubusercontent.com/rp13588-eng/chasep-app/main/docs/fase-3/skill-whatsapp-chrome.md, tal cual. No cambies nada más de la skill. Regístralo en la bitácora y confírmame en una línea.
```

**2. Corte budget** (corre hoy a las 17:05):

```text
En la tarea Corte budget domingo y miércoles (trig_01PbrVHebAQVbd7mGMuv2QKN), pega al inicio del prompt el bloque de código markdown de https://raw.githubusercontent.com/rp13588-eng/chasep-app/main/docs/fase-3/budget.md, tal cual. No quites ni cambies nada más del prompt. Regístralo en la bitácora y confírmame en una línea.
```

## Antes del 14-dic (mejor hoy)

**3. Quincena** (hoy no correría: está sin la Mac y sin conectores):

```text
Lee https://raw.githubusercontent.com/rp13588-eng/chasep-app/main/docs/fase-3/quincena.md. La Quincena que corre el 14-dic (trig_01KTJt779iohtMvnRgpiKPZV) se movió a un canal el 1-dic y quedó sin la Mac mini, sin conectores y sin modelo; tú no la ves. Haz esto: 1) reactiva la vieja (trig_01Dsf5jcqLySSYEhqpd52so5) con el mismo horario, ligada a la Mac mini y con sus conectores (si no se deja, crea una igual a la vieja); 2) pega al inicio de su prompt el bloque de código markdown de ese archivo, tal cual; 3) confírmame que quedó activa, en la Mac mini, a las 16:56 de los días 14, 18 y fin de mes. Regístralo en la bitácora.
```

Después, la del canal (`trig_01KTJt779iohtMvnRgpiKPZV`) se pausa para que no corran dos. Si Workflow no la ve, la pausas en la app de Claude, o me lo pides y lo hago desde aquí.

## Las demás tareas

Van en el orden de su siguiente corrida. Cada una se pega igual que el paso 2, con su archivo:

| Orden | Tarea | Archivo | Siguiente corrida |
|---|---|---|---|
| 4 | The Mentor's Room · tarea única | `tmr.md` | hoy, cada 3 h (9:40 a 21:40) |
| 5 | Smartick | `smartick.md` | hoy 21:39 |
| 6 | CHASEP interno | `chasep-interno.md` | lunes 9:28 |
| 7 | Radiografía | `radiografia.md` | lunes 10:40 |
| 8 | Icebreakers | `icebreakers.md` | lunes 11:25 |
| 9 | Compras CHASEP | `compras.md` | lunes 17:52 |
| 10 | I-TEAM Bootcamp | `bootcamp.md` | lunes 18:40 |
| 11 | TMR recordatorio del martes | `tmr-recordatorio.md` | martes 8-dic, 9:00 (hoy dice 9:45: se adelanta al pegarlo) |
| 12 | Reporte HyCite | `hycite.md` | jueves 10-dic, 10:49 |
| 13 | Proyecto KOF | `kof.md` | 1-ene, 8:49 |

Ya están todos.

## Sin bloque: se quedan pausadas

Buenos días/agenda, Correos importantes, Tablero de pendientes, Acciones Plaud (ejecutor), Respuestas de correo G# y Brindis (invitaciones). Ninguna vuelve a usar WhatsApp. Si alguna corre, la skill la deja sin enviar nada y lo suyo va a Avisos.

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
