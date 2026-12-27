// SPDX-License-Identifier: Apache-2.0
import type { IncomingMessage } from "node:http";
import react from "@vitejs/plugin-react";
import type { ProxyOptions } from "vite";
import { defineConfig } from "vitest/config";

// The same rules as nginx.conf. Returns the status to refuse a request with, if any.
function refusal({ method, url = "", headersDistinct }: IncomingMessage): number | undefined {
  // Vite's own check also accepts every IP address, every name under .localhost and a missing
  // name. The proxy replaces the name, so the API could not refuse them any more.
  const [host = "", ...others] = headersDistinct.host ?? [];
  if (others.length > 0 || !/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host)) return 421;
  // The one exception to reading. The API calculates a comparison and does not store it. The
  // URL is compared as it was sent, so no other spelling of the path is accepted.
  if (method === "POST" && url === "/api/v1/comparisons") return undefined;
  if (method !== "GET" && method !== "HEAD") return 405;
  // The proxy resolves ".." before it passes a path on, so check the path it will send.
  const { pathname } = new URL(url, "http://localhost");
  return /^\/(api\/v1\/|health\/ready$)/.test(pathname) ? undefined : 404;
}

const api: ProxyOptions = {
  target: "http://api:8000",
  headers: { host: "localhost" },
  bypass(request, response) {
    const status = refusal(request);
    if (status === undefined) return undefined;
    response?.writeHead(status).end();
    return false;
  },
};

export default defineConfig({
  plugins: [react()],
  cacheDir: "/tmp/vite", // Everything else in the container is read-only.
  server: {
    cors: false, // Vite would let pages on every other local port read the answers.
    proxy: { "/api/v1/": api, "/health/ready": api },
  },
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
