import { env } from "cloudflare:workers";
import { applyD1Migrations } from "cloudflare:test";

// Aplica las migraciones a la D1 de prueba antes de cada archivo de pruebas.
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
