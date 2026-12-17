/**
 * Integration tests for worker/index.js — the only runtime this site has.
 *
 * Runs the real Worker module in Node against a fake ASSETS binding backed by
 * out/ (and the prebuilt /__markdown/manifest.json), so content negotiation,
 * 404/CORS policy, search hardening, A2A v1 and the dual-era MCP endpoint are
 * exercised without wrangler or a network. No test-framework dependency: Node
 * 24 already has Request/Response/URL/crypto.
 *
 *   node scripts/test-worker.mjs   (needs `yarn export` first)
 *
 * For local TDD before the parallel manifest generator has written out/, point
 * WORKER_TEST_MANIFEST at a fixture under .tmp/.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { extname, join } from "node:path";
import { pathToFileURL } from "node:url";

const OUT = join(process.cwd(), "out");
const failures = [];
let checks = 0;
const ok = (cond, message) => { checks += 1; if (!cond) failures.push(message); };
const eq = (actual, expected, message) => ok(actual === expected, message + " (got " + JSON.stringify(actual) + ", want " + JSON.stringify(expected) + ")");
const enc = new TextEncoder();

const MANIFEST_PATH = process.env.WORKER_TEST_MANIFEST || join(OUT, "__markdown", "manifest.json");
if (!existsSync(MANIFEST_PATH)) {
  console.error("worker test FAILED: manifest not found at " + MANIFEST_PATH);
  process.exit(2);
}
const manifestText = readFileSync(MANIFEST_PATH, "utf8");
const manifest = JSON.parse(manifestText);
const PAGES = manifest.pages;
const BY_PATH = new Map(PAGES.map((page) => [page.path, page]));
const LONGEST = PAGES.reduce((a, b) => (a.bytes >= b.bytes ? a : b));
ok(PAGES.length === 86, "manifest must contain exactly 86 public sitemap pages, got " + PAGES.length);
ok(BY_PATH.has("/") && BY_PATH.has("/about"), "manifest missing / or /about");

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

const assetCalls = [];
function resetAssetCalls() { assetCalls.length = 0; }

/** Raw stand-in for the Workers Assets binding. Caller records calls. */
function readAsset(request) {
  const url = new URL(request.url);
  const rawPath = url.pathname;
  let path = decodeURIComponent(rawPath);
  if (path === "/__markdown/manifest.json") {
    return new Response(request.method === "HEAD" ? null : manifestText, {
      status: 200,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  }
  if (path.endsWith("/")) path += "index.html";
  else if (!extname(path)) path += ".html";
  const file = join(OUT, path.replace(/^\/+/, ""));
  if (!file.startsWith(OUT) || !existsSync(file) || !statSync(file).isFile()) {
    return new Response("not found", {
      status: 404,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=31536000, immutable" },
    });
  }
  const headers = { "content-type": TYPES[extname(file)] || "application/octet-stream" };
  if (rawPath.startsWith("/__markdown/") && rawPath.endsWith(".md")) {
    headers["x-robots-tag"] = "noindex";
  }
  return new Response(request.method === "HEAD" ? null : readFileSync(file), { status: 200, headers });
}

function customEnv({ manifestBody = manifestText, manifestStatus = 200, files = {} } = {}) {
  return {
    ASSETS: {
      async fetch(request) {
        const url = new URL(request.url);
        assetCalls.push({ path: url.pathname, method: request.method });
        if (url.pathname === "/__markdown/manifest.json") {
          return new Response(request.method === "HEAD" ? null : manifestBody, {
            status: manifestStatus,
            headers: { "content-type": "application/json; charset=utf-8" },
          });
        }
        if (Object.prototype.hasOwnProperty.call(files, url.pathname)) {
          const value = files[url.pathname];
          if (value instanceof Response) return value;
          const status = value.status || 200;
          return new Response(request.method === "HEAD" ? null : value.body, {
            status,
            headers: value.headers || { "content-type": "text/markdown; charset=utf-8" },
          });
        }
        return readAsset(request);
      },
    },
  };
}

const env = customEnv();
const { default: worker } = await import(pathToFileURL(join(process.cwd(), "worker", "index.js")).href);

async function call(path, init = {}, targetEnv = env) {
  return worker.fetch(new Request("https://prologue.dev" + path, init), targetEnv);
}

const MODERN = "2026-07-28";
const LEGACY_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
const META_VERSION = "io.modelcontextprotocol/protocolVersion";
const META_CAPS = "io.modelcontextprotocol/clientCapabilities";
const META_SERVER = "io.modelcontextprotocol/serverInfo";

function mcpPost(body, { headers = {}, targetEnv = env, raw = false } = {}) {
  return call("/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...headers,
    },
    body: raw ? body : JSON.stringify(body),
  }, targetEnv);
}

function legacy(method, params, { id = 1, headers = {}, targetEnv = env, notification = false } = {}) {
  const body = { jsonrpc: "2.0", method };
  if (!notification) body.id = id;
  if (params !== undefined) body.params = params;
  return mcpPost(body, { headers, targetEnv });
}

function modern(method, params = {}, options = {}) {
  const {
    id = 1,
    metaVersion = MODERN,
    headerVersion = metaVersion,
    omitHeaderVersion = false,
    omitMetaVersion = false,
    omitCaps = false,
    caps = {},
    mcpMethod = method,
    omitMcpMethod = false,
    mcpName,
    omitMeta = false,
    headers = {},
    targetEnv = env,
    notification = false,
  } = options;
  const body = { jsonrpc: "2.0", method };
  if (!notification) body.id = id;
  if (!omitMeta) {
    const meta = {};
    if (!omitMetaVersion) meta[META_VERSION] = metaVersion;
    if (!omitCaps) meta[META_CAPS] = caps;
    body.params = { ...params, _meta: { ...(params._meta || {}), ...meta } };
  } else if (Object.keys(params).length > 0) {
    body.params = params;
  }
  const requestHeaders = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  if (!omitHeaderVersion) requestHeaders["mcp-protocol-version"] = headerVersion;
  if (!omitMcpMethod) requestHeaders["mcp-method"] = mcpMethod;
  if (mcpName !== undefined) requestHeaders["mcp-name"] = mcpName;
  return mcpPost(body, { headers: { ...requestHeaders, ...headers }, targetEnv });
}

function modernTool(name, args = {}, options = {}) {
  return modern("tools/call", { name, arguments: args }, { mcpName: options.mcpName ?? name, ...options });
}

function encodedHeader(value) {
  return "=?base64?" + Buffer.from(value, "utf8").toString("base64") + "?=";
}

function getHeader(res, name) { return res.headers.get(name); }
function hasNoWildcard(res) { return getHeader(res, "access-control-allow-origin") !== "*"; }

// --- manifest / Markdown content negotiation ---------------------------------
{
  resetAssetCalls();
  const res = await call("/about", { headers: { accept: "text/markdown" } });
  ok(res.status === 200, "markdown /about status " + res.status);
  ok((res.headers.get("content-type") || "").startsWith("text/markdown"), "markdown /about content-type " + res.headers.get("content-type"));
  const text = await res.text();
  const expected = readFileSync(join(OUT, "__markdown", "about.md"), "utf8");
  eq(text, expected, "negotiated /about must equal full out/__markdown/about.md");
  ok(text.startsWith("---"), "markdown /about should start with frontmatter");
  ok((res.headers.get("vary") || "").toLowerCase().includes("accept"), "markdown /about missing Vary: Accept");
  eq(res.headers.get("x-robots-tag"), null, "negotiated markdown must not inherit noindex");
  eq(res.headers.get("content-length"), String(Buffer.byteLength(expected)), "negotiated markdown Content-Length is UTF-8 bytes");
  ok((res.headers.get("content-signal") || "").includes("ai-input=yes"), "negotiated markdown missing Content-Signal");
  ok(Number(res.headers.get("x-markdown-tokens")) > 0, "negotiated markdown missing x-markdown-tokens");
  ok((res.headers.get("cache-control") || "").includes("max-age=0"), "negotiated markdown missing cache-control");
  ok(assetCalls.some((c) => c.path === "/__markdown/manifest.json"), "negotiation must read manifest.json");
  ok(assetCalls.some((c) => c.path === "/__markdown/about.md"), "negotiation must read manifest-named asset");
}
{
  const res = await call("/about", { headers: { accept: "text/html" } });
  ok(res.status === 200 && (res.headers.get("content-type") || "").includes("text/html"), "html /about should stay HTML");
}
{
  const res = await call("/about", { method: "HEAD", headers: { accept: "text/markdown" } });
  const expectedBytes = statSync(join(OUT, "__markdown", "about.md")).size;
  ok(res.status === 200, "HEAD markdown status " + res.status);
  ok((res.headers.get("content-type") || "").startsWith("text/markdown"), "HEAD markdown content-type");
  eq(res.headers.get("content-length"), String(expectedBytes), "HEAD markdown Content-Length matches GET bytes");
  eq(res.headers.get("x-robots-tag"), null, "HEAD negotiated markdown must not inherit noindex");
  eq(await res.text(), "", "HEAD markdown must have no body");
}
{
  // Direct assets remain pass-through and keep the noindex header from _headers.
  const res = await call("/__markdown/about.md", { headers: { accept: "text/html" } });
  eq(res.status, 200, "direct markdown asset status");
  eq(res.headers.get("x-robots-tag"), "noindex", "direct markdown asset keeps noindex");
  ok((res.headers.get("content-type") || "").startsWith("text/markdown"), "direct markdown asset content-type");
  const res2 = await call("/__markdown/about.md", { headers: { accept: "text/markdown" } });
  eq(res2.headers.get("x-robots-tag"), "noindex", "direct markdown asset with markdown Accept keeps noindex");
}
{
  // Exact canonical paths only; aliases fall through to ASSETS, never to Markdown.
  const aliases = ["/about/", "/about.html", "/%61bout", "//about", "/index.html"];
  for (const alias of aliases) {
    const res = await call(alias, { headers: { accept: "text/markdown" } });
    const ct = res.headers.get("content-type") || "";
    const body = await res.text();
    const isMarkdown = ct.includes("text/markdown") && body.startsWith("---");
    ok(!isMarkdown, "non-canonical alias " + alias + " must not negotiate Markdown (status " + res.status + ", ct " + ct + ")");
  }
  // Root is canonical and does negotiate.
  const root = await call("/", { headers: { accept: "text/markdown" } });
  ok(root.status === 200 && (root.headers.get("content-type") || "").startsWith("text/markdown"), "root canonical Markdown");
}
{
  // Accept parsing: OWS, q values, invalid q ignored, wildcard precedence, tie -> markdown.
  const markers = (accept, expected) => call("/about", { headers: { accept } }).then((res) => {
    const ct = (res.headers.get("content-type") || "").split(";")[0].trim();
    eq(ct, expected, "Accept: " + accept);
  });
  await markers("text/markdown ; q = 0.9 , text/html ; q = 0.8", "text/markdown");
  await markers("text/markdown;q=0.5, text/*;q=0.9", "text/html");
  await markers("text/markdown;q=0.9, text/html;q=0.8, text/*;q=0.2", "text/markdown");
  await markers("text/markdown;q=0.8, text/html;q=0.8", "text/markdown");
  await markers("text/html", "text/html");
  await markers("*/*", "text/html");
  await markers("text/markdown;q=abc, text/html;q=0.9", "text/html");
  await markers("text/markdown;q=2, text/html;q=0.9", "text/html");
  await markers("text/markdown;q=-1", "text/html");
  await markers("text/markdown;q=0, */*;q=1", "text/html");
  await markers("text/*", "text/html");
  await markers("text/*;q=0.9", "text/html");
  await markers("TEXT/MARKDOWN; CHARSET=utf-8", "text/markdown");
  await markers("application/json, text/event-stream", "text/html");
  await markers("text/markdown;foo=bar; q=0.7, text/html;q=0.6", "text/markdown");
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
{
  for (const path of ["/404", "/_not-found"]) {
    for (const accept of ["text/html", "text/markdown"]) {
      resetAssetCalls();
      const res = await call(path, { headers: { accept } });
      eq(res.status, 404, path + " with " + accept + " must be a real 404");
      eq(res.headers.get("cache-control"), "no-store", path + " must be no-store");
      ok(!(res.headers.get("content-type") || "").startsWith("text/markdown"), path + " must never serve markdown variant");
      ok(!assetCalls.some((c) => c.path.includes("__markdown")), path + " must not read markdown assets");
    }
  }
  const missingMd = await call("/definitely-missing", { headers: { accept: "text/markdown" } });
  eq(missingMd.status, 404, "missing path with markdown Accept stays 404");
  eq(missingMd.headers.get("cache-control"), "no-store", "missing markdown request no-store");
}
{
  // A malicious manifest must be rejected wholesale and never feed a raw path into ASSETS.
  const bad = JSON.stringify({
    version: 1,
    site: "https://prologue.dev",
    pages: [{ path: "/about", url: "https://prologue.dev/about", title: "x", description: "", kind: "page", markdown: "../secret.md", bytes: 10, sha256: "0".repeat(64) }],
  });
  const badEnv = customEnv({ manifestBody: bad });
  resetAssetCalls();
  const res = await call("/about", { headers: { accept: "text/markdown" } }, badEnv);
  ok(!(res.headers.get("content-type") || "").startsWith("text/markdown"), "malformed manifest must fall through to HTML");
  ok(!assetCalls.some((c) => c.path.includes("secret") || c.path.includes("..")), "malformed manifest must not fetch traversal asset");
  const topBadEnv = customEnv({ manifestBody: "{not json" });
  const res2 = await call("/about", { headers: { accept: "text/markdown" } }, topBadEnv);
  ok(!(res2.headers.get("content-type") || "").startsWith("text/markdown"), "invalid manifest JSON must fall through to HTML");
}

// --- /search proxy -----------------------------------------------------------
const originalFetch = globalThis.fetch;
const seen = [];
let fetchResponder = async () =>
  new Response(JSON.stringify({ success: true, result: { chunks: [] } }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
globalThis.fetch = async (url, init) => {
  seen.push({ url: String(url), init });
  return fetchResponder(url, init);
};
const searchPost = (body, headers = {}) => call("/search", {
  method: "POST",
  headers: { "content-type": "application/json", origin: "https://prologue.dev", ...headers },
  body: typeof body === "string" ? body : JSON.stringify(body),
});
{
  const res = await call("/search", { method: "POST", headers: { "content-type": "text/plain" }, body: "x" });
  ok(res.status === 415, "search wrong content-type → 415, got " + res.status);
}
{
  const res = await searchPost("{}", { "content-type": "text/plain; application/json" });
  eq(res.status, 415, "search lookalike content-type must be 415");
}
{
  const res = await searchPost("{}", { "content-type": "application/jsonp" });
  eq(res.status, 415, "search application/jsonp must be 415");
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
  const res = await call("/search", { method: "OPTIONS", headers: { origin: "http://localhost:3000" } });
  eq(res.status, 403, "production host must reject localhost Origin");
  eq(res.headers.get("access-control-allow-origin"), null, "rejected localhost origin must not be echoed");
}
{
  const res = await call("/search", { method: "OPTIONS", headers: { origin: "http://localhost:3000" } }, env);
  eq(res.status, 403, "sanity production localhost preflight still forbidden");
  const localRes = await worker.fetch(new Request("http://localhost:3108/search", {
    method: "OPTIONS",
    headers: { origin: "http://localhost:3000" },
  }), env);
  eq(localRes.status, 204, "localhost host allows localhost Origin");
  eq(localRes.headers.get("access-control-allow-origin"), "http://localhost:3000", "localhost allowed origin reflected");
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
  // Happy path with charset parameter and no Origin.
  fetchResponder = async () => new Response(JSON.stringify({ success: true, result: { chunks: [{ id: "x" }] } }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
  const res = await call("/search", { method: "POST", headers: { "content-type": "Application/JSON ; charset=utf-8" }, body: "{\"messages\":[]}" });
  eq(res.status, 200, "search happy path status");
  ok((res.headers.get("content-type") || "").includes("application/json"), "search 200 content-type");
  ok(res.headers.get("referrer-policy") === "strict-origin-when-cross-origin", "search 200 missing referrer-policy");
  ok(res.headers.get("x-frame-options") === "SAMEORIGIN", "search 200 missing x-frame-options");
  ok((await res.json()).success === true, "search happy path JSON forwarded");
  fetchResponder = async () => new Response(JSON.stringify({ success: true, result: { chunks: [] } }), { status: 200 });
  const resOrigin = await searchPost('{"messages":[]}');
  eq(resOrigin.headers.get("access-control-allow-origin"), "https://prologue.dev", "search 200 should allow same origin");
  eq(resOrigin.headers.get("vary"), "Origin", "search 200 vary Origin");
}
{
  // Upstream HTML / invalid JSON must become our JSON envelope, never mislabeled raw HTML.
  for (const [label, response] of [
    ["HTML 200", new Response("<html>upstream failure</html>", { status: 200, headers: { "content-type": "text/html" } })],
    ["invalid JSON 200", new Response("{oops", { status: 200, headers: { "content-type": "application/json" } })],
    ["HTML 500", new Response("<html>bad gateway</html>", { status: 500, headers: { "content-type": "text/html" } })],
  ]) {
    fetchResponder = async () => response;
    const res = await searchPost('{"messages":[{"role":"user","content":"x"}]}');
    eq(res.status, 502, "search upstream " + label + " status");
    ok((res.headers.get("content-type") || "").startsWith("application/json"), "search upstream " + label + " labeled JSON");
    let json = null;
    try { json = await res.json(); } catch {}
    ok(json && json.success === false && Array.isArray(json.errors) && json.errors.length > 0, "search upstream " + label + " own JSON error envelope");
    eq(res.headers.get("access-control-allow-origin"), "https://prologue.dev", "search upstream " + label + " keeps CORS reflection");
    eq(res.headers.get("cache-control"), "no-store", "search upstream " + label + " no-store");
  }
  fetchResponder = async () => new Response(JSON.stringify({ success: false, errors: [{ message: "rate limited" }] }), {
    status: 429,
    headers: { "content-type": "application/json" },
  });
  const limited = await searchPost('{"messages":[]}');
  eq(limited.status, 429, "search upstream JSON 429 keeps safe status");
  ok((limited.headers.get("content-type") || "").startsWith("application/json"), "search upstream JSON 429 labeled JSON");
  const limitedJson = await limited.json();
  ok(limitedJson.success === false && Array.isArray(limitedJson.errors), "search upstream JSON 429 uses own envelope");
}
globalThis.fetch = originalFetch;

// --- MCP transport / Origin / OPTIONS ----------------------------------------
const REQUIRED_MCP_ALLOW_HEADERS = ["content-type", "accept", "mcp-protocol-version", "mcp-method", "mcp-name", "mcp-session-id", "last-event-id", "x-webmcp-agent"];
{
  for (const method of ["GET", "HEAD", "DELETE", "PUT", "PATCH"]) {
    const res = await call("/mcp", { method, headers: { accept: "text/event-stream" } });
    eq(res.status, 405, "MCP " + method + " must be 405");
    eq(res.headers.get("allow"), "POST, OPTIONS", "MCP " + method + " Allow");
    eq(res.headers.get("cache-control"), "no-store", "MCP " + method + " no-store");
    ok((res.headers.get("content-type") || "").startsWith("application/json"), "MCP " + method + " JSON content-type");
    ok(!(res.headers.get("content-type") || "").includes("text/event-stream"), "MCP " + method + " must not be SSE");
    eq(res.headers.get("referrer-policy"), "strict-origin-when-cross-origin", "MCP " + method + " baseline referrer");
    eq(res.headers.get("x-frame-options"), "SAMEORIGIN", "MCP " + method + " baseline x-frame-options");
    eq(res.headers.get("x-content-type-options"), "nosniff", "MCP " + method + " baseline nosniff");
    const text = await res.text();
    if (method !== "HEAD") {
      let json = null; try { json = JSON.parse(text); } catch {}
      ok(json && json.jsonrpc === "2.0" && json.error, "MCP " + method + " JSON error body");
    }
  }
}
{
  resetAssetCalls();
  const res = await call("/mcp", {
    method: "OPTIONS",
    headers: {
      origin: "https://prologue.dev",
      "access-control-request-method": "POST",
      "access-control-request-headers": "content-type, mcp-method, mcp-name, mcp-protocol-version",
    },
  });
  eq(res.status, 204, "MCP OPTIONS status");
  eq(await res.text(), "", "MCP OPTIONS empty body");
  eq(res.headers.get("access-control-allow-origin"), "https://prologue.dev", "MCP OPTIONS reflects allowed origin");
  hasNoWildcard(res) || failures.push("MCP OPTIONS must not use wildcard ACAO"), checks += 1;
  eq(res.headers.get("access-control-allow-methods"), "POST, OPTIONS", "MCP OPTIONS methods");
  eq(res.headers.get("access-control-max-age"), "86400", "MCP OPTIONS max age");
  const allowedHeaders = (res.headers.get("access-control-allow-headers") || "").toLowerCase().split(",").map((v) => v.trim());
  for (const h of REQUIRED_MCP_ALLOW_HEADERS) ok(allowedHeaders.includes(h), "MCP OPTIONS allow-headers missing " + h);
  ok((res.headers.get("vary") || "").toLowerCase().includes("origin"), "MCP OPTIONS Vary Origin");
  eq(res.headers.get("x-content-type-options"), "nosniff", "MCP OPTIONS baseline");
  eq(assetCalls.length, 0, "MCP OPTIONS must not touch ASSETS");
}
{
  const res = await call("/mcp", { method: "OPTIONS" });
  eq(res.status, 204, "MCP OPTIONS no Origin status");
  eq(res.headers.get("access-control-allow-origin"), null, "MCP OPTIONS no Origin no ACAO");
  ok((res.headers.get("vary") || "").toLowerCase().includes("origin"), "MCP OPTIONS no Origin still Vary Origin");
}
{
  for (const origin of ["https://evil.example", "null", "not a url", "https://prologue.dev.evil.example", "https://prologue.dev/path", "http://localhost:3000"]) {
    const post = await mcpPost({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25" } }, { headers: { origin } });
    eq(post.status, 403, "MCP POST Origin " + origin + " must be 403");
    eq(post.headers.get("access-control-allow-origin"), null, "MCP POST forbidden Origin " + origin + " must not have ACAO");
    ok((post.headers.get("content-type") || "").startsWith("application/json"), "MCP forbidden Origin JSON error " + origin);
    const opt = await call("/mcp", { method: "OPTIONS", headers: { origin, "access-control-request-method": "POST" } });
    eq(opt.status, 403, "MCP OPTIONS Origin " + origin + " must be 403");
    eq(opt.headers.get("access-control-allow-origin"), null, "MCP OPTIONS forbidden Origin " + origin + " must not have ACAO");
    const get = await call("/mcp", { method: "GET", headers: { origin, accept: "text/event-stream" } });
    eq(get.status, 403, "MCP GET Origin " + origin + " must be 403");
    eq(get.headers.get("access-control-allow-origin"), null, "MCP GET forbidden Origin must not reflect");
  }
}
{
  for (const origin of ["https://prologue.dev", "https://www.prologue.dev", "https://test.prologue.dev", "https://demo.prologue.dev"]) {
    const res = await legacy("initialize", { protocolVersion: "2025-11-25" }, { headers: { origin } });
    eq(res.status, 200, "MCP allowed Origin " + origin + " status");
    eq(res.headers.get("access-control-allow-origin"), origin, "MCP allowed Origin " + origin + " reflected");
    ok((res.headers.get("vary") || "").toLowerCase().includes("origin"), "MCP Vary Origin for " + origin);
    ok(hasNoWildcard(res), "MCP ACAO must not be wildcard");
  }
  const local = await worker.fetch(new Request("http://localhost:3108/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost:3000" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25" } }),
  }), env);
  eq(local.status, 200, "localhost MCP allows localhost Origin");
  eq(local.headers.get("access-control-allow-origin"), "http://localhost:3000", "localhost MCP reflects localhost Origin");
}

// --- MCP framing / JSON-RPC validation --------------------------------------
{
  for (const ct of ["text/plain", "application/jsonp", "application/x-www-form-urlencoded", "multipart/form-data", ""]) {
    const res = await call("/mcp", { method: "POST", headers: ct ? { "content-type": ct } : {}, body: "{}" });
    eq(res.status, 415, "MCP Content-Type " + JSON.stringify(ct) + " -> 415");
    ok((res.headers.get("content-type") || "").startsWith("application/json"), "MCP 415 is JSON");
    eq(res.headers.get("cache-control"), "no-store", "MCP 415 no-store");
  }
  const big = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { pad: "x".repeat(70 * 1024) } });
  const resBig = await mcpPost(big, { raw: true });
  eq(resBig.status, 413, "mcp oversized body → 413");
  for (const [label, raw] of [
    ["invalid JSON", "{oops"],
    ["null", "null"],
    ["array", "[]"],
    ["string", '"hello"'],
    ["number", "42"],
    ["empty object", "{}"],
    ["wrong jsonrpc", '{"jsonrpc":"1.0","id":1,"method":"tools/list"}'],
    ["missing method", '{"jsonrpc":"2.0","id":1}'],
    ["non-string method", '{"jsonrpc":"2.0","id":1,"method":42}'],
    ["null id", '{"jsonrpc":"2.0","id":null,"method":"tools/list"}'],
    ["float id", '{"jsonrpc":"2.0","id":1.5,"method":"tools/list"}'],
    ["boolean id", '{"jsonrpc":"2.0","id":true,"method":"tools/list"}'],
    ["malformed notification no method", '{"jsonrpc":"2.0"}'],
    ["notification null id", '{"jsonrpc":"2.0","id":null,"method":"notifications/initialized"}'],
  ]) {
    const res = await mcpPost(raw, { raw: true });
    eq(res.status, 400, "MCP " + label + " status");
    let json = null; try { json = await res.json(); } catch {}
    ok(json && json.jsonrpc === "2.0" && json.error, "MCP " + label + " JSON-RPC error");
    if (label === "invalid JSON") eq(json && json.error && json.error.code, -32700, "MCP parse error code");
    else eq(json && json.error && json.error.code, -32600, "MCP invalid request code for " + label);
    eq(json && json.id, null, "MCP malformed request id must be null for " + label);
  }
  const notif = await legacy("notifications/initialized", undefined, { notification: true });
  eq(notif.status, 202, "MCP valid notification 202");
  eq(await notif.text(), "", "MCP notification empty body");
  const charsetInit = await mcpPost({ jsonrpc: "2.0", id: "cs", method: "initialize", params: { protocolVersion: "2025-11-25" } }, {
    headers: { "content-type": "Application/JSON ; charset=utf-8", accept: "text/plain" },
  });
  eq(charsetInit.status, 200, "MCP charset content-type accepted and Accept not rejected");
  ok((charsetInit.headers.get("content-type") || "").startsWith("application/json"), "MCP always responds JSON even with non-JSON Accept");
  const notifHeader = await legacy("notifications/initialized", undefined, { notification: true, headers: { "mcp-protocol-version": "2025-11-25" } });
  eq(notifHeader.status, 202, "legacy notification with supported version header 202");
  const badHeader = await legacy("notifications/initialized", undefined, { notification: true, headers: { "mcp-protocol-version": "2099-01-01" } });
  eq(badHeader.status, 400, "legacy request unsupported MCP-Protocol-Version 400");
}

// --- MCP legacy lane ---------------------------------------------------------
function checkLegacyEnvelope(json, label) {
  ok(json && json.jsonrpc === "2.0", label + " jsonrpc 2.0");
  ok(json && json.result && !("resultType" in json.result), label + " must not have modern resultType");
  ok(json && json.result && !("ttlMs" in json.result) && !("cacheScope" in json.result), label + " must not have cache fields");
  ok(json && json.result && !(json.result._meta && json.result._meta[META_SERVER]), label + " must not have modern serverInfo meta");
}
function checkToolsContract(tools, label) {
  ok(Array.isArray(tools), label + " tools array");
  if (!Array.isArray(tools)) return;
  eq(tools.map((t) => t.name).join(","), "site_discovery,list_content,get_markdown", label + " fixed tool order");
  for (const tool of tools) {
    eq(tool.inputSchema && tool.inputSchema.type, "object", label + " " + tool.name + " inputSchema.type object");
    eq(tool.annotations && tool.annotations.readOnlyHint, true, label + " " + tool.name + " readOnlyHint");
    eq(tool.annotations && tool.annotations.destructiveHint, false, label + " " + tool.name + " destructiveHint");
    eq(tool.annotations && tool.annotations.idempotentHint, true, label + " " + tool.name + " idempotentHint");
    eq(tool.annotations && tool.annotations.openWorldHint, false, label + " " + tool.name + " openWorldHint");
  }
  const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
  if (!byName.site_discovery || !byName.list_content || !byName.get_markdown) {
    ok(false, label + " missing expected tool definitions");
    return;
  }
  eq((byName.site_discovery.inputSchema.properties && Object.keys(byName.site_discovery.inputSchema.properties).length), 0, "site_discovery takes no properties");
  const lc = byName.list_content.inputSchema;
  eq(lc.properties && lc.properties.cursor && lc.properties.cursor.type, "string", "list_content cursor schema");
  eq(lc.properties && lc.properties.limit && lc.properties.limit.type, "integer", "list_content limit schema");
  eq(lc.properties && lc.properties.limit && lc.properties.limit.minimum, 1, "list_content limit min 1");
  eq(lc.properties && lc.properties.limit && lc.properties.limit.maximum, 50, "list_content limit max 50");
  eq(lc.properties && lc.properties.limit && lc.properties.limit.default, 20, "list_content limit default 20");
  const gm = byName.get_markdown.inputSchema;
  ok(Array.isArray(gm.required) && gm.required.includes("path"), "get_markdown path required");
  eq(gm.properties && gm.properties.path && gm.properties.path.type, "string", "get_markdown path schema");
}
function checkModernEnvelope(json, label, { cache = false } = {}) {
  if (!json || !json.result) {
    ok(false, label + " has result");
    return false;
  }
  ok(true, label + " has result");
  eq(json.result.resultType, "complete", label + " resultType complete");
  eq(json.result._meta && json.result._meta[META_SERVER] && json.result._meta[META_SERVER].name, "槐序的序章 MCP Content Server", label + " serverInfo meta name");
  eq(json.result._meta && json.result._meta[META_SERVER] && json.result._meta[META_SERVER].version, "1.0.0", label + " serverInfo meta version");
  if (cache) {
    eq(json.result.ttlMs, 300000, label + " ttlMs");
    eq(json.result.cacheScope, "public", label + " cacheScope");
  } else {
    ok(!("ttlMs" in json.result) && !("cacheScope" in json.result), label + " must not have cache fields");
  }
  return true;
}
{
  for (const version of LEGACY_VERSIONS) {
    const res = await legacy("initialize", { protocolVersion: version, capabilities: {}, clientInfo: { name: "test", version: "1" } });
    eq(res.status, 200, "legacy initialize " + version + " status");
    const json = await res.json();
    checkLegacyEnvelope(json, "legacy initialize " + version);
    eq(json.result.protocolVersion, version, "legacy initialize negotiates requested " + version);
    eq(json.result.capabilities && json.result.capabilities.tools && json.result.capabilities.tools.listChanged, false, "legacy capabilities.tools");
    eq(json.result.capabilities && json.result.capabilities.resources && json.result.capabilities.resources.listChanged, false, "legacy capabilities.resources");
    ok(json.result.capabilities && !("prompts" in json.result.capabilities), "legacy initialize must not advertise prompts");
    eq(json.result.serverInfo && json.result.serverInfo.name, "槐序的序章 MCP Content Server", "legacy serverInfo.name");
    eq(json.result.serverInfo && json.result.serverInfo.version, "1.0.0", "legacy serverInfo.version");
    ok(typeof json.result.instructions === "string" && json.result.instructions.length > 0, "legacy initialize instructions");
  }
  for (const params of [{ protocolVersion: "2026-07-28" }, { protocolVersion: "2024-11-05" }, {}, undefined]) {
    const res = await legacy("initialize", params);
    eq(res.status, 200, "legacy initialize fallback status");
    const json = await res.json();
    checkLegacyEnvelope(json, "legacy initialize fallback");
    eq(json.result.protocolVersion, "2025-11-25", "legacy initialize fallback highest legacy version");
  }
  const headerInit = await legacy("initialize", { protocolVersion: "2026-07-28" }, { headers: { "mcp-protocol-version": "2026-07-28" } });
  const headerJson = await headerInit.json();
  eq(headerJson.result.protocolVersion, "2025-11-25", "initialize always legacy even with modern headers");
  checkLegacyEnvelope(headerJson, "initialize with modern header");
  ok((await legacy("initialize", { protocolVersion: "2025-06-18" })).headers.get("referrer-policy") === "strict-origin-when-cross-origin", "mcp response missing baseline headers");
}
{
  const res = await legacy("tools/list", {});
  eq(res.status, 200, "legacy tools/list status");
  const json = await res.json();
  checkLegacyEnvelope(json, "legacy tools/list");
  checkToolsContract(json.result && json.result.tools, "legacy tools/list");
  const withHeader = await legacy("tools/list", {}, { headers: { "mcp-protocol-version": "2025-03-26" } });
  eq(withHeader.status, 200, "legacy tools/list with supported version header");
  const bad = await legacy("tools/list", {}, { headers: { "mcp-protocol-version": "2024-11-05" } });
  eq(bad.status, 400, "legacy tools/list with unsupported version header");
  const prompt = await legacy("prompts/list", {});
  eq(prompt.status, 200, "legacy prompts/list unknown method HTTP 200");
  const promptJson = await prompt.json();
  eq(promptJson.error && promptJson.error.code, -32601, "prompts handler dropped");
  const unknown = await legacy("does/not/exist", {});
  eq(unknown.status, 200, "legacy unknown method HTTP 200");
  const unknownJson = await unknown.json();
  eq(unknownJson.error && unknownJson.error.code, -32601, "legacy unknown method -32601");
}
{
  const res = await legacy("tools/call", { name: "site_discovery", arguments: {} });
  eq(res.status, 200, "legacy site_discovery status");
  const json = await res.json();
  checkLegacyEnvelope(json, "legacy site_discovery");
  ok(json.result && Array.isArray(json.result.content) && json.result.content[0] && json.result.content[0].type === "text", "site_discovery content array");
  const text = json.result.content[0].text;
  for (const path of [
    "/.well-known/api-catalog", "/.well-known/openapi.json", "/.well-known/api-doc.md", "/auth.md",
    "/sitemap.xml", "/llms.txt", "/llms-full.txt", "/rss", "/atomfeed", "/jsonfeed", "/microblog/rss",
    "/.well-known/mcp/server-card.json", "/.well-known/agent-card.json", "/.well-known/search?q={query}",
  ]) {
    ok(text.includes("https://prologue.dev" + path), "site_discovery missing URL " + path);
  }
  eq(json.result.isError, false, "site_discovery isError false");
}

// --- MCP modern lane ---------------------------------------------------------
{
  const res = await modern("server/discover", {});
  eq(res.status, 200, "modern server/discover status");
  const json = await res.json();
  if (checkModernEnvelope(json, "server/discover", { cache: true })) {
    eq(json.result.supportedVersions && json.result.supportedVersions.join(","), "2026-07-28", "server/discover supportedVersions");
    eq(json.result.capabilities && json.result.capabilities.tools && json.result.capabilities.tools.listChanged, false, "server/discover tools capability");
    eq(json.result.capabilities && json.result.capabilities.resources && json.result.capabilities.resources.listChanged, false, "server/discover resources capability");
    ok(json.result.capabilities && !("prompts" in json.result.capabilities), "server/discover no prompts capability");
    ok(typeof json.result.instructions === "string" && json.result.instructions.length > 0, "server/discover instructions");
    eq(json.result.serverInfo && json.result.serverInfo.name, "槐序的序章 MCP Content Server", "server/discover serverInfo");
  }
}
{
  const res = await modern("tools/list", {});
  eq(res.status, 200, "modern tools/list status");
  const json = await res.json();
  if (checkModernEnvelope(json, "modern tools/list", { cache: true })) {
    checkToolsContract(json.result && json.result.tools, "modern tools/list");
  }
  const withOrigin = await modern("tools/list", {}, { headers: { origin: "https://www.prologue.dev" } });
  eq(withOrigin.headers.get("access-control-allow-origin"), "https://www.prologue.dev", "modern MCP reflects allowed origin");
  eq(withOrigin.headers.get("access-control-allow-origin") === "*", false, "modern MCP no wildcard ACAO");
}
{
  // Modern header/version/capability validation errors.
  for (const [label, res, status, code] of [
    ["missing version header", await modern("tools/list", {}, { omitHeaderVersion: true }), 400, -32020],
    ["missing meta version", await modern("tools/list", {}, { omitMetaVersion: true }), 400, -32020],
    ["header/body version mismatch", await modern("tools/list", {}, { headerVersion: "2025-11-25" }), 400, -32020],
    ["unsupported equal version", await modern("tools/list", {}, { metaVersion: "2025-11-25", headerVersion: "2025-11-25" }), 400, -32022],
    ["missing clientCapabilities", await modern("tools/list", {}, { omitCaps: true }), 400, -32602],
    ["invalid clientCapabilities array", await modern("tools/list", {}, { caps: [] }), 400, -32602],
    ["invalid clientCapabilities string", await modern("tools/list", {}, { caps: "x" }), 400, -32602],
    ["missing Mcp-Method", await modern("tools/list", {}, { omitMcpMethod: true }), 400, -32020],
    ["wrong Mcp-Method", await modern("tools/list", {}, { mcpMethod: "tools/call" }), 400, -32020],
  ]) {
    eq(res.status, status, "modern " + label + " HTTP status");
    let json = null; try { json = await res.json(); } catch {}
    eq(json && json.error && json.error.code, code, "modern " + label + " error code");
    if (label === "unsupported equal version" && json && json.error) {
      eq(json.error.data && json.error.data.supported && json.error.data.supported.join(","), "2026-07-28", "modern unsupported version data.supported");
      eq(json.error.data && json.error.data.requested, "2025-11-25", "modern unsupported version data.requested");
    }
  }
  const legacyStyleHeader = await mcpPost({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { headers: { "mcp-protocol-version": "2026-07-28" } });
  eq(legacyStyleHeader.status, 400, "header 2026-07-28 without modern envelope rejected");
  const legacyStyleJson = await legacyStyleHeader.json();
  ok([-32020, -32602].includes(legacyStyleJson.error && legacyStyleJson.error.code), "modern header without envelope 400 mismatch/invalid params");
}
{
  const res = await modern("does/not/exist", {});
  eq(res.status, 404, "modern unknown method HTTP 404");
  const json = await res.json();
  eq(json.error && json.error.code, -32601, "modern unknown method -32601");
  const prompts = await modern("prompts/list", {});
  eq(prompts.status, 404, "modern prompts/list unknown method 404");
}

// --- MCP tools: list_content / get_markdown ----------------------------------
function toolResultText(json) {
  return json && json.result && Array.isArray(json.result.content)
    ? json.result.content.filter((c) => c && c.type === "text").map((c) => c.text).join("")
    : null;
}
{
  resetAssetCalls();
  const res = await modernTool("get_markdown", { path: "/about" });
  eq(res.status, 200, "modern get_markdown /about status");
  const json = await res.json();
  checkModernEnvelope(json, "modern get_markdown /about", { cache: false });
  eq(json.result.isError, false, "get_markdown isError false");
  const expected = readFileSync(join(OUT, "__markdown", "about.md"), "utf8");
  eq(toolResultText(json), expected, "get_markdown /about returns full byte-identical Markdown");
  ok(json.result.content.every((c) => c.type === "text" && enc.encode(c.text).byteLength <= 65536), "get_markdown blocks <= 65536 UTF-8 bytes");
  eq(json.result.content.map((c) => c.text).join(""), expected, "get_markdown concatenated blocks equal full content");
  eq(assetCalls.filter((c) => c.path.startsWith("/__markdown/") && c.path !== "/__markdown/manifest.json").map((c) => c.path).join(","), "/__markdown/about.md", "get_markdown reads manifest asset only");
}
{
  resetAssetCalls();
  const res = await modernTool("get_markdown", { path: LONGEST.path }, { id: 2 });
  eq(res.status, 200, "modern get_markdown longest status");
  const json = await res.json();
  checkModernEnvelope(json, "modern get_markdown longest");
  const expected = readFileSync(join(OUT, "__markdown", LONGEST.markdown), "utf8");
  eq(toolResultText(json), expected, "get_markdown longest post content exact");
  eq(Buffer.byteLength(expected), LONGEST.bytes, "fixture longest bytes aligns with manifest");
  const content = json.result.content;
  ok(content.length >= 1 && content.every((c) => enc.encode(c.text).byteLength <= 65536), "longest get_markdown blocks within bridge cap");
  ok(content.map((c) => c.text).join("") === expected, "longest get_markdown concatenates exact");
  eq(assetCalls.some((c) => c.path === "/__markdown/" + LONGEST.markdown), true, "longest asset fetched from manifest markdown field");
}
{
  resetAssetCalls();
  const res = await modernTool("get_markdown", { path: "/definitely-not-a-public-page" });
  eq(res.status, 200, "unknown get_markdown HTTP status");
  const json = await res.json();
  checkModernEnvelope(json, "unknown get_markdown");
  eq(json.result.isError, true, "unknown get_markdown isError true");
  const text = toolResultText(json);
  ok(typeof text === "string" && /list_content/.test(text) && text.length > 20, "unknown get_markdown gives actionable guidance");
  ok(!assetCalls.some((c) => c.path.startsWith("/__markdown/") && c.path !== "/__markdown/manifest.json"), "unknown get_markdown performs no markdown asset fetch");
  for (const args of [{}, { path: 42 }, { path: null }, { path: ["/about"] }]) {
    const badRes = await modernTool("get_markdown", args);
    eq(badRes.status, 200, "get_markdown invalid args HTTP 200 for " + JSON.stringify(args));
    const bad = await badRes.json();
    eq(bad.error, undefined, "get_markdown invalid args is a tool result, not a protocol error: " + JSON.stringify(args));
    eq(bad.result && bad.result.isError, true, "get_markdown invalid args isError true for " + JSON.stringify(args));
    ok(/Input validation error/.test(toolResultText(bad) || ""), "get_markdown invalid args gives actionable validation error for " + JSON.stringify(args));
  }
}
{
  for (const [label, res, code] of [
    ["missing Mcp-Name", await modernTool("get_markdown", { path: "/about" }, { omitMcpName: true }), -32020],
    ["wrong Mcp-Name", await modernTool("get_markdown", { path: "/about" }, { mcpName: "site_discovery" }), -32020],
    ["malformed base64 Mcp-Name", await modernTool("get_markdown", { path: "/about" }, { mcpName: "=?base64?***?=" }), -32020],
  ]) {
    // modernTool doesn't have omitMcpName option; handle explicit missing separately below.
    if (label === "missing Mcp-Name") {
      const missing = await modern("tools/call", { name: "get_markdown", arguments: { path: "/about" } }, {});
      eq(missing.status, 400, "modern missing Mcp-Name HTTP 400");
      const missingJson = await missing.json();
      eq(missingJson.error && missingJson.error.code, -32020, "modern missing Mcp-Name -32020");
    } else {
      eq(res.status, 400, "modern " + label + " HTTP status");
      const json = await res.json();
      eq(json.error && json.error.code, code, "modern " + label + " error code");
    }
  }
  const encoded = await modern("tools/call", { name: "get_markdown", arguments: { path: "/about" } }, { mcpName: encodedHeader("get_markdown") });
  eq(encoded.status, 200, "modern sentinel-encoded Mcp-Name accepted");
  const encodedJson = await encoded.json();
  ok(encodedJson.result && !encodedJson.result.isError, "encoded Mcp-Name returns content");
}
{
  // Split >65536 UTF-8 bytes safely on multibyte text using a synthetic env.
  const bigText = "---\ntitle: \"大\"\n---\n\n" + "汉字😀".repeat(12000) + "\nEND\n";
  const big = {
    version: 1,
    site: "https://prologue.dev",
    pages: [{ path: "/big", url: "https://prologue.dev/big", title: "Big", description: "", kind: "page", markdown: "big.md", bytes: Buffer.byteLength(bigText), sha256: createHash("sha256").update(bigText).digest("hex") }],
  };
  const bigEnv = customEnv({ manifestBody: JSON.stringify(big), files: { "/__markdown/big.md": { body: bigText } } });
  const res = await modern("tools/call", { name: "get_markdown", arguments: { path: "/big" } }, { mcpName: "get_markdown", targetEnv: bigEnv });
  const json = await res.json();
  ok(json.result && !json.result.isError, "big get_markdown succeeds");
  if (json.result && Array.isArray(json.result.content)) {
    const blocks = json.result.content.map((c) => c.text);
    ok(blocks.length >= 2, "big get_markdown split into multiple blocks");
    ok(blocks.every((b) => enc.encode(b).byteLength <= 65536), "every split block <=65536 UTF-8 bytes");
    eq(blocks.join(""), bigText, "split blocks concatenate byte-identically");
  }
}
{
  // list_content pagination and validation.
  const first = await modernTool("list_content", {}, { id: 10 });
  eq(first.status, 200, "modern list_content default status");
  const firstJson = await first.json();
  if (!checkModernEnvelope(firstJson, "list_content defaults")) { /* failures recorded */ }
  const page1 = JSON.parse(toolResultText(firstJson));
  if (!page1) {
    ok(false, "list_content did not return JSON text");
  } else {
  eq(page1.total, 86, "list_content total");
  eq(page1.count, 20, "list_content default count");
  eq(page1.hasMore, true, "list_content defaults hasMore true");
  ok(typeof page1.nextCursor === "string" && page1.nextCursor.length > 0, "list_content nextCursor");
  eq(page1.items.length, 20, "list_content items length 20");
  for (const item of page1.items) {
    eq(Object.keys(item).sort().join(","), "bytes,description,kind,path,title,url", "list_content item keys");
    const source = BY_PATH.get(item.path);
    ok(Boolean(source), "list_content path exists in manifest " + item.path);
    if (source) {
      eq(item.url, source.url, "list_content item url");
      eq(item.title, source.title, "list_content item title");
      eq(item.kind, source.kind, "list_content item kind");
      eq(item.description, source.description, "list_content item description");
      eq(item.bytes, source.bytes, "list_content item bytes");
    }
  }
  const second = JSON.parse(toolResultText(await (await modernTool("list_content", { cursor: page1.nextCursor, limit: 50 })).json()));
  eq(second.count, 50, "list_content limit 50 count");
  eq(second.hasMore, true, "list_content second page hasMore");
  const third = JSON.parse(toolResultText(await (await modernTool("list_content", { cursor: second.nextCursor, limit: 50 })).json()));
  eq(third.count, 16, "list_content final page count");
  eq(third.hasMore, false, "list_content final page hasMore false");
  eq(third.nextCursor, null, "list_content final nextCursor null");
  const allPaths = [...page1.items, ...second.items, ...third.items].map((i) => i.path);
  eq(new Set(allPaths).size, 86, "list_content pagination covers all 86 unique paths");
  for (const args of [{ limit: 0 }, { limit: 51 }, { limit: 1.5 }, { limit: "20" }, { limit: null }, { cursor: "not-a-cursor" }, { cursor: "" }, { cursor: 12 }]) {
    const res = await modernTool("list_content", args);
    eq(res.status, 200, "list_content invalid args HTTP 200 for " + JSON.stringify(args));
    const json = await res.json();
    eq(json.error, undefined, "list_content invalid args is a tool result, not a protocol error: " + JSON.stringify(args));
    eq(json.result && json.result.isError, true, "list_content invalid args isError true for " + JSON.stringify(args));
    ok(/Input validation error/.test(toolResultText(json) || ""), "list_content invalid args gives actionable validation error for " + JSON.stringify(args));
  }
  const single = JSON.parse(toolResultText(await (await modernTool("list_content", { limit: 1 })).json()));
  eq(single.count, 1, "list_content limit 1 count");
  eq(single.hasMore, true, "list_content limit 1 hasMore");
  }
}
{
  const unknown = await modernTool("nope", {}, { mcpName: "nope" });
  eq(unknown.status, 200, "unknown tool HTTP 200");
  const json = await unknown.json();
  eq(json.error && json.error.code, -32602, "unknown tool -32602 protocol error");
  ok(!json.result, "unknown tool has no result");
}

// --- MCP resources -----------------------------------------------------------
{
  const res = await modern("resources/list", {}, { id: 20 });
  eq(res.status, 200, "modern resources/list status");
  const json = await res.json();
  if (checkModernEnvelope(json, "resources/list page1", { cache: true }) && Array.isArray(json.result.resources)) {
    const resources = json.result.resources;
    eq(Array.isArray(resources), true, "resources/list resources array");
    eq(resources.length, 50, "resources/list first page size 50");
    for (const r of resources) {
      for (const key of ["uri", "name", "title", "description", "mimeType", "size"]) {
        ok(Object.prototype.hasOwnProperty.call(r, key), "resource missing key " + key);
      }
      eq(r.mimeType, "text/markdown", "resource mimeType");
      ok(typeof r.uri === "string" && r.uri.startsWith("prologue://pages/"), "resource uri mapping " + r.uri);
      eq(r.size > 0, true, "resource size positive");
    }
    ok(resources.some((r) => r.uri === "prologue://pages/index"), "root maps to prologue://pages/index");
    ok(resources.some((r) => r.uri === "prologue://pages/about"), "about maps to prologue://pages/about");
    ok(typeof json.result.nextCursor === "string" && json.result.nextCursor.length > 0, "resources/list page1 nextCursor");
    const page2Res = await modern("resources/list", { cursor: json.result.nextCursor }, { id: 21 });
    const page2Json = await page2Res.json();
    if (checkModernEnvelope(page2Json, "resources/list page2", { cache: true }) && Array.isArray(page2Json.result.resources)) {
      eq(page2Json.result.resources.length, 36, "resources/list page2 size 36");
      ok(!page2Json.result.nextCursor || page2Json.result.nextCursor === null, "resources/list final no nextCursor");
      eq(new Set([...resources, ...page2Json.result.resources].map((r) => r.uri)).size, 86, "resources/list covers 86 unique URIs");
    }
  }
  const bad = await modern("resources/list", { cursor: "garbage" }, { id: 22 });
  const badJson = await bad.json();
  eq(badJson.error && badJson.error.code, -32602, "resources/list invalid cursor -32602");
}
{
  const uri = "prologue://pages/about";
  const res = await modern("resources/read", { uri }, { mcpName: uri });
  eq(res.status, 200, "modern resources/read status");
  const json = await res.json();
  if (checkModernEnvelope(json, "resources/read", { cache: true }) && Array.isArray(json.result.contents) && json.result.contents.length > 0) {
    eq(json.result.contents.length, 1, "resources/read one content");
    const content = json.result.contents[0];
    eq(content.uri, uri, "resources/read uri echo");
    eq(content.mimeType, "text/markdown", "resources/read mimeType markdown");
    eq(content.text, readFileSync(join(OUT, "__markdown", "about.md"), "utf8"), "resources/read exact full Markdown");
  }
  const encodedRes = await modern("resources/read", { uri }, { mcpName: encodedHeader(uri) });
  eq(encodedRes.status, 200, "resources/read sentinel-encoded URI header accepted");
  for (const badUri of ["prologue://pages/nope", "https://prologue.dev/about", "", 42]) {
    const bad = await modern("resources/read", { uri: badUri }, { mcpName: typeof badUri === "string" ? badUri : "x" });
    const badJson = await bad.json();
    eq(badJson.error && badJson.error.code, -32602, "resources/read unknown/invalid -32602 for " + JSON.stringify(badUri));
  }
  const wrongName = await modern("resources/read", { uri }, { mcpName: "prologue://pages/blog" });
  eq(wrongName.status, 400, "resources/read wrong Mcp-Name 400");
  const wrongNameJson = await wrongName.json();
  eq(wrongNameJson.error && wrongNameJson.error.code, -32020, "resources/read wrong Mcp-Name -32020");
}

// --- A2A v1 ------------------------------------------------------------------
{
  const send = (method, params, headers = {}) => call("/a2a", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: "a1", method, params }),
  });
  const params = {
    message: {
      messageId: "m1",
      kind: "message",
      role: "ROLE_USER",
      parts: [{ kind: "text", text: "Where is the RSS feed?" }],
      contextId: "ctx-1",
    },
  };
  for (const method of ["SendMessage", "message/send"]) {
    const res = await send(method, params);
    eq(res.status, 200, "A2A " + method + " status");
    const json = await res.json();
    ok(json.result && json.result.message && typeof json.result.message === "object", "A2A " + method + " wrapped in result.message");
    ok(json.result && !json.result.role && !json.result.messageId && !json.result.parts, "A2A " + method + " no bare message at result top level");
    const message = json.result && json.result.message;
    if (message) {
      eq(message.role, "ROLE_AGENT", "A2A " + method + " role ROLE_AGENT");
      ok(typeof message.messageId === "string" && message.messageId.length > 0, "A2A messageId");
      eq(message.contextId, "ctx-1", "A2A contextId echoed");
      ok(Array.isArray(message.parts) && message.parts[0] && typeof message.parts[0].text === "string", "A2A parts text");
    }
  }
  for (const bad of [{}, { message: null }, { message: {} }, { message: { parts: [] } }, { message: { parts: "x" } }]) {
    const res = await send("SendMessage", bad);
    eq(res.status, 200, "A2A invalid params HTTP 200");
    const json = await res.json();
    eq(json.error && json.error.code, -32602, "A2A invalid params -32602 for " + JSON.stringify(bad));
  }
  const accepted = await send("SendMessage", params, { "a2a-version": "1.0" });
  eq(accepted.status, 200, "A2A-Version 1.0 accepted");
  ok((await accepted.json()).result && (await send("SendMessage", params, { "a2a-version": "1.0" })).status === 200, "A2A 1.0 sanity");
  for (const version of ["0.3", "2.0", "bogus"]) {
    const res = await send("SendMessage", params, { "a2a-version": version });
    const json = await res.json();
    eq(json.error && json.error.code, -32009, "A2A unsupported version -32009 for " + version);
    eq(json.id, "a1", "A2A version error echoes id");
  }
  const put = await call("/a2a", { method: "PUT" });
  eq(put.status, 405, "A2A PUT 405");
  ok((put.headers.get("allow") || "").includes("POST"), "A2A 405 includes Allow");
  const parse = await call("/a2a", { method: "POST", headers: { "content-type": "application/json" }, body: "{oops" });
  eq(parse.status, 400, "A2A parse error status");
  const parseJson = await parse.json();
  eq(parseJson.error && parseJson.error.code, -32700, "A2A parse error -32700");
}

// --- root canonical asset routes --------------------------------------------
{
  for (const [path, target] of [
    ["/favicon.ico", "/static/favicons/favicon.ico"],
    ["/apple-touch-icon.png", "/static/favicons/apple-touch-icon.png"],
    ["/og", "/og/default.png"],
  ]) {
    for (const method of ["GET", "HEAD"]) {
      const res = await call(path, { method });
      eq(res.status, 308, method + " " + path + " should 308");
      eq(res.headers.get("location"), target, method + " " + path + " Location");
      eq(await res.text(), "", method + " " + path + " redirect empty body");
    }
  }
  const png = await call("/og/default.png");
  eq(png.status, 200, "/og/default.png remains a real asset");
  ok((png.headers.get("content-type") || "").startsWith("image/png"), "/og/default.png content-type");
  const missingOg = await call("/og/does-not-exist.png");
  eq(missingOg.status, 404, "/og/* missing asset remains 404");
  eq(missingOg.headers.get("cache-control"), "no-store", "/og/* missing asset no-store");
}
{
  const safe = "/static/favicons/avatar.png";
  for (const method of ["GET", "HEAD"]) {
    resetAssetCalls();
    const res = await call("/_next/image?url=" + encodeURIComponent(safe) + "&w=96&q=75", { method });
    eq(res.status, 308, method + " legacy /_next/image safe path 308");
    eq(res.headers.get("location"), safe, method + " legacy /_next/image Location");
    ok(assetCalls.some((c) => c.path === safe && c.method === "HEAD"), method + " legacy /_next/image HEAD-checks target asset");
  }
  resetAssetCalls();
  const missing = await call("/_next/image?url=" + encodeURIComponent("/static/does-not-exist.png") + "&w=96&q=75");
  eq(missing.status, 410, "legacy /_next/image missing asset 410");
  eq(missing.headers.get("cache-control"), "no-store", "legacy /_next/image missing no-store");
  eq(missing.headers.get("location"), null, "legacy /_next/image missing no Location");
  for (const unsafe of ["", "//evil.example/x.png", "https://evil.example/x.png", "/\\evil.png", "/%2e%2e/secret.png", "/foo/../bar.png", "/foo/%2e%2e/bar.png", "/static/%00.png", "/static/a%5cb.png"]) {
    resetAssetCalls();
    const query = unsafe === "" ? "" : "?url=" + encodeURIComponent(unsafe) + "&w=96&q=75";
    const res = await call("/_next/image" + query);
    eq(res.status, 410, "legacy /_next/image unsafe " + JSON.stringify(unsafe) + " -> 410");
    eq(res.headers.get("cache-control"), "no-store", "legacy /_next/image unsafe no-store");
    eq(res.headers.get("location"), null, "legacy /_next/image unsafe no Location");
    eq(assetCalls.length, 0, "legacy /_next/image unsafe must not probe ASSETS");
  }
  const post = await call("/_next/image?url=" + encodeURIComponent(safe), { method: "POST" });
  eq(post.status, 405, "legacy /_next/image POST 405");
  eq(post.headers.get("allow"), "GET, HEAD", "legacy /_next/image 405 Allow GET, HEAD");
  eq(post.headers.get("cache-control"), "no-store", "legacy /_next/image 405 no-store");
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
