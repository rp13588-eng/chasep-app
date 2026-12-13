// Secretos y bindings que solo existen en pruebas o como secretos del Worker.
declare namespace Cloudflare {
  interface Env {
    INGEST_TOKEN: string;
    /** JWK de la llave privada VAPID (P-256), como texto. Secreto: `wrangler secret put VAPID_PRIVADA`. */
    VAPID_PRIVADA: string;
    /** Llave pública VAPID en base64url (va en [vars] de wrangler.toml). */
    VAPID_PUBLICA: string;
    /** `sub` del JWT VAPID: una URL https de contacto. */
    VAPID_SUJETO: string;
    /** Correo (Gmail API): cliente OAuth de Google. Secretos que pone Alejandro con `wrangler secret put`. */
    GOOGLE_CLIENT_ID?: string;
    GOOGLE_CLIENT_SECRET?: string;
    /** 32 bytes en base64: llave AES-GCM con la que se cifra el permiso de Gmail en D1. */
    CORREO_CLAVE?: string;
    /** "1" solo en local (`wrangler dev --var CORREO_SIMULADO:1`) o en pruebas: Google y Gmail simulados. */
    CORREO_SIMULADO?: string;
    /** Correo › Importantes: llave de la API de Anthropic (Claude). Secreto que pone Alejandro con `wrangler secret put`. */
    ANTHROPIC_API_KEY?: string;
    /** "1" solo en local o en pruebas: Claude simulado (`claude-simulado.ts`), sin llamar a Anthropic. */
    CLAUDE_SIMULADO?: string;
    /** Correo › iCloud (IMAP): su correo de iCloud y una contraseña de app de Apple. Secretos que pone Alejandro. */
    ICLOUD_USUARIO?: string;
    ICLOUD_CLAVE_APP?: string;
    /** "1" solo en local o en pruebas: iCloud simulado (servidor IMAP de mentira en icloud.ts). CORREO_SIMULADO también lo enciende. */
    ICLOUD_SIMULADO?: string;
    TEST_MIGRATIONS: import("@cloudflare/vitest-pool-workers").D1Migration[];
  }
}
