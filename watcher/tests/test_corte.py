"""El corte del portal pedido desde la app y el aviso de la sesión de Claude. Nada corre Claude de verdad:
`correr` es un doble y las rutas apuntan a la carpeta temporal (`PruebaWatcher`)."""
import json
import os
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import corte  # noqa: E402
import portal  # noqa: E402
from servidor_falso import PruebaEnvio  # noqa: E402
from util import PruebaWatcher  # noqa: E402

TAREA = "trig_0123456789abcdefABCD"


class Claude:
    """Hace de `subprocess.run` para el binario de Claude: contesta lo que se le diga y anota cada llamada."""

    def __init__(self, salida="ARRANCADA"):
        self.salida, self.llamadas = salida, []

    def __call__(self, args, **kw):
        self.llamadas.append((list(args), kw))
        return SimpleNamespace(returncode=0, stdout=self.salida, stderr="")


def instalar_claude(raiz: Path, version: str = "2.1.341") -> Path:
    c = raiz / version / "abc123/claude.app/Contents/MacOS/claude"
    c.parent.mkdir(parents=True)
    c.write_text("#!/bin/sh\n")
    os.chmod(c, 0o755)
    return c


class TestPedirCorte(PruebaWatcher):
    def setUp(self):
        super().setUp()
        (self.tmp / "estado").mkdir(exist_ok=True)
        self.claude = Claude()

    def configurar(self, tarea=TAREA):
        corte.CONFIG.write_text(json.dumps({"tarea": tarea}))

    def test_sin_config_no_pide_nada(self):
        instalar_claude(corte.CARPETA_CLAUDE)
        with self.assertLogs("chasep", "INFO") as r:
            self.assertEqual(corte.pedir(self.estado, correr=self.claude, en_hilo=False), "sin-config")
        self.assertIn("falta portal-corte.json", r.output[0])
        self.assertEqual(self.claude.llamadas, [])

    def test_un_id_raro_en_la_config_no_cuenta(self):
        instalar_claude(corte.CARPETA_CLAUDE)
        self.configurar("trig_x; rm -rf /")
        with self.assertLogs("chasep", "INFO"):
            self.assertEqual(corte.pedir(self.estado, correr=self.claude, en_hilo=False), "sin-config")

    def test_pide_con_solo_remotetrigger_deja_la_hora_y_no_repite_en_10_min(self):
        c = instalar_claude(corte.CARPETA_CLAUDE)
        self.configurar()
        with self.assertLogs("chasep", "INFO") as r:
            self.assertEqual(corte.pedir(self.estado, ahora=1000.0, correr=self.claude, en_hilo=False), "pedido")
        self.assertIn("CORTE pedido a la tarea: ARRANCADA", r.output[-1])
        [(args, kw)] = self.claude.llamadas
        self.assertEqual(args[0], str(c))
        self.assertEqual(args[args.index("--allowedTools") + 1], "RemoteTrigger")
        self.assertEqual(args[args.index("--tools") + 1], "RemoteTrigger")      # ninguna otra herramienta
        self.assertEqual(args[args.index("--permission-mode") + 1], "auto")      # sin él, run pide aprobación
        self.assertIn(TAREA, args[args.index("-p") + 1])
        self.assertNotIn("PATH", {k for k in kw["env"] if k not in ("PATH",)} - {"HOME", "USER", "LANG"})
        self.assertEqual(set(kw["env"]), {"HOME", "USER", "PATH", "LANG"})
        self.assertIn("pedido", json.loads(corte.PEDIDO.read_text()))
        with self.assertLogs("chasep", "INFO") as r:
            self.assertEqual(corte.pedir(self.estado, ahora=1000.0 + 300, correr=self.claude, en_hilo=False), "reciente")
        self.assertEqual(len(self.claude.llamadas), 1)
        self.assertEqual(corte.pedir(self.estado, ahora=1000.0 + 601, correr=self.claude, en_hilo=False), "pedido")
        self.assertEqual(len(self.claude.llamadas), 2)

    def test_si_la_tarea_ya_corre_solo_lo_anota(self):
        instalar_claude(corte.CARPETA_CLAUDE)
        self.configurar()
        with self.assertLogs("chasep", "INFO") as r:
            corte.pedir(self.estado, correr=Claude("Hay una corrida trabajando. YA CORRE"), en_hilo=False)
        self.assertIn("YA CORRE", r.output[-1])

    def test_una_respuesta_de_error_se_registra_como_error(self):
        instalar_claude(corte.CARPETA_CLAUDE)
        self.configurar()
        with self.assertLogs("chasep", "ERROR") as r:
            corte.pedir(self.estado, correr=Claude("ERROR no autorizado"), en_hilo=False)
        self.assertIn("ERROR no autorizado", r.output[-1])

    def test_sin_claude_instalado_no_marca_el_pedido(self):
        self.configurar()
        with self.assertLogs("chasep", "ERROR"):
            self.assertEqual(corte.pedir(self.estado, correr=self.claude, en_hilo=False), "sin-claude")
        self.assertIsNone(self.estado.marca(corte.MARCA_PEDIDO))
        self.assertFalse(corte.PEDIDO.exists())

    def test_usa_el_claude_de_la_version_mas_nueva(self):
        instalar_claude(corte.CARPETA_CLAUDE, "2.1.99")
        nuevo = instalar_claude(corte.CARPETA_CLAUDE, "2.1.341")
        self.assertEqual(corte.binario(), nuevo)


class TestOrdenConCorte(PruebaEnvio):
    def test_la_orden_con_corte_abre_el_portal_y_pide_el_corte_una_vez(self):
        pedidos = []
        self.srv.orden_portal = {"pedido": "2026-12-14T15:30:00.000Z", "hace_s": 2, "corte": True}
        with self.assertLogs("chasep", "INFO"):
            self.assertTrue(portal.revisar_orden(self.cliente, self.estado, pedir_corte=pedidos.append))
        self.assertFalse(portal.revisar_orden(self.cliente, self.estado, pedir_corte=pedidos.append))
        self.assertEqual(len(self.portal_abierto), 1)
        self.assertEqual(pedidos, [self.estado])

    def test_la_orden_sin_corte_solo_abre(self):
        pedidos = []
        self.srv.orden_portal = {"pedido": "2026-12-14T15:30:00.000Z", "hace_s": 2, "corte": False}
        with self.assertLogs("chasep", "INFO"):
            portal.revisar_orden(self.cliente, self.estado, pedir_corte=pedidos.append)
        self.assertEqual(pedidos, [])

    def test_una_orden_vencida_no_pide_el_corte(self):
        pedidos = []
        self.srv.orden_portal = {"pedido": "2026-12-14T15:30:00.000Z", "hace_s": 900, "corte": True}
        with self.assertLogs("chasep", "INFO"):
            portal.revisar_orden(self.cliente, self.estado, pedir_corte=pedidos.append)
        self.assertEqual(pedidos, [])

    def test_si_falla_el_pedido_el_portal_ya_quedo_abierto(self):
        def falla(_):
            raise RuntimeError("sin red")
        self.srv.orden_portal = {"pedido": "2026-12-14T15:30:00.000Z", "hace_s": 2, "corte": True}
        with self.assertLogs("chasep", "INFO") as r:
            self.assertTrue(portal.revisar_orden(self.cliente, self.estado, pedir_corte=falla))
        self.assertTrue(any("CORTE no se pudo pedir" in x for x in r.output))
        self.assertEqual(len(self.portal_abierto), 1)


class TestSesionDeClaude(PruebaEnvio):
    AHORA = datetime(2026, 12, 14, 18, 0, tzinfo=timezone.utc)

    def setUp(self):
        super().setUp()
        (self.tmp / "estado").mkdir(exist_ok=True)
        corte.CONFIG.write_text(json.dumps({"tarea": TAREA}))
        instalar_claude(corte.CARPETA_CLAUDE)

    def estado_claude(self, vence, logged=True):
        return Claude(json.dumps({"loggedIn": logged, "loginExpiresAt": vence}))

    def test_lejos_de_vencer_no_avisa_y_revisa_una_vez_al_dia(self):
        c = self.estado_claude((self.AHORA + timedelta(days=20)).isoformat())
        self.assertIsNone(corte.revisar_sesion(self.cliente, self.estado, self.AHORA, correr=c))
        self.assertIsNone(corte.revisar_sesion(self.cliente, self.estado, self.AHORA + timedelta(hours=2), correr=c))
        self.assertEqual(len(c.llamadas), 1)
        self.assertEqual(self.srv.de("POST"), [])

    def test_a_3_dias_deja_un_aviso_con_el_comando(self):
        c = self.estado_claude((self.AHORA + timedelta(days=2)).isoformat().replace("+00:00", "Z"))
        with self.assertLogs("chasep", "INFO"):
            card = corte.revisar_sesion(self.cliente, self.estado, self.AHORA, correr=c)
        self.assertEqual(card, "avisos-claude-sesion-2026-12-14")
        [p] = self.srv.de("POST")
        cuerpo = json.loads(p.cuerpo)
        self.assertEqual(cuerpo["tipo"], "avisos")
        self.assertIn("vence el 16-12-2026", cuerpo["pie"])
        self.assertIn("auth login", cuerpo["pie"])
        self.assertNotIn(str(Path.home()), cuerpo["pie"])

    def test_sin_sesion_avisa_que_ya_vencio(self):
        c = self.estado_claude(None, logged=False)
        with self.assertLogs("chasep", "INFO"):
            corte.revisar_sesion(self.cliente, self.estado, self.AHORA, correr=c)
        self.assertIn("ya venció", json.loads(self.srv.de("POST")[0].cuerpo)["pie"])

    def test_sin_config_del_corte_no_revisa(self):
        corte.CONFIG.unlink()
        c = self.estado_claude(None, logged=False)
        self.assertIsNone(corte.revisar_sesion(self.cliente, self.estado, self.AHORA, correr=c))
        self.assertEqual(c.llamadas, [])


class TestRespuestaDeLaTarea(PruebaWatcher):
    """Lo que contestó la tarea se le cuenta al Worker con `avisar(codigo, detalle)`."""

    def setUp(self):
        super().setUp()
        (self.tmp / "estado").mkdir(exist_ok=True)

    def configurar(self, tarea=TAREA):
        corte.CONFIG.write_text(json.dumps({"tarea": tarea}))

    def pedir_con(self, claude):
        if corte.binario() is None:
            instalar_claude(corte.CARPETA_CLAUDE)
        self.configurar()
        avisos = []
        with self.assertLogs("chasep", "INFO"):
            corte.pedir(self.estado, correr=claude, en_hilo=False, avisar=lambda *a: avisos.append(a))
        return avisos

    def test_arrancada_y_ya_corre(self):
        self.assertEqual(self.pedir_con(Claude("ARRANCADA")), [("arrancada", None)])
        self.estado.poner_marca(corte.MARCA_PEDIDO, "")
        self.assertEqual(self.pedir_con(Claude("YA CORRE")), [("ya_corre", None)])

    def test_un_error_lleva_su_motivo(self):
        self.assertEqual(self.pedir_con(Claude("ERROR no autorizado")), [("error", "ERROR no autorizado")])

    def test_si_claude_no_contesta_es_error(self):
        def lento(*a, **k):
            raise subprocess.TimeoutExpired("claude", 240)
        self.assertEqual(self.pedir_con(lento), [("error", "Claude no contestó en 240 s")])

    def test_una_falla_al_contarlo_no_rompe_nada(self):
        instalar_claude(corte.CARPETA_CLAUDE)
        self.configurar()

        def truena(*a):
            raise RuntimeError("x")
        with self.assertLogs("chasep", "INFO") as r:
            self.assertEqual(corte.pedir(self.estado, correr=Claude(), en_hilo=False, avisar=truena), "pedido")
        self.assertTrue(any("no pude anotar la respuesta" in x for x in r.output))


class TestOrdenContada(PruebaEnvio):
    """Lo que la Mac hizo con una orden con corte llega al Worker, primero lo inmediato y luego lo de la tarea."""

    PEDIDO = "2026-12-19T16:30:00.000Z"

    def resultados(self):
        return [p.json() for p in self.srv.de("POST") if p.ruta == "/ingest/portal/resultado"]

    def test_portal_al_frente_y_corte_arrancado(self):
        def pedir(estado, avisar):
            avisar("arrancada")  # como si la tarea contestara en seguida
            return "pedido"
        self.srv.orden_portal = {"pedido": self.PEDIDO, "hace_s": 2, "corte": True}
        with mock.patch.object(corte, "pedir", side_effect=pedir), self.assertLogs("chasep", "INFO"):
            self.assertTrue(portal.revisar_orden(self.cliente, self.estado))
        [r] = self.resultados()
        # El "pedido" que llega después no tapa lo que la tarea ya contestó.
        self.assertEqual(r, {"pedido": self.PEDIDO, "portal": "al_frente", "portal_detalle": None,
                             "corte": "arrancada", "corte_detalle": None})

    def test_lo_de_la_tarea_llega_en_la_siguiente_vuelta(self):
        avisos = []

        def pedir(estado, avisar):
            avisos.append(avisar)
            return "pedido"
        self.srv.orden_portal = {"pedido": self.PEDIDO, "hace_s": 2, "corte": True}
        with mock.patch.object(corte, "pedir", side_effect=pedir), self.assertLogs("chasep", "INFO"):
            portal.revisar_orden(self.cliente, self.estado)
        self.assertEqual(self.resultados()[0]["corte"], "pedido")
        avisos[0]("error", "ERROR no autorizado")  # desde el hilo de Claude
        portal.revisar_orden(self.cliente, self.estado)
        self.assertEqual(self.resultados()[1], {"pedido": self.PEDIDO, "corte": "error", "corte_detalle": "ERROR no autorizado"})
        portal.revisar_orden(self.cliente, self.estado)
        self.assertEqual(len(self.resultados()), 2)

    def test_sin_config_o_sin_claude_es_error_con_motivo(self):
        for hecho, motivo in (("sin-config", "falta estado/portal-corte.json en la Mac mini"),
                              ("sin-claude", "no encontré Claude Code en la Mac mini")):
            self.srv.orden_portal = {"pedido": hecho, "hace_s": 1, "corte": True}
            with self.assertLogs("chasep", "INFO"):
                portal.revisar_orden(self.cliente, self.estado, pedir_corte=lambda _e, h=hecho: h)
            r = self.resultados()[-1]
            self.assertEqual((r["corte"], r["corte_detalle"]), ("error", motivo))

    def test_si_truena_el_pedido_se_cuenta_como_error(self):
        def falla(_):
            raise RuntimeError("sin red")
        self.srv.orden_portal = {"pedido": self.PEDIDO, "hace_s": 2, "corte": True}
        with self.assertLogs("chasep", "INFO"):
            portal.revisar_orden(self.cliente, self.estado, pedir_corte=falla)
        r = self.resultados()[0]
        self.assertEqual((r["portal"], r["corte"], r["corte_detalle"]), ("al_frente", "error", "RuntimeError: sin red"))
