"""Recordatorios en la app Recordatorios de esta Mac (la cuenta de iCloud de Alejandro), 14-dic-2026.

Los Recordatorios de iCloud no se ven por CalDAV, así que el Worker deja la orden (`GET /ingest/recordatorios`) y aquí se
crea con osascript en la lista por omisión, con la fecha a las 9:00 (o a la `hora` "HH:MM" que traiga la orden) y, si la orden
trae `prioridad` 1 (pedido de Apple, 24-dic-2026), con prioridad alta. Se pregunta a lo más cada `CADA_S` segundos. El texto
va como argumento del guion, nunca dentro de él: nada de lo que llega puede correr AppleScript. Una orden se marca hecha
solo si el recordatorio se creó; si falla, se reintenta en la siguiente vuelta.
"""
from __future__ import annotations

import json
import logging
import os
import re
import subprocess
import time
from typing import Callable, Optional

from cliente import ErrorPermanente, ErrorRed
from constantes import RAIZ

log = logging.getLogger("chasep")

CADA_S = 60
PAUSA_S = 600         # si Recordatorios no contesta, el siguiente intento es a los 10 min (cada uno detiene el bucle 60 s)
TIEMPO_GUION_S = 60   # la primera vez macOS pide permiso para controlar Recordatorios
FECHA = re.compile(r"^(\d{4})-(\d{2})-(\d{2})$")
HORA = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")

GUION = '''
on run argv
	set {t, n, f, h, p} to argv
	set d to current date
	set day of d to 1
	set year of d to (text 1 thru 4 of f) as integer
	set month of d to (text 6 thru 7 of f) as integer
	set day of d to (text 9 thru 10 of f) as integer
	set time of d to ((text 1 thru 2 of h) as integer) * hours + ((text 4 thru 5 of h) as integer) * minutes
	tell application "Reminders"
		set r to make new reminder at end of default list with properties {name:t, body:n, due date:d, remind me date:d}
		if p is "1" then set priority of r to 1
	end tell
end run
'''

_ultima: Optional[float] = None
_pausa_hasta: Optional[float] = None

# Órdenes ya creadas en Recordatorios que el Worker aún no deja marcar hechas. El 28-dic-2026 el Worker respondió 500
# (D1 sin escrituras) por 55 min y cada vuelta volvió a crear el mismo recordatorio: salieron 55 iguales.
CREADOS = RAIZ / "estado/recordatorios-creados.json"


def _leer_creados() -> set:
    try:
        datos = json.loads(CREADOS.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return set()
    return {u for u in datos if isinstance(u, str)} if isinstance(datos, list) else set()


def _guardar_creados(creados: set) -> None:
    try:
        if not creados:
            CREADOS.unlink(missing_ok=True)
            return
        CREADOS.parent.mkdir(parents=True, exist_ok=True)
        tmp = CREADOS.with_suffix(".tmp")
        tmp.write_text(json.dumps(sorted(creados)), encoding="utf-8")
        os.replace(tmp, CREADOS)
    except OSError as error:
        log.error("RECORDATORIO no pude guardar %s (%s)", CREADOS.name, error)


def crear(r: dict, correr: Callable = subprocess.run) -> None:
    """Crea un recordatorio. Lanza ValueError con datos malos y RuntimeError si osascript falla."""
    titulo, nota, vence = str(r.get("titulo", ""))[:200], str(r.get("nota", ""))[:1000], str(r.get("vence", ""))
    hora = str(r.get("hora") or "09:00")
    prioridad = "1" if r.get("prioridad") == 1 else "0"
    if not titulo or not FECHA.match(vence) or not HORA.match(hora):
        raise ValueError("recordatorio inválido")
    p = correr(["/usr/bin/osascript", "-e", GUION, titulo, nota, vence, hora, prioridad], capture_output=True, text=True, timeout=TIEMPO_GUION_S)
    if p.returncode != 0:
        raise RuntimeError("osascript %d: %s" % (p.returncode, (p.stderr or "").strip()[:200]))


def revisar(cliente, ahora: Callable[[], float] = time.monotonic, correr: Callable = subprocess.run) -> int:
    """Lee las órdenes del Worker (a lo más cada minuto) y crea cada recordatorio. Devuelve cuántos creó."""
    global _ultima, _pausa_hasta
    t = ahora()
    if _pausa_hasta is not None and t < _pausa_hasta:
        return 0
    if _ultima is not None and t - _ultima < CADA_S:
        return 0
    _ultima = t
    try:
        pendientes = cliente.recordatorios()
    except (ErrorRed, ErrorPermanente):
        return 0
    hechos = 0
    creados = _leer_creados()
    for r in pendientes:
        try:
            uid = r["uid"]
            if uid not in creados:
                crear(r, correr)
                # Se anota antes de marcarla en el Worker: si marcarla falla, la siguiente vuelta solo reintenta la marca.
                creados.add(uid)
                _guardar_creados(creados)
            cliente.recordatorio_hecho(uid)
            creados.discard(uid)
            _guardar_creados(creados)
            log.info("RECORDATORIO creado %s", r.get("uid"))
            hechos += 1
        except subprocess.TimeoutExpired as error:
            log.error("RECORDATORIO %s no se creó: Recordatorios no contestó en %s s", r.get("uid"), error.timeout)
            _pausa_hasta = t + PAUSA_S
            break
        except (ValueError, RuntimeError, OSError, subprocess.SubprocessError, ErrorRed, ErrorPermanente, KeyError) as error:
            log.error("RECORDATORIO %s no se creó (%s: %s)", r.get("uid"), type(error).__name__, error)
    return hechos
