# Budget de líderes · diseño (Fase 1)

Aprobado por Alejandro el 1 y 2-ene-2027 (preguntas interactivas y maqueta con logos).

## Para qué
Hoy los líderes llenan el Sheet del budget y cada actualización borra la anterior: no se ve cuánto se sumó en cada
corte. Este budget lo captura cada líder lunes y jueves, guarda cada corte y muestra lo que se sumó (venta nueva y lo
que pasó de flujo a archivado). Reemplazará al Sheet cuando Alejandro lo diga; mientras, el corte de budget actual no se toca.

## Alcance
- Budgets iniciales: DAMARO, HENKEM, "Forza y Matte" (con ARLISSA dentro por ahora) y "Forza y Fabel & Co".
  Nada de Healthy ni lo que cuelga de él; nada de MEJAB. Alejandro dirá qué distribuidores van en cada Forza.
- **Fase 1 (esta):** página del líder (ver y capturar), guardado, cálculos. **Fase 2:** pantalla de Alejandro en su app
  y avisos (push al guardar y si no capturó). **Fase 3:** cargar distribuidores desde el Sheet y entregar las ligas.
- Nunca: datos de distribuidores en el repo (solo en D1), enviar nada por WhatsApp ni correo.

## Acceso
Cada budget tiene una liga propia con clave: `https://chasep-budget.pages.dev/?b=<clave>` (32 bytes al azar). El Worker
guarda solo el SHA-256 de la clave (`budget_lideres.clave_hash`); cambiarla invalida la anterior. La página guarda la clave
en `localStorage` y la manda como `Authorization: Bearer <clave>` a `/budget-lider/*`. Esa clave no abre nada más.
CORS: `/budget-lider/*` solo desde `BUDGET_ORIGIN`. La liga la genera Alejandro (`POST /budget-lider/admin/liga/:id`,
con su sesión; Fase 2 lo pone en su app; mientras, `scripts/budget-liga.sh`, que corre él porque imprime una credencial).

## Datos (migración 0034)
- `budget_lideres`: id (damaro, henkem, forza-matte, forza-fabel), nombre, logo, orden, activo, clave_hash.
- `budget_dist`: id, budget_id, numero, nombre, compania, emp, rp, activo, orden.
- `budget_compromisos`: (budget_id, mes AAAA-MM, dist_id) → ini_vol, ini_comp, cie_vol, cie_comp (centavos).
- `budget_cortes`: id, budget_id, mes, dia AAAA-MM-DD (CDMX), guardado. Uno por día: guardar otra vez el mismo día lo reemplaza.
- `budget_valores`: (corte_id, dist_id) → vol_flujo, vol_arch, comp_flujo, comp_arch, prem (centavos; foto de todos los
  distribuidores activos en ese corte).
- Un mes nuevo empieza en cero; los meses anteriores quedan guardados.

## Rutas (clave del líder)
- `GET /budget-lider/estado?mes=` → budget, mes, hoy, distribuidores, compromisos, cortes del mes (con valores).
- `POST /budget-lider/corte { valores: [{ dist, vol_flujo, vol_arch, comp_flujo, comp_arch, prem }] }` (pesos, ≥ 0, ≤ 10 M).
- `PUT /budget-lider/compromisos { dist, ini_vol, ini_comp, cie_vol, cie_comp }` (mes en curso; null = vacío).
- `PUT /budget-lider/personas { dist, emp, rp }`.
- `POST /budget-lider/distribuidores { numero, nombre, compania }`, `DELETE /budget-lider/distribuidores/:id` (se desactiva).

## Cálculos (en la página, `budget/js/logica.js`)
Por distribuidor, contra el corte anterior del mismo mes (o ceros):
- **Se archivó** = archivado hoy − archivado antes (si sube).
- **Venta nueva** = flujo hoy − (flujo antes − se archivó). Regla de Alejandro: una venta entra primero a flujo (1 a 5
  días) y luego se archiva; lo que sale de flujo debe aparecer en archivado.
- **Avisos** (no bloquean): se archivó más de lo que había en flujo ("archivado sin pasar por flujo"); venta nueva
  negativa ("flujo que no se archivó"); archivado que baja.
- Acumulados: volumen y compras (flujo + archivado), premiums; relación volumen ÷ compras.
- Avance = compras ÷ compromiso (el de cierre si existe, si no el de inicio); lo mismo en volumen. Esperado = día del
  mes ÷ días del mes. Color: al ritmo (≥ esperado), cerca (≥ 80 % del esperado), atrasado.
- Por compañía y total: número de distribuidores, EMP, RP, y promedios (compras y volumen por distribuidor, personas por
  distribuidor, compras por persona).

## Página (`budget/`, Pages `chasep-budget`)
Diseño de la app (oscuro "Eléctrico": fondo #0A1A3F con resplandor y mosaico, vidrio, azul/blanco/plata, nunca dorado),
logo del budget en cuadro blanco. Pantallas de la maqueta: resumen (tarjetas arriba, compañías y distribuidores abajo) y
captura (por distribuidor: antes / hoy, con lo que se suma y avisos al momento; Guardar corte). Editar compromisos,
EMP/RP y dar de alta o baja distribuidores desde el detalle de cada uno. Sin service worker (siempre la última versión).

## Pendiente para después
Tipo de cambio (del reporte CHASEP interno) y en qué se usa; logos de Forza+Matte, Forza+Fabel y Arlissa.
