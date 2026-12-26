"""Cliente HTTP del Worker: HEAD y PUT de archivos y POST /ingest. Solo biblioteca estándar.

Cada petición lleva `Authorization: Bearer <token>` y `User-Agent: chasep-watcher/1.0` (workers.dev bloquea el
de Python con el error 1010). El token vive solo en este objeto: no se imprime, no entra en ningún mensaje de
error y no se pasa en argumentos de línea de comandos.
"""
from __future__ import annotations

import http.client
import json
import urllib.parse
import os
import ssl
import subprocess
from typing import Callable, List, Mapping, Optional
from urllib.parse import urlsplit

from constantes import USER_AGENT

_SEGURIDAD = ["/usr/bin/security", "find-generic-password", "-s", "chasep-reportes", "-a", "ingest", "-w"]
_MAX_RESPUESTA = 1 << 20  # las respuestas del Worker son diminutas; más que esto no es el Worker


class ErrorRed(Exception):
    """Sin conexión, timeout o 5xx (también 408 y 429): se reintenta con espera creciente."""


class ErrorFaltan(Exception):
    """409: el Worker no tiene estos archivos (SHA-256) y hay que subirlos antes de repetir el `ingest`."""

    def __init__(self, shas: List[str]):
        super().__init__("faltan %d archivos en el Worker" % len(shas))
        self.shas = list(shas)


class ErrorPermanente(Exception):
    """400, 401, 413, 422 (y cualquier otro 4xx): repetirlo igual no lo arregla; se reintenta mucho más tarde."""


def leer_token(entorno: Optional[Mapping[str, str]] = None, ejecutar: Callable = subprocess.run) -> str:
    """El token de ingesta, del Llavero de macOS. `$CHASEP_TOKEN` manda sobre él, solo para el ensayo local
    contra `wrangler dev`. `entorno` y `ejecutar` existen para las pruebas, que nunca tocan el Llavero real."""
    entorno = os.environ if entorno is None else entorno
    if entorno.get("CHASEP_TOKEN", "").strip():
        return entorno["CHASEP_TOKEN"].strip()
    r = ejecutar(_SEGURIDAD, capture_output=True, text=True, timeout=30)
    token = (r.stdout or "").strip()
    if r.returncode != 0 or not token:
        # Sin el stderr de `security`: no hace falta y no vale la pena arriesgarse a copiar algo de más.
        raise RuntimeError("no se pudo leer el token del Llavero (servicio chasep-reportes, cuenta ingest)")
    return token


class ClienteAPI:
    def __init__(self, base: str, token: str, timeout: int = 120):
        partes = urlsplit(base)
        if partes.scheme not in ("http", "https") or not partes.hostname:
            raise ValueError("URL base inválida: %r" % base)
        self._https = partes.scheme == "https"
        self._host, self._puerto = partes.hostname, partes.port
        self._prefijo = partes.path.rstrip("/")
        self._token = token
        self.timeout = timeout

    def __repr__(self) -> str:  # nunca el token
        return "ClienteAPI(%s://%s)" % ("https" if self._https else "http", self._host)

    # ---------- llamadas ----------

    def existe(self, sha: str) -> bool:
        estado, _ = self._pedir("HEAD", "/ingest/archivos/" + sha)
        if estado == 200:
            return True
        if estado == 404:
            return False
        self._fallar(estado, b"")

    def subir(self, sha: str, datos: bytes, mime: str) -> None:
        estado, cuerpo = self._pedir("PUT", "/ingest/archivos/" + sha, datos, mime)
        if estado not in (200, 201):
            self._fallar(estado, cuerpo)

    def ingest(self, payload: dict) -> dict:
        crudo = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        estado, cuerpo = self._pedir("POST", "/ingest", crudo, "application/json")
        if estado == 409:
            faltan = self._json(cuerpo).get("faltan")
            if isinstance(faltan, list) and all(isinstance(s, str) for s in faltan):
                raise ErrorFaltan(faltan)
            raise ErrorPermanente("el Worker pidió archivos (409) sin decir cuáles")
        if estado not in (200, 201):
            self._fallar(estado, cuerpo)
        respuesta = self._json(cuerpo)
        if not respuesta:
            raise ErrorRed("respuesta del Worker sin contenido (%d)" % estado)
        return respuesta

    def orden_portal(self) -> dict:
        """La orden de "abrir el portal" que dejó la app: `{"pedido": <hora ISO o None>, "hace_s": <segundos>}`.
        Con un Worker que aún no tiene la ruta (404) no hay orden. Tiempo corto: se pregunta cada pocos segundos."""
        estado, cuerpo = self._pedir("GET", "/ingest/portal", timeout=10)
        if estado == 404:
            return {}
        if estado != 200:
            self._fallar(estado, cuerpo)
        return self._json(cuerpo)

    def resultado_portal(self, datos: dict) -> None:
        """Le cuenta al Worker qué hizo la Mac con una orden del portal (`POST /ingest/portal/resultado`). Un Worker
        que aún no tiene la ruta (404) no es un error: no se le cuenta nada."""
        crudo = json.dumps(datos, ensure_ascii=False).encode("utf-8")
        estado, cuerpo = self._pedir("POST", "/ingest/portal/resultado", crudo, "application/json", timeout=10)
        if estado not in (200, 404):
            self._fallar(estado, cuerpo)

    def recordatorios(self) -> list:
        """Las órdenes de recordatorio pendientes (`GET /ingest/recordatorios`). Un Worker sin la ruta (404): ninguna."""
        estado, cuerpo = self._pedir("GET", "/ingest/recordatorios", timeout=10)
        if estado == 404:
            return []
        if estado != 200:
            self._fallar(estado, cuerpo)
        lista = self._json(cuerpo).get("recordatorios")
        return [r for r in lista if isinstance(r, dict) and isinstance(r.get("uid"), str)] if isinstance(lista, list) else []

    def recordatorio_hecho(self, uid: str) -> None:
        """Marca hecha una orden (ya está en Recordatorios). 404: ya estaba hecha."""
        estado, cuerpo = self._pedir("POST", "/ingest/recordatorios/%s/hecho" % urllib.parse.quote(uid, safe=""), b"", "application/json", timeout=10)
        if estado not in (200, 404):
            self._fallar(estado, cuerpo)

    def recordatorios_lista(self, lista: list) -> int:
        """Sube la lectura de Recordatorios (`POST /ingest/recordatorios/lista`); devuelve cuántos guardó. 404: 0."""
        datos = json.dumps({"recordatorios": lista}, ensure_ascii=False).encode("utf-8")
        estado, cuerpo = self._pedir("POST", "/ingest/recordatorios/lista", datos, "application/json", timeout=30)
        if estado == 404:
            return 0
        if estado != 200:
            self._fallar(estado, cuerpo)
        n = self._json(cuerpo).get("n")
        return n if isinstance(n, int) else 0

    def recordatorios_acciones(self) -> list:
        """Lo palomeado en la app que falta aplicar en Recordatorios (`GET /ingest/recordatorios/acciones`). 404: nada."""
        estado, cuerpo = self._pedir("GET", "/ingest/recordatorios/acciones", timeout=10)
        if estado == 404:
            return []
        if estado != 200:
            self._fallar(estado, cuerpo)
        lista = self._json(cuerpo).get("acciones")
        return [a for a in lista if isinstance(a, dict) and isinstance(a.get("id"), int)] if isinstance(lista, list) else []

    def recordatorio_accion_hecha(self, id_accion: int, error: Optional[str] = None) -> None:
        """Marca aplicada una acción (o fallida para siempre, con `error`). 404: ya estaba hecha."""
        datos = json.dumps({"error": error} if error else {}).encode("utf-8")
        estado, cuerpo = self._pedir("POST", "/ingest/recordatorios/acciones/%d" % int(id_accion), datos, "application/json", timeout=10)
        if estado not in (200, 404):
            self._fallar(estado, cuerpo)

    def icloud_correos(self, subida: dict) -> dict:
        """Sube los correos de iCloud leídos en Mail (`POST /ingest/icloud/correos`): `{ok, guardados, con_texto}`.
        404 (Worker sin la ruta): {}."""
        datos = json.dumps(subida, ensure_ascii=False).encode("utf-8")
        estado, cuerpo = self._pedir("POST", "/ingest/icloud/correos", datos, "application/json", timeout=60)
        if estado == 404:
            return {}
        if estado != 200:
            self._fallar(estado, cuerpo)
        return self._json(cuerpo)

    def historico(self, cuerpo: dict) -> dict:
        """Sube una fuente del histórico (`PUT /ingest/historico`): `{"ok", "fuente", "resumen"}`."""
        datos = json.dumps(cuerpo, ensure_ascii=False).encode("utf-8")
        estado, respuesta = self._pedir("PUT", "/ingest/historico", datos, "application/json")
        if estado != 200:
            self._fallar(estado, respuesta)
        return self._json(respuesta)

    # ---------- por dentro ----------

    def _pedir(self, metodo: str, ruta: str, cuerpo: Optional[bytes] = None, tipo: Optional[str] = None,
               timeout: Optional[int] = None):
        headers = {"Authorization": "Bearer " + self._token, "User-Agent": USER_AGENT}
        if tipo:
            headers["Content-Type"] = tipo
        if cuerpo is not None:
            headers["Content-Length"] = str(len(cuerpo))
        if self._https:
            con = http.client.HTTPSConnection(self._host, self._puerto, timeout=timeout or self.timeout,
                                              context=ssl.create_default_context())
        else:
            con = http.client.HTTPConnection(self._host, self._puerto, timeout=timeout or self.timeout)
        try:
            con.request(metodo, self._prefijo + ruta, body=cuerpo, headers=headers)
            r = con.getresponse()
            return r.status, (r.read(_MAX_RESPUESTA) if metodo != "HEAD" else b"")
        except (OSError, http.client.HTTPException) as e:  # incluye timeout, conexión rechazada y fallas de TLS
            # Solo el tipo y el texto del sistema: nada de la petición ni de sus cabeceras.
            raise ErrorRed("sin conexión con el Worker (%s)" % (getattr(e, "strerror", None) or type(e).__name__)) from None
        finally:
            con.close()

    @staticmethod
    def _json(cuerpo: bytes) -> dict:
        try:
            d = json.loads(cuerpo.decode("utf-8")) if cuerpo else {}
        except ValueError:
            return {}
        return d if isinstance(d, dict) else {}

    def _fallar(self, estado: int, cuerpo: bytes):
        if estado >= 500 or estado in (408, 429):
            raise ErrorRed("el Worker respondió %d" % estado)
        detalle = self._json(cuerpo)
        texto = detalle.get("error") if isinstance(detalle.get("error"), str) else ""
        raise ErrorPermanente("el Worker rechazó la petición (%d)%s" % (estado, ": " + texto if texto else ""))
