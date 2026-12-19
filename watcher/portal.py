"""Chrome al frente en el portal Hycite, en esta Mac (8-dic-2026).

Alejandro entra a la Mac mini por Jump Desktop para iniciar sesión en el portal. Para que al llegar ya lo tenga
enfrente, el watcher pone Chrome al frente en el portal en dos momentos:

- cuando ve la tarjeta "Entrar al portal" que deja la tarea, antes de mandarla (así pasa antes del aviso);
- cuando la app lo pide: al tocar "Entrar al portal" la app deja una orden en el Worker (`POST /portal/abrir`)
  y aquí se lee cada `ORDEN_S` segundos (`GET /ingest/portal`).

La orden es solo una hora. La dirección y el perfil de Chrome van fijos aquí: desde fuera no se le puede pedir
a la Mac que abra otra cosa. Nada de esto escribe contraseñas ni toca la sesión: solo trae la pestaña al frente.

Cada orden de la app se contesta al Worker (19-dic-2026; `POST /ingest/portal/resultado`): qué se hizo con
Chrome (`al_frente`, `nueva`, `error` o `vencida`) y, si la orden pedía el corte, qué pasó con él (`pedido`,
`reciente`, `arrancada`, `ya_corre` o `error`, con su motivo). Lo de Claude llega después, desde su hilo. Lo que no
se pudo contar por falta de red se reintenta en la siguiente vuelta. Así la app dice al momento si salió bien y el
Worker avisa si algo falló.

Si ya hay una pestaña del portal (o de su página de inicio de sesión) solo se trae al frente, sin recargarla,
para no estorbarle a una tarea que la esté usando. Eso pide a macOS el permiso de "controlar Google Chrome"
(una vez). Sin ese permiso, o si no hay pestaña, se abre una nueva con el mismo comando que usa la tarea
(`~/Claude/portal-aviso/aviso.applescript`), que no pide permiso.
"""
from __future__ import annotations

import logging
import re
import subprocess
import threading
from typing import Callable, Dict, Optional, Tuple

import corte
from cliente import ClienteAPI, ErrorPermanente, ErrorRed
from estado import Estado

log = logging.getLogger("chasep")

TIPO_PORTAL = "portal"
URL_PORTAL = "https://distributors.hycite.com"
PERFIL = "Default"            # el perfil "Alejandro": el mismo de la tarea y del keep-alive del portal
ORDEN_S = 5                   # cada cuánto se lee la orden de la app
ORDEN_VIGENTE_S = 120         # una orden más vieja ya no se corre (el watcher estuvo apagado o sin red)
TIEMPO_GUION_S = 60           # la primera vez macOS pregunta por el permiso: se le da tiempo a contestar
MARCA_ORDEN = "portal_orden"          # la última orden de la app que ya se atendió
MARCA_TARJETA = "portal_tarjeta"      # la última tarjeta del portal por la que ya se abrió Chrome

# No lanza Chrome si está cerrado (`is running` no manda eventos). Devuelve "al-frente" o "sin-pestana".
GUION = '''
if application "Google Chrome" is not running then return "sin-pestana"
tell application "Google Chrome"
	repeat with v in windows
		set i to 0
		repeat with p in tabs of v
			set i to i + 1
			set u to URL of p
			if u contains "distributors.hycite.com" or u contains "auth.hycite.com" then
				set active tab index of v to i
				if minimized of v then set minimized of v to false
				set index of v to 1
				activate
				return "al-frente"
			end if
		end repeat
	end repeat
end tell
return "sin-pestana"
'''

ABRIR_NUEVA = ["/usr/bin/open", "-na", "Google Chrome", "--args", "--profile-directory=" + PERFIL, URL_PORTAL]


def abrir_portal(correr: Callable = subprocess.run) -> str:
    """Pone Chrome al frente en el portal. Devuelve qué hizo: "pestaña al frente" o "pestaña nueva (<por qué>)".
    Lanza `OSError` o `subprocess.SubprocessError` solo si tampoco se pudo abrir la pestaña nueva."""
    try:
        r = correr(["/usr/bin/osascript", "-e", GUION], capture_output=True, text=True, timeout=TIEMPO_GUION_S)
        if r.returncode == 0 and r.stdout.strip() == "al-frente":
            return "pestaña al frente"
        motivo = "no había pestaña" if r.returncode == 0 else "sin permiso para controlar Chrome"
    except subprocess.TimeoutExpired:
        motivo = "el permiso de macOS sigue sin contestar"
    except OSError as error:
        motivo = type(error).__name__
    correr(ABRIR_NUEVA, capture_output=True, text=True, timeout=30, check=True)
    return "pestaña nueva (%s)" % motivo


def _abrir(motivo: str, abrir: Callable[[], str]) -> Tuple[str, Optional[str]]:
    """Abre y lo anota. Una falla se registra y no detiene nada: mandar la tarjeta importa más. Devuelve el código
    para el Worker (`al_frente`, `nueva` o `error`) y su motivo."""
    try:
        hecho = abrir()
    except Exception as error:
        log.error("PORTAL %s: no se pudo abrir Chrome (%s: %s)", motivo, type(error).__name__, error)
        return "error", "%s: %s" % (type(error).__name__, error)
    log.info("PORTAL %s: %s", motivo, hecho)
    if hecho.startswith("pestaña nueva"):
        m = re.search(r"\((.*)\)$", hecho)
        return "nueva", m.group(1) if m else None
    return "al_frente", None


# Lo que falta contarle al Worker, por orden: {pedido: {campo: valor}}. El hilo de Claude también escribe aquí.
_por_contar: Dict[str, dict] = {}
_cerrojo = threading.Lock()
MAX_ORDENES_POR_CONTAR = 3
# Lo inmediato de `corte.pedir`: lo que la tarea conteste llega después, desde su hilo.
CORTE_INMEDIATO = {
    "pedido": ("pedido", None),
    "reciente": ("reciente", None),
    "sin-config": ("error", "falta estado/portal-corte.json en la Mac mini"),
    "sin-claude": ("error", "no encontré Claude Code en la Mac mini"),
}


def anotar(pedido: str, **campos) -> None:
    """Deja algo por contarle al Worker de una orden. Un `corte: pedido` no tapa lo que la tarea ya contestó."""
    with _cerrojo:
        actual = _por_contar.setdefault(pedido, {})
        if campos.get("corte") == "pedido" and actual.get("corte") not in (None, "pedido"):
            campos = {k: v for k, v in campos.items() if not k.startswith("corte")}
        actual.update(campos)
        while len(_por_contar) > MAX_ORDENES_POR_CONTAR:
            del _por_contar[next(iter(_por_contar))]


def contar(cliente: ClienteAPI) -> None:
    """Le cuenta al Worker lo pendiente. Sin red se queda para la siguiente vuelta; un rechazo se registra y se
    olvida (no se arregla repitiéndolo)."""
    with _cerrojo:
        pendientes = [(p, dict(c)) for p, c in _por_contar.items() if c]
    for pedido, campos in pendientes:
        try:
            cliente.resultado_portal(dict(campos, pedido=pedido))
        except ErrorRed:
            return
        except ErrorPermanente as error:
            log.error("PORTAL no pude contarle al Worker qué pasó con la orden: %s", error)
        with _cerrojo:
            actual = _por_contar.get(pedido, {})
            for k, v in campos.items():
                if actual.get(k) == v:
                    del actual[k]
            if not actual:
                _por_contar.pop(pedido, None)


def al_ver_tarjeta(estado: Estado, card_id: str, abrir: Optional[Callable[[], str]] = None) -> bool:
    """Antes de mandar una tarjeta del portal: Chrome al frente, una vez por tarjeta (un reintento del envío no
    lo repite). Devuelve si lo intentó."""
    if estado.marca(MARCA_TARJETA) == card_id:
        return False
    estado.poner_marca(MARCA_TARJETA, card_id)
    _abrir("tarjeta %s" % card_id, abrir or abrir_portal)
    return True


_falla_orden: Optional[str] = None   # la última falla al leer la orden: repetida cada 5 s, se registra una vez


def revisar_orden(cliente: ClienteAPI, estado: Estado, abrir: Optional[Callable[[], str]] = None,
                  pedir_corte: Optional[Callable[[Estado], str]] = None) -> bool:
    """Lee la orden de la app y, si es nueva y reciente, pone Chrome al frente; si la orden trae `corte: true`,
    pide además el corte (`corte.py`). Cada orden se atiende a lo más una vez (la marca se guarda antes de abrir).
    Sin red no hace nada. Devuelve si abrió."""
    global _falla_orden
    try:
        orden = cliente.orden_portal()
    except (ErrorRed, ErrorPermanente) as error:
        if str(error) != _falla_orden:
            _falla_orden = str(error)
            log.info("PORTAL no pude leer la orden de la app: %s", error)
        return False
    _falla_orden = None
    contar(cliente)  # lo que quedó sin contar en una vuelta sin red
    pedido, hace = orden.get("pedido"), orden.get("hace_s")
    if not isinstance(pedido, str) or not pedido or pedido == estado.marca(MARCA_ORDEN):
        return False
    estado.poner_marca(MARCA_ORDEN, pedido)
    if isinstance(hace, bool) or not isinstance(hace, (int, float)) or hace > ORDEN_VIGENTE_S:
        log.info("PORTAL orden de la app vencida (%s): no se abre", pedido)
        anotar(pedido, portal="vencida")
        contar(cliente)
        return False
    codigo, detalle = _abrir("orden de la app", abrir or abrir_portal)
    anotar(pedido, portal=codigo, portal_detalle=detalle)
    if orden.get("corte") is True:
        try:
            if pedir_corte is not None:
                hecho = pedir_corte(estado)
            else:
                hecho = corte.pedir(estado, avisar=lambda c, d=None: anotar(pedido, corte=c, corte_detalle=d))
            c, d = CORTE_INMEDIATO.get(hecho or "pedido", ("pedido", None))
        except Exception as error:  # el portal ya quedó al frente: una falla aquí no lo deshace
            log.error("CORTE no se pudo pedir: %s: %s", type(error).__name__, error)
            c, d = "error", "%s: %s" % (type(error).__name__, error)
        anotar(pedido, corte=c, corte_detalle=d)
    contar(cliente)
    return True
