"""Pruebas del ciclo: de los archivos a la tarjeta enviada; el payload, las miniaturas y el plist de launchd."""
import os
import plistlib
import sys
import time
import unittest
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import ciclo as modulo_ciclo  # noqa: E402
from ciclo import ciclo, payload  # noqa: E402
from constantes import ESPERA_ENVIO_S, MX  # noqa: E402
from unittest import mock  # noqa: E402
from escaneo import sha256_de  # noqa: E402
from estado import Miembro, Tarjeta  # noqa: E402
from miniaturas import miniatura  # noqa: E402
from servidor_falso import PruebaEnvio, medidas_png, png_de  # noqa: E402
from util import sha, ts  # noqa: E402

RAIZ_REPO = Path(__file__).resolve().parents[2]


def ahora_de_prueba() -> float:
    """Dos minutos después de ahora: los archivos recién escritos ya llevan quietos más de 10 s y de 30 s."""
    return time.time() + 120


class TestCiclo(PruebaEnvio):
    def setUp(self):
        super().setUp()
        [self.salida] = self.carpetas("whatsapp_salida")
        self.estado.poner_marca("importacion_hecha", "1")

    def test_ciclo_pdf_nuevo_sube_y_envia(self):
        pdf = self.pdf_de(self.salida.ruta / "Icebreakers_CHASEP_MEJAB_corte_2026-12-02.pdf")
        ahora = ahora_de_prueba()
        with self.assertLogs("chasep", "INFO") as registro:
            ciclo([self.salida], self.estado, self.cliente, ahora)
            self.assertEqual(self.srv.peticiones, [])  # en vivo espera ESPERA_ENVIO_S tras el último cambio
            ciclo([self.salida], self.estado, self.cliente, ahora + ESPERA_ENVIO_S)
        self.assertEqual([p.metodo for p in self.srv.peticiones].count("PUT"), 2)  # el PDF y su miniatura
        [post] = self.srv.de("POST")
        cuerpo = post.json()
        self.assertEqual(cuerpo["id"], "icebreakers-2026-12-02")
        self.assertEqual(cuerpo["tipo"], "icebreakers")
        self.assertEqual(cuerpo["archivos"], [{"nombre": pdf.name, "sha256": sha256_de(pdf), "mime": "application/pdf",
                                               "bytes": pdf.stat().st_size}])
        self.assertIn(cuerpo["miniatura"]["sha256"], self.srv.archivos)
        self.assertIn(cuerpo["archivos"][0]["sha256"], self.srv.archivos)
        self.assertEqual(self.pendientes(), [])
        self.assertIn("ENVIADA icebreakers-2026-12-02 (1 archivos)", "\n".join(registro.output))
        self.assertIn("SUBIDO %s %d B" % (sha256_de(pdf)[:12], pdf.stat().st_size), "\n".join(registro.output))

    def test_ciclo_copia_de_un_reporte_viejo_llega_arriba_con_su_hora_de_llegada(self):
        pdf = self.pdf_de(self.salida.ruta / "Icebreakers_CHASEP_MEJAB_corte_2026-09-30.pdf")
        os.utime(pdf, (ts(2026, 9, 30, 9, 0), ts(2026, 9, 30, 9, 0)))  # Finder conserva el mtime de origen
        ahora = ahora_de_prueba()
        with self.assertLogs("chasep", "INFO"):
            ciclo([self.salida], self.estado, self.cliente, ahora)
            ciclo([self.salida], self.estado, self.cliente, ahora + ESPERA_ENVIO_S)
        [post] = self.srv.de("POST")
        llegada = datetime.fromtimestamp(self.estado.archivo(pdf).tiempo, MX)
        self.assertEqual(post.json()["id"], "icebreakers-2026-09-30")
        self.assertEqual(post.json()["fecha"], llegada.isoformat(timespec="seconds"))

    def test_ciclo_sin_importacion_no_envia_nada(self):
        self.estado.con.execute("DELETE FROM marcas")
        self.pdf_de(self.salida.ruta / "Icebreakers_CHASEP_MEJAB_corte_2026-12-02.pdf")
        ciclo([self.salida], self.estado, self.cliente, ahora_de_prueba())
        self.assertEqual(self.srv.peticiones, [])
        self.assertEqual(self.tarjetas(), [])
        self.assertEqual(self.volcado()["archivos"], [])  # ni siquiera escanea: la línea base la fija la importación

    def test_un_archivo_malo_no_detiene_el_ciclo(self):
        malo = self.escribir(self.salida.ruta / "Smartick_2026-12-02.pdf", b"%PDF-malo")
        self.escribir(self.salida.ruta / "caption.txt", b"un pie")
        self.escribir(self.salida.ruta / "Bootcamp_corte_2026-12-02.png", png_de(40, 40))
        self.ilegible(malo)
        self.ilegible(self.salida.ruta / "caption.txt")
        ahora = ahora_de_prueba()
        with self.assertLogs("chasep", "INFO") as registro:
            ciclo([self.salida], self.estado, self.cliente, ahora)
            ciclo([self.salida], self.estado, self.cliente, ahora + 15)  # se reintenta; la línea no se repite
            ciclo([self.salida], self.estado, self.cliente, ahora + 15 + ESPERA_ENVIO_S)
        errores = sorted(l for l in registro.output if l.startswith("ERROR:"))
        self.assertEqual(errores, ["ERROR:chasep:ERROR Smartick_2026-12-02.pdf: Permission denied",
                                   "ERROR:chasep:ERROR caption.txt: Permission denied"])
        self.assertEqual([p.json()["id"] for p in self.srv.de("POST")], ["bootcamp_corte-2026-12-02"])

    def test_un_archivo_malo_que_ya_se_lee_se_procesa(self):
        malo = self.escribir(self.salida.ruta / "Bootcamp_corte_2026-12-02.png", png_de(40, 40))
        self.ilegible(malo)
        ahora = ahora_de_prueba()
        with self.assertLogs("chasep", "INFO"):
            ciclo([self.salida], self.estado, self.cliente, ahora)
        self.assertEqual(self.srv.de("POST"), [])
        malo.chmod(0o644)
        ciclo([self.salida], self.estado, self.cliente, ahora + 15)
        ciclo([self.salida], self.estado, self.cliente, ahora + 15 + ESPERA_ENVIO_S)
        self.assertEqual([p.json()["id"] for p in self.srv.de("POST")], ["bootcamp_corte-2026-12-02"])

    def test_pendientes_salen_aunque_escanear_falle(self):
        self.escribir(self.salida.ruta / "Bootcamp_corte_2026-12-02.png", png_de(40, 40), ts(2026, 12, 2, 12, 0))
        self.ciclo([self.salida], ts(2026, 12, 2, 13, 0))  # lo agrupa y queda pendiente, sin red de por medio
        self.assertEqual((self.srv.de("POST"), self.pendientes()), ([], ["bootcamp_corte-2026-12-02"]))
        ahora = ahora_de_prueba()
        with mock.patch.object(modulo_ciclo, "escanear", side_effect=RuntimeError("disco roto")), \
                self.assertLogs("chasep", "INFO") as registro:
            ciclo([self.salida], self.estado, self.cliente, ahora)
        self.assertEqual([p.json()["id"] for p in self.srv.de("POST")], ["bootcamp_corte-2026-12-02"])
        errores = [r for r in registro.records if r.levelname == "ERROR"]
        self.assertEqual([r.getMessage() for r in errores], ["ERROR ciclo: disco roto"])
        self.assertIsNotNone(errores[0].exc_info)

    def test_lo_que_ya_se_envio_no_se_reenvia(self):
        self.escribir(self.salida.ruta / "Bootcamp_corte_2026-12-02.png", png_de(40, 40))
        ahora = ahora_de_prueba()
        ciclo([self.salida], self.estado, self.cliente, ahora)
        ciclo([self.salida], self.estado, self.cliente, ahora + ESPERA_ENVIO_S)
        self.assertEqual(len(self.srv.de("POST")), 1)
        ciclo([self.salida], self.estado, self.cliente, ahora + ESPERA_ENVIO_S + 15)  # nada nuevo: nada se vuelve a mandar
        self.assertEqual(len(self.srv.de("POST")), 1)

    def test_un_segundo_archivo_a_los_20_s_manda_30_s_despues_de_el(self):
        """La espera se cuenta desde el último cambio: cada archivo de la tarjeta vuelve a fijarla."""
        T = ts(2026, 12, 2, 12, 0)
        self.escribir(self.salida.ruta / "Bootcamp_corte_2026-12-02.png", png_de(40, 40), T)
        enviadas = {}
        for t in range(0, 100, 10):
            if t == 20:  # el segundo archivo llega a los 20 s
                self.escribir(self.salida.ruta / "Bootcamp_corte_2026-12-02_2.png", png_de(41, 41), T)
            ciclo([self.salida], self.estado, self.cliente, T + t)
            enviadas[t] = len(self.srv.de("POST"))
        # El primero se clasifica a los 30 s (gracia del meta) y la espera lo dejaría para los 60 s; el segundo,
        # clasificado a los 50 s, la mueve a los 80 s. A los 60, 70 s no sale nada.
        self.assertEqual([t for t, n in enviadas.items() if n == 0], list(range(0, 80, 10)))
        self.assertEqual(enviadas[80], 1)
        [post] = self.srv.de("POST")
        self.assertEqual(len(post.json()["archivos"]), 2)

    def test_la_importacion_manda_sin_esperar(self):
        """agrupar_listos en modo importación deja el envío pendiente para ahora mismo, sin ESPERA_ENVIO_S."""
        self.escribir(self.salida.ruta / "Bootcamp_corte_2026-12-02.png", png_de(40, 40), ts(2026, 12, 2, 12, 0))
        ahora = ts(2026, 12, 2, 13, 0)
        self.ciclo([self.salida], ahora)  # el ayudante escanea en modo importación
        [fila] = self.estado.pendientes_vencidos(ahora)
        self.assertEqual(fila.proximo, ahora)


class TestOrdenDeAsignacion(PruebaEnvio):
    """I3: los archivos con fecha en el nombre se asignan antes que los sin fecha (un HTML cae en la tarjeta del PDF)."""

    def setUp(self):
        super().setUp()
        [self.carpeta] = self.carpetas("smartick")
        self.T = ts(2026, 12, 4, 21, 44)

    def dos_archivos(self):
        self.escribir(self.carpeta.ruta / "Smartick_dashboard.html", b"<html>demo</html>", self.T)
        self.escribir(self.carpeta.ruta / "Smartick_2026-12-04.pdf", b"%PDF-demo", self.T + 20)

    def miembros_de(self, card_id):
        return [f[0] for f in self.estado.con.execute(
            "SELECT nombre FROM miembros WHERE card_id = ? ORDER BY nombre", (card_id,))]

    def test_importacion_el_html_sin_fecha_cae_en_la_tarjeta_del_pdf(self):
        self.dos_archivos()
        ahora = self.T + 86400
        modulo_ciclo.agrupar_listos(self.listos([self.carpeta], ahora), [self.carpeta], self.estado, ahora)
        self.assertEqual(self.tarjetas(), ["smartick-2026-12-04"])
        self.assertEqual(self.miembros_de("smartick-2026-12-04"), ["Smartick_2026-12-04.pdf", "Smartick_dashboard.html"])

    def test_en_vivo_el_html_sin_fecha_cae_en_la_tarjeta_del_pdf(self):
        self.dos_archivos()
        ahora = ahora_de_prueba()  # en vivo el tiempo es el de llegada: los dos listos en el mismo ciclo, pasada la espera
        modulo_ciclo.agrupar_listos(self.listos([self.carpeta], ahora, "vivo"), [self.carpeta], self.estado, ahora)
        self.assertEqual(self.tarjetas(), ["smartick-2026-12-04"])
        self.assertEqual(self.miembros_de("smartick-2026-12-04"), ["Smartick_2026-12-04.pdf", "Smartick_dashboard.html"])

    def test_un_archivo_sin_fecha_sin_hermano_abre_su_tarjeta_por_hora(self):
        self.escribir(self.carpeta.ruta / "Smartick_dashboard.html", b"<html>demo</html>", self.T)
        ahora = self.T + 86400
        modulo_ciclo.agrupar_listos(self.listos([self.carpeta], ahora), [self.carpeta], self.estado, ahora)
        self.assertEqual(self.tarjetas(), ["smartick-20261204-2144"])

    def test_reservado_de_un_meta_inactivo_no_abre_tarjeta_antes_que_el_pdf(self):
        """Un meta anterior a DESDE queda ignorado, pero reserva su archivo: éste va a `asignar` como suelto y
        debe esperar a los sueltos con fecha igual que uno sin meta."""
        meta = {"id": "smartick-viejo", "tipo": "smartick", "titulo": "Smartick viejo",
                "fecha": "2026-10-01T21:44:00-06:00", "destinos": ["Familia Demo"],
                "archivos": ["Smartick_dashboard.html"], "pie": "demo", "confirmacion": False}
        self.escribir_meta(self.carpeta.ruta / "viejo.meta.json", meta, ts(2026, 10, 1, 21, 44))
        self.escribir(self.carpeta.ruta / "Smartick_2026-12-04.pdf", b"%PDF-demo", self.T)
        self.escribir(self.carpeta.ruta / "Smartick_dashboard.html", b"<html>demo</html>", self.T + 20)
        ahora = self.T + 86400
        modulo_ciclo.agrupar_listos(self.listos([self.carpeta], ahora), [self.carpeta], self.estado, ahora)
        self.assertEqual(self.tarjetas(), ["smartick-2026-12-04"])
        self.assertEqual(self.miembros_de("smartick-2026-12-04"), ["Smartick_2026-12-04.pdf", "Smartick_dashboard.html"])

    def test_clasificar_se_llama_una_vez_por_archivo(self):
        self.dos_archivos()
        ahora = self.T + 86400
        listos = self.listos([self.carpeta], ahora)
        with mock.patch.object(modulo_ciclo, "clasificar", wraps=modulo_ciclo.clasificar) as c:
            modulo_ciclo.agrupar_listos(listos, [self.carpeta], self.estado, ahora)
        self.assertEqual(c.call_count, 2)


class TestPayload(PruebaEnvio):
    def tarjeta(self, card_id="x-1", tipo="budget", miembros=(), **datos):
        base = {"titulo": "Título", "fecha": "2026-12-09T17:05:00-06:00", "variables": {"fecha": "9 de diciembre"},
                "persona": None, "pie": None, "texto_extra": None, "destinos": None, "kpi": None, "link": None,
                "confirmacion": False, "reemplaza": [], "archivos_meta": ["/interno"]}
        base.update(datos)
        t = ts(2026, 12, 9, 17, 5)
        self.estado.guardar_tarjeta(Tarjeta(card_id, tipo, None, t - 120, t, None, base))
        for n, mime in miembros:
            self.estado.poner_miembro(Miembro(card_id, n.lower(), n, "/ruta/" + n, sha(n.encode()), mime, len(n), t))
        return card_id

    def test_payload_invitacion_lleva_destino_persona(self):
        [salida] = self.carpetas("whatsapp_salida")
        self.escribir(salida.ruta / "Invitacion_Brindis_Ana_Perez.png", b"png", ts(2026, 12, 9, 17, 5))
        self.escribir(salida.ruta / "V3_Global_Subterritorios_X09.png", b"png2", ts(2026, 12, 9, 17, 5))
        self.ciclo([salida], ts(2026, 12, 9, 18, 0))
        [invitacion] = [i for i in self.tarjetas() if i.startswith("invitaciones")]
        [budget] = [i for i in self.tarjetas() if i.startswith("budget")]
        self.assertEqual(payload(invitacion, self.estado)["destinos"], ["Ana Perez"])
        self.assertIsNone(payload(budget, self.estado)["destinos"])

    def test_payload_con_los_destinos_del_meta(self):
        c = self.tarjeta(tipo="invitaciones", persona="Ana Perez", destinos=["Grupo A", "Grupo B"])
        self.assertEqual(payload(c, self.estado)["destinos"], ["Grupo A", "Grupo B"])

    def test_payload_campos(self):
        c = self.tarjeta(pie="Pie", texto_extra="Extra", kpi="K", link="https://example.com", confirmacion=True,
                         reemplaza=["viejo-1"], miembros=[("a.png", "image/png")])
        p = payload(c, self.estado)
        self.assertEqual(p["id"], "x-1")
        self.assertEqual(p["tipo"], "budget")
        self.assertEqual(p["titulo"], "Título")
        self.assertEqual(p["fecha"], "2026-12-09T17:05:00-06:00")
        self.assertEqual(p["generado"], "2026-12-09T17:03:00-06:00")  # primer_tiempo
        self.assertEqual((p["pie"], p["texto_extra"], p["kpi"], p["link"], p["confirmacion"]),
                         ("Pie", "Extra", "K", "https://example.com", True))
        self.assertIsNone(p["link_boton"])  # null: "Abrir dashboard"
        con_boton = self.tarjeta("x-3", link="https://example.com/rec", link_boton="Ver grabación")
        self.assertEqual(payload(con_boton, self.estado)["link_boton"], "Ver grabación")
        self.assertNotIn("acciones", p)  # sin acciones el campo no viaja: el Worker conserva las de antes
        acc = [{"texto": "Lista VIP", "estado": "listo"}]
        self.assertEqual(payload(self.tarjeta("x-4", acciones=acc), self.estado)["acciones"], acc)
        self.assertEqual(p["variables"], {"fecha": "9 de diciembre"})
        self.assertEqual(p["reemplaza"], ["viejo-1"])
        self.assertIsNone(payload(self.tarjeta("x-2"), self.estado)["pie"])  # null: el Worker usa la plantilla
        self.assertNotIn("archivos_meta", p)
        for opcional in ("estado_inicial", "en_bandeja", "importado", "miniatura"):
            self.assertNotIn(opcional, p)

    def test_payload_copia_lo_de_la_importacion_solo_si_esta(self):
        c = self.tarjeta(estado_inicial="reenviada", en_bandeja=False, importado=True)
        p = payload(c, self.estado)
        self.assertEqual((p["estado_inicial"], p["en_bandeja"], p["importado"]), ("reenviada", False, True))

    def test_payload_orden_de_archivos(self):
        c = self.tarjeta(miembros=[
            ("notas.txt", "text/plain"), ("10 x.png", "image/png"), ("tablero.html", "text/html"),
            ("2 x.png", "image/png"), ("01 Resumen.pdf", "application/pdf"), ("02 foto.jpg", "image/jpeg"),
            ("A.png", "image/png"), ("Corte.pdf", "application/pdf")])
        self.assertEqual([a["nombre"] for a in payload(c, self.estado)["archivos"]],
                         ["02 foto.jpg", "2 x.png", "10 x.png", "A.png", "01 Resumen.pdf", "Corte.pdf",
                          "tablero.html", "notas.txt"])

    def test_payload_recorta_el_titulo_a_200_unidades_utf16_sin_partir_un_par_sustituto(self):
        # El Worker responde 400 a un título de más de 200: un `otros` de nombre largo quedaría así para siempre.
        largo = self.tarjeta("x-largo", titulo="a" * 210)
        self.assertEqual(payload(largo, self.estado)["titulo"], "a" * 200)
        # 😀 cuenta 2 unidades: con 199 antes no cabe entero y no se parte.
        partido = self.tarjeta("x-par", titulo="a" * 199 + "😀b")
        self.assertEqual(payload(partido, self.estado)["titulo"], "a" * 199)
        justo = self.tarjeta("x-justo", titulo="a" * 198 + "😀b")
        self.assertEqual(payload(justo, self.estado)["titulo"], "a" * 198 + "😀")
        corto = self.tarjeta("x-corto", titulo="Corte budget miércoles")
        self.assertEqual(payload(corto, self.estado)["titulo"], "Corte budget miércoles")

    def test_payload_con_miniatura(self):
        c = self.tarjeta(miembros=[("a.png", "image/png")])
        self.assertEqual(payload(c, self.estado, "ab" * 32)["miniatura"], {"sha256": "ab" * 32})


class TestMiniaturas(PruebaEnvio):
    def test_miniatura_de_pdf_es_png_de_480(self):
        pdf = self.pdf_de(self.tmp / "reporte.pdf")
        datos = miniatura(pdf)
        self.assertEqual(datos[:8], b"\x89PNG\r\n\x1a\n")
        self.assertEqual(max(medidas_png(datos)), 480)

    def test_miniatura_de_png_grande_baja_a_480(self):
        ruta = self.escribir(self.tmp / "grande.png", png_de(1200, 600))
        self.assertEqual(medidas_png(miniatura(ruta)), (480, 240))

    def test_html_y_texto_no_llevan_miniatura(self):
        for nombre in ("tablero.html", "notas.txt"):
            self.assertIsNone(miniatura(self.escribir(self.tmp / nombre, b"<p>x</p>")))

    def test_si_sips_falla_no_hay_miniatura_y_se_registra_una_vez(self):
        roto = self.escribir(self.tmp / "roto.pdf", b"no es un pdf")
        with self.assertLogs("chasep", "INFO") as registro:
            self.assertIsNone(miniatura(roto))
            self.assertIsNone(miniatura(roto))
        errores = [l for l in registro.output if l.startswith("ERROR:")]
        self.assertEqual(len(errores), 1)
        self.assertIn("roto.pdf", errores[0])

    def test_sips_no_deja_restos(self):
        import tempfile
        antes = set(Path(tempfile.gettempdir()).iterdir())
        miniatura(self.pdf_de(self.tmp / "r.pdf"))
        with self.assertLogs("chasep", "ERROR"):
            miniatura(self.escribir(self.tmp / "roto.pdf", b"no es un pdf"))
        # `self.tmp` es de la prueba y se borra al final; lo demás de /tmp debe quedar igual.
        self.assertEqual(set(Path(tempfile.gettempdir()).iterdir()) - antes - {self.tmp}, set())


class TestPlist(unittest.TestCase):
    def test_plist_de_launchd(self):
        with open(RAIZ_REPO / "watcher/com.chasep.reportes.watcher.plist", "rb") as f:
            p = plistlib.load(f)
        raiz = "/Users/alejandrosepulveda/chasep-app"
        self.assertEqual(p["Label"], "com.chasep.reportes.watcher")
        self.assertEqual(p["ProgramArguments"], ["/usr/bin/python3", raiz + "/watcher/chasep_watcher.py"])
        self.assertEqual(p["WorkingDirectory"], raiz)
        self.assertIs(p["RunAtLoad"], True)
        self.assertIs(p["KeepAlive"], True)
        self.assertEqual(p["ThrottleInterval"], 30)
        self.assertEqual(p["StandardOutPath"], raiz + "/estado/launchd.log")
        self.assertEqual(p["StandardErrorPath"], raiz + "/estado/launchd.log")


if __name__ == "__main__":
    unittest.main()
