# Agenda en el resumen de las 6:00 (lo hace Alejandro, una sola vez)

La app ya lee tu Gmail. Para que el resumen de las 6:00 traiga tu agenda de hoy, falta darle permiso de **ver** tu
calendario (no puede cambiarlo). Son dos partes: la 1 se puede hacer hoy; la 2, cuando la app nueva esté publicada.

## Parte 1 · Activar el calendario en Google (hoy, 2 minutos)
1. En tu Mac, abre esta dirección: https://console.cloud.google.com/apis/library/calendar-json.googleapis.com
2. Si te pide entrar, usa la misma cuenta de Google con la que hiciste los pasos de Gmail.
3. Arriba a la izquierda, junto a "Google Cloud", revisa que diga el mismo proyecto que usaste para Gmail. Si dice otro, tócalo y elige ese.
4. Toca el botón azul **Habilitar** (o **Enable**).
5. Si en lugar de "Habilitar" dice **Administrar** (o **Manage**), ya estaba listo: no toques nada más.

## Parte 2 · Volver a conectar (cuando te avise que ya está publicado)
1. Abre la app y entra a **Ajustes**.
2. Baja hasta **Correo** y toca **Conectar de nuevo**.
3. Google te muestra lo que pide la app: deja marcadas las dos casillas (correo y calendario) y toca **Continuar**.
4. Si sale un aviso de que Google no ha revisado la app, toca **Avanzado** y luego **Ir a…** (es tu propia app, igual que con Gmail).
5. Cierra esa ventana y vuelve a la app. En Ajustes › Correo debe decir **Agenda: conectada**.

Si te saltas la Parte 1, el resumen dice "Falta un paso: activar Google Calendar en Google Cloud". Mientras no hagas la
Parte 2, sale sin agenda y lo demás llega igual.
