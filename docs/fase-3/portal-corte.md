# "Entrar al portal" también saca el corte (14-dic-2026)

Al tocar "Entrar al portal" en la app, además de poner Chrome al frente en el portal de la Mac mini, el watcher le
pide al Claude de esa Mac que arranque la tarea CHASEP interno, si no está corriendo ya (`watcher/corte.py`). La
tarea ve que no hay sesión, espera a que Alejandro entre y saca el corte. En Ajustes › Portal Hycite queda "Solo
abrir el portal, sin pedir el corte".

## Una sola vez en la Mac mini
- **Sesión de Claude Code:** Alejandro corre en la Terminal `"<claude de la app>" auth login` y autoriza con su
  cuenta. La llave la guarda Claude en el Llavero. Si va a vencer en 3 días o menos, el watcher deja un aviso en
  la app con el comando.
- **Id de la tarea:** `~/chasep-app/estado/portal-corte.json` con `{"tarea": "trig_…"}` (fuera del repo). Sin ese
  archivo el botón solo abre el portal.

## En 🖥 Workflow

Pega esto tal cual (un solo mensaje). Junta lo de las 9:00 y los 2 minutos con lo del corte pedido desde la app:

```text
Cambios aprobados por mí (14-dic-2026). No cambies nada más del prompt ni de la skill. Regístralo en la bitácora y confírmame en una línea.
1. CHASEP interno (trig_015894voRXKt5YPDJqeK9o2T): horario de 9:28 a 9:00, de lunes a sábado (CRON_TZ=America/Mexico_City 0 9 * * 1-6). En el prompt, donde diga 9:28 pon 9:00.
2. En la misma tarea, paso 3 c): la lectura del archivo de espera pasa de cada 5 min a cada 2 min. En c) 2 cambia "Cada 5 min: Bash sleep 290" por "Cada 2 min: Bash sleep 110", y en c) 3 "Bash sleep 290" por "Bash sleep 110". El límite de 3 h y lo demás no cambia.
3. En la misma tarea, pega al inicio del bloque «🗓️ HORARIO» este párrafo, tal cual:
   «📲 CORTE PEDIDO DESDE LA APP (14-dic-2026): ANTES de cualquier otra revisión de este bloque, lee con osascript `do shell script "cat /Users/alejandrosepulveda/chasep-app/estado/corte-pedido.json 2>/dev/null || echo NO"`. Si trae `{"pedido": "<hora ISO>"}` de hace 3 h o menos, esta corrida la pidió Alejandro con el botón "Entrar al portal": haz el corte aunque ya haya uno de esta semana y aunque hoy sea día 10 o 20 (no lo hagas si hoy es día 1: ese día responde "Hoy es día 1: el cierre lo manda Reporte HyCite." y termina). Si no existe, dice NO o es de hace más de 3 h, sigue el bloque igual que siempre. No borres ni cambies ese archivo.»
4. Pausa la tarea "Aviso portal Hycite" (trig_01KzT1heZ52UtmzBmMNLB4Pf, lunes 9:13): la tarjeta del portal ya sale a las 9:00.
```

## Cómo confirmar
- `grep CORTE ~/chasep-app/sync.log`: `CORTE pedido a la tarea: ARRANCADA` (la arrancó), `YA CORRE` (ya estaba
  corriendo: no arrancó otra), `ya se pidió hace N s` (dos toques seguidos), `falta portal-corte.json`, o un
  `ERROR …` de Claude (¿sesión vencida?).
- La corrida aparece en la tarea CHASEP interno de la app de Claude, y la tarjeta del corte llega como siempre.
