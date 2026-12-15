# CHASEP Oficina con sucursales · plan de construcción

**Objetivo:** Boulevares y Zentrika en la misma app, cada una con lo suyo, y los distribuidores ligados al archivo de Drive "DISTRUBUCIONES CHASEP & MEJAB".

**Maqueta:** `docs/diseno/oficina-sucursales.html`. **Contrato:** `docs/oficina/contrato.md` (se actualiza en la Tarea 7).

## Decisiones de Alejandro (14-dic-2026)
- Sucursales: Boulevares y Zentrika. Lo que ya existe (catálogo, histórico cargado, ajustes) queda como Boulevares.
- Una misma administradora puede llevar las dos: un código por sucursal, el mismo equipo y el mismo PIN; en su app cambia arriba.
- Renta y mantenimiento de Zentrika, por adelantado: fijos en la 2ª quincena con la nota "cubre el mes siguiente".
- Ensayo por sucursal.
- Ella puede agregar, cambiar y dar de baja conceptos, personas y distribuidores (ya existe).
- Renta de distribuidores: DJ $9,000; cualquier otro nivel (N1–N4, BLUE, ROYAL, PNL) es autorizado, $10,000. Igual en las dos sucursales.
- Un adicional que ella cobre va como otro concepto de ingreso (no cambia la renta).
- El archivo de Drive se lee solo, cada día, con el permiso de Google (solo lectura de hojas). Alejandro reconecta Google una vez.

## Restricciones
- Nada se publica sin su OK; antes `prueba-e2e.py` y `regresar.sh --anotar`, fuera de las ventanas.
- Ningún nombre, número de distribuidor ni monto real en el repo. El id del archivo de Drive va como ajuste en D1 (`config`), no en el código.
- Migración nueva (0020 o el siguiente libre al juntar). No toca lo de Reportes.

## Tareas
1. **Migración y datos por sucursal.** Tabla `oficina_sucursales` (id, nombre, admin, correo, días, interruptores, ensayo, rentas_desde, recargo, tarifas autorizado/DJ). `sucursal_id` en equipos, códigos, personas, conceptos, distribuidores, quincenas (la llave pasa a `sucursal + id`), cargos, pagos, pedidos y hechos. Lo actual se copia como sucursal 1 "Boulevares". Pruebas: lo cargado sigue igual; dos sucursales no se ven entre sí.
2. **Acceso.** El código se pide por sucursal; un equipo puede tener varias (`oficina_equipo_sucursales`). Toda ruta de ella recibe la sucursal y valida que su equipo la tenga. Pruebas: el token de Boulevares no lee Zentrika; mismo PIN para las dos.
3. **Quincena, distribuidores y cron por sucursal.** Todo lo de hoy, filtrado por sucursal: avisos, recargos, ensayo y rentas_desde de cada una. Concepto de ingreso "adicional" (ella lo agrega como multa/cargo con motivo, tipo `adicional`). Pruebas: el aviso de 5 días sale una vez por sucursal; apagar el ensayo de una no toca la otra.
4. **Padrón de distribuidores desde Drive.** Permiso `spreadsheets.readonly` junto al de Gmail; el cron (una vez al día) lee las pestañas CHASEP y MEJAB (ID, nombre, nivel, sucursal; "BOSQUES" = Zentrika) y guarda `oficina_padron`. Al agregar un distribuidor ella escribe el ID: se llenan nombre, nivel y renta (DJ $9,000, otro $10,000) y avisa si el archivo lo trae en otra sucursal o ya no está (baja). Sin permiso o con error, sigue como hoy y Ajustes lo dice. Pruebas con hoja simulada.
5. **App de ella.** Selector de sucursal si su equipo tiene más de una; alta de distribuidor por ID con los datos del padrón; ingreso adicional.
6. **App de Alejandro.** Ajustes › Oficina con una tarjeta por sucursal (nombre, "Ver cómo va todo", link, código, "Ajustes de …", "Agregar sucursal"); Inicio con una tarjeta por sucursal con pendiente; revisión con selector; fila por sucursal en Finanzas.
7. **Zentrika: histórico y documentos.** Cargar 2026 desde su Control Subcuenta (con la regla del adelantado) y la lista de distribuidores de las dos sucursales desde el padrón. Contrato, CLAUDE.md y PLAN.md. Revisión final independiente.

## Lo que hace Alejandro
- Reconectar Google en Ajustes › Correo (para el permiso de leer hojas).
- Nombre y correo de la administradora de Zentrika, y el código de su equipo.
