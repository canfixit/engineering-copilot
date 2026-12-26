// SPDX-License-Identifier: Apache-2.0
import react from "@vitejs/plugin-react";
import type { ProxyOptions } from "vite";
import { defineConfig } from "vitest/config";

// The same rules as nginx.conf: read requests only, and a host name that the API accepts.
// Vite itself refuses host names other than localhost.
const api: ProxyOptions = {
  target: "http://api:8000",
  headers: { host: "localhost" },
  bypass(request, response) {
    if (request.method === "GET" || request.method === "HEAD") return undefined;
    response?.writeHead(405).end();
    return false;
  },
};

export default defineConfig({
  plugins: [react()],
  cacheDir: "/tmp/vite", // Everything else in the container is read-only.
  server: { proxy: { "/api/v1": api, "/health/ready": api } },
  // Inlined assets would need a weaker content security policy.
  build: { assetsInlineLimit: 0, modulePreload: { polyfill: false } },
  test: {
    environment: "jsdom",
    include: ["tests/**/*.test.{ts,tsx}"],
    setupFiles: ["tests/setup.ts"],
    restoreMocks: true,
    unstubGlobals: true,
  },
});
