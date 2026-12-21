"""Recordatorios de iCloud en la app (14-dic-2026; maqueta docs/diseno/recordatorios.html, punto 5 de la Fila).

iCloud no deja leer los Recordatorios desde internet, así que aquí se leen de la app Recordatorios de esta Mac (la
cuenta de iCloud de Alejandro) con osascript en JavaScript (JXA), y se sube la foto al Worker cada `LEER_CADA_S`:
los que no están completados y tienen fecha hasta dentro de `DIAS` días. Lo que él palomea en la app llega como acción
(`GET /ingest/recordatorios/acciones`) y aquí se completa o se reabre en Recordatorios; tras una acción, o tras crear un
recordatorio nuevo, la siguiente lectura sale ya.

Los datos van como argumentos del guion, nunca dentro de él: nada de lo que llega puede correr código. La primera vez
macOS pide permiso para que el watcher controle Recordatorios; ese permiso lo da Alejandro en la Mac mini.

Si la app se traba (del 17 al 21-dic-2026 estuvo sin contestar, con 512 hilos esperando, y cada intento dejaba otro):
tras una lectura que no contesta se espera cada vez más (`PAUSAS_S`) sin mandarle nada, y a la segunda seguida se cierra
a la fuerza y se vuelve a abrir. Solo si lleva abierta más de `VIVA_MIN_S`: así se reinicia a lo más una vez por hora y no
se toca una recién abierta, que tras prender la Mac tarda unos 15 min en contestar aunque esté sana.
"""
from __future__ import annotations

import json
import logging
import os
import re
import signal
import subprocess
import threading
import time
from typing import Callable, Optional

from cliente import ErrorPermanente, ErrorRed

log = logging.getLogger("chasep")

LEER_CADA_S = 600
ACCIONES_CADA_S = 60
ERROR_CADA_S = 3600       # un mismo error de lectura se anota a lo más una vez por hora
DIAS = 4                  # el Worker muestra hasta 3 días; uno más por la diferencia de horario
TIEMPO_GUION_S = 90       # la primera vez macOS pregunta y con muchas listas tarda
MAX = 500
PAUSAS_S = (300, 600, 1200, 1800)  # espera tras la 1.ª, 2.ª, 3.ª… lectura seguida que no contesta
FALLAS_REINICIO = 2       # lecturas seguidas sin respuesta para reiniciar Recordatorios
VIVA_MIN_S = 3600         # y solo si la app lleva abierta al menos esto
TRAS_REINICIO_S = 60      # lo que se espera para leer después de reiniciarla
APP = "/System/Applications/Reminders.app"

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
_fallas = 0                       # lecturas seguidas que no contestaron
_pausa_hasta: Optional[float] = None
_esperas: dict = {}               # id de acción → (veces que falló, cuándo reintentarla)
ESPERA_CIERRE_S = 2  # entre cerrar la app y abrirla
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


def en_pausa(ahora: float) -> bool:
    """Recordatorios no contestó hace poco: no se le manda nada hasta que pase la pausa."""
    return _pausa_hasta is not None and ahora < _pausa_hasta


def _segundos(etime: str) -> int:
    """El tiempo de vida de `ps` ("02:16:07", "13-04:05:06" o "05:06") en segundos."""
    m = re.match(r"^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)$", etime)
    if not m:
        return 0
    d, h, mi, s = (int(x or 0) for x in m.groups())
    return ((d * 24 + h) * 60 + mi) * 60 + s


def _proceso(correr: Callable) -> Optional[tuple]:
    """(pid, segundos abierta) de la app Recordatorios de este usuario, o None si no está abierta."""
    p = correr(["/bin/ps", "-x", "-o", "pid=,etime=,comm="], capture_output=True, text=True, timeout=10)
    for linea in (p.stdout or "").splitlines():
        partes = linea.split(None, 2)
        if len(partes) == 3 and partes[0].isdigit() and partes[2].strip() == APP + "/Contents/MacOS/Reminders":
            return int(partes[0]), _segundos(partes[1])
    return None


def reiniciar_app(correr: Callable = subprocess.run, matar: Callable = os.kill) -> bool:
    """Cierra a la fuerza la app Recordatorios (trabada no atiende un cierre normal) y la abre sin ponerla al frente.
    Los recordatorios no viven en la app, sino en el servicio de macOS que los sincroniza. False si no tocó nada."""
    try:
        app = _proceso(correr)
        if app is None or app[1] < VIVA_MIN_S:
            return False
        matar(app[0], signal.SIGKILL)
    except (OSError, subprocess.SubprocessError) as error:
        log.error("RECORDATORIOS no pude reiniciar la app (%s: %s)", type(error).__name__, error)
        return False
    log.warning("RECORDATORIOS la app no contestaba: la reinicié (llevaba %.0f h abierta)", app[1] / 3600)
    time.sleep(ESPERA_CIERRE_S)
    try:
        correr(["/usr/bin/open", "-g", "-j", "-a", APP], capture_output=True, text=True, timeout=15)
    except (OSError, subprocess.SubprocessError) as error:
        log.error("RECORDATORIOS no pude abrir la app (%s); la abre la siguiente lectura", type(error).__name__)
    return True


def _contar_falla(t: float, correr: Callable, matar: Callable) -> None:
    """Una lectura que no contestó: pausa creciente y, a la segunda seguida, reiniciar la app."""
    global _fallas, _pausa_hasta, _ultima_lectura
    _fallas += 1
    pausa = PAUSAS_S[min(_fallas, len(PAUSAS_S)) - 1]
    if _fallas >= FALLAS_REINICIO and reiniciar_app(correr, matar):
        _fallas, pausa = 0, TRAS_REINICIO_S
        _esperas.clear()
    _pausa_hasta = t + pausa
    _ultima_lectura = None  # al terminar la pausa, lo primero es leer


def _por_hacer(acciones: list, t: float) -> list:
    """Las acciones sin espera pendiente; olvida las que el Worker ya no pide (canceladas)."""
    vivas = {a.get("id") for a in acciones}
    for i in [i for i in _esperas if i not in vivas]:
        del _esperas[i]
    return [a for a in acciones if a.get("id") not in _esperas or t >= _esperas[a.get("id")][1]]


def pedir_lectura() -> None:
    """La siguiente vuelta lee ya (tras crear un recordatorio desde la app)."""
    global _pronto
    _pronto = True


def _corto(error: Exception) -> str:
    """El error sin el guion entero, que TimeoutExpired trae en su texto."""
    if isinstance(error, subprocess.TimeoutExpired):
        return "no contestó en %s s" % error.timeout
    return str(error)


def _anotar_error(error: Exception, ahora: float) -> None:
    global _ultimo_error
    clave = (type(error).__name__, str(error)[:80])
    if _ultimo_error and _ultimo_error[0] == clave and ahora - _ultimo_error[1] < ERROR_CADA_S:
        return
    _ultimo_error = (clave, ahora)
    log.error("RECORDATORIOS no pude leer Recordatorios (%s: %s)", type(error).__name__, _corto(error))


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
                except subprocess.TimeoutExpired as error:
                    # No contestó: las demás se quedan para otra vuelta y una lectura dice si la app está trabada o si
                    # solo esta acción es lenta.
                    self.marcadas.append((a, error))
                    self.leer = True
                    break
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


def _cerrar(cliente, trabajo: _Trabajo, t: float, correr: Callable = subprocess.run, matar: Callable = os.kill) -> Optional[int]:
    """En el bucle: avisa al Worker qué acciones quedaron y sube la foto."""
    global _fallas, _pausa_hasta
    for a, resultado in trabajo.marcadas:
        if resultado is not None and not isinstance(resultado, str):
            log.error("RECORDATORIOS acción %s no se aplicó (%s: %s)", a.get("id"), type(resultado).__name__, _corto(resultado))
            veces = _esperas.get(a.get("id"), (0, 0.0))[0] + 1
            _esperas[a.get("id")] = (veces, t + PAUSAS_S[min(veces, len(PAUSAS_S)) - 1])
            continue
        _esperas.pop(a.get("id"), None)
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
        if isinstance(trabajo.error, subprocess.TimeoutExpired):
            _contar_falla(t, correr, matar)
        return None
    if trabajo.lista is None:
        return None
    if _fallas:
        log.info("RECORDATORIOS la app volvió a contestar")
    _fallas, _pausa_hasta = 0, None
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
            lanzar: Callable[[Callable[[], None]], None] = _en_hilo, matar: Callable = os.kill) -> Optional[int]:
    """Pide las acciones (cada minuto) y la foto (cada 10 min, o ya tras cambios), sin detener el bucle: osascript corre
    en su hilo y el resultado se sube en una vuelta siguiente. Devuelve cuántos subió, o None."""
    global _trabajo, _ultima_lectura, _ultimas_acciones, _pronto
    t = ahora()
    if _trabajo is not None:
        if not _trabajo.listo:
            return None
        trabajo, _trabajo = _trabajo, None
        return _cerrar(cliente, trabajo, t, correr, matar)
    if en_pausa(t):
        return None
    acciones: list = []
    if _ultimas_acciones is None or t - _ultimas_acciones >= ACCIONES_CADA_S:
        _ultimas_acciones = t
        try:
            acciones = _por_hacer(list(cliente.recordatorios_acciones()), t)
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
        return _cerrar(cliente, trabajo, t, correr, matar)
    return None
