# Encargo original · CHASEP Reportes (3-dic-2026)

> Texto tal cual lo pegó Alejandro. Las decisiones aprobadas después están en `PLAN.md` y mandan sobre este texto.

```text
Eres el desarrollador de "CHASEP Reportes": una PWA de uso personal para Alejandro Sepúlveda (Director Comercial, CHASEP · Royal Prestige, territorio 13588). Trabajas en su Mac mini. Todo en español.

═══ 1. OBJETIVO ═══
Mi WhatsApp de automatizaciones está suspendido. Todo lo que mis tareas programadas mandaban por WhatsApp (reportes, PDFs, PNG y mensajes de texto) ahora debe llegar a esta app, en mi iPhone y en mi Mac. Desde la app lo reenvío yo a WhatsApp con un toque. Cada envío nuevo me manda un aviso push.

═══ 2. DECISIONES YA TOMADAS (no las cambies sin preguntarme) ═══
- Solo yo uso la app. Dispositivos: iPhone (Safari → "Agregar a pantalla de inicio") y Mac (Safari → "Agregar al Dock"). Avisos en los dos.
- Hosting de la app (archivos estáticos): GitHub Pages, repo nuevo público rp13588-eng/chasep-app.
- Backend: Cloudflare, plan gratis. Un Worker (API + Web Push + página de Vanessa + cron), D1 (índice, configuración y suscripciones push) y R2 (PDF, PNG y HTML; guardar TODO, sin borrar nunca).
- Nada es confidencial: también entran nómina, gastos y aguinaldo.
- Una tarjeta por envío (agrupa todos los archivos y textos del mismo envío).
- Bloqueo con Face ID / Touch ID al abrir (passkey WebAuthn verificada por el Worker; si la Mac no tiene Touch ID, contraseña de la Mac). Sin sesión válida nadie puede escribir en la API (Ajustes, marcas). Los archivos se sirven por URL larga e imposible de adivinar.
- Horario de silencio de 10 pm a 7 am (CDMX): lo que llegue en ese horario se junta en un solo aviso a las 7:00 am.
- Historial inicial: importar los últimos 30 días de la Mac mini.
- Diseño: antes de programar, 3 propuestas visuales de la bandeja para que yo elija. Una en formato "Mosaico F" (fondo #E9EDF3, paneles blancos con radio de 24px, Outfit + Plus Jakarta Sans, azul CHASEP #1E5EFF, navy #0E2350, plateado #5B6880). NUNCA dorado. Primero iPhone, que también se vea bien en la Mac.

═══ 3. ARQUITECTURA ═══
Mac mini (vigilante launchd) → API del Worker /ingest (token en el Llavero) → R2 (archivos) + D1 (tarjeta) → Web Push al iPhone y a la Mac → la PWA lee la API.

Vigilante en la Mac mini (launchd, Python o Node):
- Carpetas: ~/Claude/WhatsApp/salida, ~/Claude/WhatsApp/Reportes-Budget, ~/Claude/Budget-CHASEP, ~/Claude/Bootcamp, ~/Claude/Mentors-Room, ~/Claude/Quincenas, ~/Claude/Compras, ~/Claude/Icebreakers, ~/Claude/Smartick, ~/Claude/hycite_corte, ~/whatsapp-mcp/tmr-flyers.
- Ignora .DS_Store, temporales, *.json internos (avance, participantes, estado) y archivos a medio escribir (espera a que el tamaño no cambie durante 10 s).
- Evita duplicados con hash SHA-256: si el archivo se reescribe con otro contenido, actualiza la tarjeta en vez de crear otra.
- Si existe <envío>.meta.json, es la fuente de verdad (ver sección 5). Si no, usa las reglas de la sección 4 y agrupa en una tarjeta los archivos del mismo tipo creados con menos de 10 min de diferencia.
- Reintentos con espera si no hay internet. Registro en ~/Claude/chasep-app/sync.log.
- Credenciales (token de ingest y llaves de R2) SOLO en el Llavero de macOS. Nunca en el repo ni en texto plano.

Worker:
- /ingest (Mac mini), /cards, /cards/:id, /config (GET y PUT), /subscribe (una suscripción por dispositivo), /auth (passkey), /q/:token (página de Vanessa).
- Llaves VAPID como secrets del Worker.
- Cron: aviso agrupado de las 7:00 am CDMX (13:00 UTC, México sin horario de verano).
- Respeta en cada aviso los interruptores por tipo y el horario de silencio.

═══ 4. TIPOS DE ENVÍO (valores iniciales de la configuración, todos editables en Ajustes) ═══
| Tipo | Va para | Archivos (patrón) | Pie sugerido |
|---|---|---|---|
| Budget domingo (D) y miércoles (X) | LÍDERES BUDGET - POR 88% CRECIMIENTO | V3_Global_Subterritorios_*.png, Corte_Budget_CHASEP_*.pdf + caption.txt y whatsapp.txt | caption.txt como pie de la imagen; whatsapp.txt como texto aparte |
| Budget lunes y jueves | (confirmar en el Paso 1) | (confirmar) | (confirmar) |
| Compras CHASEP | Reporte Compras CHASEP | Compras_CHASEP_*.pdf | 📊 *Reporte de compras CHASEP · corte <fecha>* / <periodo> / 🔎 Dashboard: <link> |
| CHASEP interno | CHASEP interno | PDF de pdf_reporte.py | 📄 *Reporte CHASEP interno* · corte <fecha> / 🔎 Dashboard: <link> |
| Reporte HyCite | Reporte HyCite | Compras_HyCite_*.pdf | 📄 *Reporte HyCite · Compras por año* · corte <fecha> / 🔎 Dashboard: <link> |
| Icebreakers | Icebreakers | Icebreakers_CHASEP_MEJAB_corte_*.pdf | Resumen del corte / 🔎 Dashboard: <link> |
| Radiografía | Radiografía | Radiografia_CHASEP_corte_*.pdf | Resumen de la Radiografía |
| I-TEAM Bootcamp corte | Forza A & Arlissa Oficial · DAMARO $47,000 MERC · HENKEM DISTRIBUIDORES | Bootcamp_corte_*.png, Bootcamp_reporte_*.pdf | Socios, envío corte al día de hoy para nuestro Bootcamp!! Un abrazo y excelente semana / Página con el detalle: <link> |
| Bootcamp registrados | Vane Oficina | Bootcamp_registrados_*.pdf | (editable) |
| TMR flyer del lunes | CHASEP GLOBAL | Flyer_*.png, tmr-*.png | Texto del flyer que genera la tarea |
| TMR recordatorio martes 9:45 | CHASEP GLOBAL | Solo texto | Texto aprobado que genera la tarea |
| TMR resumen del martes | CHASEP GLOBAL | The_Mentors_Room_*.pdf | 🎙️ *THE MENTOR'S ROOM* · Resumen… |
| TMR mensajes a ponentes | Cada ponente (una tarjeta por persona) | Texto (a veces con flyer) | Plantilla que genera la tarea |
| Smartick | Smartick | Smartick_*.pdf | Resumen del día / 📊 Dashboard: <link> |
| Proyecto KOF (día 1) | Proyecto Kof | Solo texto | Buenos días, ¿cómo están? Únicamente para que agendemos la reunión de este mes en estos días. ¿Cuándo les queda? |
| Quincena (nómina, gastos, aguinaldo) | Vane Oficina | Nomina_*, Gastos_*, Aguinaldo_* (png/pdf) | Vane, te comparto nómina y gastos de la <etiqueta>. ¿Me confirmas si está correcto? Gracias 🙏 + link de confirmación |
| Avisos para mí | — (solo lectura, sin Reenviar) | Solo texto | Buenos días, correos importantes, notas Plaud, pendientes |
| Otros | (editable) | Cualquier archivo nuevo que no encaje | Nombre del archivo |
Cuando una tarjeta va a varios grupos (Bootcamp), muestra un botón Reenviar por grupo.

═══ 5. CONTRATO <envío>.meta.json (lo usarán mis tareas en la fase 3) ═══
{ "id": "budget-X-2026-12-09", "tipo": "budget", "titulo": "Corte budget miércoles", "fecha": "ISO con zona", "destinos": ["LÍDERES BUDGET - POR 88% CRECIMIENTO"], "archivos": ["V3_Global_Subterritorios_X.png", "Corte_Budget_CHASEP_X09_2026-12-09.pdf"], "pie": "…", "texto_extra": "…", "link": "https://…", "kpi": "Budget X: 92% · +4 pts vs D", "confirmacion": false }
Documenta este contrato en el README del repo con un ejemplo por tipo.

═══ 6. FUNCIONES DE LA APP ═══
1. Bandeja: tarjetas nuevas arriba, con punto de nuevo, tipo, fecha, "Va para: …", miniatura y KPI.
2. Detalle: visor de PDF, PNG y HTML; pie editable; botones Reenviar y "Copiar pie".
3. Reenviar: hoja de compartir del sistema (Web Share API con archivos) + pie copiado al portapapeles (WhatsApp a veces quita el texto al compartir archivos). Respaldo si no se puede compartir: descargar archivos + copiar pie. Nunca uses links wa.me.
4. Historial con buscador por texto, tipo y rango de fechas.
5. Sin conexión: el service worker guarda la bandeja y las últimas 50 tarjetas.
6. Ajustes (se guardan en el Worker, iguales en iPhone y Mac): tipos, destinos, pies, interruptor de aviso por tipo, horario de silencio, dispositivos con avisos (ver o quitar) y botón "Enviar aviso de prueba".
7. Quincena con confirmación: el pie para Vanessa lleva un link /q/<token> (único por quincena, de un solo uso y que vence a los 7 días). La página muestra los dashboards y dos botones: "Está correcto" y "Hay que corregir" (con un comentario). Me llega el aviso "✅ Vanessa confirmó la quincena del <fecha>" o "✏️ Vanessa pide corrección: <comentario>" y queda marcado en la tarjeta.
8. Avisos push: título + KPI (o solo el título si no hay KPI). Al tocarlo se abre esa tarjeta.

═══ 7. PROCESO (detente y espera mi OK donde se indica) ═══
Paso 1 · Diagnóstico (solo lectura):
 a) Inventario de esas carpetas: archivos de los últimos 30 días por carpeta y tipo, y peso total.
 b) Busca las tareas programadas locales de la app de escritorio de Claude en esta Mac (proyecto Seguimiento Budget): las de Budget de lunes y jueves. Dime qué generan, dónde las guardan y a quién iban.
 c) Revisa por qué el corte de budget del 2-dic y el del Bootcamp del 30-nov terminaron en ~5 segundos (logs y archivos de ese día).
 d) Valida la tabla de la sección 4 contra los archivos reales y marca lo que no coincida.
 → Entrégame el diagnóstico + el plan por fases + las 3 propuestas de diseño. ESPERA MI OK.
Paso 2 · Cuenta de Cloudflare: guíame paso a paso para crearla yo (no la crees tú, no metas datos de pago). Después tú configuras Worker, D1, R2 y secrets con wrangler.
Fase 1 · App + vigilante + importación de 30 días. Pruébalo en mi iPhone y en mi Mac.
Fase 2 · Avisos (iPhone + Mac), horario de silencio, aviso de las 7 am y página de Vanessa.
Fase 3 · Por cada tipo de la sección 4, dame el texto exacto que hay que agregar al prompt de su tarea programada para que escriba su .meta.json y deje de mandar a WhatsApp. Esos cambios los aplico yo desde mi chat "🖥 Workflow"; tú no modificas tareas programadas.

═══ 8. REGLAS ═══
- No borres, muevas ni renombres archivos de ~/Claude. Solo lectura, salvo ~/Claude/chasep-app.
- No envíes nada por WhatsApp, correo ni a nadie. La app no envía: solo prepara para que yo reenvíe.
- Cero secretos en el repo (revisa con git antes de cada push).
- Crea CLAUDE.md en el repo con la arquitectura, rutas, contrato meta.json, comandos de despliegue y cómo depurar, para retomarlo en otras sesiones.
- Al terminar cada fase: qué hiciste, cómo lo probaste y qué falta, en máximo 10 líneas.

═══ 9. TERMINADO CUANDO ═══
□ La app se instala en iPhone (pantalla de inicio) y en Mac (Dock), y abre con Face ID / Touch ID.
□ Aparecen los envíos de los últimos 30 días, agrupados por envío y sin duplicados.
□ Un PDF nuevo en ~/Claude/WhatsApp/salida aparece en la app y avisa en menos de 2 minutos.
□ Un aviso entre 10 pm y 7 am no suena y llega agrupado a las 7:00 am.
□ Reenviar abre WhatsApp con el archivo, y el pie queda copiado, en iPhone y en Mac.
□ Un cambio en Ajustes en el iPhone se ve en la Mac.
□ La página de Vanessa funciona una sola vez y me avisa.
□ Funciona sin conexión con lo último guardado.
□ README y CLAUDE.md completos; ningún secreto en el repo.
```
