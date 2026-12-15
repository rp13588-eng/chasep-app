#!/bin/bash
# Regresa producción a la versión anterior en un minuto: el Worker a una versión ya desplegada y la app a un
# commit ya publicado. No toca D1: una migración aplicada no se deshace (por eso cada migración solo agrega).
# Uso: scripts/regresar.sh [--worker <version-id>] [--cron "<expresión>"]... [--app <commit>]
# Antes de cada publicación, `scripts/regresar.sh --anotar` deja en estado/regreso.txt el comando exacto.
# --cron: `wrangler rollback` regresa el código, pero el cron del Worker se queda como esté. Si la versión a la
# que se regresa esperaba otro (p. ej. "0 * * * *" antes de la Fase 4, que publicó "*/10 * * * *"), hay que
# regresarlo también: con el cron cada 10 min, el código viejo mandaría el resumen de las 7:00 seis veces.
# Se repite una vez por cron (--cron "*/10 * * * *" --cron "5-59/10 * * * *"): quedan exactamente los que se den, así
# que con uno solo se quita el otro. Siempre entre comillas, por los asteriscos.
set -euo pipefail
raiz="$(git rev-parse --show-toplevel)"
cd "$raiz"
wrangler="$raiz/worker/node_modules/.bin/wrangler"

# De un wrangler.toml (entrada estándar), sus crons como opciones: ` --cron "a" --cron "b"`. Van en una sola línea del toml.
opciones_cron() {
  grep -E '^crons *=' | grep -Eo '"[^"]+"' | while IFS= read -r c; do printf ' --cron %s' "$c"; done
}

if [ "${1:-}" = "--anotar" ]; then
  version="$(cd worker && "$wrangler" deployments status 2>/dev/null | grep -Eo '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' | head -1)"
  app="$(curl -fsS --max-time 10 -H 'Cache-Control: no-cache' "https://chasep-app.pages.dev/sw.js?v=$(date +%s)" | grep -Eo 'const VERSION = "[0-9a-f]{7}"' | grep -Eo '[0-9a-f]{7}')"
  [ -n "$version" ] && [ -n "$app" ] || { echo "No pude leer la versión actual del Worker o de la app." >&2; exit 1; }
  # Los crons de hoy: los del wrangler.toml del commit publicado (Worker y app salen del mismo commit).
  crons="$(git show "$app:worker/wrangler.toml" 2>/dev/null | opciones_cron || true)"
  [ -n "$crons" ] || { echo "No pude leer el cron del commit $app (worker/wrangler.toml)." >&2; exit 1; }
  mkdir -p estado
  linea="scripts/regresar.sh --worker $version$crons --app $app"
  printf '%s  # anotado %s\n' "$linea" "$(date '+%Y-%m-%d %H:%M')" > estado/regreso.txt
  echo "Para regresar a lo que hay hoy en producción: $linea"
  exit 0
fi

worker=""; app=""; triggers=()
uso='Uso: scripts/regresar.sh [--anotar] | [--worker <version-id>] [--cron "<expresión>"]... [--app <commit>]'
while [ $# -gt 0 ]; do
  case "$1" in
    --worker|--app|--cron)
      [ $# -ge 2 ] || { echo "$1 necesita un valor. $uso" >&2; exit 2; }
      case "$1" in --worker) worker="$2" ;; --app) app="$2" ;; --cron) [ -z "$2" ] || triggers+=(--triggers "$2") ;; esac
      shift ;;
    *) echo "$uso" >&2; exit 2 ;;
  esac
  shift
done
[ -n "$worker$app" ] || [ ${#triggers[@]} -gt 0 ] || { echo "Nada que regresar. Mira estado/regreso.txt." >&2; exit 2; }

if [ -n "$worker" ]; then
  (cd worker && "$wrangler" rollback "$worker" --message "regreso manual" --yes)
fi
if [ ${#triggers[@]} -gt 0 ]; then
  # Solo cambian los crons: las rutas y workers.dev salen del wrangler.toml, que no cambian entre versiones.
  (cd worker && "$wrangler" triggers deploy "${triggers[@]}")
fi
if [ -n "$app" ]; then
  scripts/publicar-app.sh --commit "$app"
fi
