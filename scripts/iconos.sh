#!/bin/bash
# Genera en app/icons/ los íconos, el emblema y las pantallas de carga, a partir del logo CHASEP
# (scripts/logo-chasep.png). Solo macOS: usa Swift con CoreGraphics.
#   scripts/iconos.sh        con la opción elegida (la de OPCION)
#   scripts/iconos.sh B      con la otra: A = emblema a color sobre blanco; B = blanco y plateado sobre azul
set -euo pipefail
cd "$(dirname "$0")/.."
OPCION="${1:-A}"
swift scripts/iconos.swift scripts/logo-chasep.png app/icons "$OPCION"
