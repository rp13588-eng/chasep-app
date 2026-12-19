# Pregúntale a Claude inteligente — fase 1: que pueda consultar todo

19-dic-2026. Pedido de Alejandro: que "Pregúntale a Claude" sea "totalmente inteligente": que tenga acceso a todos los
dashboards, toda la información y todo el histórico (budget, compras, ventas, Icebreakers, HyCite, lo que pida), que le dé
el dato que quiera y, más adelante, que le arme un PDF o un dashboard interactivo con los comparativos que pida.
Modelo elegido por él: **Claude Opus 5.5** (`claude-opus-5-5`). Este documento es solo la fase 1; las fases 2
(dashboard interactivo) y 3 (PDF) van después, cada una con su OK.

## Para qué
Hoy Pregúntale contesta con lo último de cada reporte y con un comparativo chico (compras, ventas o budget; hasta 12
grupos y 6 periodos). Alejandro quiere preguntar cualquier cosa de su negocio, de cualquier mes o año que haya en la app,
y que le conteste con el dato exacto y de dónde salió. La fase 1 deja eso listo y es la base de las fases 2 y 3: las
tablas que arma aquí son las mismas que después irán al dashboard y al PDF.

Ejemplos que tiene que contestar bien:
- "¿Cómo va Forza contra su meta y cómo iba hace un mes?"
- "Compras de CHASEP de enero a noviembre contra el año pasado, mes por mes."
- "¿En qué lugar va CHASEP en HyCite México este año y cómo iba en 2023?"
- "¿Qué subterritorio creció más en Icebreakers en noviembre?"
- "Financiamiento de MEJAB los últimos 6 meses."
- "¿Cuánto gastó Boulevares en la última quincena contra el promedio?"
- Seguimiento: "¿y en octubre?" justo después de otra pregunta.

## Objetivos
- Consultar todo lo que la app ya tiene, de cualquier fecha disponible, con las cuentas hechas por el servidor.
- Cada cifra de la respuesta sale de una consulta y la respuesta dice de dónde (reporte, fuente y fecha de corte).
- Preguntas de seguimiento dentro de la misma plática.
- Saber cuánto cuesta: cuántas preguntas van hoy y el gasto aproximado.

## Fuera de esta fase
- Dashboard interactivo (fase 2) y PDF (fase 3).
- Datos que la app no tiene: no busca en internet, no entra al portal Hycite, no lee Drive ni WhatsApp.
- Mis bonos y el fondo NL: siguen privados; Pregúntale no los lee (`privado.ts`).

## Lo que no puede pasar (anti-objetivos)
- Que invente o calcule una cifra: Claude nunca suma ni saca porcentajes; si una cifra de la respuesta no está en lo
  que devolvieron las consultas, la respuesta no se muestra (la red `sinRespaldo` que ya existe).
- Que mande, cambie o borre algo. Solo lee.
- Que una pregunta se coma el plan gratis de Cloudflare o tumbe otras partes de la app.
- Que el gasto se dispare sin que Alejandro lo vea.

## Enfoques considerados
- **A. Claude con herramientas de consulta (elegido).** Claude recibe la pregunta, un índice de lo que hay y unas pocas
  herramientas ("consulta compras", "consulta budget"…). Pide lo que necesita, el servidor hace las cuentas y le
  devuelve tablas; Claude puede pedir otra consulta si le falta algo y al final redacta. Exacto (las cuentas son del
  servidor), barato porque solo viaja lo pedido, y las tablas sirven tal cual para el dashboard y el PDF.
- B. Meterle todo el histórico en cada pregunta. Simple, pero ~100 mil tokens por pregunta (unos US$0.40 solo de
  entrada) y Claude tendría que calcular él, que es justo lo que no queremos.
- C. Mandar la pregunta al Claude Code de la Mac mini. Puede todo, pero tarda minutos, depende de que la Mac esté
  prendida y con sesión, y abre la Mac a lo que se escriba en la app. Descartado.

## Cómo funciona

### La plática
1. Alejandro escribe en la caja "Pregúntale a Claude" del inicio (hasta 300 caracteres, como hoy).
2. La app manda `POST /pregunta { texto, antes? }`. `antes` son hasta las 3 preguntas y respuestas anteriores de esa
   misma plática, solo en texto (para "¿y en octubre?"). Las tablas de antes no viajan: si Claude las necesita, vuelve a
   consultar. Las cifras de una respuesta anterior ya se revisaron, así que cuentan como respaldo si se repiten. El servidor no guarda las pláticas; si Alejandro sale del
   inicio o toca "Nueva pregunta", la plática empieza de cero.
3. El Worker le pasa a Opus 5.5: las reglas, el índice de lo que hay (fuentes, meses y cortes disponibles, nombres de
   redes, subterritorios, compañías y directores), el contexto que ya usa hoy (última tarjeta de cada tipo, pendientes,
   correos importantes, agenda, organigrama) y las herramientas.
4. Claude pide consultas. El Worker las corre y le devuelve cada resultado como una tabla con id (`T1`, `T2`…), su
   fuente y su fecha de corte. Hasta **6 vueltas** y **12 consultas** por pregunta; si se acaba, contesta con lo que tenga.
5. Claude termina con una salida estructurada: `respuesta` (texto corto), `tablas` (ids de las tablas a mostrar, hasta 3),
   `fuentes`, `entregas` (archivos de tarjetas, como hoy), `aviso` (propuesta de Mis avisos, como hoy) y `sin_datos`.
6. El Worker revisa cada cifra de `respuesta` contra las tablas devueltas, el contexto, la pregunta y `antes`
   (`sinRespaldo`). La revisión compara el valor del número, no su escritura: "$1,234,567", "1,234,567" y "1234567"
   son la misma cifra; "$1.2M" no cuenta (las reglas piden copiar la cifra como viene en la tabla). Si alguna cifra no
   tiene respaldo, se muestra el mensaje de siempre ("No pude contestar con datos seguros…").
7. La app muestra la respuesta, debajo las tablas elegidas (las del servidor, nunca escritas por Claude), "De:" con las
   fuentes y los botones que ya existen (archivos, "Crear este aviso").

### Las herramientas (todas de solo lectura)
Cada una valida lo que pide Claude, hace las cuentas en el servidor y devuelve una tabla
`{ id, titulo, fuente, corte, columnas, filas, nota, faltan }`. Lo que no existe no se rellena: va en `faltan`
("No hay compras de 2024 por distribuidor"). Las celdas ya van **formateadas por el servidor** ("$1,234,567", "+12.3 %",
"87.6 %"), y cada comparación trae hechas sus columnas de diferencia ("Dif." en pesos y en puntos, y "%"): así Claude
copia cifras y nunca resta ni divide. Si Claude quiere una diferencia que la tabla no trae, pide otra consulta.

| Herramienta | Qué contesta | De dónde |
|---|---|---|
| `compras_ventas` | Compras o ventas del portal por red, subterritorio, compañía o distribuidor; meses, año acumulado o rango; contra el mismo periodo del año anterior; ranking (los N primeros / últimos). | `hist_hycite`, `hist_mes`, `hist_dist`, `hist_compania`, `hist_sub` (el año anterior sale de `pm`/`pp`/`pv`). |
| `budget` | Meta, compras, % y ritmo por subterritorio o total; el último corte, uno por fecha o la serie de cortes entre dos fechas. | `hist_budget` (35 cortes, desde el 30-jul-2026). |
| `hycite_mexico` | Total de México, ranking de directores y lugar de CHASEP y MEJAB por mes o año, 2020 a 2026; crecimiento contra el año anterior. | `historico/crecimiento.json` (R2), con las reglas de `calcularHycite` ("Otros" sin lugar, el corporativo cuenta como director). |
| `icebreakers` | Por subterritorio y total, mes y año acumulado contra el año anterior, cualquier mes cargado (nov-2024 en adelante). El `data.json` público del dashboard (el mismo del encabezado, con su caché de 10 min) y, si no contesta, la copia `historico/icebreakers.json` de R2 (ya existe, misma forma; la sube la Mac). Regla del dashboard: el mes abierto contra `prev_same`. |
| `financiamiento` | Por red, periodo y, donde hay detalle, subterritorio: financiadas, totales y %; distribuidores en riesgo. | `fin_territorio`, `fin_dist`, `fin_riesgo`. |
| `oficina` | Por sucursal: totales de quincenas, gastos por concepto, nómina, caja, rentas, multas y recargos; una quincena, las últimas N o un rango; contra el promedio. | Tablas `oficina_*`. Lo capturado en ensayo no entra; las quincenas del histórico de los Sheets sí. |
| `radiografia` | El resumen de la radiografía del territorio (corte, distribuidores, año contra año). | `historico/radiografia.json` (R2). |

Las fuentes de R2 ya existen (las sube la Mac con `PUT /ingest/historico`): `crecimiento.json` (años 2020 a 2026),
`icebreakers.json` y `radiografia.json` (un resumen corto). La herramienta de hoy `comparar` se absorbe en `compras_ventas` y `budget` (mismas cuentas, límites nuevos:
hasta 30 grupos y 24 periodos por tabla, y 60 filas). Reportes recientes, pendientes, correos importantes y agenda se
quedan como contexto fijo, como hoy.

### Reglas para Claude (en el sistema)
- Contestar en español, directo y breve (hasta 5 oraciones), sin formato. Las tablas llevan el detalle.
- Toda cifra sale de una tabla o del contexto. Si no hay dato, decir qué falta y desde cuándo hay.
- Usar los nombres tal como vienen en el índice; si un nombre es ambiguo ("Forza" puede ser subterritorio o compañía),
  elegir el del organigrama y decirlo.
- Para "lo que llevo", "este mes", "el año pasado": la fecha de hoy en CDMX y el último corte del índice.

### Detalles del modelo (Opus 5.5)
- `claude-opus-5-5` en una constante nueva solo para Pregúntale (`MODELO` de `importantes.ts` sigue en Haiku para
  Importantes, Mis avisos y la explicación de reportes). SDK oficial que ya usa el Worker (`@anthropic-ai/sdk`, v1.20).
  Bucle de herramientas propio (el Worker corre cada consulta y cuenta vueltas y consultas).
- La respuesta final sale como salida estructurada junto con las herramientas. Si en el SDK 1.20 no se pueden juntar,
  la respuesta final es una herramienta más, `contestar`, con su esquema estricto, y las reglas le piden terminar con
  ella. Se decide al hacer el plan, leyendo la documentación del SDK, no a ojo.
- Effort `medium` (el que trae por omisión Opus 5.5), dicho explícito. El pensamiento no se apaga en este modelo.
- Sin `tool_choice` forzado (en Opus 5.5 da 400): `auto`, herramientas con `strict: true`.
- La plática con Claude dentro de una pregunta solo crece (se agregan mensajes, nunca se editan los de antes), como
  pide el pensamiento preservado; los bloques de pensamiento se devuelven sin tocar.
- Si Claude se niega (`stop_reason: "refusal"`), se usa el respaldo del servidor (`fallbacks: "default"`) y, si aun así
  no hay respuesta, "No pude contestar…".
- Caché de prompts en las reglas, el índice y las herramientas, que casi no cambian entre preguntas.
- Tiempo: cada vuelta con Claude va en streaming entre el Worker y Anthropic (evita que una vuelta larga se corte), con
  hasta 60 s por vuelta; la pregunta completa se corta a los 90 s y contesta con lo que haya. La app espera hasta 100 s
  (hoy son 35 s, `LIMITE_PREGUNTA_MS`) y dice "Consultando…". Lo normal esperado: 10–30 s. Un Worker no tiene tope de
  tiempo de reloj mientras la app siga conectada; si en la práctica falla, el respaldo es que la pregunta corra aparte
  y la app pregunte por el resultado (queda anotado como riesgo, no se construye de entrada).

### Límites y costo
- Plan gratis de Cloudflare: 50 consultas a D1 por invocación y 50 llamadas externas (cada vuelta con Claude es una;
  Icebreakers, otra). Cada pregunta lleva su contador de consultas a D1: el contexto fijo usa ~10 y cada herramienta 1–3.
  El índice no se arma en cada pregunta: se guarda armado en `config` y se rehace solo cuando cambia `hist_carga`
  (1 consulta para leerlo). Las herramientas dejan de consultar al llegar a 42 y contestan "sin margen"; Claude
  responde con lo que tiene. Las pruebas miden el peor caso con `contarConsultas`.
- Las cuentas pesadas (crecimiento e Icebreakers, ~120 KB) se leen de R2 una vez por pregunta y se guardan en memoria
  durante esa pregunta.
- Tope de **60 preguntas por día** (CDMX); la 61 dice "Llegaste al tope de hoy". Cuenta toda pregunta que llegó a
  llamar a Claude, aunque falle o se cancele (ya costó); una pregunta rechazada antes (vacía, muy larga) no cuenta.
  Cada pregunta anota tokens (entrada, caché y salida) y su costo con las tarifas de Opus 5.5 escritas en el código con
  su fecha (US$4 y US$20 por millón; lectura de caché US$0.20). Ajustes muestra "Hoy: N preguntas · ~$X" y el mes.
- Costo estimado por pregunta: US$0.15–0.30 (3 a 6 pesos), según las vueltas. Es un cálculo, no una medición: se mide
  con las primeras preguntas reales y se le reporta a Alejandro.

## Qué cambia en la app
- La caja del inicio se queda donde está. Al contestar, la respuesta muestra debajo hasta 3 tablas (con scroll
  horizontal si son anchas) y "De:" con la fuente y el corte de cada una.
- "Nueva pregunta" limpia la plática; mientras no, la siguiente pregunta es de seguimiento.
- "Consultando…" mientras espera, con "Cancelar".
- Ajustes › Pregúntale: el uso de hoy y del mes.

## Qué falta del histórico (revisar en la fase 1, sin bloquearla)
- Compras y ventas por distribuidor: solo 2026 con su año anterior (2025) por mes. Antes de 2025 no hay detalle.
- Budget: desde el 30-jul-2026. Si hay cortes más viejos en el Sheet, se cargan con la misma ruta de siempre.
- Icebreakers desde nov-2024; HyCite México desde 2020.
- El índice le dice a Claude exactamente qué hay, para que conteste "no hay datos de…" en vez de adivinar.
- La sesión "dashboards" está armando la página interactiva del Budget en reportes-chasep. Esta fase no la duplica:
  lee los mismos datos del budget que ya llegan al servidor. En la fase 2, si lo que pide Alejandro ya es esa página,
  se le manda ahí.

## Pruebas
- Cada herramienta con datos de prueba: cuentas, año anterior, rangos, nombres ambiguos, lo que falta.
- El bucle con Claude simulado (como `CLAUDE_SIMULADO`): varias vueltas, topes de vueltas y consultas, cifra sin
  respaldo, negativa, tope del día, seguimiento con `antes`.
- Contador de consultas a D1 por pregunta (`contarConsultas`, como en las pruebas de avisos).
- Prueba de punta a punta antes de publicar, en el entorno de prueba.
- Después de publicar: Alejandro hace 5–10 preguntas reales y se revisa respuesta por respuesta y el costo real.

## Lo que decide quien lo construye
- Nombres exactos de herramientas y campos, y el formato del índice.
- Cómo se dibujan las tablas en la app, dentro del diseño de siempre (azul CHASEP, blanco y plateado).
- Si la tabla de uso es nueva o va en `config`.
