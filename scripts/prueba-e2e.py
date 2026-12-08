#!/usr/bin/env python3
"""Prueba de punta a punta en un entorno de prueba: meta.json → watcher → Worker → tarjeta → aviso.

Todo vive en una carpeta temporal que se borra al terminar: un Worker local (`wrangler dev`) con su propio
D1 y R2, el watcher de verdad vigilando una carpeta temporal y un receptor local que hace de servicio de push.
No toca producción, ni `~/Claude`, ni el estado del watcher real, ni el Llavero, ni `worker/.dev.vars`: el
token de ingesta y las llaves del aviso se inventan en cada corrida. No llega nada al iPhone.
Se corre ANTES de publicar:

    python3 scripts/prueba-e2e.py

Sale con 0 si la tarjeta quedó en el Worker local con su archivo y el aviso llegó al receptor con su título.
"""
import base64
import hashlib
import http.server
import json
import os
import shutil
import signal
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
import zlib
from dataclasses import replace
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
WORKER = REPO / "worker"
BD = "chasep-reportes"
CARD = "prueba-e2e-" + time.strftime("%Y-%m-%d")
TITULO = "Prueba de punta a punta"
KPI = "Entorno de prueba · no es un reporte"

_LLAVES = """const c=require('crypto');const e=c.createECDH('prime256v1');e.generateKeys();
console.log(JSON.stringify({pub:e.getPublicKey('base64url'),priv:e.getPrivateKey('base64url'),
auth:c.randomBytes(16).toString('base64url')}))"""

# Las llaves VAPID del Worker de prueba (la privada, en JWK, como la espera el Worker).
_VAPID = """const c=require('crypto');const {privateKey:k}=c.generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const j=k.export({format:'jwk'});const b=(s)=>Buffer.from(s,'base64url');
console.log(JSON.stringify({privada:JSON.stringify(j),
publica:Buffer.concat([Buffer.from([4]),b(j.x),b(j.y)]).toString('base64url')}))"""

# Descifra un aviso Web Push (RFC 8291, aes128gcm) con la llave privada del "equipo" de prueba.
_DESCIFRAR = """const c=require('crypto');const i=JSON.parse(require('fs').readFileSync(0,'utf8'));
const b=Buffer.from(i.cuerpo,'base64'),salt=b.subarray(0,16),n=b[20],as=b.subarray(21,21+n),ct=b.subarray(21+n);
const e=c.createECDH('prime256v1');e.setPrivateKey(Buffer.from(i.priv,'base64url'));
const ua=e.getPublicKey(),sec=e.computeSecret(as),t=(s)=>Buffer.from(s);
const h=(ikm,sal,info,l)=>Buffer.from(c.hkdfSync('sha256',ikm,sal,info,l));
const ikm=h(sec,Buffer.from(i.auth,'base64url'),Buffer.concat([t('WebPush: info\\0'),ua,as]),32);
const d=c.createDecipheriv('aes-128-gcm',h(ikm,salt,t('Content-Encoding: aes128gcm\\0'),16),
  h(ikm,salt,t('Content-Encoding: nonce\\0'),12));
d.setAuthTag(ct.subarray(ct.length-16));
const p=Buffer.concat([d.update(ct.subarray(0,ct.length-16)),d.final()]);
let k=p.length-1;while(k>=0&&p[k]===0)k--;process.stdout.write(p.subarray(0,k).toString('utf8'))"""


class Falla(Exception):
    pass


def puerto_libre() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def correr(args, **kw) -> str:
    r = subprocess.run(args, capture_output=True, text=True, **kw)
    if r.returncode != 0:
        raise Falla("%s salió con %d:\n%s" % (" ".join(args[:4]), r.returncode, (r.stderr or r.stdout)[-1500:]))
    return r.stdout


def png(lado: int = 64) -> bytes:
    """Un PNG azul CHASEP, válido, hecho a mano (sin dependencias)."""
    fila = b"\x00" + bytes((11, 61, 145)) * lado

    def trozo(tipo: bytes, datos: bytes) -> bytes:
        return struct.pack(">I", len(datos)) + tipo + datos + struct.pack(">I", zlib.crc32(tipo + datos))

    return (b"\x89PNG\r\n\x1a\n" + trozo(b"IHDR", struct.pack(">IIBBBBB", lado, lado, 8, 2, 0, 0, 0))
            + trozo(b"IDAT", zlib.compress(fila * lado)) + trozo(b"IEND", b""))


class Receptor(http.server.BaseHTTPRequestHandler):
    """Hace de servicio de push: guarda lo que el Worker le manda y contesta 201."""
    avisos = []

    def do_POST(self):  # noqa: N802
        cuerpo = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        Receptor.avisos.append({"ruta": self.path, "cabeceras": dict(self.headers.items()), "cuerpo": cuerpo})
        self.send_response(201)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def log_message(self, *a):
        pass


def pedir(url: str, token: str):
    req = urllib.request.Request(url, headers={"Authorization": "Bearer " + token, "User-Agent": "chasep-e2e/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


def esperar(condicion, segundos: float, que: str):
    limite = time.time() + segundos
    while time.time() < limite:
        valor = condicion()
        if valor:
            return valor
        time.sleep(0.3)
    raise Falla("no pasó en %d s: %s" % (segundos, que))


def main() -> int:
    tmp = Path(tempfile.mkdtemp(prefix="chasep-e2e-"))
    dev = None
    servidor = None
    try:
        base_d1 = tmp / "worker"
        salida = tmp / "salida"
        p_worker, p_inspector, p_push = puerto_libre(), puerto_libre(), puerto_libre()
        api = "http://127.0.0.1:%d" % p_worker
        entorno = dict(os.environ, CI="1", WRANGLER_SEND_METRICS="false")

        # 1) El "equipo" de prueba: llaves propias y un receptor local en lugar del servicio de push.
        llaves = json.loads(correr(["node", "-e", _LLAVES]))
        servidor = http.server.ThreadingHTTPServer(("127.0.0.1", p_push), Receptor)
        threading.Thread(target=servidor.serve_forever, daemon=True).start()
        endpoint = "http://127.0.0.1:%d/push/equipo-de-prueba" % p_push

        # 2) D1 temporal: migraciones, sin silencio (que el aviso salga a cualquier hora), sesión y suscripción.
        correr(["npx", "wrangler", "d1", "migrations", "apply", BD, "--local", "--persist-to", str(base_d1)],
               cwd=str(WORKER), env=entorno)
        sesion = base64.urlsafe_b64encode(os.urandom(24)).decode()
        ahora = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime())
        sql = tmp / "preparar.sql"
        sql.write_text("""
UPDATE config SET valor = '{"activo":false,"inicio":"22:00","fin":"07:00"}' WHERE clave = 'silencio';
INSERT INTO passkeys (id, clave_publica, contador, transportes, equipo, creado)
  VALUES ('passkey-e2e', 'sin-clave', 0, NULL, 'Prueba e2e', '%(ahora)s');
INSERT INTO sesiones (token_hash, passkey_id, creado, expira)
  VALUES ('%(hash)s', 'passkey-e2e', '%(ahora)s', '9999-12-31T23:59:59.999Z');
INSERT INTO suscripciones (endpoint, endpoint_hash, p256dh, auth, passkey_id, equipo, creado)
  VALUES ('%(endpoint)s', '%(eh)s', '%(pub)s', '%(auth)s', 'passkey-e2e', 'Prueba e2e', '%(ahora)s');
""" % {"ahora": ahora, "hash": hashlib.sha256(sesion.encode()).hexdigest(), "endpoint": endpoint,
       "eh": hashlib.sha256(endpoint.encode()).hexdigest(), "pub": llaves["pub"], "auth": llaves["auth"]},
                       encoding="utf-8")
        correr(["npx", "wrangler", "d1", "execute", BD, "--local", "--persist-to", str(base_d1), "--file", str(sql)],
               cwd=str(WORKER), env=entorno)

        # 3) Worker local, solo en 127.0.0.1, con su estado en la carpeta temporal y secretos de esta corrida.
        token = base64.urlsafe_b64encode(os.urandom(24)).decode()
        vapid = json.loads(correr(["node", "-e", _VAPID]))
        secretos = tmp / "entorno.env"
        secretos.write_text("INGEST_TOKEN=%s\nVAPID_PUBLICA=%s\nVAPID_PRIVADA='%s'\n"
                            % (token, vapid["publica"], vapid["privada"]), encoding="utf-8")
        secretos.chmod(0o600)
        registro = open(tmp / "wrangler.log", "w")
        dev = subprocess.Popen(
            ["npx", "wrangler", "dev", "--ip", "127.0.0.1", "--port", str(p_worker), "--inspector-port",
             str(p_inspector), "--persist-to", str(base_d1), "--env-file", str(secretos)],
            cwd=str(WORKER), env=entorno, stdout=registro, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
            start_new_session=True)

        def vivo():
            if dev.poll() is not None:
                raise Falla("wrangler dev se cerró:\n" + (tmp / "wrangler.log").read_text()[-1500:])
            try:
                return pedir(api + "/salud", "")[0] == 200
            except OSError:
                return False

        esperar(vivo, 90, "el Worker local contesta /salud")
        print("OK  Worker local en %s (D1 y R2 temporales)" % api)

        # 4) Lo que deja una tarea: la carpeta de la tarjeta con su meta y su archivo.
        carpeta = salida / CARD
        carpeta.mkdir(parents=True)
        imagen = png()
        (carpeta / (CARD + ".meta.json")).write_text(json.dumps({
            "id": CARD, "tipo": "budget", "titulo": TITULO, "fecha": time.strftime("%Y-%m-%dT%H:%M:%S-06:00"),
            "destinos": ["Grupo de prueba"], "archivos": ["prueba.png"], "pie": "Pie de prueba", "kpi": KPI,
        }, ensure_ascii=False), encoding="utf-8")
        (carpeta / "prueba.png").write_bytes(imagen)

        # 5) El watcher de verdad, con todo apuntando a lo temporal. El reloj se adelanta para no esperar.
        os.environ.update(CHASEP_API=api, CHASEP_RAIZ=str(tmp / "watcher"))
        os.environ.pop("CHASEP_TOKEN", None)
        sys.path.insert(0, str(REPO / "watcher"))
        import ciclo as _ciclo
        from cliente import ClienteAPI
        from constantes import API_BASE, ESTADO_DB
        from estado import Estado
        from tipos import VIGILADAS
        if API_BASE != api or tmp not in ESTADO_DB.parents:
            raise Falla("el watcher no quedó apuntando al entorno de prueba")
        carpetas = [replace(c, ruta=salida) for c in VIGILADAS]
        ESTADO_DB.parent.mkdir(parents=True)
        estado = Estado(ESTADO_DB)
        estado.poner_marca("importacion_hecha", "prueba e2e")
        cliente = ClienteAPI(api, token)
        t0 = time.time()

        def llego():
            nonlocal t0
            t0 += 45
            _ciclo.ciclo(carpetas, estado, cliente, t0)
            codigo, cuerpo = pedir(api + "/cards/" + CARD, sesion)
            return json.loads(cuerpo) if codigo == 200 else None

        tarjeta = esperar(llego, 40, "la tarjeta aparece en GET /cards/" + CARD)

        # 6) La tarjeta: sus datos y su archivo, byte por byte.
        archivos = tarjeta.get("lista_archivos") or []
        if tarjeta.get("titulo") != TITULO or tarjeta.get("tipo") != "budget" or len(archivos) != 1:
            raise Falla("la tarjeta no cuadra: " + json.dumps(tarjeta, ensure_ascii=False)[:600])
        url = archivos[0].get("url") or ""
        if not url.startswith(api + "/f/"):
            raise Falla("el archivo no trae un link del Worker local")
        codigo, bajado = pedir(url, sesion)
        if codigo != 200 or bajado != imagen:
            raise Falla("el archivo bajado no es el que se dejó (HTTP %d, %d B)" % (codigo, len(bajado)))
        print("OK  Tarjeta %s: «%s», 1 archivo (%d B, idéntico), estado %s"
              % (CARD, tarjeta["titulo"], len(bajado), tarjeta.get("estado")))

        # 7) El aviso: llegó al receptor, cifrado para el equipo de prueba, y dice lo de la tarjeta.
        try:
            esperar(lambda: Receptor.avisos, 15, "el Worker manda el aviso al receptor")
        except Falla as error:  # por qué no salió: lo que el Worker anotó de la suscripción y su registro
            filas = correr(["npx", "wrangler", "d1", "execute", BD, "--local", "--persist-to", str(base_d1), "--json",
                            "--command", "SELECT ultimo_ok, ultimo_error FROM suscripciones; "
                            "SELECT card_id, motivo FROM avisos_pendientes"], cwd=str(WORKER), env=entorno)
            raise Falla("%s\n%s\n%s" % (error, filas[-600:], (tmp / "wrangler.log").read_text()[-1200:]))
        aviso = Receptor.avisos[0]
        cab = {k.lower(): v for k, v in aviso["cabeceras"].items()}
        if cab.get("content-encoding") != "aes128gcm" or not cab.get("authorization", "").startswith("vapid t="):
            raise Falla("el aviso no llegó como Web Push (aes128gcm + VAPID)")
        claro = json.loads(correr(["node", "-e", _DESCIFRAR], input=json.dumps(
            {"cuerpo": base64.b64encode(aviso["cuerpo"]).decode(), "priv": llaves["priv"], "auth": llaves["auth"]})))
        texto = json.dumps(claro, ensure_ascii=False)
        if TITULO not in texto or KPI not in texto or CARD not in texto:
            raise Falla("el aviso no dice lo de la tarjeta: " + texto[:400])
        if len(Receptor.avisos) != 1:
            raise Falla("llegaron %d avisos y se esperaba 1" % len(Receptor.avisos))
        print("OK  Aviso: 1, cifrado (aes128gcm, VAPID), dice «%s» · «%s»" % (TITULO, KPI))
        print("PASA  meta.json → tarjeta → aviso, todo en el entorno de prueba")
        return 0
    except Falla as error:
        print("FALLA  %s" % error)
        return 1
    finally:
        if dev is not None and dev.poll() is None:
            os.killpg(dev.pid, signal.SIGTERM)
            try:
                dev.wait(timeout=15)
            except subprocess.TimeoutExpired:
                os.killpg(dev.pid, signal.SIGKILL)
        if servidor is not None:
            servidor.shutdown()
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
