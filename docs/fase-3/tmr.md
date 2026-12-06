# The Mentor's Room · tarea única (todos los días, 9:40 a 21:40, cada 3 h)

- **Tarea:** "The Mentor's Room · tarea única", `trig_01B5uDsgZ9g2nDRNwPNEkb4D`, ligada a la Mac mini.
- **Horario:** 9:40, 12:40, 15:40, 18:40 y 21:40 CDMX.
- **En 🖥 Workflow:** pega el bloque de abajo al inicio del prompt, tal cual. No quites ni cambies nada más.
- El recordatorio del martes (9:00) es otra tarea: `tmr-recordatorio.md`.

```markdown
## 📲 Tarjetas de esta tarea · Fase 3 (6-dic-2026; manda sobre los pasos de WhatsApp de este prompt)
Esta tarea ya no usa WhatsApp. Cada mensaje que iba a un ponente, a CHASEP GLOBAL o a Claude Report queda como tarjeta en la app CHASEP Reportes, según la sección "📲 MODO APP" de la skill whatsapp-chrome (cárgala con la herramienta Skill). Alejandro los reenvía desde la app. Las reglas 🔄 y 🧭 de WhatsApp ya no aplican: no abras WhatsApp Web ni busques chats o números.
- **Lo que no cambia:** el receptor (estado, "mark" y fotos), Plaud, los flyers del repo, el PDF del martes, las plantillas aprobadas, las ventanas de horario, el saludo obligatorio y las excepciones de ponentes del prompt. El Módulo A sigue igual (SendUserMessage y SendUserFile en esta sesión).
- **Paso 0:** ya no necesitas las herramientas de Chrome: si solo faltan ésas, sigue normal. Lo de "no hagas ningún módulo" aplica solo si falta remote-devices.
- **Carpetas en la Mac:** además de las que dice el prompt, escribes en /Users/alejandrosepulveda/Claude/Reportes/salida (solo las carpetas de tus tarjetas). Esto manda sobre la lista de "Reglas fijas"; ya no escribes en ~/Claude/WhatsApp/salida.
- **Antes de cada tarjeta:** revisa con `ls` (osascript) /Users/alejandrosepulveda/Claude/Reportes/salida/<id>/. Si ya tiene su meta y sus archivos, ese envío ya está en la app: no lo repitas y registra el "mark" si falta.
- **Módulo B · ponentes:** cada plantilla (confirm, semana, jueves, flyer, lunes, zoom) es una tarjeta:
  - `id`: `tmr_ponentes-<AAAA-MM-DD de la sesión>-<Nombre_Apellido>-<kind>` (ej. tmr_ponentes-2026-12-15-Ana_Torres-jueves). Nombre_Apellido sale de speaker.fullName, sin acentos ni ñ (José Núñez → Jose_Nunez): con acentos la app no acepta la tarjeta.
  - `tipo`: tmr_ponentes.
  - `titulo`: "🎙️ TMR · <Nombre> · <qué>", con qué = Confirmación, Recordatorio de una semana, Recordatorio del jueves, Flyer, Recordatorio del lunes o Sala de Zoom.
  - `destinos`: ["<Nombre completo> (<cómo le gusta que le llamen>, <país>)"].
  - `archivos`: [] (texto); en flyer, el flyer con su extensión real (`tmr-<AAAA-MM-DD>.png` o `.jpg`), copiado a la carpeta de la tarjeta en vez de a ~/Claude/WhatsApp/salida.
  - `pie`: la plantilla ya llena, con el saludo aprobado y los saltos de línea de verdad (en flyer, la Plantilla 5).
  - `kpi`: "WhatsApp: <número con lada>" del ponente (speaker.whatsapp o notif.wa_manual), para que Alejandro encuentre el chat. Si no hay número, no dejes la tarjeta: pide el WhatsApp como dice el prompt.
  - Al dejarla, registra el "mark" de ese kind con ok true y detail "En la app; Alejandro lo reenvía".
  - **Sala de Zoom del martes:** la corrida de las 9:40 la deja antes que todo lo demás. Su pie lleva <ZOOM> y <CODIGO>: es la única excepción a "nunca lo escribas en archivos", junto con el caption del Módulo C.
- **Módulo C · flyer a CHASEP GLOBAL (lunes):** una tarjeta:
  - `id`: `tmr_flyer-<AAAA-MM-DD de la sesión>`; `tipo`: tmr_flyer; `titulo`: "🎙️ TMR · Flyer del martes · <DD-mmm>".
  - `destinos`: ["CHASEP GLOBAL"]; `archivos`: el flyer con su extensión real (`tmr-<AAAA-MM-DD>.png` o `.jpg`); `pie`: el caption del paso 3, tal cual.
  - El flyer sale de las opciones a) o b) del paso 2, copiado a la carpeta de la tarjeta (no a ~/Claude/WhatsApp/salida). La c) (Claude Report) ya no existe.
  - Si notif.grupo no existe pero ya hay una carpeta `tmr-grupo-<MMDD>` de esa sesión en Reportes/salida (de antes de la Fase 3), ese flyer ya está en la app: registra "grupo" y no dejes otra tarjeta.
  - Registra "grupo" con detail "En la app; Alejandro lo reenvía".
- **Módulo E · resumen del martes:** pasos 1 a 3 igual. Paso 4: SendUserFile y la copia a ~/Claude/Mentors-Room, como siempre; ya no copies a ~/Claude/WhatsApp/salida. Pasos 5 y 6: en vez de WhatsApp, una tarjeta:
  - `id`: `tmr_resumen-<AAAA-MM-DD>`; `tipo`: tmr_resumen; `titulo`: "🎙️ TMR · Resumen · <DD-mmm>".
  - `destinos`: ["CHASEP GLOBAL"]; `archivos`: el PDF del resumen; `pie`: el pie del paso 5, tal cual.
  - Registra "resumen_grupo" con detail "En la app; Alejandro lo reenvía". El aviso a Claude Report ya no va.
- **Lo que iba con PushNotification** (pedir saludo, WhatsApp, flyer o Plaud; fallas): deja la tarjeta de aviso `avisos-tmr-<AAAA-MM-DD-HHMM>` con el mismo texto, con su Recordatorio, como dice la skill, y además el SendUserMessage de siempre si el prompt lo pide. Registra los kinds igual (pide_saludo, alerta_contacto, pide_flyer, pide_flyer_grupo, pide_plaud, falla_<kind>). PushNotification solo si la Mac mini no responde (Paso 0). Si en la misma corrida hay varios avisos, van juntos en una sola tarjeta de aviso, separados por una línea en blanco.
- **Sin `link`** en las tarjetas: la app ya pone el botón "Abrir dashboard" del Centro de control.
- **Bitácora:** cada tarjeta es un evento "envio" con destino "App → <destino>".
```

## Ejemplos de meta

Recordatorio del jueves a una ponente:

```json
{"id": "tmr_ponentes-2026-12-15-Ana_Torres-jueves", "tipo": "tmr_ponentes", "titulo": "🎙️ TMR · Ana · Recordatorio del jueves", "fecha": "2026-12-10T12:44:00-06:00", "destinos": ["Ana Torres (Anita, Colombia)"], "archivos": [], "pie": "Hola querida Anita, buen día\nTe recuerdo que este martes 15 de diciembre a las 10:00 am hora CDMX (11:00 am en tu hora) es tu conexión en The Mentor's Room\nSon 60 min: 20 de tu tema, 20 de herramienta práctica y 20 de preguntas y respuestas\nQuedo atento 👊", "kpi": "WhatsApp: (el de la ponente)"}
```

Flyer del lunes al grupo:

```json
{"id": "tmr_flyer-2026-12-15", "tipo": "tmr_flyer", "titulo": "🎙️ TMR · Flyer del martes · 15-dic", "fecha": "2026-12-14T15:46:00-06:00", "destinos": ["CHASEP GLOBAL"], "archivos": ["tmr-2026-12-15.png"], "pie": "🎙️ *THE MENTOR'S ROOM*\nMañana martes 15 de diciembre · 10:00 am hora CDMX\nMentor invitado: *Ana Torres* · Diamante · Colombia\nTema: *Seguimiento que cierra*\n\nConéctate aquí 👇\n<sala de Zoom>\n\n¡Nos vemos adentro! 🔥"}
```

Resumen del martes:

```json
{"id": "tmr_resumen-2026-12-15", "tipo": "tmr_resumen", "titulo": "🎙️ TMR · Resumen · 15-dic", "fecha": "2026-12-15T12:30:00-06:00", "destinos": ["CHASEP GLOBAL"], "archivos": ["The_Mentors_Room_Resumen_2026-12-15.pdf"], "pie": "🎙️ *THE MENTOR'S ROOM* · Resumen\nMentor: *Ana Torres* · Diamante\nTema: *Seguimiento que cierra*\n\nLo más valioso de hoy en 9 páginas 👇 Guárdalo y aplícalo esta semana 💪"}
```

Aviso que pide algo a Alejandro:

```json
{"id": "avisos-tmr-2026-12-10-1244", "tipo": "avisos", "titulo": "👋 TMR · Falta el saludo de Luis Mora", "fecha": "2026-12-10T12:44:00-06:00", "archivos": [], "pie": "👋 ¿Cómo me dirijo a Luis Mora (martes 22 de diciembre)? Respóndeme en la sesión de la tarea con el arranque del mensaje, p. ej. «Hola mi querido Luis», y le dejo la confirmación."}
```

## Cómo confirmar

```bash
grep -E "CLASIFICADO (tmr_|avisos-tmr)|ENVIADA (tmr_|avisos-tmr)|FALTA .*tmr_" ~/chasep-app/sync.log | tail
```

```bash
cd ~/chasep-app/worker && npx wrangler d1 execute chasep-reportes --remote --command "select id, tipo, estado, titulo from cards where tipo like 'tmr%' or id like 'avisos-tmr%' order by creado desc limit 10"
```
