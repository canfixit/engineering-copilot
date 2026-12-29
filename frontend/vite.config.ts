// SPDX-License-Identifier: Apache-2.0
import type { IncomingMessage } from "node:http";
import react from "@vitejs/plugin-react";
import type { Plugin, ProxyOptions } from "vite";
import { defineConfig } from "vitest/config";

const ID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
// The writes that docs/adr/0002-workbench-workflow.md lists.
const WRITES = new RegExp(
  "^/api/v1/(?:projects|cases|proposals|executions" +
    `|proposals/${ID}/(?:validate|approve|reject)|executions/${ID}/(?:authorise|reject|queue|cancel))$`,
);
// The one request to the opt-in gateway of docs/adr/0005-responses-gateway.md, which has every rule of a
// write, and the most bytes that it can have.
const ASK = "/copilot/v1/interpret";
const LONGEST = 25_000;

const OVERRIDES = ["x-http-method-override", "x-http-method", "x-method-override"];

/** "name:port" with the port written out, or undefined for any other host name or port. */
function authority(text: string): string | undefined {
  const [, name, port = "80"] = /^(localhost|127\.0\.0\.1)(?::([1-9]\d{0,4}))?$/.exec(text) ?? [];
  return name && Number(port) <= 65535 ? `${name}:${port}` : undefined;
}

// The same rules as nginx.conf. Returns the status to refuse a request with, if any.
function refusal({ method, url = "", headersDistinct: headers }: IncomingMessage): number | undefined {
  // Vite's own check also accepts every IP address, every name under .localhost and a missing
  // name. The proxy replaces the name, so the API could not refuse them any more.
  const site = headers.host?.length === 1 ? authority((headers.host[0] ?? "").toLowerCase()) : undefined;
  if (!site) return 421;
  if (OVERRIDES.some((name) => headers[name])) return 405;
  if (method === "GET" || method === "HEAD") {
    // The proxy resolves ".." before it passes a path on, so check the path it will send.
    const { pathname } = new URL(url, "http://localhost");
    if (pathname.startsWith("/copilot/")) return 405;
    return /^\/(api\/v1\/|health\/ready$)/.test(pathname) ? undefined : 404;
  }
  // The URL is compared as it was sent, so no other spelling of a path is accepted.
  const ask = url === ASK;
  const write = ask || WRITES.test(url);
  if (method !== "POST" || !(write || url === "/api/v1/comparisons")) return 405;
  // A write has to come from this page. A comparison, which the API calculates and does not
  // store, may also come from a program, which sends no origin.
  const { origin, "sec-fetch-site": from, "content-type": type } = headers;
  const [page = "", ...more] = origin ?? [];
  const same = more.length === 0 && page.startsWith("http://") && authority(page.slice("http://".length)) === site;
  if ((origin ?? write) && !same) return 403;
  if (from && !(from.length === 1 && from[0] === "same-origin")) return 403;
  // A form of another site can send every other type without asking first.
  const json = type?.length === 1 && /^application\/json(?:[ \t]*;[ \t]*charset=utf-8)?$/i.test(type[0] ?? "");
  if (write && !json) return 415;
  if (!ask) return undefined;
  // The size is known before anything of it is passed on.
  const [length] = headers["content-length"] ?? [];
  if (length === undefined) return 411;
  return Number(length) > LONGEST ? 413 : undefined;
}

// Host names are not case-sensitive, but Vite's own check refuses "LocalHost" before the proxy sees it.
// It gets this one name in the case it expects. Every other name stays as it is, for Vite to refuse.
const anyCaseOfLocalhost: Plugin = {
  name: "any-case-of-localhost",
  configureServer({ httpServer }) {
    httpServer?.prependListener("request", ({ headers }: IncomingMessage) => {
      if (/^localhost(?::\d+)?$/i.test(headers.host ?? "")) headers.host = headers.host?.toLowerCase();
    });
  },
};

const api: ProxyOptions = {
  target: "http://api:8000",
  bypass(request, response) {
    const status = refusal(request);
    if (status !== undefined) {
      response?.writeHead(status).end();
      return false;
    }
    // The API repeats the check of a write, which needs the host name the browser used.
    const isWrite = request.method === "POST" && WRITES.test(request.url ?? "");
    request.headers.host = isWrite ? request.headersDistinct.host?.[0] : "localhost";
    return undefined;
  },
};

const gateway: ProxyOptions = {
  target: "http://copilot:8090",
  proxyTimeout: 12_000, // The gateway gives up after 9 seconds, and the page after 10.
  bypass(request, response) {
    const status = refusal(request);
    if (status === undefined) return undefined; // With the host name the browser used, for the gateway to check again.
    response?.writeHead(status).end();
    return false;
  },
};

export default defineConfig({
  plugins: [react(), anyCaseOfLocalhost],
  cacheDir: "/tmp/vite", // Everything else in the container is read-only.
  server: {
    cors: false, // Vite would let pages on every other local port read the answers.
    proxy: { "/api/v1/": api, "/health/ready": api, "/copilot/": gateway },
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
