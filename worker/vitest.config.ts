import { defineConfig } from "vitest/config";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-pool-workers";

export default defineConfig(async () => {
  const migraciones = await readD1Migrations("./migrations");
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.toml" },
        miniflare: {
          bindings: {
            INGEST_TOKEN: "token-de-prueba",
            TEST_MIGRATIONS: migraciones,
            APP_ORIGIN: "https://chasep-app.pages.dev",
            RP_ID: "chasep-app.pages.dev",
          },
        },
      }),
    ],
    test: {
      setupFiles: ["./test/aplicar-migraciones.ts"],
    },
  };
});
