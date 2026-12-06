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
    TEST_MIGRATIONS: import("@cloudflare/vitest-pool-workers").D1Migration[];
  }
}
