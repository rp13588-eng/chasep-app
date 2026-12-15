#!/bin/bash
# Publica oficina/ (CHASEP Oficina, tal como está en HEAD) en Cloudflare Pages, proyecto chasep-oficina.
# Uso: scripts/publicar-oficina.sh [--seco] [--commit <sha>]
#   --seco: arma y verifica, pero no despliega.
#   --commit <sha>: publica ese commit (ya en origin/main) en vez de HEAD; lo usa scripts/regresar.sh.
set -euo pipefail

SECO=0
OBJETIVO="HEAD"
while [ $# -gt 0 ]; do
  case "$1" in
    --seco) SECO=1 ;;
    --commit) [ $# -ge 2 ] || { echo "--commit necesita un SHA" >&2; exit 2; }; OBJETIVO="$2"; shift ;;
    *) echo "Uso: scripts/publicar-oficina.sh [--seco] [--commit <sha>]" >&2; exit 2 ;;
  esac
  shift
done

raiz="$(git rev-parse --show-toplevel)"
cd "$raiz"

# Solo se publica lo que está en el repo: un cambio suelto en oficina/ no debe llegar a producción sin commit.
if [ "$OBJETIVO" = "HEAD" ] && [ -n "$(git status --porcelain -- oficina)" ]; then
  echo "oficina/ tiene cambios sin commit o archivos sin seguimiento. Haz commit (o descártalos) y vuelve a correr." >&2
  git status --short -- oficina >&2
  exit 1
fi

# El SHA que se publica debe estar ya en GitHub: así Pages y el repo nunca se desfasan.
git fetch -q origin main
# Se resuelve una sola vez: si otra sesión hace un commit a medias, todo lo de abajo habla del mismo SHA.
completo="$(git rev-parse --verify "${OBJETIVO}^{commit}")"
corto="$(git rev-parse --short=7 "$completo")"
asunto="$(git log -1 --format=%s "$completo")"
if ! git merge-base --is-ancestor "$completo" origin/main; then
  echo "${OBJETIVO} todavía no está en origin/main. Haz push antes de publicar." >&2
  exit 1
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
carpeta="$tmp/oficina"
mkdir "$carpeta"

# Se extrae lo del commit, no la carpeta de trabajo.
git archive "$completo:oficina" | tar -x -C "$carpeta"

# sed -i de macOS lleva '' (BSD).
sed -i '' "s/__VERSION__/${corto}/" "$carpeta/sw.js"
# Sin la versión, el SW quedaría en modo local en producción: si no quedó, se aborta.
if ! grep -qF "const VERSION = \"${corto}\";" "$carpeta/sw.js"; then
  echo "sw.js no trae la versión ${corto}" >&2
  exit 1
fi

echo "Carpeta armada: $carpeta (versión ${corto})"

if [ "$SECO" -eq 1 ]; then
  echo "Modo seco: no se despliega nada."
  ls "$carpeta"
  exit 0
fi

# Desde la carpeta temporal, para que wrangler no encuentre ningún wrangler.toml (el del Worker lo haría
# desplegar la API en lugar de Pages).
wrangler="$raiz/worker/node_modules/.bin/wrangler"
salida="$tmp/wrangler.log"
(cd "$tmp" && "$wrangler" pages deploy "$carpeta" --project-name chasep-oficina --branch main \
  --commit-hash "$completo" --commit-message "$asunto" --commit-dirty=false) 2>&1 | tee "$salida"
if grep -q "Delegating" "$salida"; then
  echo "wrangler dijo \"Delegating\": no fue a Pages. No se publicó CHASEP Oficina." >&2
  exit 1
fi

# Sin -q: grep -q sale en la primera coincidencia (la versión está en la línea 2) y curl, con pipefail, daría
# error 23 (EPIPE) en cuanto sw.js pese más de ~16 KB. Con la salida a /dev/null, grep lee todo el cuerpo.
sw_en_linea() {
  curl -fsS --max-time 10 -H 'Cache-Control: no-cache' "$1?v=$(date +%s)" 2>/dev/null \
    | grep -F "const VERSION = \"$2\";" >/dev/null
}

# El deploy tarda en propagarse: se consulta sw.js sin caché hasta ver la versión nueva (máximo ~2 min).
for _ in $(seq 1 24); do
  if sw_en_linea "https://chasep-oficina.pages.dev/sw.js" "$corto"; then
    echo "Publicado: https://chasep-oficina.pages.dev/ ya sirve la versión ${corto}."
    exit 0
  fi
  sleep 5
done
echo "Se desplegó, pero https://chasep-oficina.pages.dev/sw.js aún no muestra la versión ${corto}. Revísalo en unos minutos." >&2
exit 1
