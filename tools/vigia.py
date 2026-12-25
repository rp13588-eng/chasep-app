#!/usr/bin/env python3
"""Vigilancias de correo (25-dic-2026): lo que Alejandro pide que Claude vigile en su Gmail y su iCloud.

Una tarea programada de la Mac mini abre Claude con Spark cada 10 minutos. Claude corre `lista`, busca en Spark lo de
cada vigilancia activa y, por cada correo nuevo, corre `alertar`: eso llama a `POST /ingest/alerta` del Worker (push
urgente, tarjeta en Avisos y, si la vigilancia lo pide, recordatorio con prioridad alta) y anota el correo como visto.
Cuando se cumple el fin de una vigilancia (el correo de entrega…), corre `terminar`.

La lista vive en ~/chasep-app/estado/vigilancias.json (fuera del repo: trae nombres y números de pedido). El token de
ingesta sale del Llavero; nunca se imprime.

  python3 tools/vigia.py lista
  python3 tools/vigia.py alertar <vigilancia> <id del correo> --titulo T --cuerpo C [--link URL]
  python3 tools/vigia.py terminar <vigilancia> --motivo M
  python3 tools/vigia.py agregar <vigilancia> --que Q --buscar B --hasta H [--sin-recordatorio]
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
from typing import Callable, Optional

ARCHIVO = os.path.expanduser("~/chasep-app/estado/vigilancias.json")
API = "https://chasep-reportes.chasep13588.workers.dev"
USER_AGENT = "chasep-watcher/1.0"  # workers.dev bloquea el de Python (error 1010)
ID = re.compile(r"^[a-z0-9][a-z0-9_.-]{0,60}$")
MAX_VISTOS = 300


class ErrorVigia(Exception):
    pass


def leer(archivo: str = ARCHIVO) -> dict:
    if not os.path.exists(archivo):
        return {"vigilancias": []}
    with open(archivo, encoding="utf-8") as f:
        datos = json.load(f)
    if not isinstance(datos, dict) or not isinstance(datos.get("vigilancias"), list):
        raise ErrorVigia("%s no tiene la forma esperada" % archivo)
    return datos


def guardar(datos: dict, archivo: str = ARCHIVO) -> None:
    """Escribe en un temporal y lo renombra: una tarea cortada a la mitad no deja el archivo roto."""
    os.makedirs(os.path.dirname(archivo), exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(archivo), prefix=".vigilancias-")
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(datos, f, ensure_ascii=False, indent=2)
        f.write("\n")
    os.replace(tmp, archivo)


def buscar(datos: dict, vid: str) -> dict:
    for v in datos["vigilancias"]:
        if v.get("id") == vid:
            return v
    raise ErrorVigia("no hay vigilancia %r" % vid)


def ahora() -> str:
    return dt.datetime.now(dt.timezone.utc).astimezone().isoformat(timespec="seconds")


def token_llavero(correr: Callable = subprocess.run) -> str:
    p = correr(["/usr/bin/security", "find-generic-password", "-s", "chasep-reportes", "-a", "ingest", "-w"],
               capture_output=True, text=True, timeout=20)
    if p.returncode != 0 or not p.stdout.strip():
        raise ErrorVigia("no pude leer el token de ingesta del Llavero")
    return p.stdout.strip()


def post_alerta(cuerpo: dict, token: str) -> int:
    req = urllib.request.Request(API + "/ingest/alerta", data=json.dumps(cuerpo).encode("utf-8"), method="POST", headers={
        "Authorization": "Bearer " + token, "Content-Type": "application/json", "User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status
    except urllib.error.HTTPError as e:
        raise ErrorVigia("el Worker respondió %s: %s" % (e.code, e.read()[:200].decode("utf-8", "replace")))
    except urllib.error.URLError as e:
        raise ErrorVigia("sin red: %s" % e.reason)


def id_alerta(vid: str, correo: str) -> str:
    limpio = re.sub(r"[^a-z0-9_.-]", "-", correo.lower())[:38].strip("-") or "x"
    return "%s-%s" % (vid, limpio)


def lista(datos: dict) -> str:
    activas = [v for v in datos["vigilancias"] if v.get("activa")]
    if not activas:
        return "SIN VIGILANCIAS ACTIVAS"
    salida = []
    for v in activas:
        salida.append("\n".join([
            "== %s" % v["id"],
            "Qué: %s" % v.get("que", ""),
            "Buscar en Spark: %s" % v.get("buscar", ""),
            "Desde: %s" % v.get("desde", ""),
            "Termina: %s" % v.get("hasta", ""),
            "Recordatorio: %s" % ("sí" if v.get("recordatorio", True) else "no"),
            "Ya avisados (ids de correo): %s" % (", ".join(v.get("vistos", [])) or "ninguno"),
        ]))
    return "\n\n".join(salida)


def alertar(datos: dict, vid: str, correo: str, titulo: str, cuerpo: str, link: Optional[str],
            enviar: Callable[[dict], int]) -> str:
    v = buscar(datos, vid)
    if not v.get("activa"):
        raise ErrorVigia("la vigilancia %r ya terminó" % vid)
    if correo in v.get("vistos", []):
        return "YA AVISADO %s" % correo
    pedido = {"id": id_alerta(vid, correo), "titulo": titulo[:120], "cuerpo": cuerpo[:1500],
              "recordatorio": bool(v.get("recordatorio", True))}
    if link:
        pedido["link"] = link
    status = enviar(pedido)
    v["vistos"] = ([correo] + [x for x in v.get("vistos", []) if x != correo])[:MAX_VISTOS]
    v["ultimo_aviso"] = ahora()
    return "AVISADO %s (%s)" % (correo, "nuevo" if status == 201 else "ya estaba en la app")


def terminar(datos: dict, vid: str, motivo: str) -> str:
    v = buscar(datos, vid)
    v["activa"] = False
    v["terminada"] = ahora()
    v["motivo_fin"] = motivo[:300]
    return "TERMINADA %s" % vid


def agregar(datos: dict, vid: str, que: str, buscar_: str, hasta: str, recordatorio: bool, hoy: str) -> str:
    if not ID.match(vid):
        raise ErrorVigia("id: minúsculas, números, _ . - (hasta 61)")
    if any(v.get("id") == vid for v in datos["vigilancias"]):
        raise ErrorVigia("ya existe %r" % vid)
    datos["vigilancias"].append({"id": vid, "que": que, "buscar": buscar_, "hasta": hasta, "recordatorio": recordatorio,
                                 "activa": True, "desde": hoy, "vistos": []})
    return "AGREGADA %s" % vid


def main(argv=None, archivo: str = ARCHIVO, enviar: Optional[Callable[[dict], int]] = None) -> int:
    ap = argparse.ArgumentParser(prog="vigia.py")
    sub = ap.add_subparsers(dest="orden", required=True)
    sub.add_parser("lista")
    a = sub.add_parser("alertar")
    a.add_argument("vigilancia")
    a.add_argument("correo")
    a.add_argument("--titulo", required=True)
    a.add_argument("--cuerpo", default="")
    a.add_argument("--link")
    t = sub.add_parser("terminar")
    t.add_argument("vigilancia")
    t.add_argument("--motivo", required=True)
    g = sub.add_parser("agregar")
    g.add_argument("vigilancia")
    g.add_argument("--que", required=True)
    g.add_argument("--buscar", required=True)
    g.add_argument("--hasta", required=True)
    g.add_argument("--sin-recordatorio", action="store_true")
    args = ap.parse_args(argv)
    try:
        datos = leer(archivo)
        if args.orden == "lista":
            print(lista(datos))
            return 0
        if args.orden == "alertar":
            if enviar is None:
                tok = token_llavero()
                enviar = lambda c: post_alerta(c, tok)  # noqa: E731
            r = alertar(datos, args.vigilancia, args.correo, args.titulo, args.cuerpo, args.link, enviar)
        elif args.orden == "terminar":
            r = terminar(datos, args.vigilancia, args.motivo)
        else:
            r = agregar(datos, args.vigilancia, args.que, args.buscar, args.hasta, not args.sin_recordatorio,
                        dt.date.today().isoformat())
        guardar(datos, archivo)
        print(r)
        return 0
    except ErrorVigia as e:
        print("ERROR %s" % e, file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
