# Histórico y reportes comparativos (13-dic-2026, fase 2 de Pregúntale a Claude)

Pedido de Alejandro: "lo que busco es que se tenga todo el histórico. Las tareas programadas tenían toda la información";
y que cualquier comparativo (un equipo contra otro, un mes contra otro, una compañía sola) se lo arme y se lo entregue.

## Qué se carga y de dónde (inventario del 13-dic)
| Fuente | Desde | Dónde vive | En el servidor |
|---|---|---|---|
| Compras y ventas Hycite por distribuidor | ene-2026 (cada mes contra el mismo de 2025) | Mac mini: `hycite-reportes/data/latest.json` | D1 `hist_hycite` (+ estructura en `hist_dist`, `hist_compania`, `hist_sub`) |
| Budget por subterritorio | 30-jul-2026 (33 cortes al 13-dic) | Sheet "histórico" del corte (15 filas por corte) | D1 `hist_budget` |
| Icebreakers | 29-dic-2025 | `tools/icebreakers/state.json` | R2 `historico/icebreakers.json` (sin comparativo aún) |
| Radiografía | dic-2024 a sep-2026 | `tools/radiografia/out/resumen.json` | R2 `historico/radiografia.json` (sin comparativo aún) |
| Crecimiento Hycite | 2020–2026 por año | `tools/hycite/data.json` | R2 `historico/crecimiento.json` (sin comparativo aún) |

Los nombres (distribuidores, compañías, líderes) viven solo en D1/R2, nunca en el repo.

## Cómo entra
- `PUT /ingest/historico` (token de ingesta): `{ fuente, … }`. Reemplaza lo de esa fuente (idempotente).
- `watcher/historico.py`: lee las fuentes (solo lectura) y sube solo lo que cambió (SHA en `estado/historico.json`). El
  watcher lo corre una vez por hora; a mano: `python3 watcher/historico.py [--seco] [--todo]`.
- Budget: la carga inicial sale del Sheet (`estado/historico-budget.json`, fuera del repo). Los cortes nuevos entran solos
  cuando la tarea deja `historico_filas.json` en `~/Claude/Reportes/historico/budget/<C>-<fecha>.json` (texto para
  Workflow: `docs/historico/budget-workflow.md`); mientras no se pegue, el budget se queda en el último corte cargado.
- Los cortes de jul–sep del Sheet traen porcentajes sin punto decimal ("626" por 62.6): no se adivinan y salen "—".
  Los porcentajes como fracción ("0.876") se pasan a puntos y la coma decimal ("2,35") se respeta.

## Cómo se arma el comparativo
1. Claude (Haiku) lee la pregunta con un índice de lo disponible (meses, cortes, redes, subterritorios, compañías) y
   devuelve un `comparativo`: `{ fuente: compras|ventas|budget, por: red|subterritorio|compania|distribuidor, grupos, periodos }`.
2. El Worker hace las cuentas con D1 (nunca Claude) y arma `{ titulo, columnas, filas, nota, faltan }`.
3. Si un periodo o grupo no existe, lo dice en `faltan` ("No hay datos de octubre 2025 por distribuidor") en vez de inventar.
4. La app pinta tabla y barras, y "Compartir" manda el comparativo como imagen PNG (hoja de iOS). Nada se envía solo.

Reglas de cuentas: compras = mercancía + premiums (como el PDF de CHASEP interno); crecimiento = actual / año anterior − 1.
Redes: CHASEP Global = todo; CHASEP (directo) = subterritorios con premier CHASEP; MEJAB = premier MEJAB.

## Enfoques considerados
- **A (elegido):** histórico en el servidor y la app arma el reporte. Segundos, sin depender de la Mac encendida.
- B: PDF formal desde la Mac mini. Más lento y depende de la Mac.

## Fuera de esta versión
Comparativos de Icebreakers, Radiografía y Crecimiento (quedan guardados); semana contra semana del portal; avisos que
Alejandro pide (idea 3).
