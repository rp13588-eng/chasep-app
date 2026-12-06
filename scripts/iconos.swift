// Genera los íconos, el emblema y las pantallas de carga de la app a partir del logo CHASEP.
// Uso: swift scripts/iconos.swift <logo.png> <carpeta-salida> <A|B> [carpeta-muestra]
//   A: emblema a color sobre blanco.   B: emblema blanco y plateado sobre azul CHASEP.
//   Con carpeta-muestra también escribe opciones-icono.png (las dos opciones, para elegir).
import Foundation
import CoreGraphics
import CoreText
import ImageIO

let args = CommandLine.arguments
guard args.count >= 4, ["A", "B"].contains(args[3]) else {
  FileHandle.standardError.write("uso: iconos.swift <logo.png> <carpeta-salida> <A|B> [carpeta-muestra]\n".data(using: .utf8)!)
  exit(2)
}
let logoPath = args[1], outDir = args[2], opcion = args[3]
let cs = CGColorSpace(name: CGColorSpace.sRGB)!

func lienzo(_ w: Int, _ h: Int) -> CGContext {
  let c = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: cs,
                    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
  c.interpolationQuality = .high
  return c
}
func cargar(_ p: String) -> CGImage {
  guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: p) as CFURL, nil),
        let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else {
    FileHandle.standardError.write("no se pudo leer \(p)\n".data(using: .utf8)!)
    exit(1)
  }
  return img
}
func guardar(_ img: CGImage, _ p: String) {
  let d = CGImageDestinationCreateWithURL(URL(fileURLWithPath: p) as CFURL, "public.png" as CFString, 1, nil)!
  CGImageDestinationAddImage(d, img, nil)
  guard CGImageDestinationFinalize(d) else {
    FileHandle.standardError.write("no se pudo escribir \(p)\n".data(using: .utf8)!)
    exit(1)
  }
}
func color(_ hex: UInt32, _ a: CGFloat = 1) -> CGColor {
  CGColor(colorSpace: cs, components: [CGFloat((hex >> 16) & 255) / 255, CGFloat((hex >> 8) & 255) / 255, CGFloat(hex & 255) / 255, a])!
}
func rect(_ w: Int, _ h: Int) -> CGRect { CGRect(x: 0, y: 0, width: w, height: h) }

// --- Emblema: el logo sin la palabra CHASEP de abajo (lo separa una franja transparente).
let logo = cargar(logoPath)
let W = logo.width, H = logo.height
let c0 = lienzo(W, H)
c0.draw(logo, in: rect(W, H))
let px = c0.data!.bindMemory(to: UInt8.self, capacity: W * H * 4)
func filaVacia(_ y: Int) -> Bool {
  for x in 0..<W where px[(y * W + x) * 4 + 3] > 24 { return false }
  return true
}
var top = 0
while top < H - 1 && filaVacia(top) { top += 1 }
var bottom = top, vacias = 0
for y in top..<H {
  if filaVacia(y) { vacias += 1; if vacias >= 12 { break } } else { vacias = 0; bottom = y }
}
var minX = W, maxX = 0
for y in top...bottom { for x in 0..<W where px[(y * W + x) * 4 + 3] > 24 { minX = min(minX, x); maxX = max(maxX, x) } }
let caja = CGRect(x: minX, y: top, width: maxX - minX + 1, height: bottom - top + 1)
let emblemaColor = c0.makeImage()!.cropping(to: caja)!

// Emblema claro para el fondo azul: la mitad derecha en blanco y la izquierda en plateado más claro.
let c1 = lienzo(W, H)
c1.draw(logo, in: rect(W, H))
let p1 = c1.data!.bindMemory(to: UInt8.self, capacity: W * H * 4)
let centro = (minX + maxX) / 2
for y in top...bottom {
  for x in minX...maxX {
    let i = (y * W + x) * 4
    let a = Double(p1[i + 3])
    if a == 0 { continue }
    for k in 0..<3 {
      let v = Double(p1[i + k])
      p1[i + k] = UInt8(x > centro ? a : a - (a - v) * 0.45)
    }
  }
}
let emblemaClaro = c1.makeImage()!.cropping(to: caja)!

func degradado(_ c: CGContext, _ s: CGFloat, _ arriba: UInt32, _ abajo: UInt32, diagonal: Bool = false) {
  let g = CGGradient(colorsSpace: cs, colors: [color(arriba), color(abajo)] as CFArray, locations: [0, 1])!
  c.drawLinearGradient(g, start: CGPoint(x: 0, y: s), end: CGPoint(x: diagonal ? s : 0, y: 0), options: [])
}
/// Ícono cuadrado de 1024 px: el fondo de la opción y el emblema centrado, a `frac` del lado.
func maestro(_ op: String, _ frac: CGFloat) -> CGImage {
  let s = 1024
  let c = lienzo(s, s)
  if op == "A" { degradado(c, CGFloat(s), 0xFFFFFF, 0xE3E8F0) } else { degradado(c, CGFloat(s), 0x1E5EFF, 0x0E2350, diagonal: true) }
  let emblema = op == "A" ? emblemaColor : emblemaClaro
  let h = CGFloat(s) * frac, w = h * CGFloat(emblema.width) / CGFloat(emblema.height)
  c.draw(emblema, in: CGRect(x: (CGFloat(s) - w) / 2, y: (CGFloat(s) - h) / 2, width: w, height: h))
  return c.makeImage()!
}
func esquinas(_ r: CGRect) -> CGPath { CGPath(roundedRect: r, cornerWidth: r.width * 0.225, cornerHeight: r.width * 0.225, transform: nil) }
func escalar(_ img: CGImage, _ lado: Int, redondo: Bool = false) -> CGImage {
  let c = lienzo(lado, lado)
  if redondo { c.addPath(esquinas(rect(lado, lado))); c.clip() }
  c.draw(img, in: rect(lado, lado))
  return c.makeImage()!
}

let normal = maestro(opcion, 0.62)
guardar(escalar(normal, 180), outDir + "/icon-180.png")                 // iOS: cuadrado completo, él redondea
guardar(escalar(normal, 192, redondo: true), outDir + "/icon-192.png")
guardar(escalar(normal, 512, redondo: true), outDir + "/icon-512.png")
guardar(escalar(maestro(opcion, 0.50), 512), outDir + "/icon-512-maskable.png")  // el emblema, dentro de la zona segura

// Emblema a color para el encabezado y la pantalla de carga de la app.
let altoEmblema = 256, anchoEmblema = Int((Double(altoEmblema) * Double(emblemaColor.width) / Double(emblemaColor.height)).rounded())
let ce = lienzo(anchoEmblema, altoEmblema)
ce.draw(emblemaColor, in: rect(anchoEmblema, altoEmblema))
guardar(ce.makeImage()!, outDir + "/emblema.png")

// Pantallas de carga de iOS (apple-touch-startup-image): el logo completo sobre el fondo de la app.
// Ancho x alto en píxeles, vertical. index.html lleva la misma lista con sus media queries.
let pantallas = [(1125, 2436), (1170, 2532), (1179, 2556), (1206, 2622), (1260, 2736), (1284, 2778), (1290, 2796), (1320, 2868)]
for (w, h) in pantallas {
  let c = lienzo(w, h)
  c.setFillColor(color(0xE9EDF3)); c.fill(rect(w, h))
  let lw = CGFloat(w) * 0.34, lh = lw * CGFloat(H) / CGFloat(W)
  c.draw(logo, in: CGRect(x: (CGFloat(w) - lw) / 2, y: (CGFloat(h) - lh) / 2, width: lw, height: lh))
  guardar(c.makeImage()!, outDir + "/carga-\(w)x\(h).png")
}

// --- Hoja con las dos opciones, para elegir.
if args.count > 4 {
  func texto(_ c: CGContext, _ s: String, _ x: CGFloat, _ y: CGFloat, _ size: CGFloat, _ col: CGColor, negrita: Bool = true) {
    let font = CTFontCreateWithName((negrita ? "HelveticaNeue-Bold" : "HelveticaNeue") as CFString, size, nil)
    let attrs: [NSAttributedString.Key: Any] = [
      NSAttributedString.Key(kCTFontAttributeName as String): font,
      NSAttributedString.Key(kCTForegroundColorAttributeName as String): col,
    ]
    c.textPosition = CGPoint(x: x, y: y)
    CTLineDraw(CTLineCreateWithAttributedString(NSAttributedString(string: s, attributes: attrs)), c)
  }
  func pegar(_ c: CGContext, _ img: CGImage, _ r: CGRect) {
    c.saveGState(); c.addPath(esquinas(r)); c.clip(); c.draw(img, in: r); c.restoreGState()
    c.addPath(esquinas(r)); c.setStrokeColor(color(0x0E2350, 0.10)); c.setLineWidth(1.5); c.strokePath()
  }
  let hoja = lienzo(1200, 640)
  hoja.setFillColor(color(0xE9EDF3)); hoja.fill(rect(1200, 640))
  let opciones = [("A", "Opción A", "Emblema a color sobre blanco"), ("B", "Opción B", "Emblema blanco y plateado sobre azul CHASEP")]
  for (i, (op, nombre, detalle)) in opciones.enumerated() {
    let img = maestro(op, 0.62), x0 = CGFloat(90 + i * 570)
    texto(hoja, nombre, x0, 575, 34, color(0x0E2350))
    texto(hoja, detalle, x0, 540, 19, color(0x5B6880), negrita: false)
    pegar(hoja, img, CGRect(x: x0, y: 150, width: 360, height: 360))
    pegar(hoja, img, CGRect(x: x0 + 390, y: 390, width: 120, height: 120))
    texto(hoja, "CHASEP", x0 + 414, 362, 17, color(0x0E2350), negrita: false)
    pegar(hoja, img, CGRect(x: x0 + 420, y: 270, width: 60, height: 60))
  }
  texto(hoja, "Tamaños: grande · pantalla de inicio · aviso", 90, 90, 17, color(0x5B6880), negrita: false)
  guardar(hoja.makeImage()!, args[4] + "/opciones-icono.png")
}
print("Íconos (opción \(opcion)), emblema y \(pantallas.count) pantallas de carga en \(outDir)")
