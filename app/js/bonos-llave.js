// La llave de Mis bonos (21-dic-2026): la da `POST /bonos/abrir` al teclear la contraseña y vive solo en la memoria de
// esta pestaña. Se olvida al vencer (15 min), al recargar y si la app pasa más de un minuto en el fondo (bonos-pin.js).
// `pedir` (api.js) la manda en `X-Bonos-Llave` mientras sirva. Sin imports: api.js y bonos-pin.js la comparten.
let actual = null; // { llave, vence (ms) }

export function llaveBonos(ahora = Date.now()) {
  if (actual && actual.vence > ahora) return actual.llave;
  actual = null;
  return null;
}

export function ponerLlave(llave, venceIso) {
  const vence = Date.parse(venceIso);
  actual = typeof llave === "string" && Number.isFinite(vence) ? { llave, vence } : null;
}

/** La quita y la devuelve (null si no había). */
export function olvidarLlave() {
  const l = actual?.llave ?? null;
  actual = null;
  return l;
}
