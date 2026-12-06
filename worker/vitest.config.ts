import { defineConfig } from "vitest/config";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-pool-workers";

export default defineConfig(async () => {
  const migraciones = await readD1Migrations("./migrations");
  // Llaves VAPID de usar y tirar: se generan en cada corrida y nunca se guardan en el repo.
  const par = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const publica = Buffer.from(await crypto.subtle.exportKey("raw", par.publicKey)).toString("base64url");
  const privada = JSON.stringify(await crypto.subtle.exportKey("jwk", par.privateKey));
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
            VAPID_PUBLICA: publica,
            VAPID_PRIVADA: privada,
          },
        },
      }),
    ],
    test: {
      setupFiles: ["./test/aplicar-migraciones.ts"],
    },
  };
});
