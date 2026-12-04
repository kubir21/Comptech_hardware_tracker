import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { TEST_DATABASE_URL } from "./tests/helpers/test-env";

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@": r("./src"),
      // `server-only` throws outside Next's server bundle; tests are server code.
      "server-only": r("./tests/helpers/empty.ts"),
    },
  },
  test: {
    environment: "node",
    globalSetup: ["./tests/helpers/global-setup.ts"],
    // Tests share one database, so files run one after another.
    fileParallelism: false,
    env: {
      DATABASE_URL: TEST_DATABASE_URL,
      APP_ORIGIN: "http://localhost:3000",
      DATA_DIR: join(tmpdir(), "comptech-field-test-data"),
      WHATSAPP_DRIVER: "log",
      // Fixed throwaway keys: tests must be repeatable and never use real secrets.
      OTP_SECRET: "test-otp-secret-test-otp-secret-0123456789",
      OUTBOX_KEY: "dGVzdC1vdXRib3gta2V5LTMyLWJ5dGVzLWxvbmctISE=",
    },
  },
});
