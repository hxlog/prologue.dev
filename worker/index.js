/**
 * Markdown for Agents content negotiation for the static site.
 *
 * The zone is on Cloudflare's Free plan, where the native content_converter
 * (Markdown for Agents) is not available. This thin Worker runs before the
 * static assets and adds the same content-negotiation contract:
 *
 *   Accept: text/markdown -> out/__markdown/<route>.md as text/markdown
 *   anything else         -> the existing static HTML/asset from ASSETS
 *
 * The Markdown variants are generated at build time by
 * scripts/build-markdown.mjs, so request handling stays CPU-free: one ASSETS
 * lookup, no runtime conversion. HTML remains the default and is never changed.
 *
 * wrangler.jsonc routes every request through this Worker:
 *   assets.binding = "ASSETS", assets.run_worker_first = true.
 */
import siteMetadata from "../data/sitemetadata.js";
import workerConfig from "../data/worker-config.js";

const SITE = String(siteMetadata.siteUrl || "").replace(/\/+$/, "");
const TEST_HOST = siteMetadata.testUrl ? new URL(siteMetadata.testUrl).hostname : "";
const SITE_NAME = siteMetadata.siteName;
const AGENT = siteMetadata.agent;

const CONTENT_SIGNAL = "search=yes, ai-input=yes, ai-train=no";
const MARKDOWN_PREFIX = "/__markdown";
/** Bounds the POST body a client may push through the /search proxy. */
const MAX_SEARCH_BODY_BYTES = 64 * 1024;
/** AI Search answers in ~1-8 s; beyond this the user has already given up. */
const SEARCH_TIMEOUT_MS = 15_000;

// Cloudflare AI Search public endpoint (search-only). The Worker proxy keeps
// /search same-origin so the endpoint never reaches the browser bundle: it is
// imported from data/worker-config.js, which nothing under src/ may import.
const AI_SEARCH_SEARCH_URL = String(workerConfig.searchBackend || "").trim();

// Same-origin is the default rule (see searchProxy): a browser always posts to
// its own host, so a template clone works without editing this Worker. The set
// below only adds the aliases that legitimately differ from the request host
// (www + the preview/demo custom domains) plus local development.
const SEARCH_ORIGINS = new Set([
  ...(siteMetadata.searchOrigins || []),
  "http://localhost:3000",
  "http://localhost:3108",
]);

/** The response should prefer Markdown over HTML for this Accept header. */
function prefersMarkdown(accept) {
  if (!accept) return false;

  const quality = (type) => {
    let best = null;
    for (const rawPart of accept.split(",")) {
      const [mediaType, ...params] = rawPart.trim().toLowerCase().split(";");
      if (mediaType !== type) continue;
      let q = 1;
      for (const param of params) {
        const [key, value] = param.trim().split("=");
        if (key === "q") {
          const parsed = Number.parseFloat(value);
          if (Number.isFinite(parsed)) q = parsed;
        }
      }
      if (best === null || q > best) best = q;
    }
    return best;
  };

  const markdown = quality("text/markdown");
  if (markdown === null || markdown <= 0) return false;
  const html = quality("text/html");
  if (html !== null && html > markdown) return false;
  return true;
}

/** Public route path -> prebuilt Markdown asset path. */
function markdownAssetPath(pathname) {
  let path;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    path = pathname;
  }
  path = path.replace(/\/+$/, "");
  if (path === "") return MARKDOWN_PREFIX + "/index.md";
  if (path.endsWith(".html")) path = path.slice(0, -".html".length);
  if (path.includes("\0") || path.includes("\\") || path.split("/").includes("..")) return null;
  return MARKDOWN_PREFIX + path + ".md";
}

/**
 * The test preview is served from a custom-domain Preview URL. Keep it out of
 * search results even if the Cloudflare Access application is bypassed, and do
 * not let a preview response sit in a shared cache.
 */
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

/**
 * The homepage is the one HTML route that carries a browser TTL.
 *
 * Cloudflare rewrites HTML at the edge (WebMCP bridge + Precursor challenge
 * injection), and a rewritten body no longer matches the asset hash, so the
 * edge drops the asset `ETag`. Without a validator every navigation re-downloads
 * the whole document; a 60 s `max-age` removes the request entirely for the
 * re-entry case, the only one where a stale copy is acceptable (an open tab is
 * still bounded by version.json + VersionGuard). Every other HTML route keeps
 * the asset default of `max-age=0, must-revalidate` because it is a per-route
 * entry point.
 *
 * This lives here rather than in out/_headers: Workers Assets merges a "/" rule
 * with "/*" as "max-age=60, must-revalidate, max-age=0, must-revalidate", which
 * is a duplicated (invalid) directive.
 */
const HOME_CACHE_CONTROL = "public, max-age=60, must-revalidate";

function htmlResponse(url, response) {
  const headers = new Headers(response.headers);
  mergeVary(headers);
  headers.set("content-signal", CONTENT_SIGNAL);
  if (url.pathname === "/") headers.set("cache-control", HOME_CACHE_CONTROL);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * Rough token count for the `x-markdown-tokens` hint.
 *
 * A flat "length / 4" is the English heuristic and undercounts CJK by ~3-4x
 * (most tokenizers spend one token per Han character). Count CJK codepoints as
 * one token each and apply the 4-chars-per-token rule to the rest, so an agent
 * budgeting context does not overflow on a Chinese article.
 */
const CJK = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/g;

function estimateTokens(text) {
  const cjk = (text.match(CJK) || []).length;
  return Math.max(1, cjk + Math.ceil((text.length - cjk) / 4));
}

async function markdownResponse(request, env, url) {
  const assetPath = markdownAssetPath(url.pathname);
  if (!assetPath) return null;

  const assetUrl = new URL(assetPath, url.origin);
  // Copy only representation-negotiation headers. Forwarding Range/If-None-Match
  // would let ASSETS answer 206/304, and the caller below always emits 200 with
  // a full markdown body — a 206 would ship a truncated document as 200.
  const assetHeaders = new Headers();
  for (const name of ["accept", "accept-encoding", "accept-language"]) {
    const value = request.headers.get(name);
    if (value) assetHeaders.set(name, value);
  }
  const assetRequest = new Request(assetUrl.toString(), {
    method: "GET",
    headers: assetHeaders,
  });
  const asset = await env.ASSETS.fetch(assetRequest);
  // 200 only: 206 would be a partial body, 304 has no body at all.
  if (asset.status !== 200) return null;

  const markdown = await asset.text();
  const headers = new Headers(asset.headers);
  headers.set("content-type", "text/markdown; charset=utf-8");
  mergeVary(headers);
  headers.set("content-signal", CONTENT_SIGNAL);
  headers.set("cache-control", "public, max-age=0, must-revalidate");
  headers.set("x-markdown-tokens", String(estimateTokens(markdown)));
  headers.delete("content-length");
  headers.delete("content-encoding");
  headers.delete("content-range");
  headers.delete("etag");
  headers.delete("last-modified");

  return new Response(request.method === "HEAD" ? null : markdown, {
    status: 200,
    headers,
  });
}

/**
 * Same-origin POST /search proxy. AI Search remains the retrieval engine; this
 * function only adds the site's CORS/allow-list contract and keeps cache
 * headers out of the search result path. The client and endpoint both use the
 * existing dialog result contract, so no AI Search response is exposed raw to
 * the DOM.
 */
async function searchProxy(request, url) {
  const origin = request.headers.get("origin") || "";
  // Same-origin is the rule that makes this portable: a browser always posts to
  // the page's own host, so a template clone needs no Worker edit. SEARCH_ORIGINS
  // only adds aliases whose host differs from the request (www, preview, demo).
  const allowed = !origin || origin === url.origin || SEARCH_ORIGINS.has(origin);
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: allowed ? 204 : 403,
      headers: {
        "access-control-allow-origin": origin || "*",
        "access-control-allow-methods": "POST, OPTIONS",
        "access-control-allow-headers": "content-type",
        "access-control-max-age": "86400",
        vary: "Origin",
      },
    });
  }
  if (request.method !== "POST") {
    return new Response(JSON.stringify({ success: false, errors: [{ message: "method not allowed" }] }), {
      status: 405,
      headers: { "content-type": "application/json; charset=utf-8", allow: "POST, OPTIONS" },
    });
  }
  if (!allowed) {
    return new Response(JSON.stringify({ success: false, errors: [{ message: "origin not allowed" }] }), {
      status: 403,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  }

  if (!AI_SEARCH_SEARCH_URL) {
    return new Response(JSON.stringify({ success: false, errors: [{ message: "AI Search is not configured" }] }), {
      status: 503,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  }
  // Only JSON bodies of a bounded size are forwarded: without this the proxy is
  // an open relay for arbitrary payloads to the AI Search endpoint.
  const contentType = (request.headers.get("content-type") || "").toLowerCase();
  if (!contentType.includes("application/json")) {
    return jsonResponse(415, { success: false, errors: [{ message: "content-type must be application/json" }] }, origin);
  }
  const payload = await request.text();
  if (payload.length > MAX_SEARCH_BODY_BYTES) {
    return jsonResponse(413, { success: false, errors: [{ message: "request body too large" }] }, origin);
  }

  // Upstream failures must stay inside the client's { success, errors } contract:
  // an uncaught rejection here is a Workers 5xx HTML error page, not JSON.
  try {
    const response = await fetch(AI_SEARCH_SEARCH_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: payload,
      signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
    });
    const body = await response.text();
    return new Response(body, {
      status: response.status,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        vary: "Origin",
        ...(origin ? { "access-control-allow-origin": origin } : {}),
      },
    });
  } catch {
    return jsonResponse(502, { success: false, errors: [{ message: "search backend unavailable" }] }, origin);
  }
}

/** JSON response with the security baseline that _headers cannot reach. */
function jsonResponse(status, body, origin) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin",
      vary: "Origin",
      ...(origin ? { "access-control-allow-origin": origin } : {}),
    },
  });
}

/** JSON response for the anonymous agent-registration endpoints. */
function agentJson(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
    },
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

/** Minimal A2A JSON-RPC endpoint advertised by the agent card. */
async function a2aEndpoint(request) {
  const cors = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "access-control-allow-origin": "*",
  };
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        ...cors,
        "access-control-allow-methods": "GET, POST, OPTIONS",
        "access-control-allow-headers": "content-type, a2a-version, a2a-extensions",
      },
    });
  }
  if (request.method === "GET") {
    return new Response(JSON.stringify({
      name: AGENT.a2aName,
      protocolBinding: "JSONRPC",
      protocolVersion: "1.0",
      agentCard: SITE + "/.well-known/agent-card.json",
    }), { status: 200, headers: cors });
  }
  if (request.method !== "POST") {
    return new Response(JSON.stringify({ error: "method_not_allowed" }), { status: 405, headers: cors });
  }

  let payload;
  try { payload = await request.json(); } catch {
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }), { status: 400, headers: cors });
  }
  const id = payload?.id ?? null;
  const method = payload?.method;
  const reply = (result) => new Response(JSON.stringify({ jsonrpc: "2.0", id, result }), { status: 200, headers: cors });

  if (method === "message/send" || method === "SendMessage") {
    const params = payload.params || {};
    const contextId = params.message?.contextId || params.contextId || crypto.randomUUID();
    return reply({
      messageId: crypto.randomUUID(),
      role: "agent",
      contextId,
      parts: [{
        text: AGENT.a2aName + ": public discovery is at " + SITE + "/.well-known/api-catalog, OpenAPI at " + SITE + "/.well-known/openapi.json, and any HTML route can be fetched as Markdown with Accept: text/markdown.",
      }],
    });
  }
  if (method === "tasks/get" || method === "GetTask") {
    return new Response(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32001, message: "Task not found; this stateless agent returns direct messages." } }), { status: 200, headers: cors });
  }
  return new Response(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } }), { status: 200, headers: cors });
}

/** Minimal stateless MCP Streamable HTTP JSON-RPC endpoint. */
async function mcpEndpoint(request) {
  const cors = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "access-control-allow-origin": "*",
  };
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        ...cors,
        "access-control-allow-methods": "GET, POST, OPTIONS",
        "access-control-allow-headers": "content-type, mcp-protocol-version, mcp-session-id",
      },
    });
  }
  if (request.method === "GET") {
    return new Response(JSON.stringify({
      name: AGENT.mcpServerName,
      transport: "streamable-http",
      endpoint: SITE + "/mcp",
      serverCard: SITE + "/.well-known/mcp/server-card.json",
    }), { status: 200, headers: cors });
  }
  if (request.method !== "POST") {
    return new Response(JSON.stringify({ error: "method_not_allowed" }), { status: 405, headers: cors });
  }

  let payload;
  try { payload = await request.json(); } catch {
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }), { status: 400, headers: cors });
  }
  if (!payload || payload.id === undefined) {
    return new Response(null, { status: 202, headers: cors });
  }
  const id = payload.id;
  const method = payload.method;
  const result = (value) => new Response(JSON.stringify({ jsonrpc: "2.0", id, result: value }), { status: 200, headers: cors });
  const error = (code, message) => new Response(JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } }), { status: 200, headers: cors });

  if (method === "initialize") {
    return result({
      protocolVersion: "2025-06-18",
      capabilities: {
        tools: { listChanged: false },
        resources: { subscribe: false, listChanged: false },
        prompts: { listChanged: false },
      },
      serverInfo: { name: AGENT.mcpServerName, version: "1.0.0" },
    });
  }
  if (method === "tools/list") {
    return result({
      tools: [
        {
          name: "site_discovery",
          description: "List the public machine-readable discovery surfaces of " + SITE + ".",
          inputSchema: { type: "object", properties: {}, additionalProperties: false },
        },
        {
          name: "get_markdown",
          description: "Return a Markdown URL for a public HTML path such as /about or /blog/<slug>.",
          inputSchema: {
            type: "object",
            properties: { path: { type: "string", description: "Root-relative public path" } },
            required: ["path"],
          },
        },
      ],
    });
  }
  if (method === "tools/call") {
    const name = payload.params?.name;
    const args = payload.params?.arguments || {};
    if (name === "site_discovery") {
      return result({
        content: [{
          type: "text",
          text: "API catalog: " + SITE + "/.well-known/api-catalog\nOpenAPI: " + SITE + "/.well-known/openapi.json\nAuth: " + SITE + "/auth.md\nA2A card: " + SITE + "/.well-known/agent-card.json\nFeeds: " + SITE + "/rss, " + SITE + "/atomfeed, " + SITE + "/jsonfeed",
        }],
        isError: false,
      });
    }
    if (name === "get_markdown") {
      const path = typeof args.path === "string" && args.path.startsWith("/") && !args.path.includes("..") ? args.path : "/";
      return result({
        content: [{ type: "text", text: "Fetch " + SITE + path + " with Accept: text/markdown." }],
        isError: false,
      });
    }
    return error(-32602, "Unknown tool");
  }
  if (method === "resources/list") {
    return result({
      resources: [
        { uri: SITE + "/.well-known/api-catalog", name: "API catalog", mimeType: "application/linkset+json" },
        { uri: SITE + "/.well-known/openapi.json", name: "OpenAPI description", mimeType: "application/vnd.oai.openapi+json;version=3.1" },
        { uri: SITE + "/auth.md", name: "Auth.md", mimeType: "text/markdown" },
        { uri: SITE + "/.well-known/agent-card.json", name: "A2A agent card", mimeType: "application/json" },
      ],
    });
  }
  if (method === "resources/read") {
    const uri = payload.params?.uri;
    if (typeof uri === "string" && uri.startsWith(SITE + "/")) {
      return result({ contents: [{ uri, mimeType: "text/plain", text: "Fetch " + uri + " over HTTPS." }] });
    }
    return error(-32602, "Unknown resource");
  }
  if (method === "prompts/list") return result({ prompts: [] });
  return error(-32601, "Method not found");
}

const worker = {
  async fetch(request, env) {
    const url = new URL(request.url);
    const isPreview = Boolean(TEST_HOST) && url.hostname === TEST_HOST;

    if (url.pathname === "/search") {
      return previewResponse(await searchProxy(request, url), isPreview);
    }
    if (url.pathname === "/mcp") {
      return previewResponse(await mcpEndpoint(request), isPreview);
    }
    if (url.pathname === "/a2a") {
      return previewResponse(await a2aEndpoint(request), isPreview);
    }
    if (url.pathname.startsWith("/agent/")) {
      return previewResponse(await agentEndpoint(request, url), isPreview);
    }

    if (
      (request.method === "GET" || request.method === "HEAD") &&
      !url.pathname.startsWith(MARKDOWN_PREFIX + "/") &&
      prefersMarkdown(request.headers.get("accept"))
    ) {
      const markdown = await markdownResponse(request, env, url);
      if (markdown) return previewResponse(markdown, isPreview);
    }

    const response = await env.ASSETS.fetch(request);

    // A 404 must never be cached. _headers matches on the request path, so a
    // missing file below /_next/static/* or /static/* would otherwise inherit
    // "immutable" / 7d and pin the miss in the browser cache.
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
      return previewResponse(htmlResponse(url, response), isPreview);
    }
    return previewResponse(response, isPreview);
  },
};

export default worker;