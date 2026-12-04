"""Pruebas del cliente HTTP: cabeceras, errores según el código y que el token nunca salga."""
import hashlib
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from cliente import ClienteAPI, ErrorFaltan, ErrorPermanente, ErrorRed, leer_token  # noqa: E402
from servidor_falso import TOKEN_DE_PRUEBA, PruebaEnvio  # noqa: E402

SHA = hashlib.sha256(b"contenido").hexdigest()


class TestCliente(PruebaEnvio):
    def test_cliente_manda_user_agent_y_bearer(self):
        self.cliente.existe(SHA)
        self.cliente.subir(SHA, b"contenido", "application/pdf")
        self.cliente.ingest({"id": "x"})
        self.assertEqual([p.metodo for p in self.srv.peticiones], ["HEAD", "PUT", "POST"])
        for p in self.srv.peticiones:
            self.assertEqual(p.headers["User-Agent"], "chasep-watcher/1.0")
            self.assertEqual(p.headers["Authorization"], "Bearer " + TOKEN_DE_PRUEBA)
        put = self.srv.de("PUT")[0]
        self.assertEqual((put.ruta, put.headers["Content-Type"], put.cuerpo),
                         ("/ingest/archivos/" + SHA, "application/pdf", b"contenido"))
        self.assertEqual(self.srv.de("POST")[0].ruta, "/ingest")
        self.assertEqual(self.srv.de("POST")[0].headers["Content-Type"], "application/json")

    def test_existe_segun_head(self):
        self.assertFalse(self.cliente.existe(SHA))
        self.cliente.subir(SHA, b"contenido", "application/pdf")
        self.assertTrue(self.cliente.existe(SHA))

    def test_ingest_devuelve_la_respuesta(self):
        self.assertEqual(self.cliente.ingest({"id": "a-1"}), {"id": "a-1", "creada": True})
        self.srv.guion_ingest.append((200, {"id": "a-1", "creada": False}))
        self.assertEqual(self.cliente.ingest({"id": "a-1"}), {"id": "a-1", "creada": False})

    def test_cliente_409_lanza_error_faltan(self):
        otro = hashlib.sha256(b"otro").hexdigest()
        self.srv.guion_ingest.append((409, {"error": "faltan archivos", "faltan": [SHA, otro]}))
        with self.assertRaises(ErrorFaltan) as cm:
            self.cliente.ingest({"id": "x"})
        self.assertEqual(cm.exception.shas, [SHA, otro])

    def test_cliente_sin_servidor_lanza_error_red(self):
        cliente = ClienteAPI(self.srv.puerto_cerrado(), TOKEN_DE_PRUEBA, timeout=2)
        for llamada in (lambda: cliente.existe(SHA), lambda: cliente.subir(SHA, b"x", "text/plain"),
                        lambda: cliente.ingest({"id": "x"})):
            with self.assertRaises(ErrorRed):
                llamada()

    def test_5xx_y_limites_de_velocidad_son_error_red(self):
        for estado in (500, 502, 503, 429, 408):
            with self.subTest(estado):
                self.srv.guion_ingest.append((estado, {"error": "x"}))
                with self.assertRaises(ErrorRed):
                    self.cliente.ingest({"id": "x"})

    def test_400_401_413_422_son_error_permanente(self):
        for estado in (400, 401, 413, 422, 404):
            with self.subTest(estado):
                self.srv.guion_put.append((estado, {"error": "no"}))
                with self.assertRaises(ErrorPermanente):
                    self.cliente.subir(SHA, b"contenido", "application/pdf")
        self.srv.guion_ingest.append((400, {"error": "titulo inválido", "campo": "titulo"}))
        with self.assertRaises(ErrorPermanente) as cm:
            self.cliente.ingest({"id": "x"})
        self.assertIn("titulo", str(cm.exception))

    def test_respuesta_que_no_es_json_es_error_red(self):
        self.srv.guion_ingest.append((200, None))  # cuerpo vacío en un 200
        with self.assertRaises(ErrorRed):
            self.cliente.ingest({"id": "x"})

    def test_el_token_no_sale_en_los_errores(self):
        for estado, clase in ((401, ErrorPermanente), (503, ErrorRed)):
            self.srv.guion_ingest.append((estado, {"error": "no"}))
            with self.assertRaises(clase) as cm:
                self.cliente.ingest({"id": "x"})
            self.assertNotIn(TOKEN_DE_PRUEBA, str(cm.exception))
            self.assertNotIn(TOKEN_DE_PRUEBA, repr(cm.exception))
        sin_servidor = ClienteAPI(self.srv.puerto_cerrado(), TOKEN_DE_PRUEBA, timeout=2)
        with self.assertRaises(ErrorRed) as cm:
            sin_servidor.existe(SHA)
        self.assertNotIn(TOKEN_DE_PRUEBA, str(cm.exception))
        self.assertNotIn(TOKEN_DE_PRUEBA, repr(self.cliente))


class TestToken(unittest.TestCase):
    def test_token_de_entorno_manda_sobre_el_llavero(self):
        def no_debe_correr(*a, **k):
            raise AssertionError("no debe llamar al Llavero")
        self.assertEqual(leer_token(entorno={"CHASEP_TOKEN": "  de-entorno\n"}, ejecutar=no_debe_correr), "de-entorno")

    def test_token_del_llavero_quita_el_salto_de_linea(self):
        llamadas = []

        class Resultado:
            returncode, stdout, stderr = 0, "del-llavero\n", ""

        def falso(comando, **k):
            llamadas.append(comando)
            return Resultado()
        self.assertEqual(leer_token(entorno={}, ejecutar=falso), "del-llavero")
        self.assertEqual(llamadas, [["/usr/bin/security", "find-generic-password", "-s", "chasep-reportes",
                                     "-a", "ingest", "-w"]])

    def test_sin_token_en_el_llavero_falla_sin_filtrar_nada(self):
        class Resultado:
            returncode, stdout, stderr = 44, "", "The specified item could not be found"

        with self.assertRaises(RuntimeError) as cm:
            leer_token(entorno={}, ejecutar=lambda *a, **k: Resultado())
        self.assertIn("Llavero", str(cm.exception))


if __name__ == "__main__":
    unittest.main()
