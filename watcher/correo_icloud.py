"""Correo de iCloud desde la app Mail de esta Mac (26-dic-2026).

Desde que Alejandro restableció su Apple ID (22-dic-2026) iCloud ya no acepta la contraseña de app del Worker, y él no
quiere dar otra. Así que aquí se le pregunta a la app Mail de la Mac mini (que ya tiene su cuenta de iCloud abierta), con
osascript en JavaScript (JXA), por los correos de iCloud de los últimos `DIAS` días, y se suben al Worker
(`POST /ingest/icloud/correos`) cada `LEER_CADA_S`: de quién, asunto, fecha, leído, respondido y el texto. Solo lectura:
nada se cambia en Mail ni en iCloud.

El texto de cada correo se le pide a Mail una sola vez (el Worker dice cuáles ya tiene, `con_texto`), hasta `MAX_NUEVOS`
por vuelta; si faltan más, la siguiente vuelta sale al minuto.

Los datos van como argumentos del guion, nunca dentro de él. La primera vez macOS pide permiso para que el watcher
controle Mail; ese permiso lo da Alejandro en la Mac mini. Mail debe estar abierta con Correo de iCloud prendido.

Si Mail no contesta (como Recordatorios del 17 al 21-dic-2026), se espera cada vez más (`PAUSAS_S`) sin mandarle nada.
"""
from __future__ import annotations

import json
import logging
import re
import subprocess
import threading
import time
from typing import Callable, Optional

from cliente import ErrorPermanente, ErrorRed

log = logging.getLogger("chasep")

LEER_CADA_S = 600
PRONTO_S = 60              # si quedaron textos por pedir
DIAS = 14
MAX_TEXTO = 20000
MAX_NUEVOS = 40            # textos por vuelta (cada uno es una pregunta a Mail)
MAX_CORREOS = 800
TIEMPO_GUION_S = 150
PAUSAS_S = (300, 600, 1200, 1800)
ERROR_CADA_S = 3600
LENTO_S = 30

LEER = r'''
function run(argv) {
  const M = Application("Mail");
  const dias = Number(argv[0]), maxTexto = Number(argv[1]), maxNuevos = Number(argv[2]), max = Number(argv[4]);
  const conocidos = new Set(JSON.parse(argv[3] || "[]"));
  const desde = new Date(Date.now() - dias * 86400000);
  const FUERA = ["sent messages", "sent", "deleted messages", "trash", "drafts", "junk", "spam", "notes", "blocked"];
  let cuenta = null;
  const cuentas = M.accounts();
  for (let i = 0; i < cuentas.length; i++) {
    let tipo = "";
    try { tipo = String(cuentas[i].accountType()); } catch (e) { tipo = ""; }
    if (/icloud/i.test(tipo)) { cuenta = cuentas[i]; break; }
  }
  if (!cuenta) return JSON.stringify({ error: "sin_cuenta" });
  let correo = "";
  try { correo = (cuenta.emailAddresses() || [])[0] || ""; } catch (e) { correo = ""; }
  const todos = [];
  const buzones = cuenta.mailboxes();
  for (let b = 0; b < buzones.length; b++) {
    const nombre = buzones[b].name();
    if (FUERA.indexOf(String(nombre).toLowerCase()) >= 0) continue;
    const ms = buzones[b].messages.whose({ dateReceived: { _greaterThan: desde } });
    const ids = ms.id();
    if (!ids.length) continue;
    const fechas = ms.dateReceived(), asuntos = ms.subject(), de = ms.sender(), leidos = ms.readStatus();
    let resp = [], mids = [];
    try { resp = ms.wasRepliedTo(); } catch (e) { resp = []; }
    try { mids = ms.messageId(); } catch (e) { mids = []; }
    for (let i = 0; i < ids.length; i++) {
      todos.push({ ref: ms[i], id: "ic-0-" + ids[i], buzon: nombre, fecha: fechas[i] ? fechas[i].toISOString() : "",
        asunto: asuntos[i] || "", de: de[i] || "", leido: !!leidos[i], respondido: !!resp[i], message_id: mids[i] || "" });
    }
  }
  todos.sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0));
  const salida = [];
  let nuevos = 0, faltan = 0;
  for (let i = 0; i < todos.length && i < max; i++) {
    const t = todos[i];
    const o = { id: t.id, buzon: t.buzon, fecha: t.fecha, asunto: t.asunto, de: t.de, leido: t.leido, respondido: t.respondido, message_id: t.message_id };
    if (!conocidos.has(t.id)) {
      if (nuevos < maxNuevos) {
        nuevos++;
        try { o.texto = String(t.ref.content() || "").slice(0, maxTexto); } catch (e) { o.texto = ""; }
        try { o.para = t.ref.toRecipients.address().join(", "); } catch (e) { o.para = ""; }
        try { o.cc = t.ref.ccRecipients.address().join(", "); } catch (e) { o.cc = ""; }
        try {
          const n = t.ref.mailAttachments.name(), s = t.ref.mailAttachments.fileSize();
          o.adjuntos = n.map((x, k) => ({ nombre: String(x || "(adjunto)"), tamano: Number(s[k]) || 0 }));
        } catch (e) { o.adjuntos = []; }
      } else {
        faltan++;
      }
    }
    salida.push(o);
  }
  return JSON.stringify({ correo: correo, correos: salida, faltan: faltan });
}
'''

_ultima: Optional[float] = None
_pronto = False
_con_texto: set = set()
_fallas = 0
_pausa_hasta: Optional[float] = None
_ultimo_error: Optional[tuple] = None


class SinCuenta(RuntimeError):
    """Mail no tiene una cuenta de iCloud (Correo de iCloud apagado)."""


def remitente(texto: str) -> tuple:
    """("Nombre", "correo") de "Nombre <correo>" (o de solo el correo)."""
    texto = (texto or "").strip()
    m = re.match(r'^\s*"?(.*?)"?\s*<([^<>]+)>\s*$', texto)
    if m:
        return m.group(1).strip(), m.group(2).strip().lower()
    return ("", texto.lower()) if "@" in texto else (texto, "")


def leer(conocidos: set, correr: Callable = subprocess.run) -> dict:
    """Le pregunta a Mail. Devuelve {correo, correos, faltan}. Lanza SinCuenta o RuntimeError."""
    inicio = time.monotonic()
    try:
        p = correr(["/usr/bin/osascript", "-l", "JavaScript", "-e", LEER, str(DIAS), str(MAX_TEXTO), str(MAX_NUEVOS),
                    json.dumps(sorted(conocidos)), str(MAX_CORREOS)],
                   capture_output=True, text=True, timeout=TIEMPO_GUION_S)
    finally:
        tardo = time.monotonic() - inicio
        if tardo > LENTO_S:
            log.info("CORREO-ICLOUD osascript tardó %.0f s", tardo)
    if p.returncode != 0:
        raise RuntimeError("osascript %d: %s" % (p.returncode, (p.stderr or "").strip()[:200]))
    try:
        datos = json.loads((p.stdout or "").strip() or "{}")
    except ValueError:
        raise RuntimeError("Mail respondió algo que no es JSON") from None
    if not isinstance(datos, dict):
        raise RuntimeError("Mail respondió algo raro")
    if datos.get("error") == "sin_cuenta":
        raise SinCuenta("Mail no tiene una cuenta de iCloud")
    return datos


def a_subida(datos: dict) -> dict:
    """Lo de Mail en la forma de `POST /ingest/icloud/correos`."""
    correos = []
    for c in datos.get("correos") or []:
        if not isinstance(c, dict) or not isinstance(c.get("id"), str) or not c.get("fecha"):
            continue
        nombre, correo = remitente(c.get("de") or "")
        o = {"id": c["id"], "buzon": c.get("buzon") or "INBOX", "fecha": c["fecha"], "asunto": c.get("asunto") or "",
             "de_nombre": nombre, "de_correo": correo, "leido": bool(c.get("leido")), "respondido": bool(c.get("respondido")),
             "message_id": (c.get("message_id") or "").strip("<>") or None}
        if isinstance(c.get("texto"), str):
            o.update(texto=c["texto"], para=c.get("para") or "", cc=c.get("cc") or "", adjuntos=c.get("adjuntos") or [])
        correos.append(o)
    correos = correos[:MAX_CORREOS]
    return {"correo": datos.get("correo") or "", "ids": [c["id"] for c in correos], "correos": correos}


def en_pausa(ahora: float) -> bool:
    return _pausa_hasta is not None and ahora < _pausa_hasta


def _anotar_error(error: Exception, ahora: float) -> None:
    global _ultimo_error
    texto = "no contestó en %s s" % error.timeout if isinstance(error, subprocess.TimeoutExpired) else str(error)
    clave = (type(error).__name__, texto[:80])
    if _ultimo_error and _ultimo_error[0] == clave and ahora - _ultimo_error[1] < ERROR_CADA_S:
        return
    _ultimo_error = (clave, ahora)
    log.error("CORREO-ICLOUD no pude leer Mail (%s: %s)", type(error).__name__, texto)


class _Trabajo:
    """osascript fuera del bucle del watcher (Mail puede tardar); la subida va en el bucle, en `_cerrar`."""

    def __init__(self, conocidos: set):
        self.conocidos = set(conocidos)
        self.datos: Optional[dict] = None
        self.error: Optional[Exception] = None
        self.listo = False

    def correr(self, correr: Callable) -> None:
        try:
            self.datos = leer(self.conocidos, correr)
        except (RuntimeError, OSError, subprocess.SubprocessError) as error:
            self.error = error
        finally:
            self.listo = True


def _en_hilo(fn: Callable[[], None]) -> None:
    threading.Thread(target=fn, name="correo-icloud", daemon=True).start()


_trabajo: Optional[_Trabajo] = None


def _cerrar(cliente, trabajo: _Trabajo, t: float) -> Optional[int]:
    global _fallas, _pausa_hasta, _ultima, _pronto, _con_texto
    if trabajo.error is not None:
        _anotar_error(trabajo.error, t)
        if isinstance(trabajo.error, subprocess.TimeoutExpired):
            _fallas += 1
            _pausa_hasta = t + PAUSAS_S[min(_fallas, len(PAUSAS_S)) - 1]
        return None
    if _fallas:
        log.info("CORREO-ICLOUD Mail volvió a contestar")
    _fallas, _pausa_hasta = 0, None
    subida = a_subida(trabajo.datos or {})
    try:
        r = cliente.icloud_correos(subida)
    except (ErrorRed, ErrorPermanente) as error:
        log.error("CORREO-ICLOUD no pude subir la lectura (%s)", error)
        return None
    con = r.get("con_texto")
    if isinstance(con, list):
        _con_texto = {x for x in con if isinstance(x, str)}
    if (trabajo.datos or {}).get("faltan"):
        _pronto = True
        _ultima = t - LEER_CADA_S + PRONTO_S
    log.debug("CORREO-ICLOUD lectura: %d correos", len(subida["correos"]))
    return len(subida["correos"])


def revisar(cliente, ahora: Callable[[], float] = time.monotonic, correr: Callable = subprocess.run,
            lanzar: Callable[[Callable[[], None]], None] = _en_hilo) -> Optional[int]:
    """Cada `LEER_CADA_S` (o al minuto si faltaron textos) le pregunta a Mail sin detener el bucle."""
    global _trabajo, _ultima
    t = ahora()
    if _trabajo is not None:
        if not _trabajo.listo:
            return None
        trabajo, _trabajo = _trabajo, None
        return _cerrar(cliente, trabajo, t)
    if en_pausa(t) or (_ultima is not None and t - _ultima < LEER_CADA_S):
        return None
    _ultima = t
    trabajo = _Trabajo(_con_texto)
    _trabajo = trabajo
    lanzar(lambda: trabajo.correr(correr))
    if trabajo.listo:  # terminó en el mismo hilo (pruebas)
        _trabajo = None
        return _cerrar(cliente, trabajo, t)
    return None
