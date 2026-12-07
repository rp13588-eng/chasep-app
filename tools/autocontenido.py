#!/usr/bin/env python3
"""Deja un dashboard HTML en un solo archivo que abre sin internet (Alejandro, 7-dic-2026).

El dashboard publicado baja sus datos, librerías, tipografías e imágenes de internet. Este script
arma un .html con todo adentro, para adjuntarlo en la tarjeta de CHASEP Reportes junto con el PDF:

1. Mete en el archivo las librerías (<script src>), los estilos y sus tipografías, y las imágenes.
2. Abre la página en un navegador sin ventana y graba los datos que pide (fetch); quedan adentro, y
   la página los recibe igual que antes. Lo que no quedó grabado (otro corte, otro periodo) se sigue
   pidiendo a internet cuando lo hay.
3. La vuelve a abrir SIN internet para comprobar que se dibuja, y guarda esa vista ya dibujada en un
   <noscript>: donde el visor no corre JavaScript (el iPhone al abrir un .html desde WhatsApp) se ve
   esa foto fija; donde sí lo corre, el dashboard completo con sus filtros.

Uso:
  python3 autocontenido.py <url del dashboard> <salida.html> [--espera 30]
  -> escribe <salida.html> y termina con "OK …". Con "ERROR …" (código 2) no escribe nada.

Requiere un Chrome o Chromium: el de Playwright (el mismo que usa captura.py), uno instalado en el
equipo, o el que diga la variable CHROME. Solo usa la librería estándar de Python (3.9 o más).
"""
import base64
import json
import mimetypes
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.parse
import urllib.request
from typing import Callable, Dict, List, Optional, Tuple

AGENTE = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) "
          "Chrome/126.0 Safari/537.36")  # con un navegador actual, Google Fonts entrega woff2
MAX_RECURSO = 25 * 1024 * 1024
SUBCONJUNTOS = ("latin", "latin-ext")  # de las tipografías de Google: lo que usa el español
MINIMO_SIN_RED = 0.6  # la vista sin internet debe traer al menos esta parte del texto de la vista con internet

Bajar = Callable[[str], Tuple[bytes, str, str]]


class Fallo(Exception):
    """Algo que impide dejar el archivo; el mensaje va tal cual a la salida."""


def bajar(url: str) -> Tuple[bytes, str, str]:
    """(bytes, tipo MIME, URL final). Solo http(s)."""
    if urllib.parse.urlsplit(url).scheme not in ("http", "https"):
        raise Fallo("URL no válida: %s" % url)
    pedido = urllib.request.Request(url, headers={"User-Agent": AGENTE})
    with urllib.request.urlopen(pedido, timeout=60) as r:
        datos = r.read(MAX_RECURSO + 1)
        if len(datos) > MAX_RECURSO:
            raise Fallo("recurso demasiado grande: %s" % url)
        tipo = (r.headers.get_content_type() or "").lower()
        return datos, tipo, r.geturl()


# --- 1. Todo lo estático adentro ---

_SCRIPT = re.compile(r"<script\b[^>]*>.*?</script\s*>", re.I | re.S)
_ATRIBUTO = r"""\b%s\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))"""


def partir_scripts(html: str) -> List[Tuple[bool, str]]:
    """El documento en trozos (es_script, texto), en orden: lo que va dentro de un <script> no se toca
    como si fuera HTML (un `<img src=…>` dentro de una plantilla de JavaScript no es una imagen)."""
    trozos: List[Tuple[bool, str]] = []
    fin = 0
    for m in _SCRIPT.finditer(html):
        if m.start() > fin:
            trozos.append((False, html[fin:m.start()]))
        trozos.append((True, m.group(0)))
        fin = m.end()
    if fin < len(html):
        trozos.append((False, html[fin:]))
    return trozos


def atributo(etiqueta: str, nombre: str) -> Optional[str]:
    m = re.search(_ATRIBUTO % re.escape(nombre), etiqueta, re.I)
    if not m:
        return None
    return next(g for g in m.groups() if g is not None)


def _sin_atributos(etiqueta: str, nombres: List[str]) -> str:
    for n in nombres:
        etiqueta = re.sub(r"\s+" + (_ATRIBUTO % re.escape(n)), "", etiqueta, flags=re.I)
        etiqueta = re.sub(r"\s+%s\b(?!\s*=)" % re.escape(n), "", etiqueta, flags=re.I)
    return etiqueta


def uri_de_datos(datos: bytes, tipo: str, url: str) -> str:
    if not tipo or tipo in ("application/octet-stream", "text/plain"):
        tipo = mimetypes.guess_type(urllib.parse.urlsplit(url).path)[0] or tipo or "application/octet-stream"
    return "data:%s;base64,%s" % (tipo, base64.b64encode(datos).decode("ascii"))


def _texto(datos: bytes) -> str:
    return datos.decode("utf-8", errors="replace")


def solo_latinas(css: str) -> str:
    """De la hoja de Google Fonts, solo los bloques `/* latin */` y `/* latin-ext */`; si no viene
    separada por subconjuntos, se queda como está."""
    partes = re.split(r"/\*\s*([a-z0-9-]+)\s*\*/", css)
    if len(partes) < 3:
        return css
    bloques = [partes[i + 1] for i in range(1, len(partes) - 1, 2) if partes[i] in SUBCONJUNTOS]
    return "".join(bloques).strip() or css


def css_con_recursos(css: str, base: str, baja: Bajar, avisos: List[str]) -> str:
    """Cada `url(…)` de la hoja pasa a ser un `data:`; lo que no se pudo bajar se queda como estaba."""
    def cambiar(m: "re.Match[str]") -> str:
        ruta = m.group(2).strip()
        if not ruta or ruta.startswith(("data:", "#", "about:")):
            return m.group(0)
        url = urllib.parse.urljoin(base, ruta)
        try:
            datos, tipo, final = baja(url)
        except Exception as e:  # noqa: BLE001 (lo que falle se queda con su URL)
            avisos.append("no se pudo bajar %s (%s)" % (url, e))
            return m.group(0)
        return 'url("%s")' % uri_de_datos(datos, tipo, final)
    return re.sub(r"url\(\s*(['\"]?)([^)'\"]+)\1\s*\)", cambiar, css)


def _script_adentro(etiqueta_script: str, base: str, baja: Bajar, avisos: List[str]) -> str:
    apertura = etiqueta_script[:etiqueta_script.index(">") + 1]
    src = atributo(apertura, "src")
    if not src or src.startswith("data:"):
        return etiqueta_script
    url = urllib.parse.urljoin(base, src)
    try:
        datos, _, _ = baja(url)
    except Exception as e:  # noqa: BLE001
        avisos.append("no se pudo bajar %s (%s)" % (url, e))
        return etiqueta_script
    codigo = re.sub(r"</(script)", r"<\\/\1", _texto(datos), flags=re.I)
    apertura = _sin_atributos(apertura, ["src", "defer", "async", "crossorigin", "integrity", "referrerpolicy"])
    return "%s\n%s\n</script>" % (apertura, codigo)


_QUITAR_REL = {"preconnect", "dns-prefetch", "icon", "shortcut", "apple-touch-icon", "manifest", "preload",
               "modulepreload", "prefetch"}


def _link_adentro(etiqueta: str, base: str, baja: Bajar, avisos: List[str]) -> str:
    rel = set((atributo(etiqueta, "rel") or "").lower().split())
    href = atributo(etiqueta, "href")
    if "stylesheet" in rel and href:
        url = urllib.parse.urljoin(base, href)
        try:
            datos, _, final = baja(url)
        except Exception as e:  # noqa: BLE001
            avisos.append("no se pudo bajar %s (%s)" % (url, e))
            return etiqueta
        css = _texto(datos)
        if urllib.parse.urlsplit(final).hostname == "fonts.googleapis.com":
            css = solo_latinas(css)
        css = css_con_recursos(css, final, baja, avisos).replace("</style", "<\\/style")
        media = atributo(etiqueta, "media")
        return "<style%s>\n%s\n</style>" % (' media="%s"' % media if media else "", css)
    if rel & _QUITAR_REL:
        return ""
    return etiqueta


def _img_adentro(etiqueta: str, base: str, baja: Bajar, avisos: List[str]) -> str:
    src = atributo(etiqueta, "src")
    if not src or src.startswith(("data:", "blob:")) or "${" in src or "{{" in src:
        return etiqueta
    url = urllib.parse.urljoin(base, src)
    try:
        datos, tipo, final = baja(url)
    except Exception as e:  # noqa: BLE001
        avisos.append("no se pudo bajar %s (%s)" % (url, e))
        return etiqueta
    nuevo = _sin_atributos(etiqueta, ["src", "srcset", "loading"])
    return re.sub(r"^<img\b", lambda _: '<img src="%s"' % uri_de_datos(datos, tipo, final), nuevo, count=1, flags=re.I)


def incrustar(html: str, base: str, baja: Bajar = bajar) -> Tuple[str, List[str]]:
    """El HTML con sus librerías, estilos, tipografías e imágenes adentro. → (html, avisos)."""
    avisos: List[str] = []
    salida: List[str] = []
    for es_script, texto in partir_scripts(html):
        if es_script:
            salida.append(_script_adentro(texto, base, baja, avisos))
            continue
        texto = re.sub(r"<link\b[^>]*>", lambda m: _link_adentro(m.group(0), base, baja, avisos), texto, flags=re.I)
        texto = re.sub(r"<img\b[^>]*>", lambda m: _img_adentro(m.group(0), base, baja, avisos), texto, flags=re.I)
        texto = re.sub(r"(<style\b[^>]*>)(.*?)(</style\s*>)",
                       lambda m: m.group(1) + css_con_recursos(m.group(2), base, baja, avisos) + m.group(3),
                       texto, flags=re.I | re.S)
        salida.append(texto)
    return "".join(salida), avisos


# --- 2. Los datos adentro: un `fetch` que graba y luego sirve ---

# MODO "grabar": deja pasar a internet (con la URL del dashboard como base) y guarda cada respuesta de texto.
# MODO "servir": responde con lo guardado; lo demás sigue yendo a internet. La llave es origen + ruta, sin
# la consulta (los dashboards piden `data.json?v=<hora>`).
_FETCH = r"""<script data-chasep="datos">(function(){
var MODO=__MODO__,BASE=__BASE__,D=__DATOS__,G={},F=[],vivos=0;
var real=window.fetch?window.fetch.bind(window):null;
function abs(u){try{return new URL(u,BASE).href}catch(e){return String(u)}}
function llave(u){try{var x=new URL(u,BASE);return x.origin+x.pathname}catch(e){return String(u)}}
function esTexto(t){return /json|text|javascript|csv|xml/i.test(t||'')}
window.fetch=function(entrada,op){
  var esCadena=typeof entrada==='string'||entrada instanceof URL;
  var u=esCadena?String(entrada):(entrada&&entrada.url)||String(entrada);
  var metodo=String((op&&op.method)||(!esCadena&&entrada&&entrada.method)||'GET').toUpperCase();
  var k=llave(u);
  if(metodo==='GET'&&Object.prototype.hasOwnProperty.call(D,k))
    return Promise.resolve(new Response(D[k].cuerpo,{status:200,headers:{'Content-Type':D[k].tipo||'application/json'}}));
  if(!real)return Promise.reject(new TypeError('Sin internet'));
  vivos++;
  return real(esCadena?abs(u):entrada,op).then(function(r){
    var tipo=r.headers.get('content-type')||'';
    if(MODO==='grabar'&&metodo==='GET'&&r.ok&&r.type!=='opaque'&&esTexto(tipo)){
      r.clone().text().then(function(t){G[k]={cuerpo:t,tipo:tipo};vivos--},function(){vivos--});
    }else vivos--;
    return r;
  },function(e){vivos--;if(metodo==='GET')F.push(abs(u));throw e});
};
window.__chasep={G:G,F:F,vivos:function(){return vivos}};
})();</script>"""

# Solo al dibujar: espera a que la página termine (sin peticiones 2 s seguidos, o 20 s), cambia cada <canvas>
# por su imagen y deja lo grabado en un <script type="application/json"> que sale en el volcado.
_AL_DIBUJAR = r"""<script data-chasep="dibujo">(function(){
function listo(){
  try{document.querySelectorAll('canvas').forEach(function(c){try{
    var i=document.createElement('img');i.src=c.toDataURL('image/png');i.alt='';
    i.style.cssText=c.style.cssText;if(c.clientWidth)i.style.width=c.clientWidth+'px';
    i.style.height='auto';i.style.maxWidth='100%';c.parentNode.replaceChild(i,c)}catch(e){}})}catch(e){}
  var s=document.createElement('script');s.type='application/json';s.id='__chasep_salida';
  s.textContent=JSON.stringify({grabado:window.__chasep.G,faltan:window.__chasep.F}).replace(/</g,'\\u003c');
  document.body.appendChild(s);
  document.documentElement.setAttribute('data-chasep-listo','1');
}
var quieto=0,t0=Date.now();
function mirar(){
  if(document.readyState==='complete'&&window.__chasep.vivos()===0)quieto++;else quieto=0;
  if(quieto>=8||Date.now()-t0>20000)return listo();
  setTimeout(mirar,250);
}
setTimeout(mirar,250);
})();</script>"""


def _json_en_script(valor: object) -> str:
    """JSON que puede ir dentro de un <script>: sin `</`, `<!--` ni los saltos U+2028 y U+2029."""
    return (json.dumps(valor, ensure_ascii=False).replace("<", "\\u003c")
            .replace("\u2028", "\\u2028").replace("\u2029", "\\u2029"))


def script_datos(modo: str, base: str, datos: Dict[str, Dict[str, str]]) -> str:
    return (_FETCH.replace("__MODO__", _json_en_script(modo)).replace("__BASE__", _json_en_script(base))
            .replace("__DATOS__", _json_en_script(datos)))


def _insertar_tras(html: str, patron: str, trozo: str, si_no_hay: str) -> str:
    """Pone `trozo` justo después de la primera etiqueta `patron` que esté fuera de un <script>."""
    salida: List[str] = []
    puesto = False
    for es_script, texto in partir_scripts(html):
        if not es_script and not puesto:
            m = re.search(patron, texto, re.I)
            if m:
                texto = texto[:m.end()] + trozo + texto[m.end():]
                puesto = True
        salida.append(texto)
    if puesto:
        return "".join(salida)
    return trozo + html if si_no_hay == "inicio" else html + trozo


def con_datos(html: str, modo: str, base: str, datos: Dict[str, Dict[str, str]]) -> str:
    """El `fetch` que graba o sirve va primero en <head>: antes que cualquier script de la página."""
    return _insertar_tras(html, r"<head\b[^>]*>", script_datos(modo, base, datos), "inicio")


def llave_de(url: str, base: str) -> str:
    """Como `llave` en el script de datos: origen + ruta, sin la consulta."""
    p = urllib.parse.urlsplit(urllib.parse.urljoin(base, url))
    return "%s://%s%s" % (p.scheme, p.netloc, p.path or "/")


def rescatar(faltan: List[str], base: str, baja: Bajar, grabado: Dict[str, Dict[str, str]]) -> int:
    """Baja desde aquí los GET que fallaron en la página y los agrega a `grabado`. → cuántos entraron."""
    n = 0
    for url in sorted(set(faltan)):
        llave = llave_de(url, base)
        if llave in grabado:
            continue
        try:
            datos, tipo, _ = baja(url)
        except Exception:  # noqa: BLE001 (se queda fuera; sale como AVISO al dibujar sin internet)
            continue
        if not re.search(r"json|text|javascript|csv|xml", tipo):
            continue
        grabado[llave] = {"cuerpo": _texto(datos), "tipo": tipo}
        n += 1
    return n


def para_dibujar(html: str) -> str:
    """El script de dibujo va al final de <body> (o del archivo): corre cuando la página ya cargó lo suyo."""
    trozos = partir_scripts(html)
    for i in range(len(trozos) - 1, -1, -1):
        es_script, texto = trozos[i]
        corte = texto.lower().rfind("</body") if not es_script else -1
        if corte >= 0:
            trozos[i] = (False, texto[:corte] + _AL_DIBUJAR + texto[corte:])
            return "".join(t for _, t in trozos)
    return html + _AL_DIBUJAR


# --- 3. Dibujar en un navegador sin ventana ---

def buscar_navegador_en(candidatos: List[str]) -> str:
    for c in candidatos:
        if c and os.path.isfile(c) and os.access(c, os.X_OK):
            return c
    raise Fallo("no hay Chrome ni Chromium (instala el de Playwright: python3 -m playwright install chromium)")


def buscar_navegador(entorno: Optional[Dict[str, str]] = None) -> str:
    entorno = dict(os.environ) if entorno is None else entorno
    candidatos: List[str] = []
    if entorno.get("CHROME"):
        candidatos.append(entorno["CHROME"])
    try:  # el Chromium que ya bajó Playwright (captura.py)
        from playwright.sync_api import sync_playwright  # type: ignore
        with sync_playwright() as p:
            candidatos.append(p.chromium.executable_path)
    except Exception:  # noqa: BLE001
        pass
    candidatos += [
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Chromium.app/Contents/MacOS/Chromium",
    ]
    for nombre in ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "chrome"):
        hallado = shutil.which(nombre)
        if hallado:
            candidatos.append(hallado)
    return buscar_navegador_en(candidatos)


def dibujar(ruta_html: str, navegador: str, sin_red: bool, espera_s: float, fragmento: str = "") -> str:
    """Abre el archivo en el navegador sin ventana y devuelve el DOM ya dibujado."""
    perfil = tempfile.mkdtemp(prefix="chasep-perfil-")
    url = "file://" + urllib.parse.quote(os.path.abspath(ruta_html)) + (("#" + fragmento) if fragmento else "")
    comunes = [
        "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check", "--mute-audio",
        "--disable-extensions", "--disable-background-networking", "--user-data-dir=" + perfil,
        "--allow-file-access-from-files", "--window-size=1000,1400",
        "--virtual-time-budget=%d" % int(espera_s * 1000), "--dump-dom",
    ]
    if hasattr(os, "geteuid") and os.geteuid() == 0:
        comunes.append("--no-sandbox")  # en el contenedor de la tarea se corre como root
    if sin_red:
        comunes.append("--host-resolver-rules=MAP * ~NOTFOUND")  # ningún nombre resuelve: como sin internet
    try:
        ultimo = ""
        for modo in ("--headless=new", "--headless"):
            try:
                r = subprocess.run([navegador, modo] + comunes + [url], capture_output=True, timeout=espera_s + 120)
            except subprocess.TimeoutExpired:
                ultimo = "el navegador no terminó a tiempo"
                continue
            dom = r.stdout.decode("utf-8", errors="replace")
            if "data-chasep-listo" in dom:
                return dom
            ultimo = (r.stderr.decode("utf-8", errors="replace").strip().splitlines() or ["la página no terminó de dibujarse"])[-1]
        raise Fallo("no se pudo dibujar la página: %s" % ultimo)
    finally:
        shutil.rmtree(perfil, ignore_errors=True)


def salida_del_dibujo(dom: str) -> Dict[str, object]:
    """Lo que dejó el script de dibujo: { grabado: {llave: {cuerpo, tipo}}, faltan: [url] }."""
    m = re.search(r'<script[^>]*\bid="__chasep_salida"[^>]*>(.*?)</script>', dom, re.S)
    if not m:
        raise Fallo("la página no terminó de dibujarse")
    return json.loads(m.group(1))


def cuerpo_dibujado(dom: str) -> str:
    """Lo que hay dentro de <body> ya dibujado, sin scripts ni <noscript>: la foto fija."""
    m = re.search(r"<body\b[^>]*>(.*)</body\s*>", dom, re.I | re.S)
    cuerpo = m.group(1) if m else dom
    cuerpo = _SCRIPT.sub("", cuerpo)
    cuerpo = re.sub(r"<noscript\b[^>]*>.*?</noscript\s*>", "", cuerpo, flags=re.I | re.S)
    return cuerpo.strip()


def texto_visible(html: str) -> str:
    sin = re.sub(r"<(script|style)\b[^>]*>.*?</\1\s*>", " ", html, flags=re.I | re.S)
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", sin)).strip()


def con_foto(html: str, cuerpo: str) -> str:
    """La vista ya dibujada va en un <noscript> al inicio de <body>: solo se ve donde no corre JavaScript,
    y ahí esconde el esqueleto vacío de la página."""
    bloque = ("<noscript data-chasep=\"foto\"><style>body>:not(noscript){display:none!important}</style>\n"
              "%s\n</noscript>" % cuerpo)
    return _insertar_tras(html, r"<body\b[^>]*>", bloque, "inicio")


# --- Todo junto ---

def armar(url: str, navegador: str, espera_s: float = 30.0, baja: Bajar = bajar,
          dibuja: Callable[..., str] = dibujar) -> Tuple[str, List[str]]:
    """→ (el HTML autocontenido, avisos). Lanza `Fallo` si sin internet no se dibuja."""
    partes = urllib.parse.urlsplit(url)
    fragmento = partes.fragment
    datos, _, final = baja(urllib.parse.urlunsplit(partes._replace(fragment="")))
    base = final
    html, avisos = incrustar(_texto(datos), base, baja)
    carpeta = tempfile.mkdtemp(prefix="chasep-autocontenido-")
    try:
        def dibujo(contenido: str, sin_red: bool) -> str:
            ruta = os.path.join(carpeta, "sin-red.html" if sin_red else "con-red.html")
            with open(ruta, "w", encoding="utf-8") as f:
                f.write(para_dibujar(contenido))
            return dibuja(ruta, navegador, sin_red, espera_s, fragmento)

        con_red = dibujo(con_datos(html, "grabar", base, {}), False)
        salida = salida_del_dibujo(con_red)
        grabado: Dict[str, Dict[str, str]] = dict(salida["grabado"])  # type: ignore[call-overload]
        # Lo que la página pidió y un archivo local no puede bajar (una hoja de Google publicada no deja):
        # lo baja este script y, si algo llegó, se dibuja otra vez ya con esos datos adentro.
        rescatados = rescatar(salida["faltan"], base, baja, grabado)  # type: ignore[arg-type]
        if rescatados:
            con_red = dibujo(con_datos(html, "grabar", base, grabado), False)
            grabado.update(salida_del_dibujo(con_red)["grabado"])  # type: ignore[arg-type]
        final_html = con_datos(html, "servir", base, grabado)
        sin_red = dibujo(final_html, True)
        faltan = salida_del_dibujo(sin_red)["faltan"]
        foto = cuerpo_dibujado(sin_red)
        visto, esperado = len(texto_visible(foto)), len(texto_visible(cuerpo_dibujado(con_red)))
        if esperado and visto < esperado * MINIMO_SIN_RED:
            raise Fallo("sin internet la página no se dibuja completa (%d de %d caracteres); falta: %s"
                        % (visto, esperado, ", ".join(sorted(set(faltan))) or "nada grabado"))  # type: ignore[arg-type]
        for u in sorted(set(faltan)):  # type: ignore[arg-type]
            avisos.append("sin internet no carga %s" % u)
        return con_foto(final_html, foto), avisos
    finally:
        shutil.rmtree(carpeta, ignore_errors=True)


def main(argv: List[str]) -> int:
    args = [a for a in argv if not a.startswith("--")]
    espera = 30.0
    if "--espera" in argv:
        try:
            valor = argv[argv.index("--espera") + 1]
            espera = float(valor)
            args.remove(valor)
        except (IndexError, ValueError):
            print(__doc__)
            return 1
    if len(args) != 2:
        print(__doc__)
        return 1
    url, salida = args
    try:
        html, avisos = armar(url, buscar_navegador(), espera)
    except Fallo as e:
        print("ERROR %s" % e)
        return 2
    except Exception as e:  # noqa: BLE001 (red caída, HTML raro…): la tarjeta sale sin HTML y con aviso
        print("ERROR %s: %s" % (type(e).__name__, e))
        return 2
    with open(salida, "w", encoding="utf-8") as f:
        f.write(html)
    for a in avisos:
        print("AVISO %s" % a)
    print("OK %s · %d KB · abre sin internet" % (salida, (len(html.encode("utf-8")) + 1023) // 1024))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
