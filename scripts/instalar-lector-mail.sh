#!/bin/bash
# Instala el lector de correos de iCloud desde los archivos de Mail (watcher/lector-mail/).
#
#   scripts/instalar-lector-mail.sh            compila (si falta), instala el servicio de launchd y abre el permiso
#   scripts/instalar-lector-mail.sh --rehacer  compila otra vez (macOS lo ve como otro programa: hay que volver a darle
#                                              el permiso de la carpeta Mail)
#   scripts/instalar-lector-mail.sh --quitar   quita el servicio (el programa y sus lecturas se quedan en estado/)
#
# El permiso lo da Alejandro en Ajustes del Sistema › Privacidad y seguridad › Archivos y carpetas (macOS 27: + → este
# programa → en su hoja, + → Biblioteca › Mail → Continuar → Permitir); este script solo abre la pantalla y
# muestra el programa en Finder para arrastrarlo a la lista.
set -euo pipefail

RAIZ="$HOME/chasep-app"
FUENTE="$RAIZ/watcher/lector-mail/lector.swift"
PLIST_FUENTE="$RAIZ/watcher/lector-mail/com.chasep.reportes.lector-mail.plist"
BIN="$RAIZ/estado/bin/chasep-lector-mail"
ETIQUETA="com.chasep.reportes.lector-mail"
PLIST="$HOME/Library/LaunchAgents/$ETIQUETA.plist"
DOMINIO="gui/$(id -u)"

if [[ "${1:-}" == "--quitar" ]]; then
  launchctl bootout "$DOMINIO/$ETIQUETA" 2>/dev/null || true
  rm -f "$PLIST"
  echo "Servicio quitado."
  exit 0
fi

if [[ ! -x "$BIN" || "${1:-}" == "--rehacer" ]]; then
  mkdir -p "$(dirname "$BIN")"
  swiftc -O "$FUENTE" -o "$BIN.nuevo"
  mv "$BIN.nuevo" "$BIN"
  echo "Compilado: $BIN"
fi

mkdir -p "$RAIZ/estado/icloud-mail"
chmod 700 "$RAIZ/estado/icloud-mail"
launchctl bootout "$DOMINIO/$ETIQUETA" 2>/dev/null || true
cp "$PLIST_FUENTE" "$PLIST"
launchctl bootstrap "$DOMINIO" "$PLIST"
echo "Servicio $ETIQUETA instalado (cada 5 min)."

open -R "$BIN"
open "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles"
echo "Falta el permiso: agrega chasep-lector-mail en Archivos y carpetas y dale la carpeta Biblioteca › Mail."
