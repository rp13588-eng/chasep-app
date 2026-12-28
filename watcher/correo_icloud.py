"""Correo de iCloud desde los archivos de la app Mail de esta Mac (26 y 27-dic-2026).

Desde que Alejandro restableció su Apple ID (22-dic-2026) iCloud ya no acepta la contraseña de app del Worker, y él no
quiere dar otra. Preguntarle a Mail con Apple events tampoco sirve: con ~28 mil correos en el Recibidos cada pregunta pasa
de 2 min. Así que un programa aparte, `chasep-lector-mail` (`watcher/lector-mail/lector.swift`), lee directo lo que Mail
ya guardó en la Mac y deja `estado/icloud-mail/lectura.json`; aquí se lee ese archivo y se sube al Worker
(`POST /ingest/icloud/correos`): de quién, asunto, fecha, leído, respondido y, de los nuevos, el texto. Solo lectura:
nada se cambia en Mail ni en iCloud.

El lector corre como su propio servicio de launchd (`com.chasep.reportes.lector-mail`, cada 5 min) porque necesita
permiso para la carpeta ~/Library/Mail y macOS revisa el permiso del proceso que lo lanza: el watcher (python3) no lo tiene ni debe
tenerlo. Cuando faltan textos por mandar, el watcher le pide otra vuelta con `launchctl kickstart`.

El lector manda el correo completo (`crudo`, RFC 822 en base64) solo de lo que el Worker aún no tiene con texto
(`conocidos.json`, que escribe este módulo con el `con_texto` del Worker); aquí se saca el texto con `email`.
"""
from __future__ import annotations

import base64
import binascii
import hashlib
import json
import logging
import os
import re
import subprocess
import time
from email import policy
from email.parser import BytesParser
from html import unescape
from html.parser import HTMLParser
from pathlib import Path
from typing import Callable, Optional

from cliente import ErrorPermanente, ErrorRed
from constantes import RAIZ

log = logging.getLogger("chasep")

CARPETA = RAIZ / "estado/icloud-mail"
SERVICIO = "com.chasep.reportes.lector-mail"
MIRAR_CADA_S = 20          # cada cuánto se mira si hay lectura nueva (solo la fecha del archivo)
PRONTO_S = 60              # otra vuelta del lector si faltaron textos
VIEJA_S = 1800             # sin lectura nueva en 30 min: el lector no está corriendo
ERROR_CADA_S = 3600
REINTENTO_S = 300          # tras un error de red o del Worker (5xx), la misma lectura se vuelve a subir a los 5 min
REPETIR_S = 6 * 3600       # una lectura igual a la última que se subió no se sube; a las 6 h, sí (por si acaso)
MAX_TEXTO = 20000
MAX_HTML = 300_000          # el HTML de un correo (28-dic-2026); uno más grande se queda solo con el texto
MAX_CORREOS = 800
TEXTO_POR_SUBIDA = 1_000_000   # bytes de texto por subida: D1 no acepta un valor de más de 2 MB

ERRORES = {
    "sin_permiso": "falta el permiso de la carpeta Mail para chasep-lector-mail (Privacidad y seguridad › Archivos y carpetas)",
    "sin_indice": "no encontré el índice de Mail",
    "indice_raro": "el índice de Mail cambió de forma",
    "sin_cuenta": "Mail no tiene una cuenta de iCloud",
    "sin_buzones": "la cuenta de iCloud no tiene carpetas que leer",
}

_mirado: Optional[float] = None
_mtime: Optional[float] = None
_pedido: Optional[float] = None
_ultimo_error: Optional[tuple] = None
_huella: Optional[tuple] = None        # (sha256 de la última subida aceptada, cuándo)
_reintento: Optional[float] = None     # antes de esto no se reintenta tras un error


def remitente(texto: str) -> tuple:
    """("Nombre", "correo") de "Nombre <correo>" (o de solo el correo)."""
    texto = (texto or "").strip()
    m = re.match(r'^\s*"?(.*?)"?\s*<([^<>]+)>\s*$', texto)
    if m:
        return m.group(1).strip(), m.group(2).strip().lower()
    return ("", texto.lower()) if "@" in texto else (texto, "")


class _Texto(HTMLParser):
    BLOQUES = {"p", "div", "br", "tr", "li", "h1", "h2", "h3", "h4", "h5", "h6", "table", "blockquote"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.partes, self._fuera = [], 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style", "head", "title"):
            self._fuera += 1
        elif tag in self.BLOQUES:
            self.partes.append("\n")

    def handle_endtag(self, tag):
        if tag in ("script", "style", "head", "title"):
            self._fuera = max(0, self._fuera - 1)
        elif tag in self.BLOQUES:
            self.partes.append("\n")

    def handle_data(self, data):
        if not self._fuera:
            self.partes.append(data)


def html_a_texto(html: str) -> str:
    p = _Texto()
    try:
        p.feed(html)
        p.close()
        texto = "".join(p.partes)
    except Exception:  # HTML muy roto: sin etiquetas a lo bruto
        texto = unescape(re.sub(r"<[^>]+>", " ", html))
    texto = re.sub(r"[ \t\r\f\v\u00a0]+", " ", texto)
    return re.sub(r"\s*\n\s*", "\n", texto).strip()


def _contenido(parte) -> str:
    try:
        return parte.get_content()
    except (LookupError, UnicodeError, ValueError, AssertionError):
        datos = parte.get_payload(decode=True) or b""
        return datos.decode("utf-8", "replace")


_PARECE_HTML = re.compile(r"^\s*(<!doctype\b|<html\b|<head\b|<meta\b|<body\b|<table\b|<div\b|<!--)", re.I)


def parece_html(texto: str) -> bool:
    """Un text/plain que en realidad es HTML (Santander lo manda así, 28-dic-2026)."""
    return bool(_PARECE_HTML.match(texto)) or ("</body>" in texto.lower() and "<" in texto[:200])


def _parte(msg, tipos: tuple):
    try:
        return msg.get_body(preferencelist=tipos)
    except Exception:
        return None


def texto_html_y_adjuntos(crudo: bytes) -> tuple:
    """(texto, html o None, {nombre: tamaño}) del correo tal cual. El texto prefiere text/plain; si solo hay HTML (o el
    text/plain es HTML), sin etiquetas. El HTML, para verlo con su diseño en la app; None si no tiene o es muy grande."""
    try:
        msg = BytesParser(policy=policy.default).parsebytes(crudo)
    except Exception:
        return "", None, {}
    texto, html = "", None
    parte_html = _parte(msg, ("html",))
    if parte_html is not None:
        html = _contenido(parte_html)
    cuerpo = _parte(msg, ("plain", "html"))
    if cuerpo is not None:
        texto = _contenido(cuerpo)
        if cuerpo.get_content_subtype() == "html":
            texto = html_a_texto(texto)
        elif parece_html(texto):
            html = html or texto
            texto = html_a_texto(texto)
    tamanos = {}
    try:
        for a in msg.iter_attachments():
            nombre = a.get_filename()
            if nombre:
                tamanos[nombre] = len(a.get_payload(decode=True) or b"")
    except Exception:
        pass
    if html is not None and (not html.strip() or len(html) > MAX_HTML):
        html = None
    return texto.strip()[:MAX_TEXTO], html, tamanos


def texto_y_adjuntos(crudo: bytes) -> tuple:
    """(texto, {nombre: tamaño}): como `texto_html_y_adjuntos`, sin el HTML."""
    texto, _html, tamanos = texto_html_y_adjuntos(crudo)
    return texto, tamanos


def a_subida(datos: dict, presupuesto: int = TEXTO_POR_SUBIDA) -> tuple:
    """(subida, recortados): lo del lector en la forma de `POST /ingest/icloud/correos`. Los textos que ya no caben en
    `presupuesto` se van sin texto (el Worker no los pone en `con_texto` y el lector los manda otra vez)."""
    correos, usado, recortados = [], 0, 0
    for c in datos.get("correos") or []:
        if not isinstance(c, dict) or not isinstance(c.get("id"), str) or not c.get("fecha"):
            continue
        nombre, correo = remitente(c.get("de") or "")
        o = {"id": c["id"], "buzon": c.get("buzon") or "INBOX", "fecha": c["fecha"], "asunto": c.get("asunto") or "",
             "de_nombre": nombre, "de_correo": correo, "leido": bool(c.get("leido")), "respondido": bool(c.get("respondido")),
             "message_id": (c.get("message_id") or "").strip().strip("<>") or None}
        if isinstance(c.get("crudo"), str):
            try:
                crudo = base64.b64decode(c["crudo"], validate=True)
            except (binascii.Error, ValueError):
                crudo = None
            if crudo is not None:
                texto, html, tamanos = texto_html_y_adjuntos(crudo)
                usado += len(texto.encode("utf-8")) + len((html or "").encode("utf-8"))
                if usado > presupuesto:
                    recortados += 1
                    correos.append(o)
                    continue
                nombres = [n for n in (c.get("adjuntos") or []) if isinstance(n, str) and n] or list(tamanos)
                # `html` siempre va (null si no tiene): así el Worker sabe que este correo ya trae su diseño.
                o.update(texto=texto, html=html, para=c.get("para") or "", cc=c.get("cc") or "",
                         adjuntos=[{"nombre": n, "tamano": tamanos.get(n, 0)} for n in nombres])
        correos.append(o)
    correos = correos[:MAX_CORREOS]
    return {"correo": datos.get("correo") or "", "ids": [c["id"] for c in correos], "correos": correos}, recortados


def _anotar_error(texto: str, ahora: float) -> None:
    global _ultimo_error
    if _ultimo_error and _ultimo_error[0] == texto and ahora - _ultimo_error[1] < ERROR_CADA_S:
        return
    _ultimo_error = (texto, ahora)
    log.error("CORREO-ICLOUD %s", texto)


def _escribir_conocidos(carpeta: Path, ids: list) -> None:
    tmp = carpeta / "conocidos.json.tmp"
    tmp.write_text(json.dumps({"con_texto": sorted(ids)}), encoding="utf-8")
    os.replace(tmp, carpeta / "conocidos.json")


def pedir_lectura(correr: Callable = subprocess.run) -> None:
    """Otra vuelta del lector ya (launchd lo lanza, así corre con su propio permiso)."""
    try:
        correr(["/bin/launchctl", "kickstart", "gui/%d/%s" % (os.getuid(), SERVICIO)], capture_output=True, timeout=10)
    except (OSError, subprocess.SubprocessError) as error:
        log.debug("CORREO-ICLOUD no pude pedir otra lectura (%s)", error)


def revisar(cliente, ahora: Callable[[], float] = time.monotonic, pared: Callable[[], float] = time.time,
            carpeta: Path = CARPETA, pedir: Callable[[], None] = pedir_lectura) -> Optional[int]:
    """Cada `MIRAR_CADA_S` mira si el lector dejó una lectura nueva; si sí, la sube. Devuelve cuántos correos subió."""
    global _mirado, _mtime, _pedido, _huella, _reintento
    t = ahora()
    if _mirado is not None and t - _mirado < MIRAR_CADA_S:
        return None
    if _reintento is not None and t < _reintento:
        return None
    _mirado = t
    archivo = carpeta / "lectura.json"
    try:
        mtime = archivo.stat().st_mtime
    except FileNotFoundError:
        _anotar_error("no hay lectura de Mail (¿falta instalar chasep-lector-mail?)", t)
        return None
    if pared() - mtime > VIEJA_S:
        _anotar_error("la lectura de Mail es de hace %d min: chasep-lector-mail no está corriendo" % ((pared() - mtime) // 60), t)
    if mtime == _mtime:
        return None
    try:
        datos = json.loads(archivo.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None  # a medio escribir: se lee en la siguiente vuelta
    _mtime = mtime
    if not isinstance(datos, dict):
        return None
    if datos.get("error"):
        _anotar_error("no pude leer Mail (%s)" % ERRORES.get(datos["error"], datos["error"]), t)
        return None
    subida, recortados = a_subida(datos)
    # El lector reescribe lectura.json cada 5 min aunque nada cambie; subir lo mismo gasta escrituras de D1
    # (el plan gratis da 100 mil al día: el 28-dic-2026 se acabaron y la app dejó de abrir).
    huella = hashlib.sha256(json.dumps(subida, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()
    if _huella and _huella[0] == huella and t - _huella[1] < REPETIR_S:
        return None
    try:
        r = cliente.icloud_correos(subida)
    except ErrorRed as error:
        _anotar_error("no pude subir la lectura (%s)" % error, t)
        _mtime = None  # sin red o Worker con error: se reintenta la misma lectura, pero en 5 min
        _reintento = t + REINTENTO_S
        return None
    except ErrorPermanente as error:
        _anotar_error("el Worker no aceptó la lectura (%s)" % error, t)
        return None
    _reintento = None
    _huella = (huella, t)
    con = r.get("con_texto")
    if isinstance(con, list):
        try:
            _escribir_conocidos(carpeta, [x for x in con if isinstance(x, str)])
        except OSError as error:
            log.error("CORREO-ICLOUD no pude guardar conocidos.json (%s)", error)
    if (datos.get("faltan") or recortados) and (_pedido is None or t - _pedido >= PRONTO_S):
        _pedido = t
        pedir()
    log.debug("CORREO-ICLOUD lectura: %d correos, %d con texto, %s filas escritas", len(subida["correos"]),
              sum(1 for c in subida["correos"] if "texto" in c), r.get("escritos"))
    return len(subida["correos"])
