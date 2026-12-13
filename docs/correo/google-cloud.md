# Correo · pasos en Google Cloud (los hace Alejandro, una sola vez)

La app lee el Gmail de Alejandro con la Gmail API. Para eso Google pide un proyecto con un cliente OAuth. Nada de esto va al repo: el ID y el secreto del cliente viven como secretos del Worker.

1. Entra a console.cloud.google.com con tu Gmail y crea un proyecto: **CHASEP Correo**.
2. **APIs y servicios › Biblioteca:** busca **Gmail API** y actívala.
3. **Google Auth Platform › Comenzar:** nombre "CHASEP Reportes", tu correo como contacto, público **Externo**. Acepta y crea.
4. **Acceso a datos › Agregar permisos:** agrega `https://www.googleapis.com/auth/gmail.modify` y guarda.
5. **Público:** toca **Publicar app** (producción). No la mandes a verificación.
   Google no deja publicar hasta llenar en **Información de la marca**: página principal `https://chasep-app.pages.dev`, política de privacidad `https://chasep-app.pages.dev/privacidad.html` (`app/privacidad.html`, sale con el Correo) y dominios autorizados `chasep-app.pages.dev` y `chasep13588.workers.dev`. Por eso este paso va después de publicar la app. Sin logotipo: subirlo obliga a verificar.
6. **Clientes › Crear cliente:** "Aplicación web", nombre "Worker CHASEP". URI de redireccionamiento autorizado:
   `https://chasep-reportes.chasep13588.workers.dev/correo/oauth/callback`
7. Copia el ID y el secreto del cliente. **No los pegues en ningún chat.** En tu pestaña Terminal, cada comando te pide el valor:
   ```bash
   cd ~/chasep-app/worker && npx wrangler secret put GOOGLE_CLIENT_ID
   ```
   ```bash
   cd ~/chasep-app/worker && npx wrangler secret put GOOGLE_CLIENT_SECRET
   ```
   ```bash
   cd ~/chasep-app/worker && openssl rand -base64 32 | npx wrangler secret put CORREO_CLAVE
   ```
   El tercero crea la llave con la que el Worker cifra tu permiso de Gmail en D1. Si se pierde o se cambia, solo hay que volver a conectar Gmail.
   Hazlos fuera de las ventanas sin publicar: cada `secret put` crea una versión nueva del Worker (con el mismo código). Para revisar que quedaron los tres (solo salen los nombres, nunca los valores):
   ```bash
   cd ~/chasep-app/worker && npx wrangler secret list
   ```
8. Con el Correo publicado, en la app: pestaña **Correo › Conectar Gmail**. Google avisa que no verificó la app: **Configuración avanzada › Ir a CHASEP Reportes › Permitir**. Cierra esa ventana y vuelve a la app.

Si Google no deja publicar en producción sin verificar una app con `gmail.modify`, el respaldo es dejarla en modo prueba con tu cuenta como usuario de prueba: funciona igual, pero pide volver a conectar cada 7 días.

## Cómo se guarda el permiso
- El Worker recibe de Google un permiso duradero (refresh token) y un acceso de 1 hora. Los dos se guardan cifrados (AES-GCM, secreto `CORREO_CLAVE`) en la tabla `correo_cuenta` de D1.
- "Desconectar Gmail" (Ajustes › Correo) lo revoca en Google y lo borra. También se puede quitar desde myaccount.google.com › Seguridad › Apps de terceros; la app lo nota y vuelve a ofrecer "Conectar Gmail".
