#!/bin/bash
# Revisa el diff en busca de secretos. Sale con 1 si encuentra alguno.
# Uso: revisar-secretos.sh [--staged | --rango <rev-range>]
# Nunca imprime el valor encontrado, solo archivo y línea.
set -u
modo="${1:---staged}"

case "$modo" in
  --staged) diff_cmd=(git diff --cached -U0 --no-color) ;;
  --rango)
    [ -n "${2:-}" ] || { echo "Falta el rango" >&2; exit 2; }
    diff_cmd=(git log -p -U0 --no-color --format= "$2") ;;
  *) echo "Uso: $0 [--staged | --rango <rev-range>]" >&2; exit 2 ;;
esac

# Patrones genéricos (regex extendida). No se marcan hex genéricos (SHA-256).
# oauth_token y refresh_token solo se marcan cuando se les asigna un valor (no al nombrarlos en prosa).
# La llave privada se arma por partes para que este archivo no se marque a sí mismo.
guiones='-----'
asignado='["'"'"']?[[:space:]]*[:=][[:space:]]*["'"'"']?[A-Za-z0-9._~+/-]{8,}'
patrones="gh[opsu]_[A-Za-z0-9]{20,}|${guiones}BEGIN [A-Z ]*PRIVATE KEY${guiones}|(oauth_token|refresh_token)${asignado}"

# Líneas agregadas del diff como "archivo:línea:contenido".
agregadas() {
  "${diff_cmd[@]}" | awk '
    /^\+\+\+ /  { archivo = substr($0, 7); next }
    /^@@ /      { match($0, /\+[0-9]+/); linea = substr($0, RSTART + 1, RLENGTH - 1) + 0; next }
    /^\+/       { print archivo ":" linea ":" substr($0, 2); linea++ }
  '
}
lineas=$(agregadas)

# Solo se imprime "archivo:línea", nunca el contenido.
# El valor del token se lee del Llavero por sustitución de procesos, sin tocar el disco.
hallazgos=$(
  {
    printf '%s\n' "$lineas" | grep -E "$patrones" | cut -d: -f1,2 | sed 's/$/ (patrón de secreto)/'
    printf '%s\n' "$lineas" | grep -F -f <(security find-generic-password -s chasep-reportes -a ingest -w 2>/dev/null) 2>/dev/null | cut -d: -f1,2 | sed 's/$/ (token de ingesta)/'
  }
)

if [ -n "$hallazgos" ]; then
  echo "Posible secreto encontrado:" >&2
  echo "$hallazgos" >&2
  exit 1
fi
exit 0
