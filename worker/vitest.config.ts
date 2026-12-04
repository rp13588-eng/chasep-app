import { defineConfig } from "vitest/config";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-pool-workers";

export default defineConfig(async () => {
  const migraciones = await readD1Migrations("./migrations");
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.toml" },
        miniflare: {
          // El workerd embebido en el pool soporta hasta 2026-08-22; solo afecta a las pruebas.
          compatibilityDate: "2026-08-22",
          bindings: { INGEST_TOKEN: "token-de-prueba", TEST_MIGRATIONS: migraciones },
        },
      }),
    ],
    test: {
      setupFiles: ["./test/aplicar-migraciones.ts"],
    },
  };
});
