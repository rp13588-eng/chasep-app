"""Pruebas de la cola de envío: reintentos con espera creciente, archivos que cambian y que el token no salga."""
import sys
import unittest
from pathlib import Path
from typing import List, Optional

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import ciclo  # noqa: E402
from ciclo import enviar_pendientes  # noqa: E402
from unittest import mock  # noqa: E402
from cliente import ClienteAPI  # noqa: E402
from escaneo import sha256_de  # noqa: E402
from estado import Archivo  # noqa: E402
from servidor_falso import TOKEN_DE_PRUEBA, PruebaEnvio, png_de  # noqa: E402
from util import ts  # noqa: E402

AHORA = ts(2026, 12, 2, 13, 0)
ID = "bootcamp_corte-2026-12-02"
NOMBRE = "Bootcamp_corte_2026-12-02.png"


class PruebaCola(PruebaEnvio):
    def setUp(self):
        super().setUp()
        [self.salida] = self.carpetas("whatsapp_salida")

    def preparar(self, nombre=NOMBRE, contenido: Optional[bytes] = None, cuando=ts(2026, 12, 2, 12, 0)) -> Path:
        """Un archivo que el ciclo ya agrupó: su tarjeta queda en `pendientes`, sin tocar la red."""
        ruta = self.escribir(self.salida.ruta / nombre, png_de(40, 40) if contenido is None else contenido, cuando)
        self.ciclo([self.salida], AHORA)
        return ruta

    def fila(self, card_id=ID):
        return self.estado.con.execute("SELECT intentos, proximo, ultimo_error FROM pendientes WHERE card_id = ?",
                                       (card_id,)).fetchone()

    @staticmethod
    def lineas(registro) -> List[str]:
        return [l.split(":", 2)[2] for l in registro.output]


class TestCola(PruebaCola):
    def test_reintento_no_duplica_ni_resube(self):
        self.preparar()
        self.srv.guion_ingest[:] = [(503, {"error": "caído"}), (503, {"error": "caído"})]
        with self.assertLogs("chasep", "INFO") as registro:
            enviar_pendientes(self.estado, self.cliente, AHORA)
            intentos, proximo, error = self.fila()
            self.assertEqual((intentos, proximo), (1, AHORA + 15))
            self.assertIn("503", error)
            enviar_pendientes(self.estado, self.cliente, AHORA + 14)  # aún no toca: no hace nada
            self.assertEqual(len(self.srv.de("POST")), 1)
            enviar_pendientes(self.estado, self.cliente, AHORA + 15)
            self.assertEqual(self.fila()[:2], (2, AHORA + 15 + 30))  # la espera crece
            enviar_pendientes(self.estado, self.cliente, AHORA + 45)  # el tercero entra
        self.assertEqual(self.pendientes(), [])
        posts = self.srv.de("POST")
        self.assertEqual(len(posts), 3)
        self.assertEqual({p.json()["id"] for p in posts}, {ID})
        # Cada SHA se subió una sola vez: en los reintentos HEAD ya decía que existía.
        puts = [p.ruta for p in self.srv.de("PUT")]
        self.assertEqual(len(puts), len(set(puts)))
        self.assertEqual(len(puts), 2)  # el archivo y su miniatura
        lineas = self.lineas(registro)
        reintentos = [l for l in lineas if l.startswith("REINTENTO")]
        self.assertEqual(len(reintentos), 2)
        self.assertTrue(reintentos[0].startswith("REINTENTO %s en 15 s: " % ID))
        self.assertTrue(reintentos[1].startswith("REINTENTO %s en 30 s: " % ID))
        self.assertEqual([l for l in lineas if l.startswith("ENVIADA")], ["ENVIADA %s (1 archivos)" % ID])

    def test_la_espera_sube_hasta_900_s(self):
        self.preparar()
        self.srv.guion_ingest[:] = [(503, {"error": "caído"})] * 9
        esperas, ahora = [], AHORA
        with self.assertLogs("chasep", "INFO"):
            for _ in range(8):
                enviar_pendientes(self.estado, self.cliente, ahora)
                esperas.append(self.fila()[1] - ahora)
                ahora = self.fila()[1]
        self.assertEqual(esperas, [15, 30, 60, 120, 240, 480, 900, 900])

    def test_error_permanente_espera_una_hora_y_no_gira_cada_15_s(self):
        self.preparar()
        self.srv.guion_ingest[:] = [(400, {"error": "titulo inválido", "campo": "titulo"})]
        with self.assertLogs("chasep", "INFO") as registro:
            enviar_pendientes(self.estado, self.cliente, AHORA)
            self.assertEqual(self.fila()[:2], (1, AHORA + 3600))
            for s in (15, 60, 3599):
                enviar_pendientes(self.estado, self.cliente, AHORA + s)
        self.assertEqual(len(self.srv.de("POST")), 1)
        self.assertEqual([l for l in self.lineas(registro) if l.startswith("ERROR")],
                         ["ERROR %s: el Worker rechazó la petición (400): titulo inválido" % ID])
        with self.assertLogs("chasep", "INFO"):
            enviar_pendientes(self.estado, self.cliente, AHORA + 3600)  # pasada la hora, se vuelve a intentar
        self.assertEqual((len(self.srv.de("POST")), self.pendientes()), (2, []))

    def test_409_sube_lo_que_falta_y_reintenta_una_vez(self):
        ruta = self.preparar()
        sha_png = sha256_de(ruta)
        self.srv.guion_head[:] = [200, 200]  # el Worker dice que ya lo tiene, pero luego pide el archivo
        self.srv.guion_ingest[:] = [(409, {"error": "faltan archivos", "faltan": [sha_png]})]
        with self.assertLogs("chasep", "INFO") as registro:
            enviar_pendientes(self.estado, self.cliente, AHORA)
        self.assertEqual([p.ruta for p in self.srv.de("PUT")], ["/ingest/archivos/" + sha_png])
        self.assertEqual(len(self.srv.de("POST")), 2)
        self.assertEqual(self.pendientes(), [])
        self.assertIn("SUBIDO %s %d B" % (sha_png[:12], ruta.stat().st_size), self.lineas(registro))

    def test_409_dos_veces_sigue_la_espera_de_error_red(self):
        ruta = self.preparar()
        faltan = {"error": "faltan archivos", "faltan": [sha256_de(ruta)]}
        self.srv.guion_ingest[:] = [(409, faltan), (409, faltan)]
        with self.assertLogs("chasep", "INFO") as registro:
            enviar_pendientes(self.estado, self.cliente, AHORA)
        self.assertEqual(self.fila()[:2], (1, AHORA + 15))
        self.assertEqual(len(self.srv.de("POST")), 2)
        self.assertEqual(len([l for l in self.lineas(registro) if l.startswith("REINTENTO")]), 1)

    def test_archivo_que_cambio_busca_otra_ruta_con_su_sha(self):
        ruta = self.preparar()
        original = ruta.read_bytes()
        copia = self.escribir(self.tmp / "copias" / "copia.png", original)
        st = copia.stat()
        self.estado.guardar_archivo(Archivo(str(copia), "otra", st.st_size, st.st_mtime, 0, 0, sha256_de(copia),
                                            ID, "listo"))
        ruta.write_bytes(png_de(41, 41))  # el original cambió después de agrupar
        with self.assertLogs("chasep", "INFO"):
            enviar_pendientes(self.estado, self.cliente, AHORA)
        [post] = self.srv.de("POST")
        [archivo] = post.json()["archivos"]
        self.assertEqual(archivo["nombre"], NOMBRE)
        self.assertEqual(self.srv.archivos[archivo["sha256"]], original)
        self.assertEqual(self.pendientes(), [])

    def test_archivo_que_cambio_y_no_esta_en_otra_ruta_se_quita(self):
        self.preparar()
        otro = self.preparar("Bootcamp_corte_2026-12-02_2.png", png_de(30, 30))
        self.assertEqual(len(self.estado.miembros(ID)), 2)
        (self.salida.ruta / NOMBRE).write_bytes(b"otra cosa")
        with self.assertLogs("chasep", "INFO") as registro:
            enviar_pendientes(self.estado, self.cliente, AHORA)
        [post] = self.srv.de("POST")
        self.assertEqual([a["nombre"] for a in post.json()["archivos"]], [otro.name])
        self.assertEqual([m.nombre for m in self.estado.miembros(ID)], [otro.name])
        self.assertIn("QUITADO %s de %s (el archivo cambió o ya no está)" % (NOMBRE, ID), self.lineas(registro))

    def test_archivo_de_mas_de_50_mb_sale_y_el_resto_se_envia(self):
        chico = self.preparar()
        grande = self.preparar("Bootcamp_corte_2026-12-02_2.png", png_de(40, 40) + b"0" * 3000)
        self.assertLess(chico.stat().st_size, 1000)
        with mock.patch.object(ciclo, "MAX_BYTES", 1000), self.assertLogs("chasep", "INFO") as registro:
            enviar_pendientes(self.estado, self.cliente, AHORA)
        [post] = self.srv.de("POST")
        self.assertEqual([a["nombre"] for a in post.json()["archivos"]], [chico.name])
        self.assertEqual([m.nombre for m in self.estado.miembros(ID)], [chico.name])
        self.assertEqual(self.estado.archivo(grande).situacion, "ignorado")
        self.assertEqual([l for l in self.lineas(registro) if l.startswith("IGNORADO")],
                         ["IGNORADO %s (más de 50 MB)" % grande.name])
        self.assertEqual(self.pendientes(), [])
        # Si era el único miembro, sigue la regla de las tarjetas sin miembros.
        solo = self.preparar("Bootcamp_corte_2026-12-03.png", png_de(40, 40) + b"0" * 3000)
        with mock.patch.object(ciclo, "MAX_BYTES", 1000), self.assertLogs("chasep", "INFO") as registro:
            enviar_pendientes(self.estado, self.cliente, AHORA)
        self.assertEqual(len(self.srv.de("POST")), 1)
        self.assertIn("OMITIDA bootcamp_corte-2026-12-03 (se quedó sin archivos)", self.lineas(registro))
        self.assertEqual(self.estado.archivo(solo).situacion, "ignorado")

    def test_archivo_sin_permiso_al_subir_no_quita_el_miembro(self):
        ruta = self.preparar()
        self.ilegible(ruta)
        with self.assertLogs("chasep", "INFO") as registro:
            enviar_pendientes(self.estado, self.cliente, AHORA)
            enviar_pendientes(self.estado, self.cliente, AHORA + 15)  # otro fallo: la línea ERROR no se repite
        lineas = self.lineas(registro)
        self.assertEqual([l for l in lineas if l.startswith("ERROR")], ["ERROR %s: Permission denied" % NOMBRE])
        self.assertEqual(len([l for l in lineas if l.startswith("REINTENTO")]), 2)
        self.assertEqual([l for l in lineas if l.startswith("QUITADO")], [])
        self.assertEqual([m.nombre for m in self.estado.miembros(ID)], [NOMBRE])
        self.assertEqual((self.srv.de("POST"), self.fila()[0]), ([], 2))
        ruta.chmod(0o644)
        with self.assertLogs("chasep", "INFO"):
            enviar_pendientes(self.estado, self.cliente, AHORA + 15 + 30)
        [post] = self.srv.de("POST")
        self.assertEqual([a["nombre"] for a in post.json()["archivos"]], [NOMBRE])
        self.assertEqual(self.pendientes(), [])

    def test_tarjeta_que_se_quedo_sin_archivos_no_se_envia(self):
        ruta = self.preparar()
        ruta.unlink()
        with self.assertLogs("chasep", "INFO") as registro:
            enviar_pendientes(self.estado, self.cliente, AHORA)
        self.assertEqual(self.srv.de("POST"), [])
        self.assertEqual(self.pendientes(), [])  # no gira: si llega un archivo nuevo, vuelve a quedar pendiente
        self.assertIn("OMITIDA %s (se quedó sin archivos)" % ID, self.lineas(registro))

    def test_pendiente_de_una_tarjeta_que_ya_no_existe_se_descarta(self):
        self.estado.marcar_pendiente("fantasma-1", AHORA)
        enviar_pendientes(self.estado, self.cliente, AHORA)
        self.assertEqual((self.pendientes(), self.srv.peticiones), ([], []))

    def test_si_la_tarjeta_cambia_durante_el_envio_sigue_pendiente(self):
        self.preparar()
        original, estado = self.cliente.ingest, self.estado

        def ingest_y_cambia(cuerpo):
            r = original(cuerpo)
            estado.marcar_pendiente(ID, AHORA + 1)  # otro proceso la tocó mientras se enviaba
            return r
        self.cliente.ingest = ingest_y_cambia
        with self.assertLogs("chasep", "INFO"):
            enviar_pendientes(self.estado, self.cliente, AHORA)
        self.assertEqual(self.pendientes(), [ID])

    def test_sin_red_solo_se_intenta_una_tarjeta_por_pasada(self):
        self.preparar()
        self.preparar("Bootcamp_corte_2026-12-03.png", png_de(30, 30))
        sin_red = ClienteAPI(self.srv.puerto_cerrado(), TOKEN_DE_PRUEBA, timeout=2)
        with self.assertLogs("chasep", "INFO") as registro:
            enviar_pendientes(self.estado, sin_red, AHORA)
        self.assertEqual(len([l for l in registro.output if "REINTENTO" in l]), 1)
        self.assertEqual(sorted(self.pendientes()), [ID, "bootcamp_corte-2026-12-03"])

    def test_detener_no_empieza_otra_tarjeta(self):
        self.preparar()
        enviar_pendientes(self.estado, self.cliente, AHORA, detener=lambda: True)
        self.assertEqual((self.srv.peticiones, self.pendientes()), ([], [ID]))

    def test_sin_miniatura_la_tarjeta_se_envia(self):
        self.preparar(NOMBRE, b"no es un png de verdad")
        with self.assertLogs("chasep", "INFO") as registro:
            enviar_pendientes(self.estado, self.cliente, AHORA)
        [post] = self.srv.de("POST")
        self.assertNotIn("miniatura", post.json())
        self.assertEqual(self.pendientes(), [])
        self.assertEqual(len(self.srv.de("PUT")), 1)  # solo el archivo
        self.assertEqual(len([l for l in registro.output if l.startswith("ERROR:")]), 1)

    def test_el_token_no_sale_en_el_registro(self):
        self.preparar()
        self.srv.guion_ingest[:] = [(401, {"error": "no autorizado"}), (503, {"error": "x"})]
        with self.assertLogs("chasep", "DEBUG") as registro:
            enviar_pendientes(self.estado, self.cliente, AHORA)
            self.estado.marcar_pendiente(ID, AHORA)
            enviar_pendientes(self.estado, self.cliente, AHORA)
            sin_red = ClienteAPI(self.srv.puerto_cerrado(), TOKEN_DE_PRUEBA, timeout=2)
            self.estado.marcar_pendiente(ID, AHORA)
            enviar_pendientes(self.estado, sin_red, AHORA)
        self.assertTrue(registro.output)
        self.assertNotIn(TOKEN_DE_PRUEBA, "\n".join(registro.output))
        self.assertNotIn("Bearer", "\n".join(registro.output))
        self.assertNotIn(TOKEN_DE_PRUEBA, self.fila()[2] or "")


if __name__ == "__main__":
    unittest.main()
