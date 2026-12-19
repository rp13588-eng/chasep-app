"""Servidor HTTP de mentira para las pruebas del envío: 127.0.0.1, puerto efímero, un hilo.

Guarda cada petición y responde según el guion de la prueba. Sin guion se porta como el Worker: HEAD y PUT de
archivos con su SHA verificado, y POST /ingest que contesta 201. Cada prueba lo apaga al terminar.
"""
import hashlib
import json
import struct
import subprocess
import sys
import threading
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Dict, List, NamedTuple, Optional, Tuple

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from cliente import ClienteAPI  # noqa: E402
from util import PruebaWatcher  # noqa: E402

TOKEN_DE_PRUEBA = "token-de-prueba-no-es-real"


def png_de(ancho: int, alto: int, relleno: bytes = b"\x80\x80\xff") -> bytes:
    """Un PNG RGB liso, hecho a mano: sirve de imagen de prueba y, con sips, de origen de un PDF."""
    def trozo(tipo: bytes, datos: bytes) -> bytes:
        return struct.pack(">I", len(datos)) + tipo + datos + struct.pack(">I", zlib.crc32(tipo + datos) & 0xFFFFFFFF)
    filas = b"".join(b"\x00" + relleno * ancho for _ in range(alto))
    return (b"\x89PNG\r\n\x1a\n" + trozo(b"IHDR", struct.pack(">IIBBBBB", ancho, alto, 8, 2, 0, 0, 0))
            + trozo(b"IDAT", zlib.compress(filas)) + trozo(b"IEND", b""))


def medidas_png(datos: bytes):
    return struct.unpack(">II", datos[16:24])


class Peticion(NamedTuple):
    metodo: str
    ruta: str
    headers: Dict[str, str]
    cuerpo: bytes

    def json(self):
        return json.loads(self.cuerpo.decode("utf-8"))


class ServidorFalso:
    def __init__(self):
        self.peticiones: List[Peticion] = []
        self.archivos: Dict[str, bytes] = {}                  # lo que el "Worker" ya tiene, por SHA
        self.guion_ingest: List[Tuple[int, dict]] = []        # respuestas de POST /ingest, en orden; luego 201
        self.guion_put: List[Tuple[int, dict]] = []           # ídem para PUT /ingest/archivos/:sha
        self.guion_head: List[int] = []                       # ídem para HEAD
        self.orden_portal: Optional[dict] = {"pedido": None, "hace_s": None}   # GET /ingest/portal; None = 404
        self.guion_resultado: list = []   # respuestas (estado, cuerpo) a POST /ingest/portal/resultado, en orden
        servidor = self
        self.recibidas_en = threading.Lock()

        class Manejador(BaseHTTPRequestHandler):
            def log_message(self, *args):  # silencio: nada de ruido en la salida de las pruebas
                pass

            def _leer(self) -> bytes:
                largo = int(self.headers.get("Content-Length") or 0)
                return self.rfile.read(largo) if largo else b""

            def _responder(self, estado: int, cuerpo: Optional[dict] = None):
                crudo = json.dumps(cuerpo).encode("utf-8") if cuerpo is not None else b""
                self.send_response(estado)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(crudo)))
                self.end_headers()
                if self.command != "HEAD":
                    self.wfile.write(crudo)

            def _registrar(self) -> bytes:
                cuerpo = self._leer()
                with servidor.recibidas_en:
                    servidor.peticiones.append(Peticion(self.command, self.path, dict(self.headers), cuerpo))
                return cuerpo

            def do_HEAD(self):
                self._registrar()
                if servidor.guion_head:
                    return self._responder(servidor.guion_head.pop(0))
                self._responder(200 if self.path.rsplit("/", 1)[-1] in servidor.archivos else 404)

            def do_GET(self):
                self._registrar()
                if self.path == "/ingest/portal" and servidor.orden_portal is not None:
                    return self._responder(200, servidor.orden_portal)
                self._responder(404, {"error": "no existe"})

            def do_PUT(self):
                cuerpo = self._registrar()
                if servidor.guion_put:
                    estado, resp = servidor.guion_put.pop(0)
                    return self._responder(estado, resp)
                sha = self.path.rsplit("/", 1)[-1]
                if sha in servidor.archivos:
                    return self._responder(200, {"existe": True})
                if hashlib.sha256(cuerpo).hexdigest() != sha:
                    return self._responder(422, {"error": "el sha256 no coincide con el contenido"})
                servidor.archivos[sha] = cuerpo
                self._responder(201, {"existe": False})

            def do_POST(self):
                cuerpo = self._registrar()
                if self.path == "/ingest/portal/resultado":
                    if servidor.guion_resultado:
                        estado, resp = servidor.guion_resultado.pop(0)
                        return self._responder(estado, resp)
                    return self._responder(200, {"ok": True, "guardado": True})
                if servidor.guion_ingest:
                    estado, resp = servidor.guion_ingest.pop(0)
                    return self._responder(estado, resp)
                self._responder(201, {"id": json.loads(cuerpo)["id"], "creada": True})

        self.http = ThreadingHTTPServer(("127.0.0.1", 0), Manejador)
        self.http.daemon_threads = True
        self.hilo = threading.Thread(target=self.http.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True)

    @property
    def url(self) -> str:
        return "http://127.0.0.1:%d" % self.http.server_address[1]

    def iniciar(self) -> "ServidorFalso":
        self.hilo.start()
        return self

    def detener(self) -> None:
        self.http.shutdown()
        self.http.server_close()
        self.hilo.join(5)

    def de(self, metodo: str) -> List[Peticion]:
        return [p for p in self.peticiones if p.metodo == metodo]

    def puerto_cerrado(self) -> str:
        """Una URL en la que nadie escucha: el puerto de este servidor ya apagado."""
        self.detener()
        return self.url


class PruebaEnvio(PruebaWatcher):
    """PruebaWatcher más un servidor falso y un cliente que le habla. Todo se apaga al terminar."""

    def setUp(self):
        super().setUp()
        self.srv = ServidorFalso().iniciar()
        self.addCleanup(self.srv.detener)
        self.cliente = ClienteAPI(self.srv.url, TOKEN_DE_PRUEBA, timeout=5)

    def pdf_de(self, ruta: Path, ancho: int = 600, alto: int = 800) -> Path:
        """Un PDF de una página, hecho con sips a partir de un PNG liso."""
        ruta.parent.mkdir(parents=True, exist_ok=True)
        origen = self.tmp / "origen-del-pdf.png"
        origen.write_bytes(png_de(ancho, alto))
        subprocess.run(["/usr/bin/sips", "-s", "format", "pdf", str(origen), "--out", str(ruta)],
                       check=True, capture_output=True)
        return ruta
