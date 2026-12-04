# CHASEP Reportes · Paso 1: diagnóstico, plan y decisiones

**Fecha:** 3-dic-2026 · **Estado:** aprobado el 3-dic-2026 con cambios (ver `PLAN.md`) · **Proyecto:** PWA personal de Alejandro Sepúlveda (CHASEP 13588)

## 0. En corto

- La cuenta de automatización de WhatsApp está suspendida. WhatsApp Web pide el QR desde el 3-dic a las 9:09 CDMX, así que las tareas programadas ya no pueden enviar.
- **CHASEP Reportes** recibe en iPhone y Mac todo lo que esas tareas mandaban: PDF, PNG, pies de texto y KPI. Alejandro lo reenvía a mano con un toque y recibe un aviso con cada envío nuevo.
- Hallazgos del diagnóstico:
  - Casi todo cae en `~/Claude/WhatsApp/salida`.
  - Falta vigilar `~/Claude/Reportes/salida`, que es donde cae el budget.
  - Varios tipos de la tabla no dejan archivos en disco.
- Hay 3 diseños de bandeja; recomiendo el **A · Mosaico F**.
- Para arrancar hacen falta **6 decisiones** (sección 6). Todavía no se ha creado nada: ni repo, ni cuenta, ni instalaciones.

## 1. Decisiones ya tomadas (encargo original)

- **Usuario y equipos:** un solo usuario. iPhone ("Agregar a pantalla de inicio") y Mac ("Agregar al Dock"), con avisos en ambos.
- **Hosting:** GitHub Pages, repo público `rp13588-eng/chasep-app`.
- **Backend gratis en Cloudflare:**
  - 1 Worker: API, avisos, página de Vanessa y cron.
  - D1: índice, ajustes y suscripciones.
  - R2: archivos. Se guarda todo y no se borra nunca.
- **Seguridad:**
  - Bloqueo con Face ID / Touch ID (passkey verificada por el Worker).
  - Sin sesión no se escribe en la API.
  - Los archivos se sirven por links largos imposibles de adivinar.
- **Avisos:** una tarjeta por envío. Silencio de 22:00 a 7:00 CDMX, con un solo aviso agrupado a las 7:00.
- **Importación:** últimos 30 días.
- **Reenviar:**
  - Abre el menú Compartir del sistema con los archivos y copia el pie al portapapeles.
  - Si no se puede compartir, descarga los archivos.
  - Nunca usa links wa.me.
- **Diseño:** azul CHASEP, blanco y plateado. Nunca dorado.

## 2. Diagnóstico

### a) Inventario de 30 días (3-nov a 3-dic)

| Carpeta | Archivos | Peso | Qué hay |
|---|---|---|---|
| `~/Claude/WhatsApp/salida` | 214 | 252 MB | **Aquí cae casi todo.** 42 reportes reales (21 MB) y 172 invitaciones Brindis/Cena VIP (231 MB) |
| `~/Claude/WhatsApp/Reportes-Budget` | 9 | 6 MB | PNG de Global Subterritorios (D/X) y el PDF D29 |
| `~/Claude/Bootcamp`, `Icebreakers`, `Smartick` | 766 | 207 MB | Casi todo son copias del repo reportes-chasep (web, fuentes, videos); se ignoran |
| `~/Claude/Mentors-Room` y `~/whatsapp-mcp/tmr-flyers` | 13 | 20 MB | PDF y flyers de TMR |
| `~/Claude/hycite_corte` | 11 | 1 MB | 10 JSON y `bono_202610.pdf` |
| `~/Claude/Budget-CHASEP` | 5 | 86 KB | Solo scripts y estado |
| `~/Claude/Quincenas`, `~/Claude/Compras` | — | — | No existen |
| **Total** | **1018** | **486 MB** | Lo útil son unos 50–75 MB al mes: el R2 gratis (10 GB) alcanza para años |

**Fuera de la lista:** `~/Claude/Reportes/salida` (23 MB). Ahí quedó el corte X02 del 3-dic: 7 PNG y 2 PDF.

### b) Budget lunes/jueves

- No existe ninguna tarea así, ni en la Mac ni en la nube.
- Solo hay un PNG suelto de un jueves: `V3_Global_Subterritorios_J19.png`, del 19-nov.
- No aparece el proyecto "Seguimiento Budget".
- Las tareas locales de `~/Claude/Scheduled` son viejas (jul-2026, Zapier/Drive).
- Los cortes reales son los de **domingo (D)** y **miércoles (X)**:
  - corren en la Mac mini;
  - generan 7 PNG (el global y uno por subterritorio) y 2 PDF;
  - van a **LÍDERES BUDGET - POR 88% CRECIMIENTO**.

### c) Las corridas de ~5 segundos

En las tareas ligadas a la Mac, la nube solo registra el arranque (4–6 s); el trabajo corre después en la Mac.

- **Bootcamp del 30-nov: salió bien.** Los archivos se crearon a las 18:46 y se enviaron a las 19:00 a Claude Report y a los 3 grupos.
- **Budget X del 2-dic: sí falló.**
  - HEALTHY tuvo $0 de compras y eso provocó una división entre cero (17:08, reintentos a las 18:10 y 18:13).
  - Ya está corregido en `generar.py` y `hacer_xlsx.py`.
  - El X02 se regeneró el 3-dic (18:28–18:38) en `~/Claude/Reportes/salida`, pero **nunca se envió** porque WhatsApp ya pedía el QR.

### d) Tabla de tipos contra los archivos reales

| Tipo | Archivos reales | Estado |
|---|---|---|
| CHASEP interno | `Reporte_CHASEP_interno_<periodo>.pdf` | ✅ |
| Icebreakers | `Icebreakers_CHASEP_MEJAB_corte_<fecha>.pdf` | ✅ |
| Radiografía | `Radiografia_CHASEP_corte_<periodo>.pdf` | ✅ |
| Smartick | `Smartick_<fecha>.pdf` / `.html` + `resumen.txt` | ✅ |
| I-TEAM Bootcamp corte | `Bootcamp_corte_<fecha>[_2].png` + `Bootcamp_reporte_<fecha>.pdf` | ✅ Los repetidos entre carpetas se eliminan por contenido |
| Bootcamp registrados | `Bootcamp_registrados_<fecha>.pdf` | ✅ |
| Budget D/X | `V3_Global_Subterritorios_*.png`, `Corte_Budget_CHASEP_*.pdf` | ⚠️ El X02 cayó en `~/Claude/Reportes/salida`, fuera de la lista y con nombres nuevos (`01 Global por subterritorio X02.png`…). El pie no se guarda en disco |
| Reporte HyCite | `Reporte_Hycite_CHASEP_<fecha>.pdf` y `Compras_HyCite_CHASEP_…_<fecha>.pdf` | ⚠️ Hay dos familias de PDF, y además copias dentro de repos que se ignoran |
| TMR | `The_Mentors_Room_<fecha>_<ponente>.pdf`, `Flyer_<ponente>_<fecha>.png`, `tmr-<fecha>.png`, `<fecha>.png` | ⚠️ Usa 3 formatos de nombre. El recordatorio y los mensajes a ponentes son solo texto |
| Quincena | `Nomina_<fecha>_CHASEP.pdf/.png`, `Gastos_<fecha>_CHASEP.pdf/.png` | ⚠️ Cae en `salida` porque no existe `~/Claude/Quincenas` |
| Compras CHASEP | — | ❌ Su prompt dice que deja `Compras_CHASEP_<id>.pdf` en salida; nunca ha aparecido |
| Proyecto KOF | — | ❌ No hay ningún archivo en disco |
| Avisos para mí | — | ❌ Son solo texto y no dejan archivo |
| Budget lunes/jueves | — | ❌ No existe |
| **No están en la tabla** | `Invitacion_Brindis_*.png`, `Invitacion_Cena_VIP_*.png` (172) y Acciones Plaud | Van a terceros (personas individuales) |

Hoy no existe ningún `<envío>.meta.json`. Es lo esperado: entra con la Fase 3.

## 3. Plan por fases

Al terminar cada fase reporto en 10 líneas o menos: qué hice, cómo lo probé y qué falta. Pido OK antes de empezar la siguiente.

### Paso 2 · Cuenta de Cloudflare (~10 min, la crea Alejandro)

1. Alejandro se da de alta gratis en dash.cloudflare.com y verifica su correo. Yo lo guío pantalla por pantalla, sin meter datos de pago.
2. Se activa R2.
   - Suele pedir tarjeta, aunque no cobra nada hasta 10 GB ([precios R2](https://developers.cloudflare.com/r2/pricing/)).
   - Plan B sin tarjeta: Workers KV (1 GB en total, máximo 25 MB por archivo).
3. Yo instalo node, wrangler y gh con Homebrew.
4. Alejandro corre `wrangler login` y `gh auth login` (son sus permisos).
5. Yo creo con wrangler:
   - el Worker;
   - la base D1;
   - el bucket R2;
   - los secretos (claves de los avisos).

   El token de ingesta vive solo en el Llavero de macOS.

### Fase 1 · App, watcher e importación

**Flujo:** la Mac mini (watcher de launchd) → `/ingest` del Worker → R2 + D1 → app.

**Rutas del Worker:**
- `/ingest`
- `/cards` y `/cards/:id`
- `/config` (GET/PUT)
- `/auth` (passkey)

**Watcher** (con el Python que ya trae la Mac, sin instalar nada):
- **Qué vigila:** solo el primer nivel de cada carpeta y las subcarpetas indicadas, y solo archivos PDF, PNG, JPG, HTML y TXT. Ignora repos, scripts, datos y carpetas ocultas.
- **Cuándo sube:** espera 10 s a que el archivo deje de crecer.
- **Duplicados:** los detecta por SHA-256 entre carpetas. Si un archivo se reescribe con otro contenido, actualiza la tarjeta.
- **Agrupación:**
  - El `.meta.json` manda.
  - Sin él, usa las reglas por tipo y junta los archivos del mismo tipo creados con menos de 10 min de diferencia.
- **Sin internet:** reintenta y deja log en `~/chasep-app/sync.log`.

**Importación de 30 días:**
- Toma la fecha del nombre del archivo.
- Todo lo anterior al 3-dic a las 9:09 entra como "ya enviado", sin aviso ni punto azul.

**App:**
- Bandeja y detalle con visor.
- Pie editable, **Reenviar** (con los archivos precargados) y **Copiar pie**.
- Historial con búsqueda.
- Ajustes sincronizados: tipos, equipos y aviso de prueba.
- Funciona sin conexión: bandeja y últimas 50 tarjetas.

**Repo:**
- **Carpeta:** `~/chasep-app` (sin espacio). Ahí viven el repo, el `sync.log` y el estado del watcher; el log y el estado quedan fuera de git.
- **CLAUDE.md:** arquitectura, rutas, contrato, despliegue y depuración.
- **README:** contrato `meta.json` con un ejemplo por tipo.
- Antes de cada push reviso que no haya secretos.

### Fase 2 · Avisos y página de Vanessa

- **Push en iPhone y Mac:**
  - muestra título y KPI; al tocarlo abre la tarjeta;
  - se activa o desactiva por tipo.
- **Silencio de 22:00 a 7:00:** los avisos se acumulan y a las 7:00 sale uno solo, agrupado.
- **Página de Vanessa** (`/q/<token>`):
  - sirve una sola vez y vence en 7 días;
  - tiene "Está correcto" y "Hay que corregir" con comentario;
  - avisa a Alejandro cuando ella responde.

### Fase 3 · Texto para las tareas

- Un bloque exacto para cada tarea programada: guardar archivos + `<envío>.meta.json` en una carpeta vigilada, y **no abrir WhatsApp**.
- Alejandro lo aplica desde su chat 🖥 Workflow. Yo no modifico tareas.
- Incluye resolver lo que salió en el diagnóstico:
  - el pie del budget;
  - el PDF de Compras;
  - KOF;
  - los avisos de solo texto.

## 4. Diseños de la bandeja

Lienzo con los 3 diseños, armado con datos reales del 29-nov al 3-dic: https://claude.ai/artifact/FmD5KConDuWXGoWPRYpVYD

| | Cómo es | En Mac |
|---|---|---|
| **A · Mosaico F** ⭐ | La paleta de los reportes: fondo #E9EDF3, paneles blancos de 24 px de radio, Outfit + Plus Jakarta Sans, azul #1E5EFF, navy #0E2350. Lo más nuevo va en un panel navy con el KPI y Reenviar; lo demás, en mosaico de 2 columnas. | Más columnas y el detalle a la derecha |
| **B · Lista por día** | Estilo Mail: filas con miniatura agrupadas por día y filtros Todo / Por reenviar / Avisos. | Lista y detalle lado a lado |
| **C · Por destino** | Un bloque por grupo de WhatsApp, cada uno con su Reenviar (Bootcamp "1 de 3"), y una barra de avance del día. | Destinos a la izquierda, detalle a la derecha |

**Recomendación: A.** Es la identidad visual que ya usan los reportes y deja Reenviar a un toque. En el detalle, Bootcamp lleva igual un botón por grupo.

## 5. Riesgos

- **iPhone:** Safari solo comparte archivos que ya estén descargados al momento del toque. Se resuelve precargándolos al abrir la tarjeta.
- **Mac:** falta probar que WhatsApp aparezca en el menú Compartir. Si no aparece, queda la descarga con el pie copiado.
- **Hasta la Fase 3:** las tareas se frenan al ver el QR y pueden no dejar archivos.
- **Fuera de alcance:** deja de funcionar lo que dependía de leer WhatsApp: Tablero Pendientes, comandos G# y Salud Mac · WhatsApp en línea.

## 6. Decisiones a aprobar

| # | Decisión | Recomendación | Por qué |
|---|---|---|---|
| 1 | Diseño de la bandeja (A, B o C) | **A · Mosaico F** | Es su identidad visual y Reenviar queda a un toque |
| 2 | Budget lunes/jueves | **Quitarlo de la tabla** | No existe. Si se quiere, se crea aparte desde Workflow |
| 3 | Vigilar también `~/Claude/Reportes/salida` | **Sí** | Ahí cae el corte de budget |
| 4 | Invitaciones Brindis/Cena VIP y Acciones Plaud | **Las 172 ya enviadas: "ya enviado", visibles solo en Historial. Invitaciones futuras: tipo nuevo "Invitaciones". Plaud: tipo "Otros"** | Se guarda todo sin llenar la bandeja |
| 5 | Orden de las fases | **Fase 3 justo después de la Fase 1** | Así las tareas vuelven a dejar archivos cuanto antes |
| 6 | Si R2 pide tarjeta | **Ponerla (la pone Alejandro)** | Con unos 75 MB al mes no cobra nada y "guardar todo" cabe años. Plan B: KV (1 GB) |

### Respuesta rápida (copiar, ajustar y pegar en el chat de CHASEP Reportes)

```
APRUEBO PASO 1
1. Diseño: A
2. Budget lunes/jueves: quitar
3. Vigilar ~/Claude/Reportes/salida: sí
4. Invitaciones: las ya enviadas solo en Historial; futuras como tipo "Invitaciones" · Plaud: Otros
5. Fase 3 después de Fase 1: sí
6. Tarjeta en R2: sí
```

## 7. Reglas que se respetan

- `~/Claude` es solo lectura: ahí no se escribe nada. Todo lo del proyecto vive en `~/chasep-app`.
- La app **no envía nada**: solo deja todo listo para que Alejandro reenvíe. Nunca links wa.me.
- Los secretos van solo en el Llavero de macOS. En el repo no hay ninguno, y se revisa con git antes de cada push.
- No se modifican tareas programadas desde aquí.
- Nunca dorado.
