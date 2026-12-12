// Google y Gmail de mentira para el Correo: solo con CORREO_SIMULADO = "1" (vista previa local y pruebas). Responde
// como las rutas reales que usa `gmail.ts` (token, revocar, perfil, lista y metadatos de un mensaje), con correos
// inventados cuya edad se cuenta desde ahora. Nada de aquí es de Alejandro.
type Ficticio = { id: string; de: string; asunto: string; extracto: string; horas: number; cat: "principal" | "promo" | "avisos"; no_leido: boolean; estrella: boolean };

const FICTICIOS: Ficticio[] = [
  { id: "s01", de: '"Distribuidores Hycite" <avisos@hycite.com>', asunto: "Estado de cuenta de noviembre", extracto: "Adjuntamos el estado de cuenta del periodo. Cualquier duda, escríbanos.", horas: 2, cat: "principal", no_leido: true, estrella: false },
  { id: "s02", de: '"Oficina" <oficina@ejemplo.com>', asunto: "Depósitos de la semana", extracto: "Te paso los depósitos que llegaron hoy para que los revises &amp; confirmes.", horas: 5, cat: "principal", no_leido: true, estrella: true },
  { id: "s03", de: '"Royal Prestige" <noticias@royalprestige.com>', asunto: "Lanzamiento de la línea 2027", extracto: "Conoce los productos nuevos y las fechas de la convención.", horas: 26, cat: "promo", no_leido: false, estrella: false },
  { id: "s04", de: '"Distribuidor Norte" <distribuidor.norte@ejemplo.com>', asunto: "Pedido de la semana", extracto: "Quedó listo el pedido; ¿lo recogemos el lunes?", horas: 30, cat: "principal", no_leido: false, estrella: false },
  { id: "s05", de: '"Tienda en línea" <ofertas@tienda.ejemplo>', asunto: "Solo hoy: 40% en electrónica", extracto: "Aprovecha las ofertas de fin de semana antes de que se acaben.", horas: 3, cat: "promo", no_leido: true, estrella: false },
  { id: "s06", de: '"Banco Ejemplo" <alertas@banco.ejemplo>', asunto: "Se realizó un cargo a tu tarjeta", extracto: "Cargo por $1,250.00 en COMERCIO EJEMPLO. Si no lo reconoces, llámanos.", horas: 1, cat: "avisos", no_leido: true, estrella: false },
  { id: "s07", de: '"Paquetería" <envios@paqueteria.ejemplo>', asunto: "Tu paquete va en camino", extracto: "El envío 123456 llega mañana entre 9:00 y 14:00.", horas: 20, cat: "avisos", no_leido: false, estrella: false },
  { id: "s08", de: '"Boletín de negocios" <boletin@noticias.ejemplo>', asunto: "Las 5 noticias de la semana", extracto: "Lo que pasó en los mercados, en cinco minutos de lectura.", horas: 50, cat: "promo", no_leido: false, estrella: false },
  { id: "s09", de: '"Red social" <notificaciones@red.ejemplo>', asunto: "Tienes 3 notificaciones nuevas", extracto: "A 3 personas les gustó tu publicación.", horas: 8, cat: "avisos", no_leido: true, estrella: false },
  { id: "s10", de: '"Distribuidores Hycite" <avisos@hycite.com>', asunto: "Cierre de mes: fechas", extracto: "Recordatorio de las fechas de cierre del mes de diciembre.", horas: 24 * 12, cat: "principal", no_leido: false, estrella: true },
  { id: "s11", de: '"Aerolínea" <reservas@aerolinea.ejemplo>', asunto: "Confirmación de tu vuelo", extracto: "Tu reservación ABC123 está confirmada. Documenta en línea 24 h antes.", horas: 24 * 9, cat: "avisos", no_leido: false, estrella: false },
  { id: "s12", de: '"Cursos en línea" <hola@cursos.ejemplo>', asunto: "Tu certificado está listo", extracto: "Felicidades por terminar el curso. Descarga tu certificado.", horas: 24 * 20, cat: "promo", no_leido: true, estrella: false },
  { id: "s13", de: "contabilidad@ejemplo.com", asunto: "Facturas pendientes", extracto: "Faltan tres facturas de noviembre para cerrar la contabilidad.", horas: 24 * 40, cat: "principal", no_leido: false, estrella: true },
];

/** El permiso y el acceso de mentira que da el token simulado (las pruebas revisan que no queden en claro en D1). */
const PERMISO = "permiso-simulado";
const ACCESO = "acceso-simulado";

const json = (datos: unknown, status = 200) => new Response(JSON.stringify(datos), { status, headers: { "Content-Type": "application/json" } });

function correoDe(de: string): string {
  return (/<([^>]+)>/.exec(de)?.[1] ?? de).toLowerCase();
}

/** Lo que entiende de la búsqueda: lo que arma `consultaGmail`, y nada más. */
function coincide(f: Ficticio, q: string): boolean {
  const desde = (grupo: string) => grupo.split(" OR ").some((t) => correoDe(f.de).endsWith(t.trim().toLowerCase()));
  const incluir = /(?:^| )from:\(([^)]*)\)/.exec(q);
  const excluir = /-from:\(([^)]*)\)/.exec(q);
  if (incluir && !desde(incluir[1])) return false;
  if (excluir && desde(excluir[1])) return false;
  if (q.includes("is:starred") && !f.estrella) return false;
  if (q.includes("is:unread") && !f.no_leido) return false;
  if (q.includes("category:promotions") && f.cat !== "promo") return false;
  if (q.includes("category:updates") && f.cat !== "avisos") return false;
  const dias = /newer_than:(\d+)d/.exec(q);
  if (dias && f.horas > Number(dias[1]) * 24) return false;
  return true;
}

export async function fetchSimulado(url: string, init?: RequestInit): Promise<Response> {
  const u = new URL(url);
  if (u.hostname === "oauth2.googleapis.com" && u.pathname === "/token") {
    const p = new URLSearchParams(String(init?.body ?? ""));
    if (p.get("grant_type") === "authorization_code") {
      if (p.get("code") !== "simulado") return json({ error: "invalid_grant" }, 400);
      return json({
        access_token: ACCESO,
        expires_in: 3600,
        refresh_token: PERMISO,
        scope: "https://www.googleapis.com/auth/gmail.modify",
      });
    }
    return json({ access_token: ACCESO, expires_in: 3600 });
  }
  if (u.hostname === "oauth2.googleapis.com" && u.pathname === "/revoke") return json({});
  if (u.hostname !== "gmail.googleapis.com") return json({ error: "simulado" }, 404);
  const ruta = u.pathname.replace("/gmail/v1/users/me", "");
  if (ruta === "/profile") return json({ emailAddress: "alejandro@ejemplo.com" });
  if (ruta === "/messages") {
    const todos = FICTICIOS.filter((f) => coincide(f, u.searchParams.get("q") ?? "")).sort((a, b) => a.horas - b.horas);
    const desde = Number(u.searchParams.get("pageToken") ?? 0);
    const max = Number(u.searchParams.get("maxResults") ?? 20);
    const pagina = todos.slice(desde, desde + max);
    return json({
      messages: pagina.map((f) => ({ id: f.id, threadId: `h-${f.id}` })),
      ...(desde + max < todos.length ? { nextPageToken: String(desde + max) } : {}),
    });
  }
  const m = /^\/messages\/([^/]+)$/.exec(ruta);
  const f = m && FICTICIOS.find((x) => x.id === m[1]);
  if (!f) return json({ error: "no existe" }, 404);
  return json({
    id: f.id,
    threadId: `h-${f.id}`,
    labelIds: [
      ...(f.cat === "promo" ? ["CATEGORY_PROMOTIONS"] : f.cat === "avisos" ? ["CATEGORY_UPDATES"] : []),
      ...(f.no_leido ? ["UNREAD"] : []),
      ...(f.estrella ? ["STARRED"] : []),
      "INBOX",
    ],
    snippet: f.extracto,
    internalDate: String(Date.now() - f.horas * 3_600_000),
    payload: { headers: [{ name: "From", value: f.de }, { name: "Subject", value: f.asunto }] },
  });
}
