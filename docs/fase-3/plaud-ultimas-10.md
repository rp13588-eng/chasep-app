# Plaud: tus últimas 10 grabaciones, una sola vez

Alejandro (14-dic-2026): "quiero que en plaud vengan las últimas 10 minutas donde pueda verificar cosas".

- **Para qué:** la pantalla Plaud de la app (`#/plaud`, acceso rápido del Inicio) muestra las 10 minutas más
  recientes. Las grabaciones de antes del bloque [`plaud.md`](plaud.md) llegaron como aviso, sin acciones. Con este
  bloque, la tarea "Acciones Plaud" procesa una vez tus últimas 10 grabaciones y deja la tarjeta de cada una con sus
  acciones.
- **Cuándo se pega:** después de publicar las pantallas Plaud y Mis bonos, en la misma tarea "Acciones Plaud",
  debajo del bloque de `plaud.md`. Se queda pegado: tras la primera corrida ya no hace nada, porque cada carpeta
  existe.
- **No manda nada a nadie.** Las tarjetas `plaud` son de solo lectura y sin destinos.

```markdown
## 🎙️ Plaud · tus últimas 10 grabaciones (una sola vez; 14-dic-2026)
Además de las grabaciones nuevas, revisa tus 10 grabaciones más recientes de Plaud.
- Por cada una, mira si ya existe /Users/alejandrosepulveda/Claude/Reportes/salida/plaud-<AAAA-MM-DD-HHMM de la grabación>/ con su meta (ls con osascript). Si existe, sáltala.
- Si no existe, procésala igual que una grabación nueva (pasos 1 a 5 del bloque "Acciones Plaud"): la misma carpeta, el mismo `id`, la minuta en PDF y sus acciones. La `fecha` es la de la grabación, no la de hoy.
- En las grabaciones viejas no prepares acciones previstas (paso 4) de fechas que ya pasaron.
- Haz a lo más 10 por corrida, de la más reciente a la más vieja. No mandes nada a nadie.
```

## Cómo confirmar

```bash
grep -E "CLASIFICADO plaud-|ENVIADA plaud-" ~/chasep-app/sync.log | tail -12
```

En la app, Plaud debe mostrar 10 minutas, con sus acciones en las nuevas.
