"""Histórico para los comparativos de Pregúntale a Claude (13-dic-2026).

Lee, sin tocarlos, los datos que ya guardan las tareas programadas y los sube al Worker (`PUT /ingest/historico`):
- Hycite: compras y ventas por distribuidor y mes, con su estructura (`hycite-reportes/data/latest.json`).
- Budget: la carga inicial (`estado/historico-budget.json`, sacada del Sheet del corte) y cada corte nuevo que una
  tarea deje como `~/Claude/Reportes/historico/budget/<corte>.json` (las 15 filas de `historico_filas.json`).
- Icebreakers, Radiografía y Crecimiento Hycite, tal cual.
Solo sube lo que cambió desde la última vez (SHA-256 en `estado/historico.json`). Nada de esto va al repo.

Uso: python3 watcher/historico.py [--seco] [--todo]
"""
import argparse
import calendar
import hashlib
import json
import logging
import os
import sys
from pathlib import Path
from typing import Callable, Dict, List, Optional, Tuple

sys.path.insert(0, str(Path(__file__).resolve().parent))
from constantes import RAIZ  # noqa: E402

log = logging.getLogger("chasep.historico")

CLAUDE = Path(os.environ.get("CHASEP_CLAUDE") or (Path.home() / "Claude")).expanduser()
ESTADO = RAIZ / "estado/historico.json"
BUDGET_INICIAL = RAIZ / "estado/historico-budget.json"
CADA_S = 3600  # el watcher revisa una vez por hora


def rutas() -> Dict[str, Path]:
    return {
        "hycite": CLAUDE / "HycitePortal/hycite-reportes/data/latest.json",
        "icebreakers": CLAUDE / "Icebreakers/reportes-chasep/tools/icebreakers/state.json",
        "radiografia": CLAUDE / "Compras/reportes-chasep/tools/radiografia/out/resumen.json",
        "crecimiento": CLAUDE / "Compras/reportes-chasep/tools/hycite/data.json",
    }


def carpeta_budget() -> Path:
    return CLAUDE / "Reportes/historico/budget"


def _sha(datos: bytes) -> str:
    return hashlib.sha256(datos).hexdigest()


def _fin_de_mes(mes: str) -> str:
    a, m = int(mes[:4]), int(mes[4:])
    return "%04d-%02d-%02d" % (a, m, calendar.monthrange(a, m)[1])


def cuerpo_hycite(d: dict) -> dict:
    """De `latest.json` al cuerpo de `PUT /ingest/historico` (fuente hycite)."""
    subs = [{"sub": k, "red": v.get("premier") or "CHASEP", "lider": v.get("lider_nombre") or None}
            for k, v in (d.get("subterritorios") or {}).items()]
    comps = [{"id": k, "nombre": v.get("nombre") or k, "sub": v.get("s"), "lider": v.get("lider") or None}
             for k, v in (d.get("companias") or {}).items()]
    dists = [{"dist": k, "nombre": v.get("n") or v.get("pn") or None, "sub": v.get("s"), "compania": v.get("c")}
             for k, v in (d.get("distribuidores") or {}).items()]
    compras, ventas = d.get("compras") or {}, d.get("ventas") or {}
    meses: List[dict] = []
    for mes in sorted(compras.get("meses") or {}):
        meses.append({"mes": mes, "al": _fin_de_mes(mes), "parcial": False,
                      "compras": compras["meses"][mes], "ventas": (ventas.get("meses") or {}).get(mes, [])})
    # El MTD es el mes en curso ("CURRENT", parcial al día del corte) o, en un cierre, el mes que cerró.
    corte = d.get("fecha_corte") or ""
    mtd_c, mtd_v = compras.get("MTD") or {}, ventas.get("MTD") or {}
    periodo = mtd_c.get("periodo") or ""
    mes_mtd = corte[:4] + corte[5:7] if periodo == "CURRENT" else periodo
    if len(mes_mtd) == 6 and mes_mtd.isdigit() and mes_mtd not in {m["mes"] for m in meses}:
        parcial = periodo == "CURRENT"
        meses.append({"mes": mes_mtd, "al": corte if parcial else _fin_de_mes(mes_mtd), "parcial": parcial,
                      "compras": mtd_c.get("filas") or [], "ventas": mtd_v.get("filas") or []})
    return {"fuente": "hycite", "fecha_corte": corte, "subs": subs, "companias": comps, "dists": dists, "meses": meses}


def pendientes(estado: Dict[str, str], todo: bool = False) -> List[Tuple[str, str, Callable[[], dict]]]:
    """(clave del estado, sha, cuerpo) de lo que cambió. El cuerpo se arma al subir."""
    salida: List[Tuple[str, str, Callable[[], dict]]] = []
    for fuente, ruta in rutas().items():
        if not ruta.is_file():
            continue
        datos = ruta.read_bytes()
        sha = _sha(datos)
        if todo or estado.get(fuente) != sha:
            if fuente == "hycite":
                salida.append((fuente, sha, lambda datos=datos: cuerpo_hycite(json.loads(datos))))
            else:
                salida.append((fuente, sha, lambda datos=datos, fuente=fuente: {"fuente": fuente, "datos": json.loads(datos)}))
    if BUDGET_INICIAL.is_file():
        datos = BUDGET_INICIAL.read_bytes()
        sha = _sha(datos)
        if todo or estado.get("budget:inicial") != sha:
            salida.append(("budget:inicial", sha, lambda datos=datos: {"fuente": "budget", "reemplazar": True, "filas": json.loads(datos)}))
    carpeta = carpeta_budget()
    if carpeta.is_dir():
        for ruta in sorted(carpeta.glob("*.json")):
            datos = ruta.read_bytes()
            sha = _sha(datos)
            clave = "budget:" + ruta.name
            if todo or estado.get(clave) != sha:
                salida.append((clave, sha, lambda datos=datos: {"fuente": "budget", "reemplazar": False, "filas": json.loads(datos)}))
    return salida


def leer_estado() -> Dict[str, str]:
    try:
        return json.loads(ESTADO.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def guardar_estado(estado: Dict[str, str]) -> None:
    ESTADO.parent.mkdir(parents=True, exist_ok=True)
    tmp = ESTADO.with_suffix(".tmp")
    tmp.write_text(json.dumps(estado, indent=1, sort_keys=True), encoding="utf-8")
    os.replace(tmp, ESTADO)


def revisar(cliente, seco: bool = False, todo: bool = False) -> List[str]:
    """Sube lo que cambió. Devuelve una línea por fuente. Un error en una fuente no detiene las demás."""
    estado = leer_estado()
    lineas = []
    for clave, sha, cuerpo in pendientes(estado, todo):
        try:
            c = cuerpo()
            if seco:
                lineas.append("HISTORICO %s: subiría (%d KB)" % (clave, len(json.dumps(c)) // 1024))
                continue
            r = cliente.historico(c)
            estado[clave] = sha
            guardar_estado(estado)
            lineas.append("HISTORICO %s: %s" % (clave, r.get("resumen", "ok")))
        except Exception as error:  # se reintenta en la próxima revisión
            lineas.append("HISTORICO %s: ERROR %s" % (clave, error))
    for l in lineas:
        (log.error if "ERROR" in l else log.info)(l)
    return lineas


def main(argv: Optional[List[str]] = None) -> int:
    from cliente import ClienteAPI, leer_token
    from constantes import API_BASE
    a = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    a.add_argument("--seco", action="store_true", help="dice qué subiría, sin subir nada")
    a.add_argument("--todo", action="store_true", help="sube todo aunque no haya cambiado")
    args = a.parse_args(argv)
    cliente = None if args.seco else ClienteAPI(API_BASE, leer_token())
    lineas = revisar(cliente, seco=args.seco, todo=args.todo)
    print("\n".join(lineas) or "HISTORICO: nada nuevo")
    return 1 if any("ERROR" in l for l in lineas) else 0


if __name__ == "__main__":
    sys.exit(main())
