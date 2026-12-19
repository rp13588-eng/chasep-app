"""Chrome al frente en el portal Hycite: qué corre en la Mac, la orden de la app y la tarjeta del portal.

Ninguna de estas pruebas abre Chrome: `abrir_portal` se prueba con un `correr` falso y lo demás con el doble
que pone `PruebaWatcher`."""
import dataclasses
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import chasep_watcher  # noqa: E402
import portal  # noqa: E402
import tipos  # noqa: E402
from ciclo import ciclo  # noqa: E402
from cliente import ClienteAPI  # noqa: E402
from constantes import ESPERA_ENVIO_S  # noqa: E402
from portal import abrir_portal as abrir_de_verdad  # noqa: E402  (antes de que la base lo cambie por el doble)
from servidor_falso import TOKEN_DE_PRUEBA, PruebaEnvio  # noqa: E402
from util import PruebaWatcher  # noqa: E402


class Corredor:
    """Hace de `subprocess.run`: contesta al guion de AppleScript como se le diga y anota cada llamada."""

    def __init__(self, salida="al-frente", codigo=0, falla=None):
        self.salida, self.codigo, self.falla, self.llamadas = salida, codigo, falla, []

    def __call__(self, args, **kw):
        self.llamadas.append((list(args), kw))
        if args[0].endswith("osascript"):
            if self.falla is not None:
                raise self.falla
            return SimpleNamespace(returncode=self.codigo, stdout=self.salida + "\n", stderr="")
        return SimpleNamespace(returncode=0, stdout="", stderr="")

    @property
    def programas(self):
        return [Path(a[0]).name for a, _ in self.llamadas]


class TestAbrirPortal(PruebaWatcher):
    def test_si_ya_hay_pestana_solo_la_trae_al_frente(self):
        c = Corredor("al-frente")
        self.assertEqual(abrir_de_verdad(c), "pestaña al frente")
        self.assertEqual(c.programas, ["osascript"])

    def test_sin_pestana_abre_una_en_el_perfil_de_las_tareas(self):
        c = Corredor("sin-pestana")
        self.assertEqual(abrir_de_verdad(c), "pestaña nueva (no había pestaña)")
        self.assertEqual(c.programas, ["osascript", "open"])
        self.assertEqual(c.llamadas[1][0], ["/usr/bin/open", "-na", "Google Chrome", "--args",
                                            "--profile-directory=Default", "https://distributors.hycite.com"])
        self.assertTrue(c.llamadas[1][1]["check"])

    def test_sin_permiso_de_macos_abre_una_nueva(self):
        c = Corredor(codigo=1)
        self.assertEqual(abrir_de_verdad(c), "pestaña nueva (sin permiso para controlar Chrome)")
        self.assertEqual(c.programas, ["osascript", "open"])

    def test_si_el_permiso_sigue_sin_contestar_no_se_queda_esperando(self):
        c = Corredor(falla=subprocess.TimeoutExpired("osascript", 60))
        self.assertEqual(abrir_de_verdad(c), "pestaña nueva (el permiso de macOS sigue sin contestar)")
        self.assertEqual(c.llamadas[0][1]["timeout"], portal.TIEMPO_GUION_S)

    def test_el_guion_no_recarga_ni_cambia_ninguna_pestana(self):
        g = portal.GUION
        for prohibido in ("reload", "set URL", "close", "execute", "delete", "make new"):
            self.assertNotIn(prohibido, g)
        self.assertIn("is not running", g)           # Chrome cerrado: no se lanza desde el guion
        self.assertIn("distributors.hycite.com", g)
        self.assertIn("auth.hycite.com", g)            # la página de inicio de sesión también cuenta

    def test_si_tampoco_se_pudo_abrir_la_falla_se_anota_y_no_se_propaga(self):
        def truena():
            raise OSError("no hay open")
        with self.assertLogs("chasep", "ERROR") as registro:
            self.assertTrue(portal.al_ver_tarjeta(self.estado, "portal-2026-12-14", truena))
        self.assertIn("PORTAL tarjeta portal-2026-12-14: no se pudo abrir Chrome", registro.output[0])


class TestTarjetaDelPortal(PruebaEnvio):
    def setUp(self):
        super().setUp()
        self.estado.poner_marca("importacion_hecha", "1")
        [self.salida] = [dataclasses.replace(c, ruta=self.tmp / "reportes_salida") for c in tipos.VIGILADAS]

    def dejar(self, card_id, tipo="portal"):
        meta = {"id": card_id, "tipo": tipo, "titulo": "🔐 Entra al portal Hycite", "fecha": "2026-12-14T09:30:00-06:00",
                "archivos": [], "kpi": "Para CHASEP interno y Compras · ya está abierto en la Mac mini"}
        self.escribir_meta(self.salida.ruta / card_id / ("%s.meta.json" % card_id), meta, None)

    def correr_ciclos(self):
        import time
        ahora = time.time()
        ciclo([self.salida], self.estado, self.cliente, ahora)
        ciclo([self.salida], self.estado, self.cliente, ahora + 11)
        ciclo([self.salida], self.estado, self.cliente, ahora + 11 + ESPERA_ENVIO_S + 1)

    def test_chrome_se_abre_antes_de_mandar_la_tarjeta_y_una_sola_vez(self):
        antes = []
        self._abrir_portal_falso = lambda *a, **k: antes.append(len(self.srv.de("POST"))) or "pestaña de prueba"
        with mock_portal(self):
            self.dejar("portal-2026-12-14")
            with self.assertLogs("chasep", "INFO") as registro:
                self.correr_ciclos()
        self.assertEqual(antes, [0])                                   # todavía no salía el POST /ingest
        self.assertEqual([p.json()["id"] for p in self.srv.de("POST")], ["portal-2026-12-14"])
        self.assertTrue(any("PORTAL tarjeta portal-2026-12-14: pestaña de prueba" in r for r in registro.output))
        self.assertFalse(portal.al_ver_tarjeta(self.estado, "portal-2026-12-14"))   # un reintento no lo repite

    def test_la_de_otro_dia_vuelve_a_abrir_y_las_demas_tarjetas_no(self):
        self.dejar("portal-2026-12-14")
        self.dejar("avisos-compras-2026-12-14-1752", tipo="avisos")
        with self.assertLogs("chasep", "INFO"):
            self.correr_ciclos()
        self.assertEqual(len(self.portal_abierto), 1)
        self.dejar("portal-2026-12-15")
        with self.assertLogs("chasep", "INFO"):
            self.correr_ciclos()
        self.assertEqual(len(self.portal_abierto), 2)


def mock_portal(prueba):
    """Vuelve a poner el doble de `abrir_portal` leyendo `prueba._abrir_portal_falso` en cada llamada."""
    from unittest import mock
    return mock.patch.object(portal, "abrir_portal", side_effect=lambda *a, **k: prueba._abrir_portal_falso(*a, **k))


class TestOrdenDeLaApp(PruebaEnvio):
    def test_el_cliente_la_pide_con_su_token(self):
        self.assertEqual(self.cliente.orden_portal(), {"pedido": None, "hace_s": None})
        [p] = self.srv.de("GET")
        self.assertEqual(p.ruta, "/ingest/portal")
        self.assertEqual(p.headers["Authorization"], "Bearer " + TOKEN_DE_PRUEBA)
        self.assertEqual(p.headers["User-Agent"], "chasep-watcher/1.0")

    def test_sin_orden_no_abre(self):
        self.assertFalse(portal.revisar_orden(self.cliente, self.estado))
        self.assertEqual(self.portal_abierto, [])

    def test_una_orden_nueva_y_reciente_abre_una_sola_vez(self):
        self.srv.orden_portal = {"pedido": "2026-12-14T15:30:00.000Z", "hace_s": 3}
        with self.assertLogs("chasep", "INFO") as registro:
            self.assertTrue(portal.revisar_orden(self.cliente, self.estado))
        self.assertIn("PORTAL orden de la app: pestaña de prueba", registro.output[0])
        self.assertFalse(portal.revisar_orden(self.cliente, self.estado))
        self.assertFalse(portal.revisar_orden(self.cliente, self.estado))
        self.assertEqual(len(self.portal_abierto), 1)
        self.srv.orden_portal = {"pedido": "2026-12-14T15:42:00.000Z", "hace_s": 0}
        with self.assertLogs("chasep", "INFO"):
            self.assertTrue(portal.revisar_orden(self.cliente, self.estado))
        self.assertEqual(len(self.portal_abierto), 2)

    def test_una_orden_vieja_no_abre_y_no_se_vuelve_a_mirar(self):
        self.srv.orden_portal = {"pedido": "2026-12-14T15:30:00.000Z", "hace_s": 600}
        with self.assertLogs("chasep", "INFO") as registro:
            self.assertFalse(portal.revisar_orden(self.cliente, self.estado))
        self.assertIn("vencida", registro.output[0])
        self.assertFalse(portal.revisar_orden(self.cliente, self.estado))
        self.assertEqual(self.portal_abierto, [])

    def test_una_respuesta_rara_no_abre(self):
        for rara in ({"pedido": "2026-12-14T15:30:00.000Z"}, {"pedido": "2026-12-14T15:31:00.000Z", "hace_s": "3"},
                     {"pedido": "2026-12-14T15:32:00.000Z", "hace_s": True}, {"pedido": 7, "hace_s": 1}, {}):
            self.srv.orden_portal = rara
            portal.revisar_orden(self.cliente, self.estado)
        self.assertEqual(self.portal_abierto, [])

    def test_un_worker_sin_la_ruta_no_es_un_error(self):
        self.srv.orden_portal = None
        self.assertFalse(portal.revisar_orden(self.cliente, self.estado))

    def test_sin_red_no_abre_y_lo_dice_una_sola_vez(self):
        sin_red = ClienteAPI(self.srv.puerto_cerrado(), TOKEN_DE_PRUEBA, timeout=2)
        with self.assertLogs("chasep", "INFO") as registro:
            self.assertFalse(portal.revisar_orden(sin_red, self.estado))
            self.assertFalse(portal.revisar_orden(sin_red, self.estado))
        self.assertEqual(len(registro.output), 1)
        self.assertIn("PORTAL no pude leer la orden", registro.output[0])
        self.assertNotIn(TOKEN_DE_PRUEBA, registro.output[0])


class Parar:
    """Hace de `Bandera`: anota cada espera y se activa en la vuelta que se le diga."""

    def __init__(self, en=None):
        self.esperas, self.en = [], en

    def wait(self, s):
        self.esperas.append(s)
        return self.en is not None and len(self.esperas) >= self.en


class TestEsperar(PruebaWatcher):
    def test_sin_orden_es_una_sola_pausa(self):
        p = Parar()
        self.assertFalse(chasep_watcher.esperar(p, 15))
        self.assertEqual(p.esperas, [15])

    def test_con_orden_la_mira_cada_5_s_dentro_de_la_pausa(self):
        p, vistas = Parar(), []
        self.assertFalse(chasep_watcher.esperar(p, 15, lambda: vistas.append(1)))
        self.assertEqual((p.esperas, len(vistas)), ([5, 5, 5], 3))

    def test_si_se_pide_parar_sale_en_ese_tramo(self):
        p, vistas = Parar(en=2), []
        self.assertTrue(chasep_watcher.esperar(p, 15, lambda: vistas.append(1)))
        self.assertEqual((p.esperas, len(vistas)), ([5, 5], 2))

    def test_una_falla_al_mirar_la_orden_no_rompe_la_pausa(self):
        def truena():
            raise RuntimeError("algo raro")
        p = Parar()
        with self.assertLogs("chasep", "ERROR"):
            self.assertFalse(chasep_watcher.esperar(p, 10, truena))
        self.assertEqual(p.esperas, [5, 5])

    def test_el_watcher_arranca_mirando_la_orden(self):
        import inspect
        self.assertIn("_ordenes(cliente, estado)", inspect.getsource(chasep_watcher.main))
        self.assertIn("portal.revisar_orden(cliente, estado)", inspect.getsource(chasep_watcher._ordenes))


class TestOrdenContadaAlWorker(PruebaEnvio):
    """Cada orden se le cuenta al Worker: qué se hizo con Chrome. Sin red, se cuenta en la siguiente vuelta."""

    PEDIDO = "2026-12-19T16:30:00.000Z"

    def resultados(self):
        return [p.json() for p in self.srv.de("POST") if p.ruta == "/ingest/portal/resultado"]

    def test_al_frente_sin_corte(self):
        self.srv.orden_portal = {"pedido": self.PEDIDO, "hace_s": 2}
        with self.assertLogs("chasep", "INFO"):
            portal.revisar_orden(self.cliente, self.estado)
        self.assertEqual(self.resultados(), [{"pedido": self.PEDIDO, "portal": "al_frente", "portal_detalle": None}])
        [p] = [p for p in self.srv.de("POST") if p.ruta == "/ingest/portal/resultado"]
        self.assertEqual(p.headers["Authorization"], "Bearer " + TOKEN_DE_PRUEBA)

    def test_pestana_nueva_lleva_su_motivo_y_un_error_tambien(self):
        self.srv.orden_portal = {"pedido": self.PEDIDO, "hace_s": 2}
        with self.assertLogs("chasep", "INFO"):
            portal.revisar_orden(self.cliente, self.estado, abrir=lambda: "pestaña nueva (sin permiso para controlar Chrome)")
        self.assertEqual(self.resultados()[-1]["portal_detalle"], "sin permiso para controlar Chrome")
        self.assertEqual(self.resultados()[-1]["portal"], "nueva")

        def truena():
            raise OSError("no hay Chrome")
        self.srv.orden_portal = {"pedido": "2026-12-19T16:31:00.000Z", "hace_s": 2}
        with self.assertLogs("chasep", "INFO"):
            portal.revisar_orden(self.cliente, self.estado, abrir=truena)
        self.assertEqual((self.resultados()[-1]["portal"], self.resultados()[-1]["portal_detalle"]), ("error", "OSError: no hay Chrome"))

    def test_una_orden_vencida_se_cuenta_como_vencida(self):
        self.srv.orden_portal = {"pedido": self.PEDIDO, "hace_s": 600, "corte": True}
        with self.assertLogs("chasep", "INFO"):
            portal.revisar_orden(self.cliente, self.estado)
        self.assertEqual(self.resultados(), [{"pedido": self.PEDIDO, "portal": "vencida"}])

    def test_sin_red_al_contarlo_se_cuenta_en_la_siguiente_vuelta(self):
        self.srv.guion_resultado = [(503, {"error": "ocupado"})]
        self.srv.orden_portal = {"pedido": self.PEDIDO, "hace_s": 2}
        with self.assertLogs("chasep", "INFO"):
            portal.revisar_orden(self.cliente, self.estado)
        self.assertEqual(len(self.resultados()), 1)  # el intento que recibió 503
        portal.revisar_orden(self.cliente, self.estado)
        self.assertEqual(len(self.resultados()), 2)
        self.assertEqual(self.resultados()[1]["portal"], "al_frente")
        portal.revisar_orden(self.cliente, self.estado)
        self.assertEqual(len(self.resultados()), 2)

    def test_un_rechazo_se_registra_y_se_olvida_y_un_worker_sin_la_ruta_no_es_error(self):
        self.srv.guion_resultado = [(400, {"error": "portal desconocido"})]
        self.srv.orden_portal = {"pedido": self.PEDIDO, "hace_s": 2}
        with self.assertLogs("chasep", "INFO") as r:
            portal.revisar_orden(self.cliente, self.estado)
        self.assertTrue(any("no pude contarle al Worker" in x and "portal desconocido" in x for x in r.output))
        portal.revisar_orden(self.cliente, self.estado)
        self.assertEqual(len(self.resultados()), 1)
        self.srv.guion_resultado = [(404, {"error": "no existe"})]
        self.srv.orden_portal = {"pedido": "2026-12-19T16:31:00.000Z", "hace_s": 2}
        with self.assertLogs("chasep", "INFO") as r:
            portal.revisar_orden(self.cliente, self.estado)
        self.assertFalse(any("no pude contarle" in x for x in r.output))
