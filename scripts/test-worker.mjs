/**
 * Integration tests for worker/index.js — the only runtime this site has.
 *
 * Runs the real Worker module in Node against a fake ASSETS binding backed by
 * out/, so the content-negotiation, 404, CORS, body-limit and JSON-RPC paths are
 * exercised without wrangler or a network. No dependencies: Node 24 already has
 * Request/Response/URL/crypto.
 *
 *   node scripts/test-worker.mjs   (needs `yarn export` first)
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import { pathToFileURL } from "node:url";

const OUT = join(process.cwd(), "out");
const failures = [];
let checks = 0;
const ok = (cond, message) => { checks += 1; if (!cond) failures.push(message); };

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".avif": "image/avif",
  ".webp": "image/webp",
  ".xml": "application/xml; charset=utf-8",
};

/** Minimal stand-in for the Workers Assets binding. */
function assetsFetch(request) {
  const url = new URL(request.url);
  let path = decodeURIComponent(url.pathname);
  if (path.endsWith("/")) path += "index.html";
  else if (!extname(path)) path += ".html";
  const file = join(OUT, path.replace(/^\/+/, ""));
  if (!file.startsWith(OUT) || !existsSync(file) || !statSync(file).isFile()) {
    // A missing hashed asset: the Worker must strip the inherited immutable TTL.
    return new Response("not found", {
      status: 404,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=31536000, immutable" },
    });
  }
  return new Response(request.method === "HEAD" ? null : readFileSync(file), {
    status: 200,
    headers: { "content-type": TYPES[extname(file)] || "application/octet-stream" },
  });
}

const env = { ASSETS: { fetch: assetsFetch } };
const { default: worker } = await import(pathToFileURL(join(process.cwd(), "worker", "index.js")).href);

async function call(path, init = {}) {
  return worker.fetch(new Request("https://prologue.dev" + path, init), env);
}

// --- markdown content negotiation -------------------------------------------
{
  const res = await call("/about", { headers: { accept: "text/markdown" } });
  ok(res.status === 200, "markdown /about status " + res.status);
  ok((res.headers.get("content-type") || "").startsWith("text/markdown"), "markdown /about content-type " + res.headers.get("content-type"));
  const text = await res.text();
  ok(text.startsWith("---"), "markdown /about should start with frontmatter");
  ok((res.headers.get("vary") || "").toLowerCase().includes("accept"), "markdown /about missing Vary: Accept");
}
{
  const res = await call("/about", { headers: { accept: "text/html" } });
  ok(res.status === 200 && (res.headers.get("content-type") || "").includes("text/html"), "html /about should stay HTML");
}
{
  const res = await call("/about", { method: "HEAD", headers: { accept: "text/markdown" } });
  ok(res.status === 200, "HEAD markdown status " + res.status);
  ok((await res.text()) === "", "HEAD markdown must have no body");
}
{
  // Double-encoded traversal must not alias an exported markdown file.
  const res = await call("/foo/%252e%252e/%252e%252e/about", { headers: { accept: "text/markdown" } });
  const text = await res.text();
  ok(!((res.headers.get("content-type") || "").includes("text/markdown") && text.startsWith("---")), "traversal returned markdown");
}

// --- 404 policy --------------------------------------------------------------
{
  const res = await call("/definitely-missing");
  ok(res.status === 404, "missing page status " + res.status);
  ok(res.headers.get("cache-control") === "no-store", "404 must be no-store, got " + res.headers.get("cache-control"));
  ok(res.headers.get("x-content-type-options") === "nosniff", "404 must be nosniff");
}

// --- /search proxy -----------------------------------------------------------
const originalFetch = globalThis.fetch;
const seen = [];
globalThis.fetch = async (url, init) => {
  seen.push({ url: String(url), init });
  return new Response(JSON.stringify({ success: true, result: { chunks: [] } }), { status: 200 });
};
{
  const res = await call("/search", { method: "POST", headers: { "content-type": "text/plain" }, body: "x" });
  ok(res.status === 415, "search wrong content-type → 415, got " + res.status);
}
{
  const res = await call("/search", { method: "POST", headers: { "content-type": "application/json", origin: "https://evil.example" }, body: "{}" });
  ok(res.status === 403, "search foreign origin → 403, got " + res.status);
  ok(!res.headers.get("access-control-allow-origin"), "403 must not echo the origin");
}
{
  const res = await call("/search", { method: "OPTIONS", headers: { origin: "https://evil.example" } });
  ok(res.status === 403, "search OPTIONS foreign origin → 403, got " + res.status);
  ok(!res.headers.get("access-control-allow-origin"), "OPTIONS 403 must not echo the origin");
}
{
  const res = await call("/search", { method: "GET" });
  ok(res.status === 405, "search GET → 405, got " + res.status);
  ok(res.headers.get("allow") === "POST, OPTIONS", "search 405 must advertise Allow");
}
{
  const big = JSON.stringify({ messages: [{ role: "user", content: "x".repeat(70 * 1024) }] });
  const res = await call("/search", { method: "POST", headers: { "content-type": "application/json", origin: "https://prologue.dev" }, body: big });
  ok(res.status === 413, "search oversized body → 413, got " + res.status);
}
{
  const res = await call("/search", { method: "POST", headers: { "content-type": "application/json", origin: "https://prologue.dev" }, body: "{\"messages\":[]}" });
  ok(res.status === 200, "search happy path → 200, got " + res.status);
  ok((res.headers.get("content-type") || "").includes("application/json"), "search 200 content-type");
  ok(res.headers.get("referrer-policy") === "strict-origin-when-cross-origin", "search 200 missing referrer-policy");
  ok(res.headers.get("x-frame-options") === "SAMEORIGIN", "search 200 missing x-frame-options");
  ok(res.headers.get("access-control-allow-origin") === "https://prologue.dev", "search 200 should allow the same origin");
}
globalThis.fetch = originalFetch;

// --- MCP / A2A ---------------------------------------------------------------
{
  const res = await call("/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }) });
  const json = await res.json();
  ok(res.status === 200 && json.result?.protocolVersion, "mcp initialize");
  ok(res.headers.get("referrer-policy") === "strict-origin-when-cross-origin", "mcp response missing baseline headers");
}
{
  const big = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { pad: "x".repeat(200 * 1024) } });
  const res = await call("/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: big });
  ok(res.status === 413, "mcp oversized body → 413, got " + res.status);
}
{
  const res = await call("/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) });
  ok(res.status === 202, "mcp notification → 202, got " + res.status);
}
{
  const res = await call("/a2a", { method: "POST", headers: { "content-type": "application/json" }, body: "{oops" });
  const json = await res.json();
  ok(res.status === 400 && json.error?.code === -32700, "a2a parse error → -32700, got " + res.status);
}

// --- preview host ------------------------------------------------------------
{
  const { default: meta } = await import(pathToFileURL(join(process.cwd(), "data", "sitemetadata.js")).href);
  const host = meta.testUrl ? new URL(meta.testUrl).hostname : null;
  if (host) {
    const res = await worker.fetch(new Request("https://" + host + "/about"), env);
    ok(res.headers.get("x-robots-tag") === "noindex, nofollow", "preview host must be noindex");
    ok(res.headers.get("cache-control") === "no-store", "preview host must be no-store");
  }
}

if (failures.length > 0) {
  console.error("worker test FAILED (" + failures.length + "/" + checks + "):");
  for (const failure of failures) console.error("  - " + failure);
  process.exit(1);
}
console.log("worker test OK: " + checks + " checks");
