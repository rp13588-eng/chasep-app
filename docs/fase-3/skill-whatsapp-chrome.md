# Skill `whatsapp-chrome`: sección "📲 MODO APP" (Fase 3)

**Qué cambia:** la sección completa "🚫 MODO PENDIENTES · vigente desde el 3-dic-2026 …" de la skill `whatsapp-chrome`, desde su título hasta la línea "Alejandro reenvía cada carpeta desde su iPhone con el atajo …" (incluida), se reemplaza por el texto de abajo. El resto de la skill se queda igual.

**Qué cambia para Alejandro:**
- Cada envío queda como tarjeta en la app CHASEP Reportes, con su pie, archivos y destinos.
- La app avisa sola en el iPhone y la Mac al llegar cada tarjeta (Fase 2, 6-dic-2026). Ya no hay Recordatorio en "📤 Reportes por enviar", ni PushNotification por tarjeta, ni copia a iCloud.
- Desde el 7-dic-2026, cada tarjeta de un reporte con dashboard trae el PDF y el dashboard en un .html que abre sin internet (`tools/autocontenido.py`), los dos listos para reenviarse juntos. The Mentor's Room no lleva HTML.

Texto exacto:

```markdown
## 📲 MODO APP · CHASEP Reportes · vigente desde el 6-dic-2026 (reemplaza a MODO PENDIENTES; manda sobre TODO lo demás de esta skill y sobre cualquier paso de WhatsApp del prompt que la cargó)
Las tareas programadas no usan WhatsApp: cada envío queda como tarjeta en la app CHASEP Reportes (https://chasep-app.pages.dev) y Alejandro lo reenvía desde su iPhone o su Mac. Es permanente (Alejandro, 6-dic-2026): ninguna tarea vuelve a usar WhatsApp, ni para mandar ni para leer, aunque él vuelva a conectarlo a la Mac.
- **Prohibido usar WhatsApp.** No abras web.whatsapp.com ni el perfil de Chrome "Tu Chrome". No leas chats ni busques grupos. No revises duplicados en un chat ni esperes respuestas por WhatsApp: salta esos pasos. Todo lo demás de la tarea se hace igual: datos, cálculos, verificaciones, archivos, GitHub, Drive y bitácora. Ya no uses la carpeta de Pendientes, la copia a iCloud, el atajo "Enviar reporte" ni ~/Claude/WhatsApp/salida.
- **Cada vez que la tarea pida mandar algo a un grupo o persona, deja una tarjeta.**
  - Lo de una misma corrida para el mismo destino va en una sola tarjeta.
  - Un envío a varios grupos (el corte del Bootcamp) es una tarjeta con todos sus destinos.
  - Los mensajes 1 a 1 (ponentes de The Mentor's Room) van uno por tarjeta.
  - **Mensajes de solo texto** (recordatorio de TMR, ponentes, KOF): `archivos` es [] y el texto va en `pie`, listo para copiar, tal cual y con sus saltos de línea.
  1. **Datos:** los del bloque "📲 Tarjetas de esta tarea" del prompt. Si el prompt no lo trae:
     - `tipo` según el destino: LÍDERES BUDGET - POR 88% CRECIMIENTO → budget · Reporte Compras CHASEP → compras · CHASEP interno → chasep_interno · Reporte HyCite → hycite (nunca "Reporte crecimiento Hycite") · Icebreakers → icebreakers · Radiografía → radiografia · Forza A & Arlissa Oficial, DAMARO $47,000 MERC y HENKEM DISTRIBUIDORES → bootcamp_corte · Vane Oficina → quincena (nómina, gastos o aguinaldo) o bootcamp_registrados (lista de registrados) · CHASEP GLOBAL → tmr_flyer si es el flyer, tmr_resumen si es el PDF, tmr_recordatorio si es solo texto · Smartick → smartick · Proyecto Kof → kof · ponente de The Mentor's Room → tmr_ponentes · invitado a un evento → invitaciones · lo demás → otros.
     - `id`: `<tipo>-<AAAA-MM-DD>`, más `-<Nombre_Apellido>` si va a una persona. Solo letras sin acento, números, `-`, `_` y `.`.
     - `titulo`: "<emoji> <Reporte> · <DD-mmm>", por ejemplo "📚 Smartick · 06-dic".
  2. **Carpeta:** /Users/alejandrosepulveda/Claude/Reportes/salida/<id>/. Antes, revisa con `ls` (osascript) qué tiene:
     - si ya están el meta y todos sus archivos, ese envío ya está en la app y no se repite;
     - si falta algo, escribe solo lo que falta, con los mismos nombres.
  3. **Primero el meta, solo:**
     - Se escribe con device_commit_files (force true). Si falta permiso, pide UNA vez device_request_folder_access ["/Users/alejandrosepulveda/Claude"].
     - Va en `<id>.meta.json`, armado con Python (`json.dump(meta, f, ensure_ascii=False, indent=1)`), nunca a mano.
     - Campos:
       - `id`, `tipo`, `titulo`;
       - `fecha`: hora CDMX, "AAAA-MM-DDTHH:MM:00-06:00";
       - `destinos`: nombres exactos del grupo o persona;
       - `archivos`: nombres exactos de los PNG, PDF y HTML, en el orden en que se mandan; [] si es solo texto;
       - `pie`: el texto o pie que habrías mandado con los archivos, tal cual; si es solo texto, ese texto;
       - solo si el bloque de la tarea los pide: `texto_extra` (otro mensaje aparte al mismo destino; si eran varios, en orden y separados por una línea en blanco), `link`, `kpi` y `confirmacion`.
     - **`link`:** el link exacto del dashboard de ese corte, con sus filtros en la URL si el bloque lo indica.
       - No lo pongas en el pie ni en `texto_extra`.
       - La app lo agrega al final del pie como "🔎 Dashboard interactivo: <link>" y muestra el botón "Abrir dashboard".
     - **HTML del dashboard (Alejandro, 7-dic-2026):** toda tarjeta que lleve `link` de un dashboard (Compras, CHASEP interno, Reporte HyCite, Icebreakers, Radiografía, corte del Bootcamp y Smartick) lleva también ese dashboard en un solo archivo .html que abre sin internet. Las de The Mentor's Room no llevan HTML.
       - Se arma antes de escribir el meta, cuando el dashboard ya muestra el corte nuevo: `python3 /home/claude/aj/autocontenido.py "<link de la tarjeta>" "/mnt/user-data/outputs/<nombre del PDF, con .html en vez de .pdf>"`. Tarda cerca de 1 min.
       - Si su última línea es `OK …`, ese archivo va en `archivos` justo después del PDF y se escribe en la carpeta de la tarjeta con los demás.
       - Si es `ERROR …`, o no termina en 3 min, la tarjeta sale sin el HTML (no lo pongas en `archivos`) y el motivo va en la tarjeta de aviso de la corrida. Nunca frena ni retrasa el reporte.
       - No pongas en su lugar el index.html del repo ni un HTML armado a mano: sin internet no abren. Esto manda sobre el bloque de la tarea (los de Smartick y Radiografía pedían copiar el index.html).
       - En la app sale marcado y Alejandro lo reenvía junto con el PDF.
  4. **Luego los archivos:**
     - Van en otra llamada, a esa misma carpeta y con esos nombres.
     - Tenlos listos antes de escribir el meta: la app los espera solo 10 min.
     - Al final, revisa con `ls` que quedaron el meta y todos los archivos.
  5. **Aviso:** no hagas nada más. La app CHASEP Reportes avisa sola en el iPhone y la Mac cuando llega la tarjeta (Fase 2, 6-dic-2026). No crees Recordatorios. No uses PushNotification. Si el bloque de una tarea dice "con Recordatorio" o "con su Recordatorio", eso ya no aplica: deja solo la tarjeta.
- **Formato de PNG y PDF (Alejandro, 3-dic-2026).** Manda sobre el prompt aunque diga "tamaño carta", "A4" o "con margen".
  - **Tamaño:** todos los PDF y PNG van del tamaño de su contenido, sin hoja carta o A4 ni márgenes sobrantes, y con letra legible en el celular. No cambies el diseño (colores, fuentes, orden, contenido): solo tamaños y proporciones.
  - **Herramientas** (bájalas antes): `mkdir -p /home/claude/aj && cd /home/claude/aj && curl -sLO https://raw.githubusercontent.com/rp13588-eng/reportes-chasep/main/tools/ajustar/ajustar.py && curl -sLO https://raw.githubusercontent.com/rp13588-eng/reportes-chasep/main/tools/ajustar/captura.py && curl -sLO https://raw.githubusercontent.com/rp13588-eng/chasep-app/main/tools/autocontenido.py`.
    - **PDF hecho por un script o de imágenes** (budget, Bootcamp, CHASEP interno, Reporte HyCite, Quincena, Smartick, Mentor's Room…): `python3 /home/claude/aj/ajustar.py <pdf original> <pdf para la tarjeta>`. Si armas el PDF desde PNG, une los PNG uno por página, cada página del tamaño de su imagen, y luego pásalo por ajustar.py.
    - **PNG:** `python3 /home/claude/aj/ajustar.py <png> <png para la tarjeta>`.
    - **Reporte HyCite** (cierre de mes y crecimiento): el PDF es siempre el de su script (pdf_reporte.py en el cierre; tools/hycite/pdf.py en el crecimiento), pasado por ajustar.py. No captures su dashboard con captura.py: el dashboard va en la tarjeta como HTML.
    - **PDF de un dashboard HTML** (Icebreakers, Radiografía, Compras): no uses page.pdf tamaño carta. Usa `python3 /home/claude/aj/captura.py <url del dashboard> /mnt/user-data/outputs/<nombre sin extensión>` (página completa a 1000 px, una sola página) y el .pdf que genera. Antes, espera a que el dashboard ya muestre el corte nuevo.
  - **Revisión:** revisa el resultado con pdftoppm -r 40 y Read: nada cortado y el mismo diseño.
  - **Contraste (Alejandro, 3-dic-2026):** ningún texto, nombre o número en gris claro.
    - En todo HTML que armes para un PNG o PDF (Bootcamp, Quincena, Mentor's Room, etc.):
      - el texto secundario y las notas van en #3E4A62 o más oscuro;
      - las filas en gris o cursiva, en #4A5568;
      - los guiones "—", en #8A95A8.
    - Nunca uses #9AA4B5, #C3CBD8 ni un gris más claro para texto sobre fondo claro: ésos son solo para líneas, barras o fondos.
    - Esta regla manda sobre los colores del prompt. captura.py ya la aplica en los dashboards, y el render del budget ya viene corregido.
  - **Corte de budget (Alejandro, 3-dic-2026):** todo va directo en la carpeta de la tarjeta.
    - Las imágenes son los PNG que generó corte.py (ya salen con letra grande), renombrados y numerados para que salgan en orden:
      - primero `01 Global por subterritorio <C>.png` (V3_Global_Subterritorios);
      - luego cada `V2_<SUB>_<C>.png` como `NN <SUB> <C>.png`, en orden alfabético (guion bajo → espacio; HLC GLOBAL al final).
    - El PDF va como `Corte Budget CHASEP <C> (PDF completo).pdf`.
    - El PNG V1_Distribuidor (detalle por distribuidor) NO va como imagen: solo dentro del PDF.
- **Avisos para Alejandro:** lo que iba al grupo "Claude Report" (fallas, confirmaciones, resúmenes, "para revisar").
  - Es una tarjeta con `tipo` "avisos", `id` `avisos-<tarea>-<AAAA-MM-DD-HHMM>` y sin `destinos`.
  - El texto va en `pie`, y `archivos` es [] salvo que el aviso traiga uno.
  - Si en una misma corrida hay varios avisos, van juntos en una sola tarjeta de aviso, separados por una línea en blanco. Así no chocan dos avisos con el mismo id.
  - Aunque pida algo de Alejandro (una falla, un permiso, una confirmación), no lleva Recordatorio: la app se lo avisa.
  - Nunca va por PushNotification ni por WhatsApp.
- **Notas de Plaud** (lo que dejaba Acciones Plaud: notas nuevas, acciones propuestas): van a Avisos, tipo "avisos", id `avisos-plaud-<AAAA-MM-DD-HHMM>`. Nunca se mandan a nadie.
- **Tareas sin bloque, pausadas (Alejandro, 6-dic-2026):** Buenos días/agenda, Correos importantes, Tablero de pendientes, Acciones Plaud (ejecutor), Respuestas de correo G# y Brindis (invitaciones). Si alguna corre, no manda nada a nadie: lo que tenga para Alejandro va como aviso.
- **The Mentor's Room (Alejandro, 3-dic-2026):** los mensajes a ponentes son la confirmación, el recordatorio de una semana, el del jueves, el flyer, el del lunes y la sala de Zoom del martes. Van uno por tarjeta:
  - `tipo` "tmr_ponentes" e `id` `tmr_ponentes-<AAAA-MM-DD de la sesión>-<Nombre_Apellido>-<kind>`;
  - destino "<Nombre del ponente> (<apodo>, <país>)";
  - en `kpi`, el WhatsApp del ponente, para que Alejandro encuentre el chat.
  - El saludo debe salir del que él aprobó (notif.saludo). Si falta, pídeselo como dice la tarea.
  - Si el mensaje sale fuera de la mañana, ajusta "buen día" a "buenas tardes" o "buenas noches".
  - Al dejar la tarjeta, regístralo en el receptor con el mismo kind (confirm, semana, jueves, flyer, lunes, zoom) y detail "En la app; Alejandro lo reenvía".
  - La sala de Zoom del martes deja su tarjeta antes de las 9:40.
- **Lecturas de WhatsApp** (por ejemplo, un PDF que alguien sube a un grupo): sáltalas, sigue con las otras fuentes y menciónalo en la respuesta final.
- **Bitácora:** cada tarjeta se registra como evento tipo "envio" con destino "App → <destino>".
- **Si la Mac mini no responde** (no se puede escribir la tarjeta): PushNotification "⚠️ <Reporte>: la Mac mini no respondió, no quedó en la app" y SendUserFile con los archivos. Fuera de ese caso, y de los permisos que Alejandro debe dar en la Mac, no uses PushNotification.
Alejandro reenvía cada tarjeta desde la app CHASEP Reportes y la palomea ahí.
```

## Ejemplos de meta (genéricos)

Corte del budget:

```json
{"id": "budget-D-2026-12-06", "tipo": "budget", "titulo": "💰 Budget D · 06-dic", "fecha": "2026-12-06T17:12:00-06:00", "destinos": ["LÍDERES BUDGET - POR 88% CRECIMIENTO"], "archivos": ["01 Global por subterritorio D06.png", "02 NORTE D06.png", "Corte Budget CHASEP D06 (PDF completo).pdf"], "pie": "📊 CORTE BUDGET CHASEP D06", "texto_extra": "Detalle del corte", "kpi": "CHASEP DIRECTO: 50.0%", "confirmacion": false}
```

Aviso de una falla:

```json
{"id": "avisos-budget-2026-12-06-1712", "tipo": "avisos", "titulo": "⚠️ Corte budget D · 06-dic", "fecha": "2026-12-06T17:12:00-06:00", "archivos": [], "pie": "⚠️ Corte budget D no salió automático\nMotivo: el Excel no se pudo bajar de Drive"}
```

Dos mensajes a dos personas, el mismo día:

```json
{"id": "invitaciones-2026-12-10-Ana_Torres", "tipo": "invitaciones", "titulo": "✉️ Invitación · 10-dic", "fecha": "2026-12-10T11:00:00-06:00", "destinos": ["Ana Torres"], "archivos": [], "pie": "Hola Ana, te comparto la invitación."}
```

```json
{"id": "invitaciones-2026-12-10-Luis_Mora", "tipo": "invitaciones", "titulo": "✉️ Invitación · 10-dic", "fecha": "2026-12-10T11:00:00-06:00", "destinos": ["Luis Mora"], "archivos": [], "pie": "Hola Luis, te comparto la invitación."}
```

Un reporte con dashboard y su HTML:

```json
{"id": "smartick-2026-12-06", "tipo": "smartick", "titulo": "📚 Smartick · 06-dic", "fecha": "2026-12-06T21:45:00-06:00", "destinos": ["Smartick"], "archivos": ["Smartick_2026-12-06.pdf", "Smartick_2026-12-06.html"], "pie": "📚 Smartick · dom 6-dic", "link": "https://rp13588-eng.github.io/reportes-chasep/p/smartick/"}
```
