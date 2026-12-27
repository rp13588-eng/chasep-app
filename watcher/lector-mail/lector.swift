// Lector de correos de iCloud desde los archivos de la app Mail (27-dic-2026).
//
// Preguntarle a Mail con Apple events no sirve con un Recibidos de ~28 mil correos (cada pregunta pasa de 2 min). Este
// programa lee directo lo que Mail ya guardó en la Mac: el índice `Envelope Index` (SQLite) y los `.emlx` de cada correo.
// Solo lee: nunca escribe en ~/Library/Mail ni le habla a Mail ni a iCloud. Su único resultado es `lectura.json` en la
// carpeta de salida; el watcher lo lee y lo sube al Worker.
//
// macOS protege ~/Library/Mail: este programa necesita permiso para esa carpeta (lo da Alejandro, una vez, en Ajustes del
// Sistema). Por eso corre como su propio servicio de launchd (`com.chasep.reportes.lector-mail`) y no lo lanza el watcher:
// macOS revisa el permiso del proceso que lanza, y el watcher (python3) no lo tiene ni debe tenerlo.
//
// Uso: chasep-lector-mail --salida <carpeta>
//   Lee <carpeta>/conocidos.json ({"con_texto": [ids]}, lo escribe el watcher) para no mandar otra vez el correo
//   completo de lo que el Worker ya tiene.
import Foundation
import SQLite3

let DIAS = 14
let MAX_CORREOS = 800
let MAX_NUEVOS = 100            // correos completos por vuelta
let MAX_CRUDO = 1_000_000       // bytes por correo (el watcher solo usa el texto)
let MAX_CRUDO_TOTAL = 30_000_000
let FUERA: Set<String> = ["sent messages", "sent", "deleted messages", "trash", "drafts", "junk", "spam", "notes", "blocked"]
let DOMINIOS_APPLE = ["icloud.com", "me.com", "mac.com"]

func argumento(_ nombre: String) -> String? {
    let a = CommandLine.arguments
    guard let i = a.firstIndex(of: nombre), i + 1 < a.count else { return nil }
    return a[i + 1]
}

enum Conf {
    static let salida: String = {
        guard let s = argumento("--salida") else {
            FileHandle.standardError.write("uso: chasep-lector-mail --salida <carpeta>\n".data(using: .utf8)!)
            exit(2)
        }
        return s
    }()
}
let salida = Conf.salida

let iso: ISO8601DateFormatter = {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return f
}()

func escribir(_ datos: [String: Any]) {
    var d = datos
    d["version"] = 1
    d["generado"] = iso.string(from: Date())
    let fm = FileManager.default
    try? fm.createDirectory(atPath: Conf.salida, withIntermediateDirectories: true)
    let final = Conf.salida + "/lectura.json", tmp = Conf.salida + "/lectura.json.tmp"
    guard let json = try? JSONSerialization.data(withJSONObject: d, options: []) else { exit(1) }
    fm.createFile(atPath: tmp, contents: json, attributes: [.posixPermissions: 0o600])
    if rename(tmp, final) != 0 { exit(1) }
}

func fallar(_ error: String, _ detalle: String = "") -> Never {
    escribir(["error": error, "detalle": String(detalle.prefix(300)), "correos": [Any](), "faltan": 0])
    exit(0)
}

// --- Dónde está Mail (V10, V11…).
let fm = FileManager.default
let raizMail = fm.homeDirectoryForCurrentUser.path + "/Library/Mail"
let versiones: [String]
do {
    versiones = try fm.contentsOfDirectory(atPath: raizMail)
} catch {
    fallar("sin_permiso", "no pude abrir la carpeta de Mail")
}
let base: String = {
    let vs = versiones.filter { $0.range(of: "^V[0-9]+$", options: .regularExpression) != nil }
        .sorted { Int($0.dropFirst())! > Int($1.dropFirst())! }
    for v in vs where fm.fileExists(atPath: "\(raizMail)/\(v)/MailData/Envelope Index") { return "\(raizMail)/\(v)" }
    fallar("sin_indice", "no encontré el índice de Mail")
}()

// --- SQLite, solo lectura.
var db: OpaquePointer?
if sqlite3_open_v2(base + "/MailData/Envelope Index", &db, SQLITE_OPEN_READONLY, nil) != SQLITE_OK {
    let m = db.map { String(cString: sqlite3_errmsg($0)) } ?? ""
    fallar(m.contains("authorization") ? "sin_permiso" : "sin_indice", m)
}
sqlite3_busy_timeout(db, 10_000)

final class Consulta {
    var st: OpaquePointer?
    init(_ sql: String) {
        if sqlite3_prepare_v2(db, sql, -1, &st, nil) != SQLITE_OK {
            let m = String(cString: sqlite3_errmsg(db))
            fallar(m.contains("authorization") ? "sin_permiso" : "indice_raro", m)
        }
    }
    deinit { sqlite3_finalize(st) }
    func entero(_ i: Int32, _ v: Int64) { sqlite3_bind_int64(st, i, v) }
    func filas(_ fn: (OpaquePointer) -> Void) {
        while true {
            let r = sqlite3_step(st)
            if r == SQLITE_ROW { fn(st!); continue }
            if r != SQLITE_DONE {
                let m = String(cString: sqlite3_errmsg(db))
                fallar(m.contains("authorization") ? "sin_permiso" : "indice_raro", m)
            }
            break
        }
        sqlite3_reset(st)
        sqlite3_clear_bindings(st)
    }
}

func txt(_ st: OpaquePointer, _ i: Int32) -> String {
    guard let c = sqlite3_column_text(st, i) else { return "" }
    return String(cString: c)
}

// --- La cuenta de iCloud: la IMAP con "Deleted Messages"/"Sent Messages" y sin carpetas [Gmail].
struct Buzon { let rowid: Int64; let cuenta: String; let nombre: String; let total: Int64 }
var buzones: [Buzon] = []
Consulta("SELECT ROWID, url, total_count FROM mailboxes WHERE url LIKE 'imap://%'").filas { st in
    let url = txt(st, 1)
    let resto = url.dropFirst("imap://".count)
    guard let barra = resto.firstIndex(of: "/") else { return }
    let cuenta = String(resto[..<barra])
    let nombre = String(resto[resto.index(after: barra)...]).removingPercentEncoding ?? ""
    buzones.append(Buzon(rowid: sqlite3_column_int64(st, 0), cuenta: cuenta, nombre: nombre, total: sqlite3_column_int64(st, 2)))
}
let porCuenta = Dictionary(grouping: buzones, by: { $0.cuenta })
let candidatas = porCuenta.filter { (_, bs) in
    let n = Set(bs.map { $0.nombre.lowercased() })
    return (n.contains("deleted messages") || n.contains("sent messages")) && !bs.contains { $0.nombre.hasPrefix("[Gmail]") }
}
guard let (cuenta, susBuzones) = candidatas.max(by: { a, b in a.value.reduce(0) { $0 + $1.total } < b.value.reduce(0) { $0 + $1.total } }) else {
    fallar("sin_cuenta", "Mail no tiene una cuenta de iCloud")
}
let leer = susBuzones.filter { !FUERA.contains($0.nombre.trimmingCharacters(in: .whitespaces).lowercased()) }
let nombreDe = Dictionary(uniqueKeysWithValues: leer.map { ($0.rowid, $0.nombre) })
if leer.isEmpty { fallar("sin_buzones") }

// --- Los correos de los últimos DIAS días.
var conocidos = Set<String>()
if let d = fm.contents(atPath: salida + "/conocidos.json"),
   let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any], let ids = o["con_texto"] as? [String] {
    conocidos = Set(ids)
}

let desde = Int64(Date().timeIntervalSince1970) - Int64(DIAS * 86_400)
let lista = leer.map { String($0.rowid) }.joined(separator: ",")
let principal = Consulta("""
    SELECT m.ROWID, m.date_received, COALESCE(m.subject_prefix, '') || COALESCE(s.subject, ''), COALESCE(a.address, ''),
           COALESCE(a.comment, ''), m.read, m.flags, COALESCE(g.message_id_header, ''), m.mailbox
    FROM messages m
    LEFT JOIN subjects s ON s.ROWID = m.subject
    LEFT JOIN addresses a ON a.ROWID = m.sender
    LEFT JOIN message_global_data g ON g.ROWID = m.global_message_id
    WHERE m.deleted = 0 AND m.mailbox IN (\(lista)) AND m.date_received > ?1
    ORDER BY m.date_received DESC, m.ROWID DESC LIMIT \(MAX_CORREOS)
    """)
let destinatarios = Consulta(
    "SELECT r.type, a.address FROM recipients r JOIN addresses a ON a.ROWID = r.address WHERE r.message = ?1 ORDER BY r.type, r.position")
let adjuntos = Consulta("SELECT COALESCE(name, '') FROM attachments WHERE message = ?1 ORDER BY ROWID")

// Carpeta de datos de cada buzón: <cuenta>/<a>.mbox/<b>.mbox/<UUID>/Data
var datosDe: [Int64: String] = [:]
func carpetaDatos(_ buzon: Int64) -> String? {
    if let c = datosDe[buzon] { return c }
    guard let nombre = nombreDe[buzon] else { return nil }
    let mbox = "\(base)/\(cuenta)/" + nombre.split(separator: "/").map { "\($0).mbox" }.joined(separator: "/")
    guard let hijos = try? fm.contentsOfDirectory(atPath: mbox) else { return nil }
    for h in hijos where fm.fileExists(atPath: "\(mbox)/\(h)/Data") {
        datosDe[buzon] = "\(mbox)/\(h)/Data"
        return datosDe[buzon]
    }
    return nil
}

/// El correo tal cual (RFC 822) de su .emlx: la primera línea dice cuántos bytes siguen.
func crudo(_ rowid: Int64, _ buzon: Int64) -> Data? {
    guard let datos = carpetaDatos(buzon) else { return nil }
    let miles = rowid / 1000
    let sub = miles > 0 ? String(String(miles).reversed()).map { String($0) }.joined(separator: "/") + "/" : ""
    for nombre in ["\(rowid).emlx", "\(rowid).partial.emlx"] {
        guard let d = fm.contents(atPath: "\(datos)/\(sub)Messages/\(nombre)") else { continue }
        guard let fin = d.firstIndex(of: 0x0A), let n = Int(String(decoding: d[d.startIndex..<fin], as: UTF8.self).trimmingCharacters(in: .whitespaces)) else {
            continue
        }
        let inicio = d.index(after: fin)
        let largo = min(n, d.count - (inicio - d.startIndex), MAX_CRUDO)
        return largo > 0 ? d.subdata(in: inicio..<(inicio + largo)) : nil
    }
    return nil
}

var correos: [[String: Any]] = []
var nuevos = 0, faltan = 0, sinArchivo = 0, crudoTotal = 0
var paraCuenta: [String: Int] = [:]
principal.entero(1, desde)
principal.filas { st in
    let rowid = sqlite3_column_int64(st, 0)
    let id = "ic-0-\(rowid)"
    let buzon = sqlite3_column_int64(st, 8)
    let comentario = txt(st, 4), direccion = txt(st, 3)
    var o: [String: Any] = [
        "id": id,
        "buzon": nombreDe[buzon] ?? "INBOX",
        "fecha": iso.string(from: Date(timeIntervalSince1970: TimeInterval(sqlite3_column_int64(st, 1)))),
        "asunto": txt(st, 2),
        "de": comentario.isEmpty ? direccion : "\(comentario) <\(direccion)>",
        "leido": sqlite3_column_int64(st, 5) != 0,
        "respondido": (sqlite3_column_int64(st, 6) & 4) != 0,
        "message_id": txt(st, 7),
    ]
    var para: [String] = [], cc: [String] = []
    destinatarios.entero(1, rowid)
    destinatarios.filas { r in
        let a = txt(r, 1)
        switch sqlite3_column_int64(r, 0) {
        case 0: para.append(a); paraCuenta[a.lowercased(), default: 0] += 1
        case 1: cc.append(a)
        default: break
        }
    }
    o["para"] = para.joined(separator: ", ")
    o["cc"] = cc.joined(separator: ", ")
    var nombres: [String] = []
    adjuntos.entero(1, rowid)
    adjuntos.filas { r in nombres.append(txt(r, 0)) }
    o["adjuntos"] = nombres
    if !conocidos.contains(id) {
        if nuevos >= MAX_NUEVOS || crudoTotal >= MAX_CRUDO_TOTAL {
            faltan += 1
        } else if let d = crudo(rowid, buzon) {
            nuevos += 1
            crudoTotal += d.count
            o["crudo"] = d.base64EncodedString()
        } else {
            sinArchivo += 1  // Mail aún no lo baja: se intenta en la siguiente vuelta
        }
    }
    correos.append(o)
}

// Su dirección de iCloud: la más repetida en "Para" con dominio de Apple.
let correo = paraCuenta.filter { k, _ in DOMINIOS_APPLE.contains { k.hasSuffix("@" + $0) } }.max { $0.value < $1.value }?.key ?? ""

escribir(["correo": correo, "correos": correos, "faltan": faltan, "sin_archivo": sinArchivo])
