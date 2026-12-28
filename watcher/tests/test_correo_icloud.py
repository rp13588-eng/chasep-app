"""Correo de iCloud desde los archivos de Mail: leer `lectura.json` del lector, sacar el texto y subirlo.

Ninguna prueba toca Mail ni launchd: la lectura se escribe en una carpeta temporal y el Worker es un cliente doble."""
import base64
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import correo_icloud as ci  # noqa: E402
from cliente import ErrorPermanente, ErrorRed  # noqa: E402

TEXTO_PLANO = (
    b"From: Tienda <ventas@tienda.ejemplo>\r\nSubject: Pedido\r\nMIME-Version: 1.0\r\n"
    b'Content-Type: multipart/mixed; boundary="X"\r\n\r\n'
    b"--X\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n"
    b"Hola, tu pedido sali=C3=B3 hoy.\r\n"
    b'--X\r\nContent-Type: application/pdf; name="guia.pdf"\r\nContent-Disposition: attachment; filename="guia.pdf"\r\n'
    b"Content-Transfer-Encoding: base64\r\n\r\nSG9sYQ==\r\n--X--\r\n"
)
SOLO_HTML = (
    b"From: avisos@banco.ejemplo\r\nSubject: Estado\r\nMIME-Version: 1.0\r\nContent-Type: text/html; charset=utf-8\r\n\r\n"
    b"<html><head><style>p{color:red}</style></head><body><p>Tu estado</p><p>est&aacute; listo</p>"
    b"<script>x()</script></body></html>"
)


def b64(x):
    return base64.b64encode(x).decode()


LECTURA = {
    "version": 1, "correo": "persona@icloud.ejemplo", "faltan": 0, "sin_archivo": 0,
    "correos": [
        {"id": "ic-0-11", "buzon": "INBOX", "fecha": "2026-12-26T12:00:00.000Z", "asunto": "Pedido", "de": "Tienda <Ventas@Tienda.Ejemplo>",
         "leido": False, "respondido": False, "message_id": "<abc@ejemplo>", "para": "persona@icloud.ejemplo", "cc": "",
         "adjuntos": ["guia.pdf"], "crudo": b64(TEXTO_PLANO)},
        {"id": "ic-0-12", "buzon": "Archive", "fecha": "2026-12-25T12:00:00.000Z", "asunto": "Estado", "de": "avisos@banco.ejemplo",
         "leido": True, "respondido": True, "message_id": "", "para": "", "cc": "", "adjuntos": []},
        {"id": "ic-0-13", "fecha": ""},  # sin fecha: no sube
    ],
}


class ClienteFalso:
    def __init__(self, con_texto=None, falla=None):
        self.subidas, self.con_texto, self.falla = [], con_texto, falla

    def icloud_correos(self, subida):
        if self.falla:
            raise self.falla
        self.subidas.append(subida)
        return {"ok": True, "con_texto": self.con_texto if self.con_texto is not None else [c["id"] for c in subida["correos"] if "texto" in c]}


def reiniciar():
    ci._mirado, ci._mtime, ci._pedido, ci._ultimo_error = None, None, None, None
    ci._huella, ci._reintento = None, None


class Pruebas(unittest.TestCase):
    def setUp(self):
        reiniciar()
        self.tmp = tempfile.TemporaryDirectory()
        self.carpeta = Path(self.tmp.name)
        self.reloj = [1000.0]
        self.pared = [2_000_000.0]
        self.pedidos = []

    def tearDown(self):
        self.tmp.cleanup()

    def escribir(self, datos, edad_s=0):
        archivo = self.carpeta / "lectura.json"
        archivo.write_text(json.dumps(datos), encoding="utf-8")
        os.utime(archivo, (self.pared[0] - edad_s, self.pared[0] - edad_s))

    def revisar(self, cliente):
        return ci.revisar(cliente, ahora=lambda: self.reloj[0], pared=lambda: self.pared[0], carpeta=self.carpeta,
                          pedir=lambda: self.pedidos.append(self.reloj[0]))

    def test_remitente(self):
        self.assertEqual(ci.remitente('"Tienda" <V@T.Ejemplo>'), ("Tienda", "v@t.ejemplo"))
        self.assertEqual(ci.remitente("a@b.ejemplo"), ("", "a@b.ejemplo"))
        self.assertEqual(ci.remitente("Solo nombre"), ("Solo nombre", ""))

    def test_texto_plano_y_adjuntos(self):
        texto, tamanos = ci.texto_y_adjuntos(TEXTO_PLANO)
        self.assertEqual(texto, "Hola, tu pedido salió hoy.")
        self.assertEqual(tamanos, {"guia.pdf": 4})

    def test_solo_html_sin_etiquetas(self):
        texto, _ = ci.texto_y_adjuntos(SOLO_HTML)
        self.assertEqual(texto, "Tu estado\nestá listo")

    def test_html_para_verlo_con_su_diseno(self):
        texto, html, _ = ci.texto_html_y_adjuntos(SOLO_HTML)
        self.assertEqual(texto, "Tu estado\nestá listo")
        self.assertIn("<p>Tu estado</p>", html)
        self.assertIsNone(ci.texto_html_y_adjuntos(TEXTO_PLANO)[1])  # solo texto: sin HTML

    def test_text_plain_que_es_html(self):
        # Santander (28-dic-2026): el correo diseñado viene marcado como text/plain.
        crudo = (b"From: avisos@banco.ejemplo\r\nSubject: Deposito\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n"
                 b'<meta content="text/html; charset=utf-8" http-equiv="Content-Type">\r\n<head><title>Dep</title></head>'
                 b"<body><table><tr><td>Recibiste $1,000.00</td></tr></table></body>")
        texto, html, _ = ci.texto_html_y_adjuntos(crudo)
        self.assertNotIn("<", texto)
        self.assertIn("Recibiste $1,000.00", texto)
        self.assertIn("<table>", html)
        self.assertFalse(ci.parece_html("Hola, <b> no es html"))

    def test_html_muy_grande_se_queda_con_el_texto(self):
        grande = SOLO_HTML.replace(b"<p>Tu estado</p>", b"<p>" + b"x" * (ci.MAX_HTML + 10) + b"</p>")
        self.assertIsNone(ci.texto_html_y_adjuntos(grande)[1])

    def test_subida_siempre_manda_el_campo_html(self):
        datos = dict(LECTURA, correos=[LECTURA["correos"][0], dict(LECTURA["correos"][1], crudo=b64(SOLO_HTML))])
        s, _ = ci.a_subida(datos)
        uno, dos = s["correos"]
        self.assertIn("html", uno)
        self.assertIsNone(uno["html"])
        self.assertIn("<p>Tu estado</p>", dos["html"])

    def test_correo_roto_no_truena(self):
        self.assertEqual(ci.texto_y_adjuntos(b"\xff\xfe basura sin encabezados")[1], {})

    def test_subida(self):
        s, recortados = ci.a_subida(LECTURA)
        self.assertEqual(recortados, 0)
        self.assertEqual(s["correo"], "persona@icloud.ejemplo")
        self.assertEqual(s["ids"], ["ic-0-11", "ic-0-12"])
        uno, dos = s["correos"]
        self.assertEqual((uno["de_nombre"], uno["de_correo"], uno["message_id"]), ("Tienda", "ventas@tienda.ejemplo", "abc@ejemplo"))
        self.assertEqual(uno["texto"], "Hola, tu pedido salió hoy.")
        self.assertEqual(uno["adjuntos"], [{"nombre": "guia.pdf", "tamano": 4}])
        self.assertNotIn("crudo", uno)
        self.assertNotIn("texto", dos)  # sin crudo: el Worker conserva el texto que ya tiene
        self.assertIsNone(dos["message_id"])
        self.assertTrue(dos["respondido"])

    def test_textos_que_no_caben_se_van_sin_texto(self):
        s, recortados = ci.a_subida(LECTURA, presupuesto=5)
        self.assertEqual(recortados, 1)
        self.assertNotIn("texto", s["correos"][0])
        self.assertEqual(s["ids"], ["ic-0-11", "ic-0-12"])

    def test_crudo_que_no_es_base64(self):
        datos = dict(LECTURA, correos=[dict(LECTURA["correos"][0], crudo="%%%")])
        s, _ = ci.a_subida(datos)
        self.assertNotIn("texto", s["correos"][0])

    def test_sube_una_vez_por_lectura_y_guarda_conocidos(self):
        self.escribir(LECTURA)
        cliente = ClienteFalso()
        self.assertEqual(self.revisar(cliente), 2)
        conocidos = json.loads((self.carpeta / "conocidos.json").read_text(encoding="utf-8"))
        self.assertEqual(conocidos, {"con_texto": ["ic-0-11"]})
        self.reloj[0] += ci.MIRAR_CADA_S
        self.assertIsNone(self.revisar(cliente))  # misma lectura: no sube otra vez
        self.assertEqual(len(cliente.subidas), 1)
        self.assertEqual(self.pedidos, [])

    def test_mira_cada_tanto(self):
        self.escribir(LECTURA)
        cliente = ClienteFalso()
        self.revisar(cliente)
        self.escribir(dict(LECTURA, correo="otra@icloud.ejemplo"))
        os.utime(self.carpeta / "lectura.json", (self.pared[0] + 5, self.pared[0] + 5))
        self.reloj[0] += ci.MIRAR_CADA_S - 1
        self.assertIsNone(self.revisar(cliente))
        self.reloj[0] += 1
        self.assertEqual(self.revisar(cliente), 2)
        self.assertEqual(cliente.subidas[1]["correo"], "otra@icloud.ejemplo")

    def test_si_faltan_pide_otra_vuelta_al_lector(self):
        self.escribir(dict(LECTURA, faltan=40))
        self.revisar(ClienteFalso())
        self.assertEqual(self.pedidos, [1000.0])

    def test_sin_permiso_avisa_en_el_log_y_no_sube(self):
        self.escribir({"error": "sin_permiso", "correos": [], "faltan": 0})
        cliente = ClienteFalso()
        with self.assertLogs("chasep", "ERROR") as log:
            self.assertIsNone(self.revisar(cliente))
        self.assertIn("carpeta Mail", log.output[0])
        self.assertEqual(cliente.subidas, [])

    def test_sin_lectura_un_error_por_hora(self):
        with self.assertLogs("chasep", "ERROR") as log:
            self.revisar(ClienteFalso())
            self.reloj[0] += ci.MIRAR_CADA_S
            self.revisar(ClienteFalso())
        self.assertEqual(len(log.output), 1)
        self.assertIn("chasep-lector-mail", log.output[0])

    def test_lectura_vieja_avisa(self):
        self.escribir(LECTURA, edad_s=ci.VIEJA_S + 60)
        with self.assertLogs("chasep", "ERROR") as log:
            self.assertEqual(self.revisar(ClienteFalso()), 2)
        self.assertIn("no está corriendo", log.output[0])

    def test_sin_red_reintenta_la_misma_lectura(self):
        self.escribir(LECTURA)
        with self.assertLogs("chasep", "ERROR"):
            self.assertIsNone(self.revisar(ClienteFalso(falla=ErrorRed("sin conexión"))))
        self.reloj[0] += ci.MIRAR_CADA_S
        self.assertIsNone(self.revisar(ClienteFalso()))  # no insiste cada 20 s
        self.reloj[0] += ci.REINTENTO_S
        self.assertEqual(self.revisar(ClienteFalso()), 2)

    def test_lectura_nueva_igual_a_la_anterior_no_se_sube(self):
        self.escribir(LECTURA)
        cliente = ClienteFalso()
        self.assertEqual(self.revisar(cliente), 2)
        self.pared[0] += 300  # el lector reescribió el archivo, con lo mismo
        self.escribir(LECTURA)
        self.reloj[0] += ci.MIRAR_CADA_S
        self.assertIsNone(self.revisar(cliente))
        self.assertEqual(len(cliente.subidas), 1)
        self.pared[0] += 300  # cambió algo (se leyó un correo): sí se sube
        otra = json.loads(json.dumps(LECTURA))
        otra["correos"][0]["leido"] = not otra["correos"][0].get("leido")
        self.escribir(otra)
        self.reloj[0] += ci.MIRAR_CADA_S
        self.assertEqual(self.revisar(cliente), 2)
        self.pared[0] += 300  # igual otra vez, pero pasaron 6 h: se sube por si acaso
        self.escribir(otra)
        self.reloj[0] += ci.REPETIR_S
        self.assertEqual(self.revisar(cliente), 2)
        self.assertEqual(len(cliente.subidas), 3)

    def test_worker_no_acepta_no_insiste(self):
        self.escribir(LECTURA)
        with self.assertLogs("chasep", "ERROR"):
            self.revisar(ClienteFalso(falla=ErrorPermanente("400")))
        self.reloj[0] += ci.MIRAR_CADA_S
        cliente = ClienteFalso()
        self.assertIsNone(self.revisar(cliente))
        self.assertEqual(cliente.subidas, [])

    def test_lectura_a_medio_escribir(self):
        (self.carpeta / "lectura.json").write_text("{\"correos\": [", encoding="utf-8")
        self.assertIsNone(self.revisar(ClienteFalso()))


if __name__ == "__main__":
    unittest.main()
