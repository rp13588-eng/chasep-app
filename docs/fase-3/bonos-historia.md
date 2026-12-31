# Mis bonos: la historia en el corte desde el correo de Muse (31-dic-2026)

**Qué pasó.** El corte del 28-dic-2026 salió del correo de Muse. El correo solo trae los bonos y el fondo NL de 2026,
y la tarea corre en la nube, sin `out/privado.json` (no se pasó `--privado-previo`). El reporte "Mis bonos y fondo NL"
salió sin 2025: "Año anterior" en blanco, sin reembolsos del fondo y sin el fondo de antes de 2026.

**Arreglo** (hycite-reportes 16b00c9 y dcc1e1f): `muse_correo.py` suma lo del correo a la historia (el correo manda en
los meses que trae) y conserva reembolsos y cancelaciones; lee "Enero 2026: $…" sin que la tarea lo reescriba; y en la
Mac `--historia ~/Claude/Reportes/salida` imprime la historia de todos los reportes de Mis bonos juntos. Si no hay
historia, avisa "sin historia". El reporte guarda reembolsos y cancelaciones en sus datos para la siguiente corrida.

## En 🖥 Workflow

```text
Cambio aprobado por mí (<fecha>). No cambies nada más del prompt ni de la skill. Regístralo en la bitácora y confírmame en una línea.
En CHASEP interno (trig_015894voRXKt5YPDJqeK9o2T), en el bloque «📧 CORTE DESDE EL CORREO DE MUSE», cambia el paso 2 por este, tal cual:
«2. Historia de Mis bonos (31-dic-2026): con Control_your_Mac corre en la Mac: cd ~/Claude/HycitePortal/hycite-reportes && GIT_TERMINAL_PROMPT=0 git fetch -q origin main && git reset -q --hard origin/main && /usr/bin/python3 -I scripts/muse_correo.py --historia ~/Claude/Reportes/salida — guarda lo que imprime (un JSON) tal cual en /home/claude/bonos-historia.json. Luego, en el repo de hycite-reportes de la nube, corre: python3 -I scripts/muse_correo.py --xls <carpeta de lo bajado> --previo data/latest.json --salida <carpeta>/json --privado-previo /home/claude/bonos-historia.json --tipo <semanal o cierre, el del asunto>. No reescribas el cuerpo del correo: el script ya lee "Enero 2026: $…". Si el de la Mac dice "ERROR" o no imprime JSON, sigue sin --privado-previo y pon en el aviso: "Mis bonos sale sin el año anterior: <motivo>".»
```

## Cómo confirmar
- En el siguiente corte desde el correo, la corrida no debe decir "Bonos y fondo NL sin historia".
- En la app, Mis bonos › "Haz tus cuentas": la columna "Año anterior" con cifras y los botones "Año 2025", "Año 2024"…
