"""Pruebas de la clasificación de archivos (puras: no tocan el disco)."""
import re
import sys
import unicodedata
import unittest
from datetime import date, datetime, timezone
from pathlib import Path

# Los módulos del watcher viven un nivel arriba; así `unittest discover -s watcher/tests`
# funciona sin banderas extra. Todos los archivos de prueba usan esta misma línea.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from constantes import CORTE, DESDE, MX, USER_AGENT  # noqa: E402
from tipos import (  # noqa: E402
    CARPETAS, clasificar, dia_semana, es_meta, etiqueta_quincena, fecha_corta,
    fecha_de_corte, fecha_larga, fecha_tarjeta,
    id_tarjeta, ignorar, normalizar_nombre, rol_texto,
)

C = {c.clave: c for c in CARPETAS}
ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$")


def dt(a, m, d, h=0, mi=0):
    return datetime(a, m, d, h, mi, tzinfo=MX)


def idc(c):
    return id_tarjeta(c.tipo, c.clave)


class TestTipos(unittest.TestCase):
    def test_constantes(self):
        self.assertEqual(USER_AGENT, "chasep-watcher/1.0")
        self.assertEqual(CORTE, dt(2026, 12, 3, 9, 9))
        self.assertEqual(DESDE, dt(2026, 11, 3))

    def test_budget_png_v3(self):
        c = clasificar("V3_Global_Subterritorios_X25.png", C["whatsapp_salida"], dt(2026, 11, 25, 17, 6))
        self.assertEqual((c.tipo, idc(c), c.titulo), ("budget", "budget-X-2026-11-25", "Corte budget miércoles"))
        self.assertEqual(c.fecha, date(2026, 11, 25))

    def test_fecha_de_corte(self):
        self.assertEqual(fecha_de_corte(29, date(2026, 12, 3)), date(2026, 11, 29))
        self.assertEqual(fecha_de_corte(2, date(2026, 12, 3)), date(2026, 12, 2))
        self.assertEqual(fecha_de_corte(31, date(2026, 12, 3)), date(2026, 10, 31))

    def test_fecha_de_corte_salta_meses_cortos_y_cruza_el_año(self):
        self.assertEqual(fecha_de_corte(29, date(2026, 3, 1)), date(2026, 1, 29))  # feb-2026 no tiene 29
        self.assertEqual(fecha_de_corte(31, date(2027, 1, 15)), date(2026, 12, 31))

    def test_etiqueta_quincena_en_el_borde(self):
        self.assertEqual(etiqueta_quincena(date(2026, 12, 15)), "1ª quincena de diciembre")
        self.assertEqual(etiqueta_quincena(date(2026, 12, 16)), "2ª quincena de diciembre")

    def test_id_sin_clave_falla(self):
        for clave in (None, ""):
            with self.subTest(clave=clave), self.assertRaises(ValueError):
                id_tarjeta("compras", clave)

    def test_fecha_tarjeta(self):
        self.assertEqual(fecha_tarjeta(date(2026, 12, 2), dt(2026, 12, 3, 18, 38)), dt(2026, 12, 2, 18, 38))
        self.assertEqual(fecha_tarjeta(date(2026, 12, 7), dt(2026, 12, 5, 10, 0)), dt(2026, 12, 5, 10, 0))
        self.assertEqual(fecha_tarjeta(None, dt(2026, 12, 5, 10, 0)), dt(2026, 12, 5, 10, 0))

    def test_fecha_tarjeta_en_vivo_solo_cuenta_hasta_dos_dias_antes(self):
        llegada = dt(2026, 12, 4, 9, 15)
        # Ayer y anteayer (el X02 regenerado al día siguiente): el día del nombre, con la hora de llegada.
        self.assertEqual(fecha_tarjeta(date(2026, 12, 3), llegada, 2), dt(2026, 12, 3, 9, 15))
        self.assertEqual(fecha_tarjeta(date(2026, 12, 2), llegada, 2), dt(2026, 12, 2, 9, 15))
        # Más vieja: la copia de un reporte viejo que llega hoy va arriba, con la hora de llegada.
        self.assertEqual(fecha_tarjeta(date(2026, 12, 1), llegada, 2), llegada)
        self.assertEqual(fecha_tarjeta(date(2026, 9, 30), llegada, 2), llegada)
        # El día de la llegada es el de CDMX: 4-dic 00:30 CDMX (06:30 UTC) está a 2 días del 2-dic.
        utc = datetime(2026, 12, 4, 6, 30, tzinfo=timezone.utc)
        self.assertEqual(fecha_tarjeta(date(2026, 12, 2), utc, 2), dt(2026, 12, 2, 0, 30))
        self.assertEqual(fecha_tarjeta(date(2026, 12, 1), utc, 2), utc)
        # En la importación (sin límite), la regla de siempre.
        self.assertEqual(fecha_tarjeta(date(2026, 9, 30), llegada), dt(2026, 9, 30, 9, 15))

    def test_budget_nombres_nuevos_y_letra_grande(self):
        t = dt(2026, 12, 3, 10, 0)
        casos = [
            ("01 Global por subterritorio X02.png", "reportes_salida"),
            ("08 Corte Budget CHASEP X02 (PDF completo).pdf", "reportes_salida"),
            ("Corte Budget CHASEP X02 (PDF completo).pdf", "reportes_salida"),
            ("Corte_Budget_CHASEP_X02_letra_grande.pdf", "whatsapp_salida"),
        ]
        for nombre, carpeta in casos:
            with self.subTest(nombre=nombre):
                c = clasificar(nombre, C[carpeta], t)
                self.assertEqual((c.tipo, idc(c)), ("budget", "budget-X-2026-12-02"))
                self.assertEqual(c.titulo, "Corte budget miércoles")

    def test_budget_reglas_solo_reportes_salida(self):
        t = dt(2026, 12, 3, 10, 0)
        c = clasificar("01 Global por subterritorio X02.png", C["whatsapp_salida"], t)
        self.assertEqual(c.tipo, "otros")
        self.assertIsNone(clasificar("01 Global por subterritorio X02.png", C["budget_chasep"], t))

    def test_budget_pdf_con_fecha(self):
        c = clasificar("Corte_Budget_CHASEP_D29_2026-11-29.pdf", C["whatsapp_salida"], dt(2026, 12, 3, 10, 0))
        self.assertEqual(idc(c), "budget-D-2026-11-29")
        self.assertEqual(c.fecha, date(2026, 11, 29))

    def test_budget_minusculas_conserva_letra_mayuscula(self):
        c = clasificar("corte_budget_chasep_x02_letra.PDF", C["whatsapp_salida"], dt(2026, 12, 3, 10, 0))
        self.assertEqual(idc(c), "budget-X-2026-12-02")

    def test_otros_en_reportes_salida(self):
        c = clasificar("01 Icebreakers (dashboard).pdf", C["reportes_salida"], dt(2026, 12, 3, 10, 0))
        self.assertEqual(c.tipo, "otros")
        self.assertIsNone(c.clave)
        self.assertEqual(c.titulo, "01 Icebreakers (dashboard).pdf")

    def test_carpeta_sin_otros(self):
        self.assertIsNone(clasificar("Bootcamp_corte_2026-11-30.png", C["reportes_budget"], dt(2026, 12, 3)))

    def test_extension_no_permitida(self):
        self.assertIsNone(clasificar("Smartick_2026-12-02.png", C["smartick"], dt(2026, 12, 3)))
        self.assertIsNone(clasificar("algo.xlsx", C["whatsapp_salida"], dt(2026, 12, 3)))

    def test_bootcamp(self):
        t = dt(2026, 12, 1, 9, 0)
        for nombre in ("Bootcamp_corte_2026-11-30_2.png", "Bootcamp_reporte_2026-11-30.pdf"):
            with self.subTest(nombre=nombre):
                c = clasificar(nombre, C["bootcamp"], t)
                self.assertEqual((c.tipo, idc(c)), ("bootcamp_corte", "bootcamp_corte-2026-11-30"))
                self.assertEqual(c.titulo, "Bootcamp · corte 30 nov")
        c = clasificar("Bootcamp_registrados_2026-11-30.pdf", C["bootcamp"], t)
        self.assertEqual((c.tipo, c.titulo), ("bootcamp_registrados", "Bootcamp registrados · 30 nov"))

    def test_hycite_dos_familias(self):
        t = dt(2026, 12, 2, 9, 0)
        c = clasificar("Reporte_Hycite_CHASEP_2026-12-01_cierre.pdf", C["whatsapp_salida"], t)
        self.assertEqual(idc(c), "hycite-reporte-2026-12-01-cierre")
        self.assertEqual(c.titulo, "Reporte HyCite · 1 dic")
        c = clasificar("Compras_HyCite_CHASEP_13588_MEJAB_29365_2026-12-01.pdf", C["whatsapp_salida"], t)
        self.assertEqual(idc(c), "hycite-compras-2026-12-01")
        self.assertEqual(c.titulo, "Compras HyCite · 1 dic")

    def test_radiografia(self):
        c = clasificar("Radiografia_CHASEP_corte_2026-09.pdf", C["whatsapp_salida"], dt(2026, 10, 1))
        self.assertEqual((idc(c), c.titulo), ("radiografia-2026-09", "Radiografía · sep 2026"))
        self.assertIsNone(c.fecha)

    def test_chasep_interno(self):
        c = clasificar("Reporte_CHASEP_interno_Cierre_nov_2026.pdf", C["whatsapp_salida"], dt(2026, 12, 1))
        self.assertEqual(idc(c), "chasep_interno-cierre_nov_2026")
        self.assertEqual(c.titulo, "CHASEP interno · Cierre nov 2026")

    def test_compras(self):
        c = clasificar("Compras_CHASEP_2026-12-02.pdf", C["compras"], dt(2026, 12, 3))
        self.assertEqual((c.tipo, c.clave, c.titulo), ("compras", "2026-12-02", "Compras CHASEP · 2 dic"))
        c = clasificar("Compras_CHASEP_semana.pdf", C["compras"], dt(2026, 12, 3))
        self.assertIsNone(c.clave)
        self.assertEqual(c.titulo, "Compras CHASEP · 3 dic")

    def test_icebreakers(self):
        c = clasificar("Icebreakers_CHASEP_MEJAB_corte_2026-11-30.pdf", C["icebreakers"], dt(2026, 12, 1))
        self.assertEqual((idc(c), c.titulo), ("icebreakers-2026-11-30", "Icebreakers · corte 30 nov"))

    def test_smartick(self):
        t = dt(2026, 12, 2, 9, 0)
        c = clasificar("Smartick_2026-12-02.pdf", C["smartick"], t)
        self.assertEqual((c.tipo, c.clave), ("smartick", "2026-12-02"))
        c = clasificar("Smartick_dashboard.html", C["smartick"], t)
        self.assertEqual((c.tipo, c.clave), ("smartick", None))
        self.assertIsNone(c.fecha)

    def test_quincena(self):
        t = dt(2026, 12, 1, 9, 0)
        c = clasificar("Nomina_2026-11-30_CHASEP.png", C["whatsapp_salida"], t)
        self.assertEqual(idc(c), "quincena-2026-11-30")
        self.assertEqual(c.variables["etiqueta"], "2ª quincena de noviembre")
        self.assertEqual(c.titulo, "Nómina y gastos · 30 nov")
        c = clasificar("Gastos_2026-11-15.pdf", C["quincenas"], t)
        self.assertEqual(c.variables["etiqueta"], "1ª quincena de noviembre")

    def test_invitacion(self):
        c = clasificar("Invitacion_Cena_VIP_Ana_Perez.png", C["whatsapp_salida"], dt(2026, 11, 23, 12, 0))
        self.assertEqual(idc(c), "invitaciones-Cena_VIP-Ana_Perez-2026-11-23")
        self.assertEqual(c.persona, "Ana Perez")
        self.assertEqual(c.titulo, "Invitación Cena VIP · Ana Perez")

    def test_tmr(self):
        t = dt(2026, 12, 1, 9, 0)
        c = clasificar("The_Mentors_Room_2026-11-17_Juan_Lopez.pdf", C["whatsapp_salida"], t)
        self.assertEqual((c.tipo, idc(c), c.titulo), ("tmr_resumen", "tmr_resumen-2026-11-17", "TMR · Juan Lopez"))
        for nombre in ("Flyer_Juan_Lopez_2026-11-24.png", "tmr-2026-12-01.png"):
            with self.subTest(nombre=nombre):
                self.assertEqual(clasificar(nombre, C["whatsapp_salida"], t).tipo, "tmr_flyer")
        c = clasificar("2026-11-24.png", C["tmr_flyers"], t)
        self.assertEqual((c.tipo, idc(c), c.titulo), ("tmr_flyer", "tmr_flyer-2026-11-24", "Flyer TMR · 24 nov"))
        self.assertEqual(clasificar("2026-11-24.png", C["mentors_room"], t).tipo, "tmr_flyer")
        self.assertEqual(clasificar("2026-11-24.png", C["whatsapp_salida"], t).tipo, "otros")

    def test_nombre_nfd_se_normaliza(self):
        nfc = "Radiografía (dashboard, contraste).pdf"
        nfd = unicodedata.normalize("NFD", nfc)
        self.assertNotEqual(nfd, nfc)
        c = clasificar(nfd, C["reportes_salida"], dt(2026, 12, 3))
        self.assertEqual(c.tipo, "otros")
        self.assertEqual(normalizar_nombre(nfd), nfc)

    def test_normalizar_quita_prefijo(self):
        self.assertEqual(normalizar_nombre("08 Corte Budget CHASEP X02 (PDF completo).pdf"),
                         "Corte Budget CHASEP X02 (PDF completo).pdf")
        self.assertEqual(normalizar_nombre("2026-11-24.png"), "2026-11-24.png")

    def test_roles_de_texto(self):
        self.assertEqual(rol_texto("caption.txt"), "pie")
        self.assertEqual(rol_texto("resumen.txt"), "pie")
        self.assertEqual(rol_texto("texto.txt"), "pie")
        self.assertEqual(rol_texto("whatsapp.txt"), "texto_extra")
        self.assertIsNone(rol_texto("notas.txt"))
        self.assertIsNone(clasificar("caption.txt", C["whatsapp_salida"], dt(2026, 12, 3)))

    def test_ignorar(self):
        for n in [".DS_Store", "~$x.pdf", "a.pdf.part", "a.tmp", "b.crdownload", "c.download",
                  "avance_2026-11-30.json", "reportes-chasep", ".oculta"]:
            with self.subTest(n=n):
                self.assertTrue(ignorar(n))
        self.assertFalse(ignorar("x.meta.json"))
        self.assertFalse(ignorar("Smartick_2026-12-02.pdf"))
        self.assertTrue(es_meta("x.meta.json"))
        self.assertFalse(es_meta("x.json"))

    def test_fechas_en_espanol(self):
        self.assertEqual(fecha_larga(date(2026, 12, 2)), "2 dic 2026")
        self.assertEqual(fecha_corta(date(2026, 12, 2)), "2 dic")
        self.assertEqual(dia_semana(date(2026, 12, 2)), "miércoles")
        self.assertEqual(etiqueta_quincena(date(2026, 12, 15)), "1ª quincena de diciembre")

    def test_variables(self):
        c = clasificar("Smartick_2026-12-02.pdf", C["smartick"], dt(2026, 12, 3))
        self.assertEqual(c.variables, {"fecha": "2 dic 2026", "nombre": "Smartick_2026-12-02.pdf"})
        c = clasificar("Smartick_dashboard.html", C["smartick"], dt(2026, 12, 3))
        self.assertEqual(c.variables["fecha"], "3 dic 2026")

    def test_ids_cumplen_el_contrato(self):
        t = dt(2026, 11, 23, 12, 0)
        casos = [
            ("Invitacion_Cena_VIP_Ana_Perez.png", "whatsapp_salida"),
            ("Invitacion_Brindis_José_Peña (2).png", "whatsapp_salida"),
            ("Reporte_CHASEP_interno_Cierre nov/2026.pdf", "whatsapp_salida"),
            ("Reporte_Hycite_CHASEP_2026-12-01_cierre año.pdf", "whatsapp_salida"),
            ("V3_Global_Subterritorios_X25.png", "whatsapp_salida"),
        ]
        for nombre, carpeta in casos:
            with self.subTest(nombre=nombre):
                c = clasificar(nombre, C[carpeta], t)
                self.assertRegex(idc(c), ID_RE)
        self.assertRegex(id_tarjeta("hycite", "x" * 500), ID_RE)

    def test_tabla_de_carpetas(self):
        self.assertEqual([c.clave for c in CARPETAS], [
            "whatsapp_salida", "reportes_salida", "reportes_budget", "quincenas", "compras", "tmr_flyers",
            "mentors_room", "bootcamp", "icebreakers", "smartick", "budget_chasep", "hycite_corte"])
        self.assertEqual(C["reportes_salida"].subcarpetas, ("*",))
        self.assertEqual(C["mentors_room"].subcarpetas, ("flyers",))
        self.assertIsNone(C["bootcamp"].subcarpetas)
        self.assertEqual(C["tmr_flyers"].extensiones, frozenset({"png"}))
        self.assertEqual(C["smartick"].extensiones, frozenset({"pdf", "html", "txt"}))
        self.assertEqual(C["mentors_room"].tipos, frozenset({"tmr_flyer", "tmr_resumen"}))
        self.assertTrue(C["whatsapp_salida"].otros)
        self.assertFalse(C["bootcamp"].otros)
        self.assertEqual(C["whatsapp_salida"].ruta, Path.home() / "Claude" / "WhatsApp" / "salida")
        self.assertEqual(C["tmr_flyers"].ruta, Path.home() / "whatsapp-mcp" / "tmr-flyers")


if __name__ == "__main__":
    unittest.main()
