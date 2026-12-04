#!/bin/bash
# Genera los PNG de app/icons/ a partir de los SVG, con qlmanage y sips (solo macOS).
set -euo pipefail
cd "$(dirname "$0")/../app/icons"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

qlmanage -t -s 1024 -o "$tmp" icono.svg >/dev/null 2>&1
# icon-180 (iOS) sale del cuadrado completo: iOS rellena de negro la transparencia.
qlmanage -t -s 1024 -o "$tmp" icono-maskable.svg >/dev/null 2>&1

sips -z 180 180 "$tmp/icono-maskable.svg.png" --out icon-180.png >/dev/null
sips -z 192 192 "$tmp/icono.svg.png" --out icon-192.png >/dev/null
sips -z 512 512 "$tmp/icono.svg.png" --out icon-512.png >/dev/null
sips -z 512 512 "$tmp/icono-maskable.svg.png" --out icon-512-maskable.png >/dev/null
echo "Íconos generados en app/icons/"
