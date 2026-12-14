"""Chrome al frente en el portal Hycite, en esta Mac (8-dic-2026).

Alejandro entra a la Mac mini por Jump Desktop para iniciar sesión en el portal. Para que al llegar ya lo tenga
enfrente, el watcher pone Chrome al frente en el portal en dos momentos:

- cuando ve la tarjeta "Entrar al portal" que deja la tarea, antes de mandarla (así pasa antes del aviso);
- cuando la app lo pide: al tocar "Entrar al portal" la app deja una orden en el Worker (`POST /portal/abrir`)
  y aquí se lee cada `ORDEN_S` segundos (`GET /ingest/portal`).

La orden es solo una hora. La dirección y el perfil de Chrome van fijos aquí: desde fuera no se le puede pedir
a la Mac que abra otra cosa. Nada de esto escribe contraseñas ni toca la sesión: solo trae la pestaña al frente.

Si ya hay una pestaña del portal (o de su página de inicio de sesión) solo se trae al frente, sin recargarla,
para no estorbarle a una tarea que la esté usando. Eso pide a macOS el permiso de "controlar Google Chrome"
(una vez). Sin ese permiso, o si no hay pestaña, se abre una nueva con el mismo comando que usa la tarea
(`~/Claude/portal-aviso/aviso.applescript`), que no pide permiso.
"""
from __future__ import annotations

import logging
import subprocess
from typing import Callable, Optional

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


def _abrir(motivo: str, abrir: Callable[[], str]) -> None:
    """Abre y lo anota. Una falla se registra y no detiene nada: mandar la tarjeta importa más."""
    try:
        log.info("PORTAL %s: %s", motivo, abrir())
    except Exception as error:
        log.error("PORTAL %s: no se pudo abrir Chrome (%s: %s)", motivo, type(error).__name__, error)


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
    pedido, hace = orden.get("pedido"), orden.get("hace_s")
    if not isinstance(pedido, str) or not pedido or pedido == estado.marca(MARCA_ORDEN):
        return False
    estado.poner_marca(MARCA_ORDEN, pedido)
    if isinstance(hace, bool) or not isinstance(hace, (int, float)) or hace > ORDEN_VIGENTE_S:
        log.info("PORTAL orden de la app vencida (%s): no se abre", pedido)
        return False
    _abrir("orden de la app", abrir or abrir_portal)
    if orden.get("corte") is True:
        try:
            (pedir_corte or corte.pedir)(estado)
        except Exception as error:  # el portal ya quedó al frente: una falla aquí no lo deshace
            log.error("CORTE no se pudo pedir: %s: %s", type(error).__name__, error)
    return True
