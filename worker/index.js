/**
 * Edge Worker for the static site: Markdown for Agents content negotiation,
 * same-origin /search proxy, dual-era stateless MCP, A2A v1 and the
 * anonymous agent discovery routes. Runs first on every request through the
 * ASSETS binding configured in wrangler.jsonc.
 */
import siteMetadata from "../data/sitemetadata.js";
import workerConfig from "../data/worker-config.js";

const SITE = String(siteMetadata.siteUrl || "").replace(/\/+$/, "");
const TEST_HOST = siteMetadata.testUrl ? new URL(siteMetadata.testUrl).hostname : "";
const AGENT = siteMetadata.agent;

const CONTENT_SIGNAL = "search=yes, ai-input=yes, ai-train=no";
const MARKDOWN_PREFIX = "/__markdown";
const MARKDOWN_MANIFEST_PATH = MARKDOWN_PREFIX + "/manifest.json";
const MAX_SEARCH_BODY_BYTES = 64 * 1024;
const MAX_JSON_BODY_BYTES = 64 * 1024;
const MAX_TEXT_BLOCK_BYTES = 65536;

const MCP_MODERN_VERSION = "2026-07-28";
const MCP_LEGACY_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
const MCP_MODERN_META_VERSION = "io.modelcontextprotocol/protocolVersion";
const MCP_MODERN_META_CAPS = "io.modelcontextprotocol/clientCapabilities";
const MCP_MODERN_META_SERVER = "io.modelcontextprotocol/serverInfo";
const MCP_SERVER_INFO = { name: AGENT.mcpServerName, version: "1.0.0" };
const MCP_INSTRUCTIONS =
  "Read-only public content server for " + SITE + ". Use site_discovery for canonical machine-readable endpoints, list_content to browse public pages, and get_markdown to read the complete Markdown representation of a page. Resources are also available under prologue://pages/.";

const BASELINE_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "x-frame-options": "SAMEORIGIN",
  "content-security-policy": "frame-ancestors 'self'",
};

function withBaseline(headers = {}) {
  return { ...BASELINE_HEADERS, ...headers };
}

const SEARCH_TIMEOUT_MS = 15_000;
const AI_SEARCH_SEARCH_URL = String(workerConfig.searchBackend || "").trim();

function addHttpOrigin(target, value) {
  try {
    const parsed = new URL(String(value));
    if (parsed.protocol === "http:" || parsed.protocol === "https:") target.add(parsed.origin);
  } catch {
    // Ignore invalid optional origins.
  }
}

const CONFIGURED_ORIGINS = new Set();
addHttpOrigin(CONFIGURED_ORIGINS, SITE);
if (siteMetadata.testUrl) addHttpOrigin(CONFIGURED_ORIGINS, siteMetadata.testUrl);
for (const origin of siteMetadata.searchOrigins || []) addHttpOrigin(CONFIGURED_ORIGINS, origin);

const LOCAL_ORIGINS = new Set([
  "http://localhost:3000",
  "http://localhost:3108",
  "http://127.0.0.1:3000",
  "http://127.0.0.1:3108",
]);

function isLocalHostname(hostname) {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]" || hostname === "::1";
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function mediaTypeEssence(value) {
  return String(value || "").split(";", 1)[0].trim().toLowerCase();
}

/** Split a comma/semicolon header list without splitting inside quoted parameters. */
function splitHeaderList(value, separator) {
  const parts = [];
  let current = "";
  let quoted = false;
  let escaped = false;
  for (const ch of value) {
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (quoted && ch === "\\") {
      current += ch;
      escaped = true;
      continue;
    }
    if (ch === '"') {
      quoted = !quoted;
      current += ch;
      continue;
    }
    if (ch === separator && !quoted) {
      parts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts;
}

/** RFC 9110 qvalue: 0..1 with up to three fractional digits; invalid -> null. */
function parseQuality(raw) {
  const value = String(raw).trim();
  if (!/^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.test(value)) return null;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : null;
}

/** Most-specific matching Accept range for a candidate media type. */
function acceptQuality(accept, candidateType, candidateSubtype) {
  let best = null;
  for (const rawRange of splitHeaderList(accept, ",")) {
    const range = rawRange.trim();
    if (!range) continue;
    const segments = splitHeaderList(range, ";");
    const media = (segments.shift() || "").trim().toLowerCase();
    const match = /^([a-z0-9!#$%&'*+.^_|~-]+|\*)\/([a-z0-9!#$%&'*+.^_|~-]+|\*)$/.exec(media);
    if (!match) continue;
    const type = match[1];
    const subtype = match[2];
    if (type === "*" && subtype !== "*") continue;
    let q = 1;
    let valid = true;
    for (const rawParam of segments) {
      const eq = rawParam.indexOf("=");
      if (eq < 0) {
        valid = false;
        break;
      }
      const key = rawParam.slice(0, eq).trim().toLowerCase();
      const val = rawParam.slice(eq + 1).trim();
      if (key === "q") {
        const parsed = parseQuality(val);
        if (parsed === null) {
          valid = false;
          break;
        }
        q = parsed;
      }
    }
    if (!valid) continue;
    let specificity = -1;
    if (type === candidateType && subtype === candidateSubtype) specificity = 2;
    else if (type === candidateType && subtype === "*") specificity = 1;
    else if (type === "*" && subtype === "*") specificity = 0;
    if (specificity < 0) continue;
    if (best === null || specificity > best.specificity || (specificity === best.specificity && q > best.q)) {
      best = { specificity, q };
    }
  }
  return best;
}

/** Markdown wins ties when explicitly accepted; wildcard-only requests keep HTML. */
function prefersMarkdown(accept) {
  if (typeof accept !== "string" || !accept.trim()) return false;
  const markdown = acceptQuality(accept, "text", "markdown");
  // Wildcards (text/* or */*) accept the default HTML representation; only an
  // explicit text/markdown range opts into the Markdown variant.
  if (!markdown || markdown.specificity !== 2 || markdown.q <= 0) return false;
  const html = acceptQuality(accept, "text", "html");
  if (!html) return markdown.q > 0;
  return markdown.q >= html.q;
}

function isCanonicalPublicPath(pathname) {
  if (typeof pathname !== "string" || !pathname.startsWith("/")) return false;
  if (pathname === "/") return true;
  if (pathname.includes("//") || pathname.includes("\\") || pathname.includes("%")) return false;
  if (/[\x00-\x1f\x7f]/.test(pathname)) return false;
  if (pathname.endsWith("/")) return false;
  return pathname.slice(1).split("/").every((segment) => /^[A-Za-z0-9._~-]+$/.test(segment) && segment !== "." && segment !== "..");
}

function isSafeMarkdownRelative(name) {
  if (typeof name !== "string" || name.length === 0 || name.length > 512) return false;
  if (!name.endsWith(".md") || name.startsWith("/") || name.includes("\\") || name.includes("//") || name.includes("%")) return false;
  if (/[\x00-\x1f\x7f]/.test(name)) return false;
  return name.split("/").every((segment) => /^[A-Za-z0-9._~-]+$/.test(segment) && segment !== "." && segment !== "..");
}

function resourceUriForPath(pathname) {
  return pathname === "/" ? "prologue://pages/index" : "prologue://pages" + pathname;
}

/** Validate the build-generated manifest; reject the whole document on any bad entry. */
function normalizeManifest(raw) {
  if (!isPlainObject(raw) || raw.version !== 1 || typeof raw.site !== "string" || !Array.isArray(raw.pages) || raw.pages.length === 0) return null;
  if (raw.site.replace(/\/+$/, "") !== SITE) return null;
  const pages = [];
  const byPath = new Map();
  const byUri = new Map();
  for (const item of raw.pages) {
    if (!isPlainObject(item)) return null;
    const { path: pagePath, url: pageUrl, title, description, kind, markdown, bytes, sha256, lastModified } = item;
    if (!isCanonicalPublicPath(pagePath)) return null;
    if (typeof pageUrl !== "string") return null;
    if (pagePath === "/" ? (pageUrl !== SITE && pageUrl !== SITE + "/") : pageUrl !== SITE + pagePath) return null;
    if (typeof title !== "string" || typeof description !== "string") return null;
    if (kind !== "post" && kind !== "page" && kind !== "tag") return null;
    if (!isSafeMarkdownRelative(markdown)) return null;
    if (!Number.isInteger(bytes) || bytes < 0 || bytes > 16 * 1024 * 1024) return null;
    if (typeof sha256 !== "string" || !/^[0-9a-f]{64}$/i.test(sha256)) return null;
    if (lastModified !== undefined && (typeof lastModified !== "string" || lastModified.length === 0)) return null;
    if (byPath.has(pagePath)) return null;
    const uri = resourceUriForPath(pagePath);
    if (byUri.has(uri)) return null;
    const entry = { path: pagePath, url: pageUrl, title, description, kind, markdown, bytes, sha256, lastModified };
    pages.push(entry);
    byPath.set(pagePath, entry);
    byUri.set(uri, entry);
  }
  return { version: 1, site: SITE, pages, byPath, byUri };
}

async function loadMarkdownManifest(env, origin) {
  try {
    const manifestUrl = new URL(MARKDOWN_MANIFEST_PATH, origin);
    const manifestRequest = new Request(manifestUrl.toString(), {
      method: "GET",
      headers: { accept: "application/json" },
    });
    const response = await env.ASSETS.fetch(manifestRequest);
    if (response.status !== 200) return null;
    const parsed = JSON.parse(await response.text());
    return normalizeManifest(parsed);
  } catch {
    return null;
  }
}

function markdownAssetUrl(origin, relative) {
  if (!isSafeMarkdownRelative(relative)) return null;
  const assetUrl = new URL(MARKDOWN_PREFIX + "/" + relative, origin);
  if (!assetUrl.pathname.startsWith(MARKDOWN_PREFIX + "/")) return null;
  return assetUrl;
}

async function readMarkdownAsset(env, origin, entry, requestHeaders) {
  const assetUrl = markdownAssetUrl(origin, entry.markdown);
  if (!assetUrl) return { ok: false };
  try {
    const asset = await env.ASSETS.fetch(new Request(assetUrl.toString(), {
      method: "GET",
      headers: requestHeaders || { accept: "text/markdown" },
    }));
    if (asset.status !== 200) return { ok: false };
    return { ok: true, text: await asset.text(), headers: asset.headers };
  } catch {
    return { ok: false };
  }
}

function previewResponse(response, isPreview) {
  if (!isPreview) return response;
  const headers = new Headers(response.headers);
  headers.set("x-robots-tag", "noindex, nofollow");
  headers.set("cache-control", "no-store");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function mergeVary(headers) {
  const current = headers.get("vary");
  if (!current) {
    headers.set("vary", "Accept");
    return;
  }
  const values = current.split(",").map((value) => value.trim().toLowerCase());
  if (!values.includes("accept")) headers.set("vary", current + ", Accept");
}

function htmlResponse(response) {
  const headers = new Headers(response.headers);
  mergeVary(headers);
  headers.set("content-signal", CONTENT_SIGNAL);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

const CJK = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/g;

function estimateTokens(text) {
  const cjk = (text.match(CJK) || []).length;
  return Math.max(1, cjk + Math.ceil((text.length - cjk) / 4));
}

function utf8ByteLength(text) {
  return new TextEncoder().encode(text).byteLength;
}

function splitUtf8Blocks(text, maxBytes = MAX_TEXT_BLOCK_BYTES) {
  const encoder = new TextEncoder();
  if (encoder.encode(text).byteLength <= maxBytes) return [text];
  const blocks = [];
  let current = "";
  let currentBytes = 0;
  for (const ch of text) {
    const size = encoder.encode(ch).byteLength;
    if (current && currentBytes + size > maxBytes) {
      blocks.push(current);
      current = "";
      currentBytes = 0;
    }
    current += ch;
    currentBytes += size;
  }
  if (current) blocks.push(current);
  return blocks;
}

async function markdownResponse(request, env, url) {
  const manifest = await loadMarkdownManifest(env, url.origin);
  if (!manifest) return null;
  const entry = manifest.byPath.get(url.pathname);
  if (!entry) return null;

  const assetHeaders = new Headers();
  for (const name of ["accept", "accept-encoding", "accept-language"]) {
    const value = request.headers.get(name);
    if (value) assetHeaders.set(name, value);
  }
  const asset = await readMarkdownAsset(env, url.origin, entry, assetHeaders);
  if (!asset.ok) return null;

  const markdown = asset.text;
  const headers = new Headers(asset.headers);
  headers.set("content-type", "text/markdown; charset=utf-8");
  mergeVary(headers);
  headers.set("content-signal", CONTENT_SIGNAL);
  headers.set("cache-control", "public, max-age=0, must-revalidate");
  headers.set("x-markdown-tokens", String(estimateTokens(markdown)));
  headers.delete("x-robots-tag");
  headers.delete("content-encoding");
  headers.delete("content-range");
  headers.delete("etag");
  headers.delete("last-modified");
  headers.set("content-length", String(utf8ByteLength(markdown)));

  return new Response(request.method === "HEAD" ? null : markdown, {
    status: 200,
    headers,
  });
}

function searchOriginAllowed(origin, url) {
  if (!origin) return true;
  if (origin === url.origin) return true;
  if (CONFIGURED_ORIGINS.has(origin)) return true;
  return isLocalHostname(url.hostname) && LOCAL_ORIGINS.has(origin);
}

async function searchProxy(request, url) {
  const origin = request.headers.get("origin") || "";
  const allowed = searchOriginAllowed(origin, url);
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: allowed ? 204 : 403,
      headers: withBaseline({
        ...(allowed && origin ? { "access-control-allow-origin": origin } : {}),
        "access-control-allow-methods": "POST, OPTIONS",
        "access-control-allow-headers": "content-type",
        "access-control-max-age": "86400",
        vary: "Origin",
      }),
    });
  }
  if (request.method !== "POST") {
    return jsonResponse(405, { success: false, errors: [{ message: "method not allowed" }] }, allowed ? origin : "", {
      allow: "POST, OPTIONS",
    });
  }
  if (!allowed) {
    return jsonResponse(403, { success: false, errors: [{ message: "origin not allowed" }] }, "");
  }
  if (!AI_SEARCH_SEARCH_URL) {
    return jsonResponse(503, { success: false, errors: [{ message: "AI Search is not configured" }] }, allowed ? origin : "");
  }
  if (mediaTypeEssence(request.headers.get("content-type")) !== "application/json") {
    return jsonResponse(415, { success: false, errors: [{ message: "content-type must be application/json" }] }, origin);
  }
  const body = await readLimitedBody(request, MAX_SEARCH_BODY_BYTES);
  if (!body.ok) {
    return jsonResponse(413, { success: false, errors: [{ message: "request body too large" }] }, origin);
  }
  const payload = body.text;

  try {
    const response = await fetch(AI_SEARCH_SEARCH_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: payload,
      signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
    });
    const upstream = await response.text();
    let parsed = null;
    try {
      parsed = JSON.parse(upstream);
    } catch {
      parsed = null;
    }
    const validJsonObject = isPlainObject(parsed);
    if (response.ok && validJsonObject) {
      return new Response(upstream, {
        status: response.status,
        headers: withBaseline({
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
          vary: "Origin",
          ...(origin ? { "access-control-allow-origin": origin } : {}),
        }),
      });
    }
    if (!response.ok && validJsonObject) {
      const safeStatus = response.status >= 400 && response.status <= 599 ? response.status : 502;
      return jsonResponse(safeStatus, { success: false, errors: [{ message: "search backend returned an error" }] }, origin);
    }
    return jsonResponse(502, { success: false, errors: [{ message: "search backend returned an invalid response" }] }, origin);
  } catch {
    return jsonResponse(502, { success: false, errors: [{ message: "search backend unavailable" }] }, origin);
  }
}

async function readLimitedBody(request, limit) {
  const declared = Number(request.headers.get("content-length") || 0);
  if (Number.isFinite(declared) && declared > limit) return { ok: false, reason: "too-large" };
  if (!request.body) return { ok: true, text: "" };
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => {});
      return { ok: false, reason: "too-large" };
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder().decode(merged) };
}

function jsonResponse(status, body, origin, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: withBaseline({
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      vary: "Origin",
      ...(origin ? { "access-control-allow-origin": origin } : {}),
      ...extra,
    }),
  });
}

/** JSON response for the anonymous agent-registration endpoints. */
function agentJson(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: withBaseline({
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
    }),
  });
}

function newAnonymousCredential() {
  const id = typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  return {
    agent_id: "agent_" + id,
    access_token: "anon_" + id,
    token_type: "Bearer",
    credential_type: AGENT.credentialType,
    expires_in: 3600,
    register_uri: SITE + "/agent/auth",
  };
}

function agentEndpoint(request, url) {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET, POST, OPTIONS",
        "access-control-allow-headers": "content-type, authorization",
        "access-control-max-age": "86400",
      },
    });
  }
  if (url.pathname === "/agent/auth" && request.method === "POST") {
    return agentJson(201, newAnonymousCredential());
  }
  if (url.pathname === "/agent/token" && request.method === "POST") {
    const credential = newAnonymousCredential();
    return agentJson(200, {
      access_token: credential.access_token,
      token_type: "Bearer",
      expires_in: credential.expires_in,
      scope: "content:read",
    });
  }
  if (url.pathname === "/agent/claim" && request.method === "GET") {
    return agentJson(200, {
      status: "not_required",
      message: "Anonymous registration does not require a human claim ceremony.",
      claim_uri: SITE + "/agent/claim",
    });
  }
  if (url.pathname === "/agent/revoke" && request.method === "POST") {
    return agentJson(200, {
      revoked: true,
      message: "Anonymous credentials are ephemeral and are not stored server-side.",
    });
  }
  if (url.pathname === "/agent/authorize" && request.method === "GET") {
    return agentJson(200, {
      status: "anonymous_only",
      message: "POST /agent/auth for anonymous registration; no browser authorization flow is supported.",
      register_uri: SITE + "/agent/auth",
    });
  }
  return agentJson(405, { error: "method_not_allowed" });
}

/** A2A v1 JSON-RPC endpoint advertised by the agent card. */
async function a2aEndpoint(request) {
  const cors = withBaseline({
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "access-control-allow-origin": "*",
  });
  const replyJson = (status, body, extra = {}) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, ...extra } });
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        ...cors,
        "access-control-allow-methods": "GET, POST, OPTIONS",
        "access-control-allow-headers": "content-type, a2a-version, a2a-extensions",
        "access-control-max-age": "86400",
      },
    });
  }
  if (request.method === "GET") {
    return replyJson(200, {
      name: AGENT.a2aName,
      protocolBinding: "JSONRPC",
      protocolVersion: "1.0",
      agentCard: SITE + "/.well-known/agent-card.json",
    });
  }
  if (request.method !== "POST") {
    return replyJson(405, { error: "method_not_allowed" }, { allow: "GET, POST, OPTIONS" });
  }

  const body = await readLimitedBody(request, MAX_JSON_BODY_BYTES);
  if (!body.ok) {
    return replyJson(413, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Request body too large" } });
  }
  let payload;
  try {
    payload = JSON.parse(body.text);
  } catch {
    return replyJson(400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
  }
  if (!isPlainObject(payload)) {
    return replyJson(200, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } });
  }
  const id = payload.id ?? null;
  const method = payload.method;
  const sendError = (code, message, data) =>
    replyJson(200, { jsonrpc: "2.0", id, error: { code, message, ...(data !== undefined ? { data } : {}) } });
  const reply = (result) => replyJson(200, { jsonrpc: "2.0", id, result });

  const requestedVersion = request.headers.get("a2a-version");
  if (requestedVersion !== null && requestedVersion.trim() !== "1.0") {
    const requested = requestedVersion.trim();
    return sendError(-32009, "VersionNotSupportedError", { supported: ["1.0"], requested });
  }

  if (method === "message/send" || method === "SendMessage") {
    const params = payload.params;
    const message = isPlainObject(params) ? params.message : null;
    const validMessage = isPlainObject(message) && Array.isArray(message.parts) && message.parts.length > 0 && message.parts.every(isPlainObject);
    if (!validMessage) return sendError(-32602, "Invalid params");
    const contextId =
      (typeof message.contextId === "string" && message.contextId.length > 0 ? message.contextId : "") ||
      (typeof params.contextId === "string" && params.contextId.length > 0 ? params.contextId : "") ||
      crypto.randomUUID();
    return reply({
      message: {
        messageId: crypto.randomUUID(),
        role: "ROLE_AGENT",
        contextId,
        parts: [{
          text: AGENT.a2aName + ": public discovery is at " + SITE + "/.well-known/api-catalog, OpenAPI at " + SITE + "/.well-known/openapi.json, and any public page can be read as Markdown through /mcp get_markdown or Accept: text/markdown.",
        }],
      },
    });
  }
  if (method === "tasks/get" || method === "GetTask") {
    return sendError(-32001, "Task not found; this stateless agent returns direct messages.");
  }
  return sendError(-32601, "Method not found");
}

const MCP_READ_ONLY = Object.freeze({
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
});

const MCP_TOOLS = Object.freeze([
  {
    name: "site_discovery",
    description: "List the canonical discovery endpoints and machine-readable surfaces of " + SITE + ".",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: MCP_READ_ONLY,
  },
  {
    name: "list_content",
    description: "List public pages from the generated Markdown manifest as JSON text. Returns total, count, hasMore, nextCursor and items with path, url, title, kind, description and bytes.",
    inputSchema: {
      type: "object",
      properties: {
        cursor: { type: "string", description: "Opaque nextCursor from a previous list_content call." },
        limit: { type: "integer", minimum: 1, maximum: 50, default: 20, description: "Maximum items to return (1-50, default 20)." },
      },
      additionalProperties: false,
    },
    annotations: MCP_READ_ONLY,
  },
  {
    name: "get_markdown",
    description: "Return the complete Markdown document for a canonical public HTML path from list_content.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Exact canonical public path from list_content, for example /about or /blog/<slug>." },
      },
      required: ["path"],
      additionalProperties: false,
    },
    annotations: MCP_READ_ONLY,
  },
]);

function siteDiscoveryText() {
  return [
    "API catalog: " + SITE + "/.well-known/api-catalog",
    "OpenAPI: " + SITE + "/.well-known/openapi.json",
    "API docs: " + SITE + "/.well-known/api-doc.md",
    "Auth: " + SITE + "/auth.md",
    "Sitemap: " + SITE + "/sitemap.xml",
    "LLM index: " + SITE + "/llms.txt",
    "LLM full corpus: " + SITE + "/llms-full.txt",
    "RSS: " + SITE + "/rss",
    "Atom: " + SITE + "/atomfeed",
    "JSON Feed: " + SITE + "/jsonfeed",
    "Microblog RSS: " + SITE + "/microblog/rss",
    "MCP server card: " + SITE + "/.well-known/mcp/server-card.json",
    "Agent card: " + SITE + "/.well-known/agent-card.json",
    "Search for Agents: " + SITE + "/.well-known/search?q={query}",
  ].join("\n");
}

function encodeCursor(offset) {
  const base64 = btoa("offset:" + String(offset));
  return base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeCursor(cursor) {
  if (typeof cursor !== "string" || cursor.length === 0 || cursor.length > 128 || !/^[A-Za-z0-9_-]+$/.test(cursor)) return null;
  try {
    let base64 = cursor.replace(/-/g, "+").replace(/_/g, "/");
    base64 += "=".repeat((4 - (base64.length % 4)) % 4);
    const decoded = atob(base64);
    const match = /^offset:(0|[1-9][0-9]*)$/.exec(decoded);
    if (!match) return null;
    const offset = Number(match[1]);
    if (!Number.isSafeInteger(offset) || offset < 0) return null;
    if (encodeCursor(offset) !== cursor) return null;
    return offset;
  } catch {
    return null;
  }
}

function decodeMcpNameHeader(raw) {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (value.length === 0 || /[\x00-\x1f\x7f]/.test(value)) return null;
  const hasPrefix = value.startsWith("=?base64?");
  const hasSuffix = value.endsWith("?=");
  if (hasPrefix || hasSuffix) {
    if (!hasPrefix || !hasSuffix || value.length < 11) return null;
    const payload = value.slice(9, value.length - 2);
    const base64Pattern = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
    if (!base64Pattern.test(payload)) return null;
    try {
      const binary = atob(payload);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (/[\x00-\x1f\x7f]/.test(decoded)) return null;
      return decoded;
    } catch {
      return null;
    }
  }
  return value;
}

function mcpAllowedOrigins(url) {
  const origins = new Set([url.origin]);
  for (const origin of CONFIGURED_ORIGINS) origins.add(origin);
  if (isLocalHostname(url.hostname)) {
    for (const origin of LOCAL_ORIGINS) origins.add(origin);
  }
  return origins;
}

function validateMcpOrigin(request, url) {
  const raw = request.headers.get("origin");
  if (raw === null) return { allowed: true, origin: null };
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return { allowed: false, origin: null };
  }
  if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || raw !== parsed.origin) {
    return { allowed: false, origin: null };
  }
  if (!mcpAllowedOrigins(url).has(parsed.origin)) return { allowed: false, origin: null };
  return { allowed: true, origin: parsed.origin };
}

function mcpHeaders(origin, extra = {}) {
  return withBaseline({
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    vary: "Origin",
    ...(origin ? { "access-control-allow-origin": origin } : {}),
    ...extra,
  });
}

function rpcErrorBody(id, code, message, data) {
  return {
    jsonrpc: "2.0",
    id: id === undefined ? null : id,
    error: { code, message, ...(data !== undefined ? { data } : {}) },
  };
}

function mcpJsonResponse(status, body, origin, extra = {}) {
  return new Response(JSON.stringify(body), { status, headers: mcpHeaders(origin, extra) });
}

const MCP_ALLOW_HEADERS = "content-type, accept, mcp-protocol-version, mcp-method, mcp-name, mcp-session-id, last-event-id, x-webmcp-agent";

/** Stateless dual-era MCP endpoint: 2025 legacy handshake and 2026 per-request envelope. */
async function mcpEndpoint(request, env, url) {
  const originCheck = validateMcpOrigin(request, url);
  if (!originCheck.allowed) {
    return mcpJsonResponse(403, rpcErrorBody(null, -32000, "Forbidden origin"), null);
  }
  const origin = originCheck.origin;
  const method = request.method;

  if (method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: mcpHeaders(origin, {
        "access-control-allow-methods": "POST, OPTIONS",
        "access-control-allow-headers": MCP_ALLOW_HEADERS,
        "access-control-max-age": "86400",
      }),
    });
  }
  if (method !== "POST") {
    return mcpJsonResponse(405, rpcErrorBody(null, -32600, "Method not allowed"), origin, { allow: "POST, OPTIONS" });
  }
  if (mediaTypeEssence(request.headers.get("content-type")) !== "application/json") {
    return mcpJsonResponse(415, rpcErrorBody(null, -32600, "Content-Type must be application/json"), origin);
  }
  const body = await readLimitedBody(request, MAX_JSON_BODY_BYTES);
  if (!body.ok) {
    return mcpJsonResponse(413, rpcErrorBody(null, -32600, "Request body too large"), origin);
  }
  let payload;
  try {
    payload = JSON.parse(body.text);
  } catch {
    return mcpJsonResponse(400, rpcErrorBody(null, -32700, "Parse error"), origin);
  }
  if (
    !isPlainObject(payload) ||
    payload.jsonrpc !== "2.0" ||
    typeof payload.method !== "string" ||
    payload.method.length === 0
  ) {
    return mcpJsonResponse(400, rpcErrorBody(null, -32600, "Invalid Request"), origin);
  }
  const hasId = Object.prototype.hasOwnProperty.call(payload, "id");
  if (hasId && !(typeof payload.id === "string" || (typeof payload.id === "number" && Number.isInteger(payload.id) && Number.isFinite(payload.id)))) {
    return mcpJsonResponse(400, rpcErrorBody(null, -32600, "Invalid Request"), origin);
  }
  const id = hasId ? payload.id : null;
  const isNotification = !hasId;
  const methodName = payload.method;
  const params = payload.params === undefined ? {} : payload.params;
  if (!isPlainObject(params)) {
    return mcpJsonResponse(400, rpcErrorBody(id, -32602, "Invalid params"), origin);
  }

  const headerVersionRaw = request.headers.get("mcp-protocol-version");
  const headerVersion = headerVersionRaw === null ? null : headerVersionRaw.trim();
  const meta = isPlainObject(params._meta) ? params._meta : null;
  const hasMetaVersion = Boolean(meta && Object.prototype.hasOwnProperty.call(meta, MCP_MODERN_META_VERSION));
  const metaVersion = hasMetaVersion && typeof meta[MCP_MODERN_META_VERSION] === "string" ? meta[MCP_MODERN_META_VERSION] : null;
  const isInitialize = methodName === "initialize";
  const isModern = !isInitialize && (hasMetaVersion || headerVersion === MCP_MODERN_VERSION || methodName === "server/discover");

  const rpcError = (status, code, message, data, responseId = id) =>
    mcpJsonResponse(status, rpcErrorBody(responseId, code, message, data), origin);

  if (isModern) {
    if (headerVersion === null || !metaVersion || headerVersion !== metaVersion) {
      return rpcError(400, -32020, "Header mismatch: MCP-Protocol-Version must match params._meta protocolVersion");
    }
    if (headerVersion !== MCP_MODERN_VERSION) {
      return rpcError(400, -32022, "Unsupported protocol version", {
        supported: [MCP_MODERN_VERSION],
        requested: headerVersion,
      });
    }
    if (!isPlainObject(meta[MCP_MODERN_META_CAPS])) {
      return rpcError(400, -32602, "Invalid params: missing or invalid io.modelcontextprotocol/clientCapabilities");
    }
    const methodHeader = request.headers.get("mcp-method");
    if (methodHeader === null || methodHeader.trim() !== methodName) {
      return rpcError(400, -32020, "Header mismatch: Mcp-Method must match the JSON-RPC method");
    }
    if (methodName === "tools/call" || methodName === "resources/read") {
      const field = methodName === "tools/call" ? "name" : "uri";
      const bodyValue = params[field];
      if (typeof bodyValue !== "string" || bodyValue.length === 0) {
        return rpcError(200, -32602, "Invalid params: " + field + " must be a non-empty string");
      }
      const decodedName = decodeMcpNameHeader(request.headers.get("mcp-name"));
      if (decodedName === null || decodedName !== bodyValue) {
        return rpcError(400, -32020, "Header mismatch: Mcp-Name must decode to params." + field);
      }
    }
  } else if (!isInitialize && headerVersion !== null) {
    if (!MCP_LEGACY_VERSIONS.includes(headerVersion)) {
      return rpcError(400, -32600, "Unsupported MCP-Protocol-Version header");
    }
  }

  if (isNotification) {
    return new Response(null, { status: 202, headers: mcpHeaders(origin) });
  }

  const serverMeta = { [MCP_MODERN_META_SERVER]: { name: MCP_SERVER_INFO.name, version: MCP_SERVER_INFO.version } };
  const okResult = (value, { cache = false } = {}) => {
    let result = value;
    if (isModern) {
      result = { ...value, resultType: "complete", _meta: { ...(value._meta || {}), ...serverMeta } };
      if (cache) {
        result.ttlMs = 300000;
        result.cacheScope = "public";
      }
    }
    return mcpJsonResponse(200, { jsonrpc: "2.0", id, result }, origin);
  };

  if (isInitialize) {
    const requested = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
    const protocolVersion = MCP_LEGACY_VERSIONS.includes(requested) ? requested : MCP_LEGACY_VERSIONS[0];
    return okResult({
      protocolVersion,
      capabilities: {
        tools: { listChanged: false },
        resources: { listChanged: false },
      },
      serverInfo: MCP_SERVER_INFO,
      instructions: MCP_INSTRUCTIONS,
    });
  }

  if (methodName === "server/discover") {
    return okResult({
      supportedVersions: [MCP_MODERN_VERSION],
      capabilities: {
        tools: { listChanged: false },
        resources: { listChanged: false },
      },
      instructions: MCP_INSTRUCTIONS,
      serverInfo: MCP_SERVER_INFO,
    }, { cache: true });
  }

  if (methodName === "tools/list") {
    return okResult({ tools: MCP_TOOLS }, { cache: true });
  }

  if (methodName === "tools/call") {
    const toolName = params.name;
    if (typeof toolName !== "string" || toolName.length === 0) return rpcError(200, -32602, "Invalid params: tool name");
    if (toolName !== "site_discovery" && toolName !== "list_content" && toolName !== "get_markdown") {
      return rpcError(200, -32602, "Unknown tool: " + toolName);
    }
    const args = params.arguments === undefined ? {} : params.arguments;
    if (!isPlainObject(args)) return rpcError(200, -32602, "Invalid params: arguments must be an object");
    // MCP tools spec: malformed requests / unknown tools are protocol errors,
    // while invalid tool arguments are tool-execution errors (isError: true) so
    // the model can read the guidance and retry with corrected input.
    const toolError = (text) => okResult({ content: [{ type: "text", text }], isError: true });

    if (toolName === "site_discovery") {
      return okResult({
        content: [{ type: "text", text: siteDiscoveryText() }],
        isError: false,
      });
    }

    if (toolName === "list_content") {
      const limit = args.limit === undefined ? 20 : args.limit;
      if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
        return toolError("Input validation error: limit must be an integer between 1 and 50. Retry with a valid limit.");
      }
      let start = 0;
      if (args.cursor !== undefined) {
        const decodedOffset = decodeCursor(args.cursor);
        if (decodedOffset === null) return toolError("Input validation error: cursor is invalid or expired. Omit cursor to start from the first page.");
        start = decodedOffset;
      }
      const manifest = await loadMarkdownManifest(env, url.origin);
      if (!manifest) return rpcError(200, -32603, "Content manifest unavailable");
      const total = manifest.pages.length;
      if (start >= total) return toolError("Input validation error: cursor is out of range. Omit cursor to start from the first page.");
      const end = Math.min(start + limit, total);
      const items = manifest.pages.slice(start, end).map((entry) => ({
        path: entry.path,
        url: entry.url,
        title: entry.title,
        kind: entry.kind,
        description: entry.description,
        bytes: entry.bytes,
      }));
      const hasMore = end < total;
      return okResult({
        content: [{
          type: "text",
          text: JSON.stringify({
            total,
            count: items.length,
            hasMore,
            nextCursor: hasMore ? encodeCursor(end) : null,
            items,
          }),
        }],
        isError: false,
      });
    }

    // get_markdown
    if (typeof args.path !== "string" || args.path.length === 0) {
      return toolError("Input validation error: path must be a non-empty canonical public path. Call list_content to get valid paths such as /about or /blog/<slug>.");
    }
    const manifest = await loadMarkdownManifest(env, url.origin);
    if (!manifest) return rpcError(200, -32603, "Content manifest unavailable");
    const entry = manifest.byPath.get(args.path);
    if (!entry) {
      return okResult({
        content: [{
          type: "text",
          text: "No public Markdown page exists at " + JSON.stringify(args.path) + ". Call list_content to get an exact canonical path (for example /about or /blog/<slug>), then call get_markdown again with that path.",
        }],
        isError: true,
      });
    }
    const asset = await readMarkdownAsset(env, url.origin, entry);
    if (!asset.ok) return rpcError(200, -32603, "Markdown content unavailable");
    const blocks = splitUtf8Blocks(asset.text, MAX_TEXT_BLOCK_BYTES).map((text) => ({ type: "text", text }));
    return okResult({ content: blocks, isError: false });
  }

  if (methodName === "resources/list") {
    let start = 0;
    if (params.cursor !== undefined) {
      const decodedOffset = decodeCursor(params.cursor);
      if (decodedOffset === null) return rpcError(200, -32602, "Invalid params: cursor");
      start = decodedOffset;
    }
    const manifest = await loadMarkdownManifest(env, url.origin);
    if (!manifest) return rpcError(200, -32603, "Content manifest unavailable");
    const total = manifest.pages.length;
    if (start >= total) return rpcError(200, -32602, "Invalid params: cursor");
    const end = Math.min(start + 50, total);
    const resources = manifest.pages.slice(start, end).map((entry) => ({
      uri: resourceUriForPath(entry.path),
      name: entry.title || entry.path,
      title: entry.title || entry.path,
      description: entry.description || "",
      mimeType: "text/markdown",
      size: entry.bytes,
    }));
    const result = { resources };
    if (end < total) result.nextCursor = encodeCursor(end);
    return okResult(result, { cache: true });
  }

  if (methodName === "resources/read") {
    const uri = params.uri;
    if (typeof uri !== "string" || uri.length === 0) return rpcError(200, -32602, "Invalid params: uri");
    const manifest = await loadMarkdownManifest(env, url.origin);
    if (!manifest) return rpcError(200, -32603, "Content manifest unavailable");
    const entry = manifest.byUri.get(uri);
    if (!entry) return rpcError(200, -32602, "Unknown resource: " + uri);
    const asset = await readMarkdownAsset(env, url.origin, entry);
    if (!asset.ok) return rpcError(200, -32603, "Markdown content unavailable");
    return okResult({
      contents: [{ uri, mimeType: "text/markdown", text: asset.text }],
    }, { cache: true });
  }

  return rpcError(isModern ? 404 : 200, -32601, "Method not found");
}

const INTERNAL_NOT_FOUND_PATHS = new Set(["/404", "/404.html", "/_not-found", "/_not-found.html"]);

function redirectResponse(location) {
  return new Response(null, {
    status: 308,
    headers: withBaseline({
      location,
      "cache-control": "public, max-age=86400",
    }),
  });
}

function goneResponse(request) {
  return new Response(request.method === "HEAD" ? null : "410 Gone\n", {
    status: 410,
    headers: withBaseline({
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
    }),
  });
}

function safeLegacyImagePath(raw) {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 2048) return null;
  if (!raw.startsWith("/") || raw.startsWith("//")) return null;
  if (raw.includes("\\") || /[\x00-\x1f\x7f]/.test(raw)) return null;
  if (/%2e|%2f|%5c|%00|%[01][0-9a-f]|%7f/i.test(raw)) return null;
  let decoded;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (!decoded.startsWith("/") || decoded.startsWith("//") || decoded.includes("\\") || /[\x00-\x1f\x7f]/.test(decoded)) return null;
  const pathPart = decoded.split(/[?#]/, 1)[0];
  if (pathPart.split("/").some((segment) => segment === "." || segment === "..")) return null;
  return raw;
}

async function legacyImageResponse(request, env, url) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(request.method === "HEAD" ? null : JSON.stringify({ error: "method_not_allowed" }), {
      status: 405,
      headers: withBaseline({
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        allow: "GET, HEAD",
      }),
    });
  }
  const safe = safeLegacyImagePath(url.searchParams.get("url"));
  if (!safe) return goneResponse(request);
  let targetUrl;
  try {
    targetUrl = new URL(safe, url.origin);
  } catch {
    return goneResponse(request);
  }
  if (targetUrl.origin !== url.origin) return goneResponse(request);
  try {
    const asset = await env.ASSETS.fetch(new Request(targetUrl.toString(), { method: "HEAD" }));
    if (asset.status === 200) return redirectResponse(safe);
  } catch {
    // Fall through to 410.
  }
  return goneResponse(request);
}

async function internalNotFoundResponse(request, env, url) {
  let headers = new Headers();
  let body = null;
  try {
    const asset = await env.ASSETS.fetch(new Request(new URL("/404", url.origin).toString(), { method: "GET" }));
    if (asset.status === 200 || asset.status === 404) {
      headers = new Headers(asset.headers);
      body = await asset.arrayBuffer();
      headers.delete("content-length");
      headers.delete("content-encoding");
      headers.delete("content-range");
      headers.delete("etag");
      headers.delete("last-modified");
      headers.set("content-type", headers.get("content-type") || "text/html; charset=utf-8");
    }
  } catch {
    body = null;
  }
  if (!body) {
    headers = new Headers();
    headers.set("content-type", "text/html; charset=utf-8");
    body = new TextEncoder().encode("<!DOCTYPE html><title>404 Not Found</title><h1>404 Not Found</h1>").buffer;
  }
  headers.set("cache-control", "no-store");
  headers.set("x-content-type-options", "nosniff");
  for (const [name, value] of Object.entries(BASELINE_HEADERS)) {
    if (!headers.has(name)) headers.set(name, value);
  }
  return new Response(request.method === "HEAD" ? null : body, { status: 404, headers });
}

const worker = {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const isPreview = Boolean(TEST_HOST) && url.hostname === TEST_HOST;

    if (url.pathname === "/search") {
      return previewResponse(await searchProxy(request, url), isPreview);
    }
    if (url.pathname === "/mcp") {
      return previewResponse(await mcpEndpoint(request, env, url), isPreview);
    }
    if (url.pathname === "/a2a") {
      return previewResponse(await a2aEndpoint(request), isPreview);
    }
    if (url.pathname.startsWith("/agent/")) {
      return previewResponse(await agentEndpoint(request, url), isPreview);
    }

    const method = request.method;
    if (method === "GET" || method === "HEAD") {
      if (url.pathname === "/favicon.ico") {
        return previewResponse(redirectResponse("/static/favicons/favicon.ico"), isPreview);
      }
      if (url.pathname === "/apple-touch-icon.png") {
        return previewResponse(redirectResponse("/static/favicons/apple-touch-icon.png"), isPreview);
      }
      if (url.pathname === "/og") {
        return previewResponse(redirectResponse("/og/default.png"), isPreview);
      }
      if (url.pathname === "/_next/image") {
        return previewResponse(await legacyImageResponse(request, env, url), isPreview);
      }
      if (INTERNAL_NOT_FOUND_PATHS.has(url.pathname)) {
        return previewResponse(await internalNotFoundResponse(request, env, url), isPreview);
      }
      if (!url.pathname.startsWith(MARKDOWN_PREFIX + "/") && prefersMarkdown(request.headers.get("accept"))) {
        const markdown = await markdownResponse(request, env, url);
        if (markdown) return previewResponse(markdown, isPreview);
      }
    } else if (url.pathname === "/_next/image") {
      return previewResponse(await legacyImageResponse(request, env, url), isPreview);
    }

    const response = await env.ASSETS.fetch(request);

    if (response.status === 404) {
      const headers = new Headers(response.headers);
      headers.set("cache-control", "no-store");
      headers.set("x-content-type-options", "nosniff");
      return previewResponse(
        new Response(response.body, { status: 404, statusText: response.statusText, headers }),
        isPreview,
      );
    }

    const contentType = response.headers.get("content-type") || "";
    if (contentType.toLowerCase().includes("text/html")) {
      return previewResponse(htmlResponse(response), isPreview);
    }
    return previewResponse(response, isPreview);
  },
};

export default worker;
