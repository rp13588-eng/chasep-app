"""El corte del portal cuando Alejandro lo pide desde la app (14-dic-2026).

Al tocar "Entrar al portal", la app deja una orden con `corte: true` (`POST /portal/abrir`). El watcher, además
de poner Chrome al frente (`portal.py`), le pide al Claude de esta Mac que arranque la tarea programada
CHASEP interno, si no está corriendo ya. La tarea ve que no hay sesión, espera a que Alejandro entre (su propio
vigilante revisa cada 15 s) y saca el corte.

- La llave es la de Claude Code de esta Mac (`claude auth login`, la guarda Claude en el Llavero): aquí no se
  guarda ninguna credencial. Solo tiene la herramienta RemoteTrigger (`--tools`), en modo automático: sin él,
  `--allowedTools` no alcanza para la acción run y Claude pide una aprobación que nadie puede dar (21-dic-2026).
- El id de la tarea no va en el repo: vive en `estado/portal-corte.json` (`{"tarea": "trig_…"}`). Sin ese archivo
  no se pide nada (y el log lo dice).
- Antes de arrancarla deja `estado/corte-pedido.json` con la hora: así la tarea sabe que la pidió Alejandro y
  saca el corte aunque ya haya uno esa semana.
- Un pedido cada `ESPERA_S` a lo más: tocar el botón varias veces no arranca varias corridas.

Una vez al día revisa también la sesión de ese Claude: si vence en `AVISO_DIAS` días o menos (o ya no hay),
deja un aviso en la app con el comando para renovarla.
"""
from __future__ import annotations

import json
import logging
import os
import re
import subprocess
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Callable, List, Optional

from constantes import RAIZ

log = logging.getLogger("chasep")

CONFIG = RAIZ / "estado/portal-corte.json"
PEDIDO = RAIZ / "estado/corte-pedido.json"
CARPETA_CLAUDE = Path.home() / "Library/Application Support/Claude/claude-code"
ESPERA_S = 600                # entre dos pedidos del corte
TIEMPO_CLAUDE_S = 240
AVISO_DIAS = 3
MARCA_PEDIDO = "corte_pedido"       # hora (epoch) del último pedido a Claude
MARCA_SESION = "claude_sesion"      # el último día (AAAA-MM-DD) en que se revisó la sesión
TAREA = re.compile(r"^trig_[A-Za-z0-9]{8,64}$")
CDMX = timezone(timedelta(hours=-6))

PROMPT = (
    "Usa solo la herramienta RemoteTrigger. 1) action list_runs con trigger_id {t}. Si alguna corrida tiene el "
    "worker trabajando ahora (running, no idle), no hagas nada más y responde exactamente: YA CORRE. "
    "2) Si ninguna está trabajando, usa action run con trigger_id {t} y responde exactamente: ARRANCADA. "
    "Si algo falla, responde: ERROR <motivo en pocas palabras>. No uses ninguna otra acción ni otro trigger_id."
)


def _version(p: Path):
    return tuple(int(x) if x.isdigit() else 0 for x in p.name.split("."))


def binario(carpeta: Optional[Path] = None) -> Optional[Path]:
    """El `claude` más nuevo que trae la app de Claude (la ruta cambia con cada actualización)."""
    carpeta = carpeta or CARPETA_CLAUDE
    try:
        versiones = sorted((d for d in carpeta.iterdir() if d.is_dir()), key=_version, reverse=True)
    except OSError:
        return None
    for v in versiones:
        for c in sorted(v.glob("*/claude.app/Contents/MacOS/claude")):
            if os.access(str(c), os.X_OK):
                return c
    return None


def tarea(config: Optional[Path] = None) -> Optional[str]:
    config = config or CONFIG
    try:
        t = json.loads(config.read_text(encoding="utf-8")).get("tarea")
    except (OSError, ValueError, AttributeError):
        return None
    return t if isinstance(t, str) and TAREA.match(t) else None


def _ambiente() -> dict:
    """Lo mínimo para que `claude` encuentre su configuración y el Llavero, sin heredar nada más."""
    return {"HOME": str(Path.home()), "USER": os.environ.get("USER", ""), "PATH": "/usr/bin:/bin:/usr/sbin:/sbin",
            "LANG": "es_MX.UTF-8"}


def _resultado(salida: str) -> str:
    for clave in ("YA CORRE", "ARRANCADA"):
        if clave in salida:
            return clave
    m = re.search(r"ERROR[^\n]*", salida)
    return m.group(0)[:200] if m else "respuesta rara: %s" % salida.strip()[-200:]


def _llamar(cmd: List[str], correr: Callable, avisar: Optional[Callable[..., None]] = None) -> None:
    """Corre Claude y anota qué contestó la tarea. `avisar(codigo, detalle)` se lo cuenta al Worker (`portal.py`):
    `arrancada`, `ya_corre` o `error` con el motivo."""
    try:
        r = correr(cmd, capture_output=True, text=True, timeout=TIEMPO_CLAUDE_S, env=_ambiente(), cwd=str(RAIZ))
        res = _resultado((r.stdout or "") + "\n" + (r.stderr or ""))
        (log.error if res.startswith(("ERROR", "respuesta rara")) else log.info)("CORTE pedido a la tarea: %s", res)
        codigo = {"ARRANCADA": ("arrancada", None), "YA CORRE": ("ya_corre", None)}.get(res, ("error", res))
    except subprocess.TimeoutExpired:
        log.error("CORTE pedido a la tarea: Claude no contestó en %d s", TIEMPO_CLAUDE_S)
        codigo = ("error", "Claude no contestó en %d s" % TIEMPO_CLAUDE_S)
    except OSError as error:
        log.error("CORTE pedido a la tarea: no pude correr Claude (%s)", error)
        codigo = ("error", "no pude correr Claude (%s)" % error)
    if avisar is not None:
        try:
            avisar(*codigo)
        except Exception as error:  # contarlo es extra: el corte ya se pidió
            log.error("CORTE no pude anotar la respuesta de la tarea: %s", error)


def pedir(estado, ahora: Optional[float] = None, correr: Callable = subprocess.run, en_hilo: bool = True,
          config: Optional[Path] = None, pedido: Optional[Path] = None, carpeta: Optional[Path] = None,
          avisar: Optional[Callable[..., None]] = None) -> str:
    """Pide el corte. Devuelve qué hizo (para el log y las pruebas): `pedido`, `reciente`, `sin-config` o
    `sin-claude`. No bloquea: Claude corre en otro hilo y, al terminar, llama `avisar(codigo, detalle)`."""
    ahora = time.time() if ahora is None else ahora
    config, pedido = config or CONFIG, pedido or PEDIDO
    t = tarea(config)
    if t is None:
        log.info("CORTE no se pide: falta %s con el id de la tarea", config.name)
        return "sin-config"
    previo = estado.marca(MARCA_PEDIDO)
    try:
        if previo is not None and ahora - float(previo) < ESPERA_S:
            log.info("CORTE ya se pidió hace %d s: no se repite", int(ahora - float(previo)))
            return "reciente"
    except ValueError:
        pass
    c = binario(carpeta)
    if c is None:
        log.error("CORTE no se pide: no encontré Claude Code en esta Mac")
        return "sin-claude"
    estado.poner_marca(MARCA_PEDIDO, str(ahora))
    pedido.write_text(json.dumps({"pedido": datetime.fromtimestamp(ahora, CDMX).isoformat(timespec="seconds")}),
                      encoding="utf-8")
    cmd = [str(c), "-p", PROMPT.format(t=t), "--tools", "RemoteTrigger", "--allowedTools", "RemoteTrigger",
           "--permission-mode", "auto", "--model", "haiku", "--max-turns", "4"]
    if en_hilo:
        threading.Thread(target=_llamar, args=(cmd, correr, avisar), daemon=True, name="corte").start()
    else:
        _llamar(cmd, correr, avisar)
    return "pedido"


def _vence(salida: str):
    """(con_sesion, vence) de `claude auth status`. `vence` es datetime o None."""
    try:
        d = json.loads(salida)
    except ValueError:
        return False, None
    vence = None
    if isinstance(d.get("loginExpiresAt"), str):
        try:
            vence = datetime.fromisoformat(d["loginExpiresAt"].replace("Z", "+00:00"))
        except ValueError:
            vence = None
    return d.get("loggedIn") is True, vence


def revisar_sesion(cliente, estado, ahora: Optional[datetime] = None, correr: Callable = subprocess.run,
                   carpeta: Optional[Path] = None) -> Optional[str]:
    """Una vez al día. Si la sesión de Claude de esta Mac vence pronto (o no hay), deja un aviso en la app.
    Devuelve el id del aviso o None. Solo revisa si el pedido del corte está configurado."""
    ahora = ahora or datetime.now(timezone.utc)
    hoy = ahora.astimezone(CDMX).date().isoformat()
    if estado.marca(MARCA_SESION) == hoy or tarea() is None:
        return None
    c = binario(carpeta)
    if c is None:
        return None
    try:
        r = correr([str(c), "auth", "status"], capture_output=True, text=True, timeout=60, env=_ambiente())
    except (OSError, subprocess.SubprocessError) as error:
        log.error("CORTE no pude revisar la sesión de Claude: %s", error)
        return None
    estado.poner_marca(MARCA_SESION, hoy)
    con_sesion, vence = _vence(r.stdout or "")
    if con_sesion and (vence is None or vence - ahora > timedelta(days=AVISO_DIAS)):
        return None
    cuando = "ya venció" if not con_sesion or vence <= ahora else "vence el %s" % vence.astimezone(CDMX).strftime("%d-%m-%Y %H:%M")
    pie = ("🔑 La sesión de Claude en la Mac mini %s. Sin ella, \"Entrar al portal\" no puede pedir el corte.\n"
           "Renuévala: en la Mac mini abre Terminal, pega esto y autoriza con tu cuenta de Claude:\n"
           "\"%s\" auth login" % (cuando, str(c).replace(str(Path.home()), "$HOME")))
    card = "avisos-claude-sesion-%s" % hoy
    iso = ahora.astimezone(CDMX).isoformat(timespec="seconds")
    try:
        cliente.ingest({"id": card, "tipo": "avisos", "titulo": "🔑 Renueva la sesión de Claude en la Mac mini",
                        "fecha": iso, "generado": iso, "archivos": [], "pie": pie, "destinos": None,
                        "confirmacion": False, "variables": {}, "reemplaza": []})
        log.info("CORTE aviso de la sesión de Claude: %s (%s)", card, cuando)
    except Exception as error:  # se reintenta mañana
        log.error("CORTE no pude dejar el aviso de la sesión: %s", error)
        estado.poner_marca(MARCA_SESION, "")
        return None
    return card
