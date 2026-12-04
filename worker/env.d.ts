// Secretos y bindings que solo existen en pruebas o como secretos del Worker.
declare namespace Cloudflare {
  interface Env {
    INGEST_TOKEN: string;
    TEST_MIGRATIONS: import("@cloudflare/vitest-pool-workers").D1Migration[];
  }
}
