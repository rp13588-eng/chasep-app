# Parámetros financieros (14-dic-2026)

Sección nueva de la app con los indicadores de HyCite Servicios Financieros, por territorio, subterritorio, compañía y
distribuidor. Maqueta aprobada por Alejandro el 14-dic-2026. Aquí no van cifras reales (el repo es público).

## Fuentes (correos de Gmail, los lee el Worker solo)
1. **"Informe de Financiamiento <Mes> <Año> - [Territorio] <número> <nombre>"**: mensual. 13588 = red `chasep`,
   29365 = red `mejab` (llega reenviado). Excel adjunto en tres formatos:
   - **A** (may–oct 2025): `Distr. Nr`, `Cash Orders`, `Financed Orders`, montos USD. Solo da financiamiento.
   - **B** (nov 2025 en adelante, mismo de 2025): A + `Total Orders` y `Total Amount (USD)`.
   - **C** (2026): arriba un bloque de 3 filas (nombres de los 6 KPI, valores del territorio, metas) y la tabla
     `Cliente, Periodo, Premier, Dist#, Cuentas por cobrar (MXN), Ordenes Cash, Total Cash (USD), Ordenes Financiadas,
     Total Financiado (USD), Total Ordenes, Financiamiento, Reserva (Nivel 1-9), Morosidad 0-30, Morosidad 31+, Cesiones,
     Mark Up`. El `Periodo` de las últimas filas a veces sube solo (202610, 202611…): manda el mes del asunto.
   - **Pivote** (primer correo de may-2025): tasa de financiamiento por distribuidor y mes, 2020–2025.
2. **"Información para el fortalecimiento de su red | MX [PNL] 13588 …"**: cada 2–4 semanas. Por distribuidor:
   cartera, saldo de reserva, `Actual Reserves %`, `Avg 6 Mo Chargeback %` y, desde oct-2026, `At Risk Status`.
   Antes de oct-2026 no viene la columna: "en riesgo" se calcula como reserva real < 15 % (con 2 decimales) o reserva
   en NaN (distribuidor sin cartera: HyCite también lo cuenta; así cuadran los % "At Risk" de sus capturas de may y jun-2026) y se marca como calculado.

## Indicadores, fórmula y meta
| Indicador | Qué mide | Meta | Suma por grupo (sub, compañía, Global) |
|---|---|---|---|
| Financiamiento | órdenes financiadas ÷ órdenes totales | ≥ 80 % | Σ financiadas ÷ Σ totales (aprox.: HyCite usa otro cálculo) |
| Reserva | reserva apartada ÷ cartera | ≥ 20 % | solo distribuidor y territorio (en Global: pesada por cartera, aprox.) |
| Morosidad 0-30 | cartera con 1–30 días de atraso ÷ cartera | ≤ 10 % | pesada por cartera (cuadra exacto con HyCite) |
| Morosidad 31+ | cartera con más de 30 días ÷ cartera | ≤ 7 % | pesada por cartera (exacto) |
| Cesiones | cartera cedida (perdida) ÷ cartera | ≤ 1.2 % | pesada por cartera (exacto) |
| Mark Up | margen sobre lo financiado | ≥ 3.2 | solo distribuidor y territorio (en Global: pesada por cartera, aprox.) |

Semáforo: verde cumple; ámbar no cumple pero está a menos de 15 % de la meta; rojo lo demás.

## `GET /financiero` (sesión)
```json
{
  "actualizado": "ISO de la última lectura",
  "territorio": [
    { "red": "chasep", "periodo": "2026-09", "financiamiento": 41.5, "reserva": 22.0, "mor030": 9.8,
      "mor31": 6.5, "cesiones": 1.1, "markup": 3.3, "aprobacion": null, "cxc": 0, "ord_fin": 0, "ord_tot": 0,
      "fuente": "excel|imagen|grafica|calculado", "dist_dudoso": false, "llego": "2026-10-14" }
  ],
  "distribuidores": {
    "campos": ["red", "periodo", "dist", "cxc", "ord_fin", "ord_tot", "financiamiento", "reserva", "mor030", "mor31", "cesiones", "markup"],
    "filas": [["chasep", "2026-09", "12345", 0, 0, 0, null, null, null, null, null, null]]
  },
  "riesgo": {
    "campos": ["fecha", "dist", "en_riesgo", "calculado", "cxc", "reserva_pct", "cb6"],
    "filas": [["2026-10-06", "12345", true, false, 0, 12.8, 2.2]]
  },
  "estructura": { "12345": { "nombre": "…", "sub": "SUB A", "compania": "13588", "compania_nombre": "…", "red": "CHASEP" } },
  "correos": [{ "tipo": "informe|fortalecimiento", "red": "chasep", "periodo": "2026-09", "llego": "2026-10-14", "estado": "ok|error|sin_excel", "detalle": null }]
}
```
- Porcentajes en puntos (41.5 = 41.5 %), Mark Up tal cual. `null` = no viene en ese formato.
- `periodo` siempre `AAAA-MM`. `territorio` trae también la serie de la gráfica (2023–2025, `fuente: "grafica"`, solo
  financiamiento) y lo leído de la imagen cuando el Excel no sirve (`fuente: "imagen"`).
- `dist_dudoso: true`: el Excel de ese mes trae distribuidores de otro territorio; no se usa por distribuidor.
- `estructura` sale de `hist_dist`, `hist_compania` y `hist_sub` (la hoja de distribuciones). Un distribuidor que no
  está ahí va como "Sin clasificar".
- La app arma todo (filtros, grupos, comparación) con estos datos; el Worker no calcula vistas.

## Meses que faltan
Un informe del mes M llega entre el día 5 y el 15 del mes M+1. La app marca como "no ha llegado" (no error) cada mes
entre el primero que hay y el último que ya debió llegar (mes anterior si hoy es día ≥ 16; si no, dos meses antes).

## Rutas de carga (token de ingesta)
- `POST /ingest/financiero/procesar` `{ max?: 1–2, todo?: true }`: lee de Gmail los correos que falten (sin `todo`,
  solo los de los últimos 45 días). Responde qué leyó. El cron hace lo mismo cada hora al minuto 30, de uno en uno.
- `POST /ingest/financiero/cargar` `{ informes?: [{ informe, llego? }], riesgo?: [...], territorio?: [...] }`: lo leído en la
  Mac con el mismo código (`tools/financiero/cargar-historico.mjs`) y las filas leídas a mano de imágenes (`fuente` imagen o
  grafica: gráfica 2023–2025, junio 2026, MEJAB marzo 2026). Las cifras viven fuera del repo. La gráfica sobre un mes que ya
  tiene fila solo pone el financiamiento (la cifra oficial); `dist_dudoso` nunca baja, y un Excel dudoso no guarda su detalle.
  Un correo de Gmail que falla por Google se reintenta; uno cuyo Excel no se pudo leer queda como `error`.

## Cifras oficiales
El financiamiento del bloque de indicadores del Excel no siempre es el que HyCite escribe en el correo o en su imagen
(Power BI): difieren por unas décimas algunos meses. Donde el correo o la imagen traen cifras, esas mandan: se cargan a
mano como `fuente: "imagen"` (con `% Aprobación`, que solo viene ahí, y la fecha de llegada). Desde jun-2026 el cuerpo
ya no trae cifras y la imagen puede venir recortada: los meses que lee el cron usan el bloque del Excel. Morosidad,
cesiones y cartera del territorio coinciden con la tabla del Excel pesada por cartera. Los KPI del territorio se
muestran con 2 decimales, como HyCite; las tablas, con 1. Global: el financiamiento oficial de cada red pesado por sus
órdenes totales (aprox.).
