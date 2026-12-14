# Inicio: bloque Ventas y ajustes de diseño (14-dic-2026)

Lo pidió Alejandro el 13/14-dic-2026 y aprobó la maqueta 3 y la fase ("Sí, empieza"). Sus palabras: "falta agregar en
el punto 2 a chasep global con el mismo comparativo… eso lo debes de poner abajo de el tablero de preguntas";
"el reporte de hycite es el que lees de mi correo y el reporte de chasep el de mi portal, por tanto no se duplican";
propuestas de diseño: "el 3 si, 4 si que pueda cambiar claro y oscuro, 5 si, 6 si, 7 si, 8 si" (1 y 2 no).

Cambio del 14-dic, 05:44 (vía su chat principal): "incluya abajo de chasep directo a mejab con su mtd y su ytd" (maqueta 4).

## Por qué
Al abrir la app quiere ver de un vistazo cómo van las ventas: budget, compras del portal y el reporte HyCite, cada uno
con su último dato y su fecha. Y aprovechar para pulir la app en uno solo movimiento.

## Alcance
### A. Bloque Ventas en Inicio (maqueta 3)
En la tarjeta **Ventas** del Inicio (que ya va justo debajo de "Pregúntale a Claude"), en lugar del KPI actual del
budget, tres bloques de arriba hacia abajo. Debajo siguen las filas de los reportes de Ventas, como hoy.
1. **Budget** — cabecera "BUDGET" y a la derecha "Corte <corte> · <d mmm>". Dos columnas: **CHASEP Directo** y
   **CHASEP Global**: compras grandes, barra de avance (compras/meta) y "x.x% de $meta".
   Fuente: D1 `hist_budget`, el `(fecha, corte)` más nuevo, filas `sub` = `CHASEP DIRECTO` y `CHASEP GLOBAL`.
2. **CHASEP · portal** — "al <d mmm>" (el `al` del mes más nuevo de `hist_mes`). Tabla de 3×2: filas **CHASEP**, **MEJAB** (red `MEJAB`) y
   **CHASEP Global**, columnas **Mes (<mmm>)** y **Año (ene–<mmm>)**; cada celda: monto y "±x.x%" vs el mismo periodo del
   año anterior. Nota debajo: "vs el mismo periodo de <año-1>".
   Fuente: D1 `hist_hycite` (actual `m+p`, anterior `pm+pp`) del año del mes más nuevo; CHASEP = red `CHASEP` (por
   `hist_dist.sub` → `hist_sub.red`); CHASEP Global = todas las filas.
3. **HyCite** — "correo del <d mmm>" (`cutDate` del año actual). Misma tabla 3×2: **CHASEP** (territorio 13588), **MEJAB** (29365) y
   **CHASEP Global** (13588 + 29365); Mes = `b[cur]` vs `a[cur]`; Año = suma `b[0..cur]` vs `a[0..cur]`.
   Fuente: R2 `historico/crecimiento.json` (`years[current]`, campos `cur`, `cutDate`, `T[].id/a/b`).
- Cada bloque es independiente: si su fuente no tiene datos, ese bloque no sale; si ninguno tiene, se queda el KPI
  de hoy (budget de la tarjeta). Nunca un error en pantalla por esto.
- Colores: negativo en el rojo de la app, positivo en el verde de la app ("cifras en color" ya existe); el resto azul
  marino / plata. Nunca dorado.
- Worker: `GET /inicio/ventas` (con sesión) arma los tres bloques con números ya sumados (sin nombres de personas).

### B. Propuestas aprobadas
- **3. Barra de abajo:** Pendientes reemplaza a Estado (Inicio, Bandeja, Correo, Pendientes, Ajustes). Estado se abre
  desde Ajustes (fila "Estado de los reportes" → `#/estado`, que marca la pestaña Ajustes). La fila Pendientes del
  Inicio se queda.
- **4. Claro y oscuro:** Ajustes › Apariencia: Automático (sigue al iPhone/Mac), Claro, Oscuro. Se guarda por equipo
  (`localStorage` `chasep.tema`). Oscuro: fondo azul marino profundo, paneles azul noche, texto blanco/plateado, azul
  CHASEP para acentos; nunca dorado. Se aplica antes de pintar (sin parpadeo blanco) y cambia `theme-color`. El cuerpo
  de un correo (iframe) se queda claro.
- **5. Cifras alineadas:** números con ancho fijo (`font-variant-numeric: tabular-nums`) en toda la app.
- **6. Tocar una cifra la abre:** Budget → reporte del budget; CHASEP · portal → reporte CHASEP interno; HyCite →
  reporte HyCite (`rutaReporte(tipo)`). También el KPI de Equipo y Finanzas abre su reporte.
- **7. Carga más limpia:** en las pantallas principales (Inicio, Bandeja/reporte, Correo, Pendientes, Resumen,
  Historial, Estado, Ajustes) cuadros grises animados en vez del panel "Cargando…" (sin animación si el equipo pide
  menos movimiento). En el Inicio, bajo la fecha: "Actualizado hh:mm".
- **8. Pendientes y resumen:** al palomear o al quitar uno ("Ya no" o borrar), aviso abajo "… · Deshacer" por 5 s.
  Palomear guarda al momento y Deshacer lo reabre; quitar espera los 5 s antes de mandarse (Deshacer lo cancela; si
  se sale de la pantalla antes, se manda). En el resumen de las 6:00, los eventos de "Próximos días" abren Google
  Calendar en ese día en lugar de `#/resumen`.

## Fuera de alcance
Propuestas 1 (juntar Resumen y Pendientes) y 2 (KPI de Finanzas). No cambia ningún reporte, tarea ni el watcher.

## Riesgos
- `hist_budget` se actualiza solo cuando el watcher sube el corte (reinicio del martes y el paso de Workflow). Hasta
  entonces el bloque Budget puede ir detrás de la tarjeta del budget; la fecha del corte lo deja ver.
- Subrequests: `GET /inicio/ventas` usa 3–4 consultas a D1 y 1 lectura de R2.
