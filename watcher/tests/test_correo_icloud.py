"""Correo de iCloud desde Mail: leer con osascript, armar la subida y subirla sin detener el watcher.

Ninguna prueba abre Mail: osascript se reemplaza con un `correr` falso y el Worker con un cliente doble."""
import json
import subprocess
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import correo_icloud as ci  # noqa: E402
from cliente import ErrorRed  # noqa: E402

MAIL = {
    "correo": "persona@icloud.ejemplo",
    "faltan": 0,
    "correos": [
        {"id": "ic-0-11", "buzon": "INBOX", "fecha": "2026-12-26T12:00:00.000Z", "asunto": "Tu pedido", "de": "Tienda Ejemplo <Ventas@Tienda.Ejemplo>",
         "leido": False, "respondido": False, "message_id": "<abc@ejemplo>", "texto": "Hola", "para": "persona@icloud.ejemplo", "cc": "",
         "adjuntos": [{"nombre": "guia.pdf", "tamano": 10}]},
        {"id": "ic-0-12", "buzon": "Facturas", "fecha": "2026-12-25T12:00:00.000Z", "asunto": "Estado", "de": "avisos@banco.ejemplo",
         "leido": True, "respondido": False, "message_id": ""},
        {"id": "ic-0-13", "fecha": ""},  # sin fecha: no sube
    ],
}


class Corredor:
    def __init__(self, datos=None, codigo=0, stderr="", falla=None):
        self.datos, self.codigo, self.stderr, self.falla = datos if datos is not None else MAIL, codigo, stderr, falla
        self.llamadas = []

    def __call__(self, args, **kw):
        self.llamadas.append(list(args))
        if self.falla is not None:
            raise self.falla
        if self.codigo:
            return SimpleNamespace(returncode=self.codigo, stdout="", stderr=self.stderr)
        return SimpleNamespace(returncode=0, stdout=json.dumps(self.datos), stderr="")


class ClienteFalso:
    def __init__(self, con_texto=None, falla=None):
        self.subidas, self.con_texto, self.falla = [], con_texto, falla

    def icloud_correos(self, subida):
        if self.falla:
            raise self.falla
        self.subidas.append(subida)
        return {"ok": True, "con_texto": self.con_texto if self.con_texto is not None else [c["id"] for c in subida["correos"]]}


def reiniciar():
    ci._ultima, ci._pronto, ci._con_texto, ci._fallas, ci._pausa_hasta, ci._ultimo_error, ci._trabajo = None, False, set(), 0, None, None, None


class Pruebas(unittest.TestCase):
    def setUp(self):
        reiniciar()
        self.reloj = [1000.0]

    def revisar(self, cliente, correr):
        return ci.revisar(cliente, ahora=lambda: self.reloj[0], correr=correr, lanzar=lambda fn: fn())

    def test_remitente(self):
        self.assertEqual(ci.remitente('"Tienda" <V@T.Ejemplo>'), ("Tienda", "v@t.ejemplo"))
        self.assertEqual(ci.remitente("a@b.ejemplo"), ("", "a@b.ejemplo"))
        self.assertEqual(ci.remitente("Solo nombre"), ("Solo nombre", ""))

    def test_subida(self):
        s = ci.a_subida(MAIL)
        self.assertEqual(s["correo"], "persona@icloud.ejemplo")
        self.assertEqual(s["ids"], ["ic-0-11", "ic-0-12"])
        uno, dos = s["correos"]
        self.assertEqual((uno["de_nombre"], uno["de_correo"], uno["message_id"], uno["texto"]), ("Tienda Ejemplo", "ventas@tienda.ejemplo", "abc@ejemplo", "Hola"))
        self.assertNotIn("texto", dos)  # sin texto: el Worker conserva el que ya tiene
        self.assertIsNone(dos["message_id"])

    def test_lee_sube_y_espera_diez_minutos(self):
        cliente, correr = ClienteFalso(), Corredor()
        self.assertEqual(self.revisar(cliente, correr), 2)
        args = correr.llamadas[0]
        self.assertEqual(args[:5], ["/usr/bin/osascript", "-l", "JavaScript", "-e", ci.LEER])
        self.assertEqual(json.loads(args[8]), [])  # la primera vez no conoce ningún texto
        self.reloj[0] += 60
        self.assertIsNone(self.revisar(cliente, correr))
        self.reloj[0] += ci.LEER_CADA_S
        self.revisar(cliente, correr)
        self.assertEqual(json.loads(correr.llamadas[1][8]), ["ic-0-11", "ic-0-12"])  # ya no pide esos textos

    def test_si_faltan_textos_vuelve_al_minuto(self):
        datos = dict(MAIL, faltan=5)
        cliente, correr = ClienteFalso(), Corredor(datos)
        self.revisar(cliente, correr)
        self.reloj[0] += ci.PRONTO_S
        self.revisar(cliente, correr)
        self.assertEqual(len(correr.llamadas), 2)

    def test_sin_cuenta_no_sube(self):
        cliente = ClienteFalso()
        with self.assertLogs("chasep", "ERROR") as log:
            self.assertIsNone(self.revisar(cliente, Corredor({"error": "sin_cuenta"})))
        self.assertIn("iCloud", log.output[0])
        self.assertEqual(cliente.subidas, [])

    def test_mail_no_contesta_pausa(self):
        cliente = ClienteFalso()
        with self.assertLogs("chasep", "ERROR"):
            self.revisar(cliente, Corredor(falla=subprocess.TimeoutExpired("osascript", ci.TIEMPO_GUION_S)))
        self.assertTrue(ci.en_pausa(self.reloj[0] + ci.PAUSAS_S[0] - 1))
        self.assertFalse(ci.en_pausa(self.reloj[0] + ci.PAUSAS_S[0]))

    def test_error_de_osascript(self):
        with self.assertLogs("chasep", "ERROR") as log:
            self.assertIsNone(self.revisar(ClienteFalso(), Corredor(codigo=1, stderr="execution error: -1743")))
        self.assertIn("-1743", log.output[0])

    def test_sin_red_no_se_cae(self):
        with self.assertLogs("chasep", "ERROR"):
            self.assertIsNone(self.revisar(ClienteFalso(falla=ErrorRed("sin conexión")), Corredor()))

    def test_no_detiene_el_bucle(self):
        guardado = []
        cliente, correr = ClienteFalso(), Corredor()
        self.assertIsNone(ci.revisar(cliente, ahora=lambda: self.reloj[0], correr=correr, lanzar=guardado.append))
        self.assertIsNone(ci.revisar(cliente, ahora=lambda: self.reloj[0], correr=correr, lanzar=guardado.append))  # aún corre
        guardado[0]()
        self.assertEqual(ci.revisar(cliente, ahora=lambda: self.reloj[0], correr=correr, lanzar=guardado.append), 2)


if __name__ == "__main__":
    unittest.main()
