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
import threading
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

# Busca en su lista (argv[2], de la última lectura) con el mismo filtro que LEER: pendientes con fecha antes del límite
# (argv[3] días). Pedir el id entre todos los recordatorios, o entre todos los de la lista, recorre también los ya
# completados (en las listas de pagos son cientos) y tardaba más de 90 s (14-dic-2026). Para reabrir filtra los
# completados de los últimos 30 días. Si así no está, lo busca por id en todas.
MARCAR = '''
function run(argv) {
  const R = Application("Reminders");
  const completar = argv[1] === "1";
  const ahora = Date.now();
  const limite = new Date(ahora + Number(argv[3] || 4) * 86400000);
  const desde = new Date(ahora - 30 * 86400000);
  if (argv[2]) {
    const listas = R.lists.whose({ name: argv[2] })();
    for (let l = 0; l < listas.length; l++) {
      const cond = completar
        ? [{ completed: false }, { dueDate: { _lessThan: limite } }]
        : [{ completed: true }, { dueDate: { _greaterThan: desde } }, { dueDate: { _lessThan: limite } }];
      const rs = listas[l].reminders.whose({ _and: cond });
      const i = rs.id().indexOf(argv[0]);
      if (i >= 0) { rs[i].completed = completar; return "ok"; }
    }
  }
  const r = R.reminders.byId(argv[0]);
  r.completed = completar;
  return "ok";
}
'''

_ultima_lectura: Optional[float] = None
_ultimas_acciones: Optional[float] = None
_pronto = False
_ultimo_error: Optional[tuple] = None
_listas: dict = {}  # id → nombre de su lista, de la última lectura
LENTO_S = 20  # una llamada a osascript más lenta que esto se anota con su tiempo


class NoExiste(RuntimeError):
    """El recordatorio ya no está en Recordatorios (lo borró o lo cambió de cuenta)."""


def _jxa(guion: str, args: list, correr: Callable) -> str:
    inicio = time.monotonic()
    try:
        p = correr(["/usr/bin/osascript", "-l", "JavaScript", "-e", guion, *args], capture_output=True, text=True,
                   timeout=TIEMPO_GUION_S)
    finally:
        tardo = time.monotonic() - inicio
        if tardo > LENTO_S:
            log.info("RECORDATORIOS osascript (%s) tardó %.0f s", "leer" if guion == LEER else "marcar", tardo)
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


def marcar(rid: str, completado: bool, correr: Callable = subprocess.run, lista: str = "") -> None:
    """Completa (o reabre) un recordatorio. Lanza NoExiste si ya no está y RuntimeError si osascript falla."""
    if not isinstance(rid, str) or not rid:
        raise NoExiste("id vacío")
    _jxa(MARCAR, [rid, "1" if completado else "0", lista if isinstance(lista, str) else "", str(DIAS)], correr)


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


class _Trabajo:
    """Lo que corre fuera del bucle del watcher (14-dic-2026): osascript puede tardar hasta TIEMPO_GUION_S (la primera
    vez macOS pregunta; con muchas listas, Recordatorios tarda) y el watcher no debe detenerse. Aquí solo va osascript;
    las llamadas al Worker van en el bucle, en `_cerrar`."""

    def __init__(self, acciones: list, leer_tambien: bool, listas: Optional[dict] = None):
        self.acciones, self.leer, self.listas = acciones, leer_tambien, dict(listas or {})
        self.marcadas: list = []  # (acción, None si se aplicó | "motivo" si ya no existe | excepción si falló)
        self.lista: Optional[list] = None
        self.error: Optional[Exception] = None
        self.listo = False

    def correr(self, correr: Callable) -> None:
        try:
            aplicada = False
            for a in self.acciones:
                try:
                    marcar(a.get("rid"), a.get("accion") == "completar", correr, self.listas.get(a.get("rid"), ""))
                    self.marcadas.append((a, None))
                    aplicada = True
                except NoExiste:
                    self.marcadas.append((a, "ya no existe en Recordatorios"))
                except (RuntimeError, OSError, subprocess.SubprocessError) as error:
                    self.marcadas.append((a, error))
            if self.leer or aplicada:  # tras palomear, la foto sale ya
                try:
                    self.lista = leer(correr)
                except (RuntimeError, OSError, subprocess.SubprocessError) as error:
                    self.error = error
        finally:
            self.listo = True


def _en_hilo(fn: Callable[[], None]) -> None:
    threading.Thread(target=fn, name="recordatorios", daemon=True).start()


_trabajo: Optional[_Trabajo] = None


def _cerrar(cliente, trabajo: _Trabajo, t: float) -> Optional[int]:
    """En el bucle: avisa al Worker qué acciones quedaron y sube la foto."""
    for a, resultado in trabajo.marcadas:
        if resultado is not None and not isinstance(resultado, str):
            log.error("RECORDATORIOS acción %s no se aplicó (%s: %s)", a.get("id"), type(resultado).__name__, resultado)
            continue
        try:
            cliente.recordatorio_accion_hecha(a["id"], error=resultado)
        except (ErrorRed, ErrorPermanente, KeyError):
            continue  # sigue pendiente en el Worker: se vuelve a pedir y marcar de nuevo no cambia nada
        if resultado:
            log.info("RECORDATORIOS acción %s: %s", a.get("id"), resultado)
        else:
            log.info("RECORDATORIOS %s %s", "completado" if a.get("accion") == "completar" else "reabierto", a.get("id"))
    if trabajo.error is not None:
        _anotar_error(trabajo.error, t)
        return None
    if trabajo.lista is None:
        return None
    global _listas
    _listas = {r["id"]: r.get("lista") or "" for r in trabajo.lista}
    try:
        n = cliente.recordatorios_lista(trabajo.lista)
    except (ErrorRed, ErrorPermanente) as error:
        log.error("RECORDATORIOS no pude subir la lectura (%s)", error)
        return None
    log.debug("RECORDATORIOS lectura: %d", n)
    return n


def revisar(cliente, ahora: Callable[[], float] = time.monotonic, correr: Callable = subprocess.run,
            lanzar: Callable[[Callable[[], None]], None] = _en_hilo) -> Optional[int]:
    """Pide las acciones (cada minuto) y la foto (cada 5 min, o ya tras cambios), sin detener el bucle: osascript corre
    en su hilo y el resultado se sube en una vuelta siguiente. Devuelve cuántos subió, o None."""
    global _trabajo, _ultima_lectura, _ultimas_acciones, _pronto
    t = ahora()
    if _trabajo is not None:
        if not _trabajo.listo:
            return None
        trabajo, _trabajo = _trabajo, None
        return _cerrar(cliente, trabajo, t)
    acciones: list = []
    if _ultimas_acciones is None or t - _ultimas_acciones >= ACCIONES_CADA_S:
        _ultimas_acciones = t
        try:
            acciones = list(cliente.recordatorios_acciones())
        except (ErrorRed, ErrorPermanente):
            acciones = []
    leer_ya = _pronto or _ultima_lectura is None or t - _ultima_lectura >= LEER_CADA_S
    if not acciones and not leer_ya:
        return None
    if leer_ya:
        _ultima_lectura, _pronto = t, False
    trabajo = _Trabajo(acciones, leer_ya, _listas)
    _trabajo = trabajo
    lanzar(lambda: trabajo.correr(correr))
    if trabajo.listo:  # terminó en el mismo hilo (pruebas)
        _trabajo = None
        return _cerrar(cliente, trabajo, t)
    return None
