"""Miniaturas de las tarjetas con `sips` (viene con macOS): un PNG de 480 px del primer archivo gráfico."""
from __future__ import annotations

import logging
import subprocess
import tempfile
from pathlib import Path
from typing import Optional

from escaneo import error_una_vez, ya_no_falla

log = logging.getLogger("chasep")

LADO = 480
_EXTENSIONES = {"png", "jpg", "jpeg", "pdf"}  # HTML y texto no llevan miniatura


def miniatura(ruta: Path) -> Optional[bytes]:
    """El PNG (lado mayor de 480 px) de una imagen o de la primera página de un PDF; None si no lleva
    miniatura o si `sips` falla. Una falla se registra una sola vez por archivo y nunca detiene el envío."""
    ruta = Path(ruta)
    if ruta.suffix.lower().lstrip(".") not in _EXTENSIONES:
        return None
    try:
        with tempfile.TemporaryDirectory(prefix="chasep-mini-") as tmp:  # siempre se borra, aunque falle
            salida = Path(tmp) / "miniatura.png"
            r = subprocess.run(["/usr/bin/sips", "-s", "format", "png", "-Z", str(LADO), str(ruta), "--out", str(salida)],
                               capture_output=True, text=True, timeout=60)
            if r.returncode != 0 or not salida.is_file():
                detalle = (r.stderr or r.stdout or "").strip().splitlines()
                raise RuntimeError(detalle[0][:200] if detalle else "sips terminó con error %d" % r.returncode)
            datos = salida.read_bytes()
    except (OSError, RuntimeError, subprocess.SubprocessError) as error:
        error_una_vez("miniatura", ruta, "ERROR %s: sin miniatura (%s)", ruta.name, error)
        return None
    ya_no_falla("miniatura", ruta)
    return datos
