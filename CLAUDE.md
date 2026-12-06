Responde siempre en español, directo y breve.
Proyecto: CHASEP Reportes (PWA). Sigue el prompt inicial y el CLAUDE.md del repo.
Nunca borres, muevas ni renombres archivos en ~/Claude (solo lectura).
Nunca envíes nada por WhatsApp, correo ni a terceros.
Cero secretos en el repo; credenciales solo en el Llavero de macOS.
Diseño: azul CHASEP, blanco y plateado. Nunca dorado.
Pide mi OK antes de empezar cada fase.

---

# CHASEP Reportes

PWA personal de Alejandro Sepúlveda (CHASEP 13588). Todo lo que sus tareas programadas mandaban por WhatsApp llega aquí, a su iPhone y su Mac, y él lo reenvía con un toque.

## Dónde está todo
- **`PLAN.md`:** decisiones aprobadas, fases con casillas, estado y fechas clave. Léelo al empezar y sigue desde la primera casilla abierta. Si algo choca con el encargo, manda PLAN.md.
- **`docs/ENCARGO.md`:** el prompt inicial completo, tal cual (3-dic-2026).
- **`docs/CHASEP-Reportes-Paso-1.md`:** diagnóstico del Paso 1.
- **`~/chasep-app`:** carpeta del proyecto. Aquí viven el repo, `sync.log` y `estado/`.
- **`~/Claude`:** solo lectura. Ahí no se escribe nada.

## Reglas de trabajo
- **La app no envía nada:** prepara cada envío para que Alejandro lo reenvíe. Nunca links wa.me.
- **No modificar tareas programadas:** Alejandro aplica los cambios desde su chat "🖥 Workflow".
- **Lo que hace Alejandro, no yo:** crear cuentas, poner datos de pago, `wrangler login` y `gh auth login`.
- **Antes de cada push:** revisar con git que no haya secretos (`git diff --cached`; buscar tokens y llaves).
- **Al terminar cada fase:** reportar qué hice, cómo lo probé y qué falta, en máximo 10 líneas, y luego pedir OK.

## Arquitectura
Mac mini (watcher con launchd, Python 3.9) → Worker `POST /ingest` (token del Llavero) → R2 (archivos) + D1 (tarjetas, marcas ✓ y ajustes) → Web Push → PWA en Cloudflare Pages que lee la API.
- **PWA:** carpeta `app/`, publicada en https://chasep-app.pages.dev/ (Cloudflare Pages, proyecto `chasep-app`). Las passkeys usan el RP ID `chasep-app.pages.dev`.
  - Se publica con `scripts/publicar-app.sh`. GitHub Pages solo sirve la página de mudanza (`mudanza/`).
- **Worker:** carpeta `worker/`, con TypeScript y wrangler.
  - Worker `chasep-reportes`, D1 `chasep-reportes` y R2 `chasep-reportes-archivos`, en el plan gratis.
- **Watcher:** carpeta `watcher/`, servicio launchd `com.chasep.reportes.watcher`.
  - Log en `~/chasep-app/sync.log`.
  - Estado en `~/chasep-app/estado/`.
  - Carpetas que vigila: ver PLAN.md.

## Rutas del Worker
- `POST /ingest`
- `GET /cards` y `GET /cards/:id`
- `PATCH /cards/:id`: pie y ✓ por destino. Con `version_archivos` responde 409 si la tarjeta recibió archivos nuevos desde que se vio.
- `GET` y `PUT /config`
- `/auth/*`: passkeys.
- `GET /f/:token`: archivos.
- `POST /subscribe`
- `GET` y `POST /q/:token`: página de Vanessa.
- Cron `0 13 * * *`: el aviso de las 7:00 CDMX.

## Contrato `<envío>.meta.json`
```json
{ "id": "budget-X-2026-12-09", "tipo": "budget", "titulo": "Corte budget miércoles", "fecha": "2026-12-09T17:05:00-06:00", "destinos": ["LÍDERES BUDGET - POR 88% CRECIMIENTO"], "archivos": ["V3_Global_Subterritorios_X09.png", "Corte_Budget_CHASEP_X09_2026-12-09.pdf"], "pie": "…", "texto_extra": "…", "link": "https://…", "kpi": "Budget X: 92% · +4 pts vs D", "confirmacion": false }
```
- Si existe, manda sobre las reglas por tipo.
- Mismo `id` = misma tarjeta: se actualiza.
- Los ejemplos por tipo están en `README.md`.

## Llavero (macOS)
- **Token de ingesta:** servicio `chasep-reportes`, cuenta `ingest`. Se lee con `security find-generic-password -s chasep-reportes -a ingest -w`.
- Ningún secreto va en archivos del repo ni en texto plano.

## Comandos (se confirman al cerrar la Fase 1)
```bash
cd ~/chasep-app/worker && npx wrangler deploy
npx wrangler d1 migrations apply chasep-reportes --remote
npx wrangler tail
cd ~/chasep-app/worker && npx vitest run
python3 -m unittest discover -s ~/chasep-app/watcher/tests
launchctl kickstart -k gui/$(id -u)/com.chasep.reportes.watcher
tail -f ~/chasep-app/sync.log
scripts/publicar-app.sh          # publica app/ (HEAD, ya en origin/main) en Cloudflare Pages
scripts/publicar-app.sh --seco   # arma y verifica, sin desplegar
```

## Depurar
- **No llega una tarjeta:** revisa en este orden.
  1. `sync.log`: ¿la vio?, ¿la clasificó?, ¿hubo error de red?
  2. `wrangler tail`: ¿llegó a `/ingest`?
  3. D1: `npx wrangler d1 execute chasep-reportes --remote --command "select id, tipo, estado from cards order by creado desc limit 10"`.
- **Tarjeta duplicada:** revisa el SHA-256 en `estado/` y el `id` del `.meta.json`.
- **No llega el push:** usa "Enviar aviso de prueba" en Ajustes › Dispositivos y revisa el horario de silencio (22:00–7:00).
