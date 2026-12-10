# CHASEP Reportes

PWA personal de Alejandro Sepúlveda (CHASEP 13588). Todo lo que sus tareas programadas mandaban por WhatsApp llega aquí, a su iPhone y su Mac, y él lo reenvía con un toque. **La app no envía nada por sí sola.**

- **App:** https://chasep-app.pages.dev (Cloudflare Pages, proyecto `chasep-app`). Las passkeys usan el RP ID `chasep-app.pages.dev`.
- **Antigua dirección:** `rp13588-eng.github.io/chasep-app` solo sirve una página de mudanza (`mudanza/`).
- **Más detalle:** `PLAN.md` (decisiones y fases) y `CLAUDE.md` (comandos y depuración).

## Cómo funciona

Mac mini (watcher con launchd) → Worker `POST /ingest` → R2 (archivos) + D1 (tarjetas, marcas ✓ y ajustes) → PWA, que lee la API.

- **Una tarjeta por envío:** junta todos los archivos y textos del mismo envío.
- **Reenviar:** abre la hoja de compartir del sistema con los archivos y copia el pie. Al terminar, el destino se marca ✓ (se puede desmarcar).
- **Tarjeta que cambia:** si una tarjeta ya reenviada recibe un archivo nuevo (otro SHA-256), vuelve a "por reenviar" con la marca "Cambió después de reenviar" y se quitan sus ✓.
- **Sin conexión:** la bandeja y las últimas tarjetas se ven en modo de solo lectura.

## Instalar la app

- **iPhone:** abre https://chasep-app.pages.dev en Safari → Compartir → **Agregar a inicio**.
- **Mac:** abre la misma dirección en Safari → Archivo → **Agregar al Dock**.
- La app pide Face ID o Touch ID (passkey) sola al abrir y al volver, con el botón como respaldo, y queda desbloqueada 15 min después de salir. Si la Mac no tiene Touch ID, pide su contraseña.

## Alta de un equipo nuevo

Cada equipo necesita su passkey. Si ya le llegó por el Llavero de iCloud, entra con Desbloquear y no hace falta el alta; el alta es solo si no llegó. Se hace con un código de un solo uso (vence en 15 min):

1. En la Mac mini, corre `scripts/alta-equipo.sh`. Imprime el código y lo guarda en el Llavero (servicio `chasep-reportes`, cuenta `alta`).
2. Abre la app en el equipo nuevo, escribe el código y un nombre para el equipo (por ejemplo "iPhone") y confirma con Face ID o Touch ID: así queda registrada su passkey.

El script lee el token de ingesta del Llavero. Los dos son credenciales: nunca van en archivos del repo.

## El contrato `<envío>.meta.json`

Una tarea que quiere controlar su tarjeta deja un `.meta.json` junto a sus archivos, en su propia carpeta `~/Claude/Reportes/salida/<id>/`, la única que vigila el watcher desde la Fase 3. Los ids fijos por tipo y el texto para cada tarea están en `docs/fase-3/LEEME.md`. **Si existe, manda sobre las reglas por tipo.**

| Campo | Qué es |
|---|---|
| `id` | Obligatorio. Mismo `id` = misma tarjeta: un meta nuevo o un archivo reescrito la actualizan, no crean otra. Empieza con letra o número; después, solo letras sin acentos ni ñ, números, `_`, `.` y `-` (máximo 128). |
| `tipo` | Obligatorio. Uno de los 20 de abajo. |
| `titulo` | Obligatorio. Hasta 200 caracteres. |
| `fecha` | Obligatorio. ISO con zona, por ejemplo `2026-12-09T17:05:00-06:00`. |
| `archivos` | Obligatorio. Nombres de los archivos de la misma carpeta. `[]` para un envío de solo texto. Hasta 60. |
| `destinos` | Opcional. Uno o varios; cada uno tiene su Reenviar y su ✓. Si falta, van los del tipo. |
| `pie` | Opcional. El texto que se copia al reenviar. Si falta, `caption.txt` o la plantilla del tipo. |
| `texto_extra`, `kpi` | Opcionales. |
| `link` | Opcional. El link exacto del dashboard del corte. No va en el pie: la app agrega "🔎 Dashboard interactivo: <link>" al final del pie sugerido y el botón "Abrir dashboard". Si falta, se usa el del tipo (`worker/src/dashboards.ts`). |
| `link_boton` | Opcional. El texto del botón del `link` en vez de "Abrir dashboard" (por ejemplo "Ver grabación"); hasta 40 caracteres. Con él, el pie sugerido **no** lleva la línea "🔎 Dashboard interactivo": el pie trae el link a su modo. |
| `confirmacion` | Opcional. `true` agrega el link `/q/<token>` para Vanessa (Fase 2). |

**HTML:** si la tarea genera un `.html` del reporte, va en `archivos`, después del PDF. Se arma con `tools/autocontenido.py` (un solo archivo que abre sin internet). En la app va con el PDF ("Reenviar PDF") y lleva la casilla "Incluir al reenviar", encendida.

**Orden de escritura:** la tarea escribe el `.meta.json` **antes** que los archivos, con el pie dentro. Así el watcher no los agrupa por reglas antes de ver el meta.

**Ids automáticos:** sin meta, el watcher arma el `id` con `<tipo>-<clave>`. Los ejemplos usan el mismo formato, así que un meta con ese `id` reemplaza a la tarjeta automática. Los nombres de personas, los links y los textos de abajo son ficticios.

### Un ejemplo por tipo

**Siete tipos sin regla de nombre:** `tmr_recordatorio`, `tmr_ponentes`, `kof`, `portal`, `zoom` y `avisos` no tienen ningún patrón en `watcher/tipos.py`: el watcher solo los crea desde un `.meta.json` (con `"archivos": []` si son solo texto), nunca por el nombre de un archivo. `otros` sí se arma sin meta: un archivo de una carpeta de salida que no encaja en ningún tipo cae en `otros`, se junta con otro `otros` que haya llegado a menos de 10 min, y si no, toma la hora de llegada del archivo (`otros-AAAAMMDD-HHMM`, como en el ejemplo). El `id` de estos siete en los ejemplos (`tipo-clave`) es una propuesta: las tareas de la Fase 3 fijan el suyo.

**budget**

```json
{
  "id": "budget-X-2026-12-09",
  "tipo": "budget",
  "titulo": "Corte budget miércoles",
  "fecha": "2026-12-09T17:05:00-06:00",
  "archivos": [
    "V3_Global_Subterritorios_X09.png",
    "Corte_Budget_CHASEP_X09_2026-12-09.pdf"
  ],
  "destinos": [
    "LÍDERES BUDGET - POR 88% CRECIMIENTO"
  ],
  "pie": "Líderes, corte Budget X al día de hoy.",
  "kpi": "Budget X: 92% · +4 pts vs D"
}
```

**compras**

```json
{
  "id": "compras-2026-12-07",
  "tipo": "compras",
  "titulo": "Compras CHASEP · 7 dic",
  "fecha": "2026-12-07T09:00:00-06:00",
  "archivos": [
    "Compras_CHASEP_2026-12-07.pdf"
  ],
  "pie": "📊 *Reporte de compras CHASEP · corte 7 dic 2026*\n🔎 Dashboard: https://ejemplo.com/compras",
  "link": "https://ejemplo.com/compras"
}
```

**chasep_interno**

```json
{
  "id": "chasep_interno-2026-12-07",
  "tipo": "chasep_interno",
  "titulo": "CHASEP interno · 2026-12-07",
  "fecha": "2026-12-07T09:10:00-06:00",
  "archivos": [
    "Reporte_CHASEP_interno_2026-12-07.pdf"
  ],
  "pie": "📄 *Reporte CHASEP interno* · corte 7 dic 2026\n🔎 Dashboard: https://ejemplo.com/interno",
  "link": "https://ejemplo.com/interno"
}
```

**hycite**

```json
{
  "id": "hycite-reporte-2026-12-07",
  "tipo": "hycite",
  "titulo": "Reporte HyCite · 7 dic",
  "fecha": "2026-12-07T09:20:00-06:00",
  "archivos": [
    "Reporte_Hycite_CHASEP_2026-12-07.pdf"
  ],
  "pie": "📄 *Reporte HyCite · Compras por año* · corte 7 dic 2026\n🔎 Dashboard: https://ejemplo.com/hycite",
  "link": "https://ejemplo.com/hycite"
}
```

**icebreakers**

```json
{
  "id": "icebreakers-2026-12-07",
  "tipo": "icebreakers",
  "titulo": "Icebreakers · corte 7 dic",
  "fecha": "2026-12-07T10:00:00-06:00",
  "archivos": [
    "Icebreakers_CHASEP_MEJAB_corte_2026-12-07.pdf"
  ],
  "pie": "Resumen del corte de Icebreakers.\n🔎 Dashboard: https://ejemplo.com/icebreakers",
  "link": "https://ejemplo.com/icebreakers"
}
```

**radiografia**

```json
{
  "id": "radiografia-2026-11",
  "tipo": "radiografia",
  "titulo": "Radiografía · nov 2026",
  "fecha": "2026-12-01T10:00:00-06:00",
  "archivos": [
    "Radiografia_CHASEP_corte_2026-11.pdf"
  ],
  "pie": "Resumen de la Radiografía de noviembre."
}
```

**bootcamp_corte**

```json
{
  "id": "bootcamp_corte-2026-12-07",
  "tipo": "bootcamp_corte",
  "titulo": "Bootcamp · corte 7 dic",
  "fecha": "2026-12-07T18:05:00-06:00",
  "archivos": [
    "Bootcamp_corte_2026-12-07.png",
    "Bootcamp_reporte_2026-12-07.pdf"
  ],
  "destinos": [
    "Forza A & Arlissa Oficial",
    "DAMARO $47,000 MERC",
    "HENKEM DISTRIBUIDORES"
  ],
  "pie": "Socios, envío corte al día de hoy para nuestro Bootcamp!! Un abrazo y excelente semana\nPágina con el detalle: https://ejemplo.com/bootcamp",
  "link": "https://ejemplo.com/bootcamp"
}
```

**bootcamp_registrados**

```json
{
  "id": "bootcamp_registrados-2026-12-07",
  "tipo": "bootcamp_registrados",
  "titulo": "Bootcamp registrados · 7 dic",
  "fecha": "2026-12-07T18:10:00-06:00",
  "archivos": [
    "Bootcamp_registrados_2026-12-07.pdf"
  ],
  "pie": "Vane, te comparto los registrados al Bootcamp."
}
```

**tmr_flyer**

```json
{
  "id": "tmr_flyer-2026-12-07",
  "tipo": "tmr_flyer",
  "titulo": "Flyer TMR · 7 dic",
  "fecha": "2026-12-07T08:00:00-06:00",
  "archivos": [
    "tmr-2026-12-07.png"
  ],
  "pie": "🎙️ Mañana, The Mentor's Room. ¡Los esperamos!"
}
```

**tmr_recordatorio**

```json
{
  "id": "tmr_recordatorio-2026-12-08",
  "tipo": "tmr_recordatorio",
  "titulo": "TMR recordatorio · 8 dic",
  "fecha": "2026-12-08T09:45:00-06:00",
  "archivos": [],
  "destinos": [
    "CHASEP GLOBAL"
  ],
  "pie": "⏰ Hoy a las 10:00, The Mentor's Room. ¡No falten!"
}
```

**tmr_resumen**

```json
{
  "id": "tmr_resumen-2026-12-08",
  "tipo": "tmr_resumen",
  "titulo": "TMR · Ana Torres",
  "fecha": "2026-12-08T13:00:00-06:00",
  "archivos": [
    "The_Mentors_Room_2026-12-08_Ana_Torres.pdf"
  ],
  "destinos": [
    "CHASEP GLOBAL"
  ],
  "pie": "🎙️ *THE MENTOR'S ROOM* · Resumen con Ana Torres"
}
```

**tmr_ponentes**

```json
{
  "id": "tmr_ponentes-2026-12-08-Ana_Torres",
  "tipo": "tmr_ponentes",
  "titulo": "TMR · mensaje a Ana Torres",
  "fecha": "2026-12-07T12:00:00-06:00",
  "archivos": [],
  "destinos": [
    "Ana Torres"
  ],
  "pie": "Hola Ana, quedamos mañana a las 10:00. ¡Gracias por acompañarnos!"
}
```

**smartick**

```json
{
  "id": "smartick-2026-12-07",
  "tipo": "smartick",
  "titulo": "Smartick · 7 dic",
  "fecha": "2026-12-07T21:40:00-06:00",
  "archivos": [
    "Smartick_2026-12-07.pdf"
  ],
  "pie": "Resumen del día de Smartick.\n📊 Dashboard: https://ejemplo.com/smartick",
  "link": "https://ejemplo.com/smartick"
}
```

**kof**

```json
{
  "id": "kof-2026-12-01",
  "tipo": "kof",
  "titulo": "Proyecto KOF · agendar reunión de diciembre",
  "fecha": "2026-12-01T09:00:00-06:00",
  "archivos": [],
  "destinos": [
    "Proyecto Kof"
  ],
  "pie": "Buenos días, ¿cómo están? Únicamente para que agendemos la reunión de este mes en estos días. ¿Cuándo les queda?"
}
```

**quincena**

```json
{
  "id": "quincena-2026-12-14",
  "tipo": "quincena",
  "titulo": "Nómina y gastos · 14 dic",
  "fecha": "2026-12-14T08:00:00-06:00",
  "archivos": [
    "Nomina_2026-12-14.pdf",
    "Gastos_2026-12-14.png"
  ],
  "destinos": [
    "Vane Oficina"
  ],
  "pie": "Vane, te comparto nómina y gastos de la 1ª quincena de diciembre. ¿Me confirmas si está correcto? Gracias 🙏",
  "confirmacion": true
}
```

**invitaciones**

```json
{
  "id": "invitaciones-Brindis-Luis_Mora-2026-12-10",
  "tipo": "invitaciones",
  "titulo": "Invitación Brindis · Luis Mora",
  "fecha": "2026-12-10T12:00:00-06:00",
  "archivos": [
    "Invitacion_Brindis_Luis_Mora.png"
  ],
  "destinos": [
    "Luis Mora"
  ],
  "pie": "Luis, te espero en el brindis. ¡Confírmame!"
}
```

**portal**

No se reenvía: es una pendiente para Alejandro. La deja la tarea cuando el portal Hycite pide iniciar sesión. Trae el botón "Entrar al portal" (el atajo de iOS de ese nombre, que abre Jump Desktop), avisa al llegar, recuerda a los 60 min y a las 3 h, y se marca sola como hecha cuando llega una tarjeta `chasep_interno`. Sin `destinos`, `pie` ni `link`. Detalle en `docs/fase-3/portal.md`.

```json
{
  "id": "portal-2026-12-14",
  "tipo": "portal",
  "titulo": "🔐 Entra al portal Hycite",
  "fecha": "2026-12-14T09:30:00-06:00",
  "archivos": [],
  "kpi": "Para CHASEP interno y Compras · ya está abierto en la Mac mini"
}
```

**zoom**

Una grabación de Zoom con su minuta. Sin destinos fijos: "Reenviar" abre la hoja de compartir con el PDF y el pie copiado, eliges a quién, y la tarjeta queda reenviada. El botón del link dice lo que traiga `link_boton`.

```json
{
  "id": "zoom-2026-12-08-0902",
  "tipo": "zoom",
  "titulo": "📹 Conexión TMR · Ponente: tema · 08-dic",
  "fecha": "2026-12-08T10:08:30-06:00",
  "destinos": [],
  "archivos": [
    "Minuta_2026-12-08_TMR_Ponente.pdf"
  ],
  "pie": "Conexión TMR · Ponente: tema · 08-dic\nGrabación: https://zoom.example/rec/share/abc",
  "link": "https://zoom.example/rec/share/abc",
  "link_boton": "Ver grabación"
}
```

**avisos**

```json
{
  "id": "avisos-2026-12-07-0700",
  "tipo": "avisos",
  "titulo": "Buenos días · 7 dic",
  "fecha": "2026-12-07T07:00:00-06:00",
  "archivos": [],
  "pie": "Correos importantes, notas Plaud y pendientes del día."
}
```

**otros**

```json
{
  "id": "otros-20261209-1005",
  "tipo": "otros",
  "titulo": "Resumen_Reunion_Plaud.pdf",
  "fecha": "2026-12-09T10:05:00-06:00",
  "archivos": [
    "Resumen_Reunion_Plaud.pdf"
  ],
  "destinos": [
    "Alejandro (conmigo)"
  ],
  "pie": "Acciones de la reunión con Plaud."
}
```

## Para quien programa

- **Watcher:** `watcher/`, servicio launchd `com.chasep.reportes.watcher` (plist en `watcher/`). Revisa las carpetas cada 15 s y manda cada tarjeta 30 s después de su último cambio. Al agrupar, van primero los sueltos con fecha en el nombre, luego los reservados por un meta y al final los sueltos sin fecha.
- **Worker:** `worker/`, con TypeScript y wrangler. Pruebas: `cd worker && npx vitest run`.
- **App:** `app/`, sin paso de build. Pruebas: `node --test tests/app/`. Se publica con `scripts/publicar-app.sh` (`--seco` arma y verifica sin desplegar).
- **Watcher, pruebas:** `cd ~/chasep-app && python3 -W error -X dev -m unittest discover -s watcher/tests`.
- **Secretos:** ninguno en el repo; el token de ingesta vive en el Llavero de macOS. Antes de cada push: `scripts/revisar-secretos.sh --rango origin/main..HEAD` (sin argumento solo revisa lo que está en etapa, como el pre-commit).
