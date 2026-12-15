"""Recordatorios de iCloud en la app (14-dic-2026; maqueta docs/diseno/recordatorios.html, punto 5 de la Fila).

iCloud no deja leer los Recordatorios desde internet, así que aquí se leen de la app Recordatorios de esta Mac (la
cuenta de iCloud de Alejandro) con osascript en JavaScript (JXA), y se sube la foto al Worker cada `LEER_CADA_S`:
los que no están completados y tienen fecha hasta dentro de `DIAS` días. Lo que él palomea en la app llega como acción
(`GET /ingest/recordatorios/acciones`) y aquí se completa o se reabre en Recordatorios; tras una acción, o tras crear un
recordatorio nuevo, la siguiente lectura sale ya.

Los datos van como argumentos del guion, nunca dentro de él: nada de lo que llega puede correr código. La primera vez
macOS pide permiso para que el watcher controle Recordatorios; ese permiso lo da Alejandro en la Mac mini.
"""
from __future__ import annotations

import json
import logging
import subprocess
import time
from typing import Callable, Optional

from cliente import ErrorPermanente, ErrorRed

log = logging.getLogger("chasep")

LEER_CADA_S = 300
ACCIONES_CADA_S = 60
ERROR_CADA_S = 3600       # un mismo error de lectura se anota a lo más una vez por hora
DIAS = 4                  # el Worker muestra hasta 3 días; uno más por la diferencia de horario
TIEMPO_GUION_S = 90       # la primera vez macOS pregunta y con muchas listas tarda
MAX = 500

LEER = '''
function run(argv) {
  const R = Application("Reminders");
  const limite = new Date(Date.now() + Number(argv[0]) * 86400000);
  const salida = [];
  const listas = R.lists();
  for (let l = 0; l < listas.length; l++) {
    const lista = listas[l];
    const rs = lista.reminders.whose({ _and: [{ completed: false }, { dueDate: { _lessThan: limite } }] });
    const ids = rs.id();
    if (!ids.length) continue;
    const nombres = rs.name();
    const fechas = rs.dueDate();
    let todoElDia = [];
    try { todoElDia = rs.alldayDueDate(); } catch (e) { todoElDia = []; }
    const nombreLista = lista.name();
    for (let i = 0; i < ids.length; i++) {
      if (!fechas[i]) continue;
      salida.push({ id: ids[i], titulo: nombres[i] || "", lista: nombreLista, vence: fechas[i].toISOString(), todo_el_dia: !!todoElDia[i] });
    }
  }
  return JSON.stringify(salida);
}
'''

MARCAR = '''
function run(argv) {
  const r = Application("Reminders").reminders.byId(argv[0]);
  r.completed = argv[1] === "1";
  return "ok";
}
'''

_ultima_lectura: Optional[float] = None
_ultimas_acciones: Optional[float] = None
_pronto = False
_ultimo_error: Optional[tuple] = None


class NoExiste(RuntimeError):
    """El recordatorio ya no está en Recordatorios (lo borró o lo cambió de cuenta)."""


def _jxa(guion: str, args: list, correr: Callable) -> str:
    p = correr(["/usr/bin/osascript", "-l", "JavaScript", "-e", guion, *args], capture_output=True, text=True, timeout=TIEMPO_GUION_S)
    if p.returncode != 0:
        error = (p.stderr or "").strip()
        if "-1728" in error or "-1719" in error:  # "no encontré el objeto"
            raise NoExiste(error[:200])
        raise RuntimeError("osascript %d: %s" % (p.returncode, error[:200]))
    return p.stdout or ""


def leer(correr: Callable = subprocess.run) -> list:
    """Los recordatorios abiertos con fecha hasta dentro de `DIAS` días. Lanza RuntimeError si osascript falla."""
    salida = _jxa(LEER, [str(DIAS)], correr).strip()
    try:
        datos = json.loads(salida) if salida else []
    except ValueError:
        raise RuntimeError("Recordatorios respondió algo que no es JSON") from None
    if not isinstance(datos, list):
        raise RuntimeError("Recordatorios respondió algo que no es una lista")
    return [r for r in datos if isinstance(r, dict) and isinstance(r.get("id"), str) and isinstance(r.get("vence"), str)][:MAX]


def marcar(rid: str, completado: bool, correr: Callable = subprocess.run) -> None:
    """Completa (o reabre) un recordatorio. Lanza NoExiste si ya no está y RuntimeError si osascript falla."""
    if not isinstance(rid, str) or not rid:
        raise NoExiste("id vacío")
    _jxa(MARCAR, [rid, "1" if completado else "0"], correr)


def pedir_lectura() -> None:
    """La siguiente vuelta lee ya (tras crear un recordatorio desde la app)."""
    global _pronto
    _pronto = True


def _anotar_error(error: Exception, ahora: float) -> None:
    global _ultimo_error
    clave = (type(error).__name__, str(error)[:80])
    if _ultimo_error and _ultimo_error[0] == clave and ahora - _ultimo_error[1] < ERROR_CADA_S:
        return
    _ultimo_error = (clave, ahora)
    log.error("RECORDATORIOS no pude leer Recordatorios (%s: %s)", type(error).__name__, error)


def _acciones(cliente, correr: Callable) -> int:
    try:
        pendientes = cliente.recordatorios_acciones()
    except (ErrorRed, ErrorPermanente):
        return 0
    hechas = 0
    for a in pendientes:
        completar = a.get("accion") == "completar"
        try:
            marcar(a.get("rid"), completar, correr)
            cliente.recordatorio_accion_hecha(a["id"])
            log.info("RECORDATORIOS %s %s", "completado" if completar else "reabierto", a.get("id"))
            hechas += 1
        except NoExiste:
            try:
                cliente.recordatorio_accion_hecha(a["id"], error="ya no existe en Recordatorios")
            except (ErrorRed, ErrorPermanente):
                pass
            log.info("RECORDATORIOS acción %s: ya no existe en Recordatorios", a.get("id"))
            hechas += 1
        except (RuntimeError, OSError, subprocess.SubprocessError, ErrorRed, ErrorPermanente, KeyError) as error:
            log.error("RECORDATORIOS acción %s no se aplicó (%s: %s)", a.get("id"), type(error).__name__, error)
    return hechas


def revisar(cliente, ahora: Callable[[], float] = time.monotonic, correr: Callable = subprocess.run) -> Optional[int]:
    """Aplica las acciones (cada minuto) y sube la foto (cada 5 min, o ya si hubo cambios). Devuelve cuántos subió, o None."""
    global _ultima_lectura, _ultimas_acciones, _pronto
    t = ahora()
    if _ultimas_acciones is None or t - _ultimas_acciones >= ACCIONES_CADA_S:
        _ultimas_acciones = t
        if _acciones(cliente, correr):
            _pronto = True
    if not _pronto and _ultima_lectura is not None and t - _ultima_lectura < LEER_CADA_S:
        return None
    _ultima_lectura, _pronto = t, False
    try:
        lista = leer(correr)
    except (RuntimeError, OSError, subprocess.SubprocessError) as error:
        _anotar_error(error, t)
        return None
    try:
        n = cliente.recordatorios_lista(lista)
    except (ErrorRed, ErrorPermanente) as error:
        log.error("RECORDATORIOS no pude subir la lectura (%s)", error)
        return None
    log.debug("RECORDATORIOS lectura: %d", n)
    return n
