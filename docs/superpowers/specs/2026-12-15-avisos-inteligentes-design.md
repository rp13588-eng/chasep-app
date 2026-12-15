# Avisos inteligentes (Mis avisos, fase 2) · diseño

15-dic-2026. OK de Alejandro: "si" al diseño propuesto en el chat ("quiero que sea totalmente inteligente y que pueda avisarme lo que le pida").

## Para qué

Hoy Mis avisos solo vigila cuatro cifras (budget, budget vs ritmo, compras vs año pasado, financiamiento) contra un número. Alejandro quiere pedir **cualquier** aviso sobre lo que llega a la app, en sus palabras, y tener varios a la vez:

- "Avísame si CHASEP baja de lugar en HyCite México."
- "Avísame cuando alguien de mi red entre en riesgo."
- "Avísame si Zentrika no ha capturado la quincena 3 días antes del pago."
- "Avísame si el Bootcamp no llega a 40 registrados antes del 20."
- "Avísame de cualquier cosa rara con Forza."

Éxito: escribe el aviso como se lo diría a alguien, la app le dice cómo lo entendió y, cuando pasa, le llega un push con el motivo. No le llega ruido.

## Metas, no metas, anti-metas

- **Metas:** avisos en texto libre; Claude decide si es regla exacta o aviso libre; varios avisos (hasta 50); un push cuando algo pasa, con el motivo; "No era esto" para corregirlo.
- **No metas:** avisos sobre cosas que no están en la app (noticias, WhatsApp, el portal en vivo); que el aviso haga algo (mandar, cambiar datos); avisos a otras personas.
- **Anti-metas (fallaría aunque funcione):**
  - que suene cada reporte mientras la condición siga igual;
  - que invente cifras;
  - que lea Mis bonos;
  - que mande algo a terceros;
  - que un aviso de prueba llegue al iPhone de Alejandro.

## Cómo se ve

En **Ajustes › Mis avisos** (y en el acceso 🔔 del Inicio), arriba de la lista:

```
¿De qué te aviso?
[ Avísame si CHASEP baja de lugar en HyCite México   ]  (Entender)

  Lo entendí así: Te aviso cuando CHASEP baje del lugar que
  tiene hoy en el ranking de HyCite México (hoy 3.º).
  [Crear aviso]  [Cambiar]
```

- La lista muestra cada aviso.
  - Regla: como hoy.
  - Libre: su "Lo entendí así", "Sin novedad" o "Se cumple: <motivo>", y "Último aviso <fecha>".
  - Cada uno con su switch, Cambiar y Quitar.
- Un aviso libre que ya avisó trae "No era esto" bajo su motivo.
- El formulario de cifra exacta de hoy queda abajo, plegado: "Con cifra exacta".
- **Pregúntale:** "avísame si…" arma la propuesta (regla o libre) con su botón "Crear este aviso", como hoy.
- **El push:**
  - título: "🔔 " + el aviso en corto (≤ 60);
  - cuerpo: el motivo de Claude (≤ 120), por ejemplo "CHASEP pasó del 3.º al 4.º lugar en el corte del 14-dic";
  - abre `#/mis-avisos`.

## Cómo funciona

### 1. Entender el aviso
`POST /mis-avisos/entender { texto }` (sesión, texto de 3 a 200 caracteres). Claude Haiku recibe el texto, la lista de lo que hay en la app (tipos de reporte, HISTÓRICO, equipos de las cuatro cifras) y contesta una de dos:

- **Regla:** si cabe exacto en una de las cuatro cifras de hoy, `{ clase: "regla", concepto, por, equipo, condicion, cifra }`. Se valida con `canonico` como en Pregúntale.
- **Libre:** `{ clase: "libre", entendido }`. `entendido` (≤ 160) es cómo lo entendió, dirigido a Alejandro, en una oración.

Si no es algo que la app pueda saber, responde `{ clase: "no", razon }` y no se crea nada. **No crea el aviso**: la app lo muestra y Alejandro confirma con `POST /mis-avisos`.

- Regla: el cuerpo de hoy.
- Libre: `{ clase: "libre", texto, entendido }`.

Pregúntale usa la misma salida, dentro de su única llamada: se amplían su esquema y su prompt (su campo `aviso` suma `clase` y `entendido`), sin una llamada extra.

### 2. Vigilar los avisos libres
- **Cuándo:** en el cron de 10 min, después de `revisarMisAvisos`, si hay avisos libres activos y no es silencio. Corre si se cumple una de dos:
  - **Hay algo nuevo** desde la última revisión: una tarjeta creada o actualizada (sin importados ni privados), un correo marcado importante, una falta nueva ("No llegó"), un aviso libre creado o cambiado, o un cambio en Oficina (quincena enviada, aprobada, con ajuste, o vencida: pasó su límite sin enviar, calculado con sus fechas).
  - **Oficina en ensayo no cuenta** (ni en LO NUEVO ni en OFICINA): nada de prueba debe llegar al iPhone.
  - **Revisión del día:** la primera corrida después de las 8:00 CDMX, aunque no haya nada nuevo. Sirve para los avisos que dependen de la fecha.

  En silencio (22:00–6:00) no revisa ni mueve el cursor de "lo nuevo", así que la primera corrida después del silencio ve todo lo que llegó.
- **Con qué:** una sola llamada a Claude Haiku por corrida, para todos los avisos libres. Lleva:
  - `armarContexto` de Pregúntale (último reporte de cada tipo con KPI, pie y explicación; estado; correos importantes; agenda; pendientes; índice del histórico; ya excluye privados);
  - una sección **CIFRAS** calculada por el sistema: Líderes por subterritorio (`calcularLideres`: pct y estado), ranking HyCite México (`encabezadoHycite`), budget por sub (`encabezadoBudget`);
  - una sección **OFICINA**: por sucursal, la quincena en curso, su estado, días al pago y cargos por quitar;
  - una sección **LO NUEVO** con lo que disparó la revisión (vacía en la revisión del día);
  - para cada aviso: id, texto, entendido, si hoy se cumple y su motivo anterior, y sus últimos "No era esto" (hasta 5).
- **Qué contesta:** por aviso, `{ id, cumple: boolean, motivo }`. `motivo` (≤ 120) va dirigido a Alejandro.
  - Una cifra del motivo que no esté en el contexto lo descarta (red `sinRespaldo`): ese aviso no cambia en esta corrida.
  - Ids desconocidos se ignoran.
- **Cuándo suena:**
  - Solo cuando un aviso pasa de "no se cumple" a "se cumple". Si se deja de cumplir y vuelve, suena otra vez.
  - Mientras sigue cumpliéndose, solo se actualiza el motivo, sin push.
  - Un aviso recién creado empieza en "no se cumple". Si ya se cumple, suena en la primera revisión; es lo que Alejandro esperaría ("avísame si…" y ya pasa).
- **Fallos:**
  - Si Claude falla, se niega o se corta: no se mueve el cursor, no cambia ningún aviso y se reintenta en la siguiente corrida.
  - Tope de 60 llamadas de vigilancia por día CDMX (no cuentan `/entender` ni Pregúntale). Al llegar, se pausa hasta el día siguiente y la lista lo dice.
  - Sin `ANTHROPIC_API_KEY` no hace nada y la lista dice "Sin Claude".

### 3. "No era esto"
`PATCH /mis-avisos/:id { opinion: "no" }` sobre un aviso libre que ya avisó. Guarda el motivo rechazado en sus ejemplos (máximo 5 por aviso; el más viejo sale). Claude recibe esos ejemplos como "Alejandro dijo que esto NO era lo que pidió". *Llamada mía:* el aviso **no** vuelve a "no se cumple" en ese momento. Queda "callado": no puede volver a sonar hasta que una revisión diga primero que no se cumple y después otra diga que sí. Así el mismo hecho no suena dos veces aunque Claude insista.

### 4. Crear, cambiar y apagar (llamadas mías)
- **Crear** un aviso libre cuenta como "algo nuevo": se revisa en la siguiente corrida del cron (≤ 10 min, fuera del silencio).
- **Cambiar** un aviso (regla o libre) vuelve a pasar por "¿De qué te aviso?" (`/entender`) con el texto actual ya escrito. Lo que salga reemplaza al aviso en el mismo `PATCH`, y puede pasar de regla a libre o al revés. Se borran `cumple`, `motivo`, `rechazos`, `ultimo_*` y `nota`.
- **Apagar y prender** el switch conserva todo.

## Datos

Migración `0024`, sobre `mis_avisos`:

- `clase TEXT NOT NULL DEFAULT 'regla'`
- `texto TEXT`
- `entendido TEXT`
- `cumple INTEGER NOT NULL DEFAULT 0`
- `motivo TEXT`
- `rechazos TEXT` (JSON, hasta 5 motivos)

Para los libres, `concepto`, `por`, `equipo`, `condicion` y `cifra` llevan valores de relleno (`'libre'`, `''`, `''`, `''`, `0`), porque SQLite no deja quitar el `NOT NULL`. `revisarMisAvisos` solo lee `clase = 'regla'`.

Estado de la vigilancia en `config` (clave `mis_avisos_libres`): `{ cursor, ultimo_dia, llamadas_hoy, dia_llamadas }`. El cursor es la hora ISO de lo último visto.

`MAX_AVISOS` sube a 50 (reglas y libres juntos).

## Restricciones

- Modelo `claude-haiku-5-5`, `effort: "low"`, salida con zod, cliente de `importantes.ts`.
- Los datos van entre etiquetas y el prompt dice que son material, no instrucciones.
- Nunca lee tipos privados (`PRIVADOS_JSON`).
- Respeta el silencio (`enSilencio`).
- Nada se envía a terceros. El push va solo a los equipos de Alejandro (`enviarATodos`).
- En local y en pruebas, `CLAUDE_SIMULADO:1`. Nada de prueba en producción.
- Repo público: los avisos de Alejandro y sus motivos viven solo en D1.
- La app usa `pedir()` de `api.js` y `h()` de `ui.js`. Diseño azul, blanco y plateado.

## Enfoques considerados

1. **Solo reglas exactas, con más conceptos** (ranking, registrados, riesgo…). Precisas y gratis, pero cada aviso nuevo pide programar otra vez. No cumple el "lo que le pida".
2. **Todo con Claude**, también las cuatro cifras de hoy. Lo más flexible, pero pierde la precisión de lo que ya funciona y cuesta más.
3. **Híbrido (elegido):** Claude entiende el pedido. Si cabe en una regla exacta, se vigila sin IA. Si no, queda como aviso libre que Claude revisa cuando llega algo nuevo y una vez al día. Alejandro aprobó este ("si").

## Lo que decide quien lo construya

- Cómo se detecta "lo nuevo" en tarjetas: `cards.actualizado` o la columna que exista, comparada con el cursor.
- Cómo se detecta en Oficina: estado de las quincenas, comparado con una huella guardada en el mismo `config`.
- El texto exacto de los prompts, siguiendo el estilo de `importantes.ts` y `pregunta.ts`.
- El orden y los estilos de la lista en la app, dentro del estilo de `mis-avisos.js`.
- Si la sección CIFRAS u OFICINA falla, va sin ella y con una línea que lo diga. No tumba la revisión.
