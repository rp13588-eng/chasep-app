# Resumen de las 6:00 — diseño corto (13-dic-2026)

Aprobado por Alejandro el 13-dic-2026 ("Sí, sin adeudos"). Reemplaza al resumen de la mañana que ya existe (`resumenDeLas7`).

## Para qué
Un solo aviso a las 6:00 que abre una pantalla con lo que Alejandro necesita saber al despertar, sin abrir cada reporte.

## Qué trae (en este orden)
1. **Ventas**: cómo va CHASEP en el Budget, cómo va CHASEP en el mes, cómo va HyCite y el subterritorio que va más atrás.
   Claude Haiku lee los últimos reportes (`budget`: la imagen Global; `chasep_interno` y `hycite`: su PDF) y escribe una
   línea por tema, solo con cifras que salen en los reportes (misma red que la explicación: `sinRespaldo`).
   Si Claude falla o cita una cifra que no está, salen los KPI de esas tarjetas tal cual.
2. **Correo**: los importantes (Gmail e iCloud) que llegaron desde el resumen anterior, sin los marcados "No era".
3. **Agenda**: los eventos de hoy de Google Calendar (solo lectura, `calendar.readonly`). Necesita que Alejandro active
   Calendar en Google Cloud y vuelva a conectar Gmail una vez; mientras, la sección dice cómo activarla.
4. **Urgente**: reportes que no llegaron (últimas 24 h), tarjetas nuevas de la noche y atrasadas (más de un día) por
   reenviar, portal pendiente, quincena (día 15 y último del mes) y cierre de mes.
5. **Pendientes de juntas (Plaud)**: después (idea 5). **Adeudos**: fuera, ningún reporte los trae.

## Cómo
- Worker: `src/resumen.ts` arma el contenido y lo guarda en `resumen_diario` (migración 0014, una fila por día de CDMX).
  `src/agenda.ts` lee Calendar con el mismo permiso de Google (se pide `gmail.modify` + `calendar.readonly`; la conexión
  sigue sirviendo si Alejandro quita el de Calendar). `correo_cuenta.permisos` guarda los permisos que dio.
- El cron del minuto 0, en la primera hora después del silencio, arma, guarda y manda un aviso (`#/resumen`). Si armarlo
  falla, sale el resumen anterior (el de conteos), para no quedarse sin aviso.
- `GET /resumen?fecha=AAAA-MM-DD` (sesión): el de ese día o el último. En local, `POST /resumen/generar` solo con el
  modo simulado.
- App: `#/resumen` (`app/js/resumen.js` y `resumen-logica.js`), con el estilo del inicio; un acceso desde el inicio.
  Ajustes › Correo dice si falta el permiso de la agenda y ofrece "Conectar de nuevo".

## Enfoques considerados
- Claude escribe todo el resumen: más caro, más riesgo de inventar. Descartado.
- Todo con los KPI, sin Claude: no hay KPI de HyCite ni del subterritorio atrasado. Descartado.
- **Claude solo en Ventas, lo demás con datos de D1** (elegido): una llamada al día con tres archivos, centavos al mes.
