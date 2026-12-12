import { networkInterfaces } from "node:os";
import path from "node:path";
import { loadEnvConfig } from "@next/env";
import type { NextConfig } from "next";

// Monorepo root. `pnpm --filter @sahu/web ...` runs with cwd = apps/web.
const repoRoot = path.join(process.cwd(), "..", "..");

// One .env for the whole repo (root), instead of a separate apps/web/.env.
// Inside Docker there is no .env file — compose injects env vars directly.
// forceReload = true is required: the Next CLI has already called loadEnvConfig()
// for apps/web (which has no .env), and without it @next/env returns that cached,
// empty result — so the root .env would silently never be loaded.
loadEnvConfig(repoRoot, process.env.NODE_ENV !== "production", console, true);

// This PC's own network addresses: opening `pnpm dev` from a phone on the same Wi-Fi
// (http://192.168.x.x:3000) must be allowed to load the dev scripts, or nothing on the page works.
const lanHosts = Object.values(networkInterfaces())
  .flat()
  .filter((a) => a && a.family === "IPv4" && !a.internal)
  .map((a) => a!.address);

const nextConfig: NextConfig = {
  allowedDevOrigins: lanHosts,
  // Small self-contained server bundle for the Docker image. Only enabled there
  // (Dockerfile sets NEXT_STANDALONE=1): on Windows hosts, standalone tracing
  // needs symlink rights (Developer Mode) and `pnpm build` would fail with EPERM.
  output: process.env.NEXT_STANDALONE === "1" ? "standalone" : undefined,
  outputFileTracingRoot: repoRoot,
  // Optional: build into another folder (e.g. to verify a build while `pnpm dev` uses .next).
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // @sahu/shared ships TypeScript source; Next compiles it.
  transpilePackages: ["@sahu/shared"],
  // PGlite (embedded Postgres, DATABASE_URL=pglite:…) loads its WASM + data files at runtime: never bundle it.
  serverExternalPackages: ["@electric-sql/pglite", "@electric-sql/pglite-pgvector", "undici"],
  poweredByHeader: false,
  // gzip for pages and assets. The SSE chat stream sends Cache-Control: no-transform,
  // which the compressor skips, so streaming is never buffered.
  compress: true,
  reactStrictMode: true,
  // Put <title>/<meta description> in <head> for every client, not streamed into <body>
  // (search engines and link previews read the head; our metadata is cheap to compute).
  htmlLimitedBots: /.*/,
  async rewrites() {
    // Browsers ask for /favicon.ico on their own; serve our icon instead of a 404.
    return [{ source: "/favicon.ico", destination: "/icons/icon-192.png" }];
  },
  async headers() {
    return [
      {
        // Font files never change in place (rename them if they do): cache for a year.
        source: "/fonts/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        // The service worker must never be served stale, or updates would never reach users.
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
        ],
      },
    ];
  },
};

export default nextConfig;
