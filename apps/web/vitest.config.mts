import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const here = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  // tsconfig says jsx: "preserve" (for Next); tests that render components need a real transform.
  // (Vite 8 transforms with oxc.)
  oxc: { jsx: { runtime: "automatic" } },
  resolve: {
    alias: {
      "@": here,
      // `server-only` throws outside a React Server environment; tests are plain Node.
      "server-only": path.resolve(here, "test/server-only-stub.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["lib/**/*.test.ts", "app/**/*.test.ts"],
    // PGlite boots a real Postgres in WASM: give DB suites time on slow machines.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
