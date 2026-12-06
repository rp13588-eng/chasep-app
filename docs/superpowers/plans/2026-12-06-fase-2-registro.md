# SDD ledger — plan: /Users/alejandrosepulveda/chasep-app/docs/superpowers/plans/2026-12-06-fase-2.md
Spec: docs/ENCARGO.md + PLAN.md § Fase 2 (plan argues from them).
Ruling: trabajar en main, sin worktree — así se hicieron Fase 1 y 3 (PLAN.md lista commits en main), Alejandro dijo "Sí, arranca"; sin push hasta el final con revisar-secretos — coste: commits a medio hacer en main local si se interrumpe.
Pre-flight:
- T1→T2: enviarPush(sub,datos,env) usado por POST /subscribe/prueba. OK.
- T1/T2→T3: avisar usa enviarPush y tabla suscripciones (T2). OK.
- T2→T4: app consume /vapid, /subscribe (POST/GET/DELETE), /subscribe/prueba. OK.
- T3→T5: aviso de Vanessa usa enviarATodos de T3 pero sin silencio. Ruling: T3 expone enviarATodos(env, datos) además de avisar — Vanessa necesita saltarse el silencio — coste: ninguno.
- T5 migración en 0004 junto con T2: Ruling: T5 añade 0005_confirmaciones.sql en vez de editar 0004 — 0004 ya estaría commiteada en T2 — coste: ninguno.
Task 1: Ruling: el test concatenaba dos base64 (no se puede); se usa el cuerpo final de la sección 5 del RFC — coste: ninguno.
Task 1: complete (commits c8d3446..76d011e, tests: npx vitest run →    Duration  4.44s (transform 4.76s, setup 15.41s, import 435ms, tests 2.47s, environment 1ms))
Task 2: Ruling: enviarATodos y contarPorReenviar viven en avisos.ts desde la Tarea 2 (la prueba los necesita); 'este' = misma passkey que la sesión (el servidor no conoce el endpoint del navegador) — coste: dos equipos con la misma passkey se marcarían ambos 'este'.
Task 2: complete (commits 76d011e..4e96f0e, tests: npx vitest run →    Duration  4.86s (transform 4.72s, setup 17.01s, import 434ms, tests 2.56s, environment 2ms))
Task 3: Ruling: el envío vive en notificar.ts (no en avisos.ts) — ingest→avisos→auth→ingest era un ciclo de imports — coste: ninguno.
Task 3: Ruling: tarjetas importadas o con estado_inicial reenviada no avisan; el resumen corre aunque el silencio esté apagado (las atrasadas igual se avisan a las 7:00) — coste: un aviso diario si Alejandro apaga el silencio.
Task 3: Ruling: index.ts exporta {fetch, scheduled} y `app` con nombre; las pruebas usan { app } — coste: ninguno.
Task 3: complete (commits 4e96f0e..c7cdb40, tests: npx vitest run →    Duration  5.23s (transform 4.72s, setup 18.31s, import 505ms, tests 3.46s, environment 1ms))
Task 5: Ruling: hecha antes que la Tarea 4 — es la que tiene fecha (14-dic) — coste: ninguno.
Task 5: Ruling: el token se guarda en claro (como token_url de archivos) porque el detalle lo pone en el pie — coste: quien lea D1 puede responder por Vanessa.
Task 5: Ruling: GET/POST de un token ya usado (y vigente) → 409 "Ya se había confirmado"; reemplazado o vencido → 410 "ya no es válido" — más claro para Vanessa que "no válido" — coste: ninguno.
Task 5: Ruling: títulos del push "✅ Vanessa confirmó: <título>" / "✏️ Vanessa pide corrección: <título>" (cuerpo = comentario) en vez de "<fecha>" — el título ya trae la quincena — coste: ninguno.
Task 5: Ruling: el detalle muestra también "⏳ Falta que Vanessa confirme" mientras no responde — coste: ninguno.
Task 5: Ruling: tarjetas.test (detalle) tenía confirmacion:true; ahora espera también la línea de Vanessa — comportamiento buscado — coste: ninguno.
Task 5: complete (commits c7cdb40..cbe33bb, tests: npx vitest run →    Duration  5.55s (transform 4.65s, setup 19.75s, import 771ms, tests 4.42s, environment 1ms))
Task 4: Ruling: el badge al cargar la bandeja ya existía (Fase 1, bandeja.js ponerBadge); no se tocó — coste: ninguno.
Task 4: Ruling: con la app abierta, el toque del aviso enfoca la ventana y manda postMessage {tipo:"abrir", url}; app.js cambia el hash (WindowClient.navigate no sirve en ventanas no controladas) — coste: ninguno.
Task 4: Ruling: al quitar "este equipo" también se hace unsubscribe local; al cargar, si el navegador tiene suscripción y el servidor no, se vuelve a dar de alta (410 borrado) — coste: ninguno.
Task 4: verificado en vista previa local: panel Dispositivos y página /q con 7 imágenes; en el navegador integrado el permiso sale "denied" (esperado).
Task 4: nota: una corrida de tests/app dio 1 falla que no se repitió en 4 corridas (posible prueba inestable de tiempos).
Task 4: complete (commits cbe33bb..88ad24c, tests: node --test tests/app/ → ℹ duration_ms 718.508167)
Final review: subagente opus, 0 Critical, 3 Important, 12 Minor.
Final: fixed pie editado con link viejo de Vanessa — "un pie editado que trae el link viejo recibe el link nuevo tras una corrección" RED→GREEN, suite 175/175 + app 208/208
Final: fixed "este equipo" por passkey — app compara SHA-256 de su endpoint (hashEndpoint/marcarEste) RED→GREEN; la app manda el nombre del equipo ("el equipo lo nombra la app si lo manda") RED→GREEN; el servidor ya no devuelve `este`
Final: fixed equipo quitado desde otro que volvía solo — sin re-alta automática; suscrito = el servidor tiene el hash local (marcarEste "Quitado desde otro equipo") RED→GREEN
Final: Ruling: Minor 1 (respuesta de Vanessa no atómica + sin re-chequeo de versión) re-calificado a Important — si falla, la confirmación del 14-dic se pierde sin aviso — arreglado con db.batch condicionado; la prueba "una respuesta para una versión que ya cambió" pasó antes del arreglo (no se puede simular la carrera entre lectura y escritura) — coste: la carrera queda sin prueba que la reproduzca.
Final: minor (deferred): resumen 7:00 cuenta tarjetas ya reenviadas, "cambio" como "nuevas", ignora switch por tipo en atrasadas y borra pendientes antes de enviar.
Final: minor (deferred): fallo tras el batch de /ingest (asegurarToken/SELECT) pierde el aviso "nueva" en el reintento.
Final: minor (deferred): link de Vanessa vencido (7 días) sigue en el pie y no hay forma de renovarlo sin archivos nuevos.
Final: minor (deferred): la página /q expone tokens /f permanentes de las imágenes.
Final: minor (deferred): POST /subscribe acepta cualquier https (no solo hosts de push).
Final: minor (deferred): sin pushsubscriptionchange ni re-sincronización al abrir la app.
Final: minor (deferred): avisos con el mismo tag pueden llegar sin sonido en Chrome macOS (sin renotify).
Final: minor (deferred): "Activar" puede quedarse colgado si serviceWorker.ready nunca resuelve.
Final: minor (deferred): VAPID_PUBLICA falta en wrangler.toml (se pone en la Tarea 6).
Final: minor (deferred): el recorte puede partir un emoji compuesto (ZWJ/bandera).
Final: minor (deferred): una corrida inestable de tests/app sin investigar.
Final: minor (deferred): prueba inestable preexistente tests/app/bloqueo.test.mjs 'estadoAlVolver… 15 min' (Fase 1, 1 de 8 corridas): actual null, esperado 'solo-lectura'.

## Revisión de los 12 menores (6-dic-2026, tarde)
Arreglados:
- Respuesta de Vanessa atómica y con re-chequeo de versión (ya en 374022a).
- Resumen de las 7:00: no cuenta las ya reenviadas ni las borradas, separa "cambió" de "nueva", las atrasadas respetan el switch del tipo y solo borra los pendientes que leyó, después de enviar.
- Una falla de la página de Vanessa al ingestar ya no se come el aviso de tarjeta nueva.
- POST /subscribe solo acepta servicios de push conocidos (Apple, Google, Mozilla, Microsoft).
- renotify: un aviso que reemplaza a otro con el mismo tag vuelve a sonar.
- "Activar" ya no se queda colgado: el service worker tiene 10 s para quedar listo.
- VAPID_PUBLICA en wrangler.toml (ya en bc59f0f).
- El recorte no parte emojis compuestos (por grafemas, Intl.Segmenter).
- Prueba inestable de estadoAlVolver (75d488b): ponerSoloLectura acepta la hora; fallaba si pasaba 1 ms.
Quedan anotados (no son rápidos o no conviene tocarlos):
- ~~Link de Vanessa vencido (7 días)~~ Resuelto el 6-dic (59dbfbc): botón «Nuevo link para Vanessa» en el detalle (`POST /cards/:id/vanessa`), invalida el anterior y copia el pie.
- La página /q muestra tokens /f permanentes de las imágenes: aceptado (PLAN: nada es confidencial); cambiarlo pide tokens /f con vencimiento.
- Sin pushsubscriptionchange: si el navegador rota la suscripción, ese equipo deja de recibir hasta reactivar en Ajustes › Dispositivos. El SW no tiene la sesión para volver a darse de alta solo.
