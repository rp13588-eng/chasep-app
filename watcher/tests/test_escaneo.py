"""Pruebas del escaneo: estabilidad de 10 s, exclusiones, subcarpetas y los modos vivo e importación."""
import os
import sys
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from constantes import DESDE  # noqa: E402
from escaneo import escanear  # noqa: E402
from util import PruebaWatcher, ts  # noqa: E402


def nombres(listos):
    return [l.ruta.name for l in listos]


class TestEscaneo(PruebaWatcher):
    def setUp(self):
        super().setUp()
        [self.salida] = self.carpetas("whatsapp_salida")
        # Una hora atrás: el ctime real de los archivos queda después de `A`, así que solo
        # cuenta la estabilidad que el escaneo observa entre una pasada y otra.
        self.A = time.time() - 3600

    def test_archivo_que_crece_no_esta_listo(self):
        p = self.escribir(self.salida.ruta / "Smartick_2026-12-02.pdf", b"%PDF-1")
        self.assertEqual(escanear([self.salida], self.estado, self.A), [])
        with open(p, "ab") as f:
            f.write(b" y mas")
        self.assertEqual(escanear([self.salida], self.estado, self.A + 10), [])
        [listo] = escanear([self.salida], self.estado, self.A + 20)
        self.assertEqual(listo.tamano, 12)

    def test_archivo_estable_10_s_esta_listo(self):
        p = self.escribir(self.salida.ruta / "Compras_CHASEP_2026-12-02.pdf", b"%PDF-compras")
        self.assertEqual(escanear([self.salida], self.estado, self.A), [])
        self.assertEqual(escanear([self.salida], self.estado, self.A + 9), [])
        [listo] = escanear([self.salida], self.estado, self.A + 10)
        st = os.stat(p)
        self.assertEqual((listo.ruta, listo.carpeta, listo.tamano, listo.mtime), (p, self.salida, 12, st.st_mtime))

    def test_lo_listo_sigue_saliendo_hasta_que_se_procesa(self):
        p = self.escribir(self.salida.ruta / "Compras_CHASEP_2026-12-02.pdf", b"%PDF")
        escanear([self.salida], self.estado, self.A)
        self.assertEqual(nombres(escanear([self.salida], self.estado, self.A + 10)), [p.name])
        self.assertEqual(nombres(escanear([self.salida], self.estado, self.A + 25)), [p.name])
        self.estado.guardar_archivo(self.estado.archivo(p)._replace(situacion="listo"))
        self.assertEqual(escanear([self.salida], self.estado, self.A + 40), [])

    def test_lo_quieto_desde_hace_10_s_sale_en_la_primera_pasada(self):
        # Sin estado previo, el ctime dice desde cuándo no cambia: la importación no necesita dos pasadas.
        p = self.escribir(self.salida.ruta / "Smartick_2026-11-20.pdf", b"n", ts(2026, 11, 20, 21, 40))
        listos = escanear([self.salida], self.estado, time.time() + 11, "importacion")
        self.assertEqual([l.ruta for l in listos], [p])

    def test_ignora_nombres_y_json(self):
        for nombre in (".DS_Store", "avance_2026-11-30.json", "x.part", "~$borrador.pdf", "a.pdf.crdownload"):
            self.escribir(self.salida.ruta / nombre)
        self.escribir(self.salida.ruta / "envio.meta.json", b"{}")
        self.escribir(self.salida.ruta / "Smartick_2026-12-02.pdf")
        listos = self.listos([self.salida], self.A, "vivo")
        self.assertEqual(sorted(nombres(listos)), ["Smartick_2026-12-02.pdf", "envio.meta.json"])
        self.assertIsNone(self.estado.archivo(self.salida.ruta / "avance_2026-11-30.json"))

    def test_extension_que_la_carpeta_no_admite_no_sale(self):
        [bootcamp] = self.carpetas("bootcamp")
        self.escribir(self.salida.ruta / "base.xlsx")
        self.escribir(bootcamp.ruta / "caption.txt")  # Bootcamp solo admite pdf y png
        self.escribir(bootcamp.ruta / "Bootcamp_corte_2026-11-30.png")
        with self.assertLogs("chasep", "INFO") as registro:
            listos = self.listos([self.salida, bootcamp], self.A, "vivo")
        self.assertEqual(nombres(listos), ["Bootcamp_corte_2026-11-30.png"])
        self.assertEqual(self.estado.archivo(bootcamp.ruta / "caption.txt").situacion, "ignorado")
        # sync.log dice por qué no salió, una sola vez aunque se escanee dos veces.
        lineas = [l.split(":", 2)[2] for l in registro.output]
        for linea in ("IGNORADO base.xlsx (extensión no admitida)", "IGNORADO caption.txt (extensión no admitida)",
                      "VISTO bootcamp Bootcamp_corte_2026-11-30.png"):
            self.assertEqual(lineas.count(linea), 1, linea)

    def test_subcarpetas_segun_carpeta(self):
        reportes, bootcamp, mentors = self.carpetas("reportes_salida", "bootcamp", "mentors_room")
        for ruta in (
            reportes.ruta / "p4" / "01 Global por subterritorio X02.png",
            reportes.ruta / "X02" / "imagenes" / "02 Ranking X02.png",
            reportes.ruta / ".cache" / "x.png",
            bootcamp.ruta / "Bootcamp_corte_2026-11-30.png",
            bootcamp.ruta / "reportes-chasep" / "Bootcamp_reporte_2026-11-30.pdf",
            bootcamp.ruta / "historial" / "Bootcamp_corte_2026-11-23.png",
            mentors.ruta / "The_Mentors_Room_2026-12-01_Ana_Perez.pdf",
            mentors.ruta / "flyers" / "2026-12-07.png",
            mentors.ruta / "flyers" / "viejos" / "2026-11-30.png",
            mentors.ruta / "borradores" / "2026-12-14.png",
        ):
            self.escribir(ruta)
        listos = self.listos([reportes, bootcamp, mentors], self.A, "vivo")
        vistos = {(l.carpeta.clave, l.ruta.relative_to(l.carpeta.ruta).as_posix()) for l in listos}
        self.assertEqual(vistos, {
            ("reportes_salida", "p4/01 Global por subterritorio X02.png"),
            ("reportes_salida", "X02/imagenes/02 Ranking X02.png"),
            ("bootcamp", "Bootcamp_corte_2026-11-30.png"),
            ("mentors_room", "The_Mentors_Room_2026-12-01_Ana_Perez.pdf"),
            ("mentors_room", "flyers/2026-12-07.png"),
        })

    def test_importacion_ignora_anteriores_a_desde_y_los_registra(self):
        desde = DESDE.timestamp()
        viejo = self.escribir(self.salida.ruta / "Radiografia_CHASEP_corte_2026-09.pdf", b"v", desde - 1)
        justo = self.escribir(self.salida.ruta / "Smartick_2026-11-03.pdf", b"j", desde)
        nuevo = self.escribir(self.salida.ruta / "Smartick_2026-11-20.pdf", b"n", ts(2026, 11, 20, 21, 40))
        with self.assertLogs("chasep", "INFO") as registro:
            listos = self.listos([self.salida], self.A, "importacion")
        self.assertEqual([l.ruta for l in listos], [justo, nuevo])
        self.assertEqual([l.tiempo for l in listos], [desde, ts(2026, 11, 20, 21, 40)])
        self.assertEqual(self.estado.archivo(viejo).situacion, "ignorado")
        lineas = [l.split(":", 2)[2] for l in registro.output]
        self.assertEqual(lineas.count("IGNORADO Radiografia_CHASEP_corte_2026-09.pdf (antes de DESDE)"), 1)
        # Queda en la línea base: el modo vivo tampoco lo trae.
        self.assertEqual({l.ruta for l in escanear([self.salida], self.estado, self.A + 60)}, {justo, nuevo})

    def test_copia_con_fecha_vieja_cuenta_como_nueva(self):
        base = self.escribir(self.salida.ruta / "Radiografia_CHASEP_corte_2026-09.pdf", b"base", ts(2026, 10, 1, 9, 0))
        self.listos([self.salida], time.time(), "importacion")  # línea base
        self.assertEqual(self.estado.archivo(base).situacion, "ignorado")
        # Finder conserva el mtime de origen, pero el ctime de la copia es la hora en que llegó.
        copia = self.escribir(self.salida.ruta / "Icebreakers_CHASEP_MEJAB_corte_2026-09-30.pdf", b"copia",
                              ts(2026, 10, 1, 9, 0))
        llegada = time.time()
        self.assertEqual(escanear([self.salida], self.estado, llegada), [])
        [listo] = escanear([self.salida], self.estado, llegada + 10)
        self.assertEqual(listo.ruta, copia)
        self.assertAlmostEqual(listo.tiempo, llegada, delta=5)

    def test_archivo_viejo_registrado_no_vuelve(self):
        viejo = self.escribir(self.salida.ruta / "Radiografia_CHASEP_corte_2026-09.pdf", b"v", ts(2026, 10, 1, 9, 0))
        subido = self.escribir(self.salida.ruta / "Smartick_2026-11-20.pdf", b"n", ts(2026, 11, 20, 21, 40))
        ahora = time.time()
        [listo] = self.listos([self.salida], ahora, "importacion")
        self.assertEqual(listo.ruta, subido)
        self.estado.guardar_archivo(self.estado.archivo(subido)._replace(situacion="listo"))  # la importación lo subió
        for p in (viejo, subido):
            os.chmod(p, 0o600)  # cambia el ctime; el tamaño y el mtime siguen iguales
        self.assertEqual(escanear([self.salida], self.estado, ahora + 10), [])
        self.assertEqual(escanear([self.salida], self.estado, ahora + 100), [])

    def test_modo_desconocido_falla(self):
        with self.assertRaises(ValueError):
            escanear([self.salida], self.estado, self.A, "importación")


if __name__ == "__main__":
    unittest.main()
