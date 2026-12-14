# Budget al histórico (para 🖥 Workflow)

Para que cada corte nuevo del budget entre solo a los comparativos de "Pregúntale a Claude". Sin esto, el histórico se
queda en el último corte cargado a mano (13-dic-2026).

- **Tarea:** "Corte budget domingo y miércoles" (ver `docs/fase-3/budget.md`).
- **En 🖥 Workflow:** agrega esta línea al bloque "📲 Tarjetas de esta tarea", debajo de "Pasos 5b, 5f, 5g y 5h". No
  cambies nada más.

```markdown
- **Paso 5g · histórico también a la app:** después de pegar las filas en el Sheet del histórico, copia el `historico_filas.json` que dejó corte.py en su carpeta de salida (`--out`), tal cual, a /mnt/user-data/outputs y súbelo a la Mac con device_commit_files (force true), como ya se hace con estado_corte.json, para que quede en /Users/alejandrosepulveda/Claude/Reportes/historico/budget/<C>-<AAAA-MM-DD>.json (ej. D13-2026-12-13.json). corte.py corre en la nube: osascript no alcanza ese archivo. Si falla, sigue: no es motivo de aviso.
```

## Qué pasa después
- El watcher de la Mac mini revisa esa carpeta cada hora (`watcher/historico.py`) y sube el corte nuevo al Worker
  (`PUT /ingest/historico`, sin reemplazar los anteriores). En `sync.log`: `HISTORICO budget:<archivo>: N cortes (…)`.
- Las 15 filas van en el orden de columnas del Sheet: Corte, Fecha, Mes, Trimestre, Subterritorio, Banda, Líder,
  Compromiso, Archivado, % Avance, Compras Total, Pronóstico %, Delta, Vol Total, Conversión, Semáforo.
