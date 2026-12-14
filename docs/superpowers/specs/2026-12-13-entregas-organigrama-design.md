# Pregúntale a Claude, fase 2: organigrama y entregas (13-dic-2026)

OK de Alejandro: "Va, las dos" (publicar la A y empezar la fase 2 en una rama aparte, sin publicar).

## Qué quiere
Pedirle a Claude "dame el reporte de Damaro" y que le **entregue** ese pedazo del reporte, listo para ver o reenviar
desde la app. Para eso Claude tiene que entender su organigrama (redes, subterritorios, líderes). Nada se envía solo.

## Cómo quedó
- **Organigrama:** texto libre que Alejandro escribe en Ajustes › Organigrama (hasta 4000 caracteres). Vive en D1
  (`config.organigrama`, `GET`/`PUT /organigrama` con sesión). **Nunca en el repo**: el repo es público y lleva nombres.
- **Contexto:** a la pregunta se le agrega el organigrama y, por cada reporte, sus archivos como `[A#]` (nombre y clase:
  imagen, PDF, dashboard HTML). Hasta 80 archivos.
- **Respuesta:** Claude devuelve `entregas` (etiquetas `[A#]`, máx. 4). El Worker quita las inventadas y repetidas y
  responde `entregas: [{ nombre, mime, archivo: "/f/<token>", reporte, ruta }]`. Prefiere la imagen del subterritorio
  (p. ej. `03 DAMARO D13.png` del corte de budget) sobre el PDF completo.
- **App:** bajo la respuesta, cada archivo con miniatura (si es imagen), "Ver", "Compartir" (hoja de iOS; Alejandro
  elige a quién) y "Abrir el reporte". El ejemplo "Dame el reporte de Damaro" reemplaza a "¿Qué falta por reenviar?".
- Sigue la red de cifras: si Claude escribe una cifra que no está en los datos, no se muestra la respuesta.

## Enfoques considerados
- **A (elegido): organigrama en texto + archivos que ya existen.** Sin migración ni cambios en las tareas: los cortes ya
  traen una imagen por subterritorio. Barato (Haiku) y se publica solo.
- B: organigrama estructurado (tabla por red/subterritorio/líder). Más rígido; Alejandro tendría que capturarlo campo por
  campo. Se puede pasar a B si el texto libre falla.
- C: armar un PDF nuevo solo de Damaro. Requiere generar archivos en el Worker o en la Mac; mucho más trabajo para lo que
  ya entregan los PNG del corte.

## Límites conocidos
- Solo entrega lo que ya llegó como archivo. Si un reporte no trae pieza por subterritorio (Compras, Hycite), entrega el
  reporte completo y lo dice.
- Los subterritorios de MEJAB no tienen hoy imagen propia en el corte de budget.
