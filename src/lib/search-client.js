import siteMetadata from "../../data/sitemetadata.js";
import { formatDate, readingTimeLabel } from "./date.js";

/**
 * Browser client for the Cloudflare AI Search public endpoint.
 *
 * Unlike the previous Fuse.js path there is no corpus download: the search
 * endpoint returns chunk-level results and this module folds them back into
 * one row per page, preserving the dialog's existing result contract:
 *
 *   { type, href, title, description, date, read, tags, snippet, score }
 */

export const MIN_QUERY = 2;
export const RESULT_LIMIT = 12;
export const MAX_CHUNKS = 30;
export const SNIPPET_LENGTH = 152;

const QUERY_MAX_LENGTH = 80;
const SEARCH_ENDPOINT = String(siteMetadata.searchEndpoint || "").trim();
const SITE_NAME = String(siteMetadata.siteName || "");
// Bounded so a long-lived tab (or a reader who keeps reopening the dialog)
// cannot grow it without limit. Insertion order is Map order, so the oldest key
// is the first one.
const RESULT_CACHE_LIMIT = 50;
const RESULT_CACHE = new Map();

function cacheResult(query, data) {
  RESULT_CACHE.set(query, data);
  while (RESULT_CACHE.size > RESULT_CACHE_LIMIT) {
    RESULT_CACHE.delete(RESULT_CACHE.keys().next().value);
  }
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Decode one level of HTML entities, in the only order that is idempotent for
 * the double-escaped values AI Search stores (`&amp;quot;` must become
 * `&quot;`, not `"`). `&amp;` therefore goes LAST, and an out-of-range
 * numeric entity falls back to its literal text instead of throwing
 * `RangeError` out of the search pipeline.
 */
function decodeEntities(value) {
  const codePoint = (raw, radix) => {
    const code = Number.parseInt(raw, radix);
    if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return null;
    try {
      return String.fromCodePoint(code);
    } catch {
      return null;
    }
  };
  return String(value || "")
    .replace(/&#x([0-9a-f]+);/gi, (match, hex) => codePoint(hex, 16) ?? match)
    .replace(/&#(\d+);/g, (match, dec) => codePoint(dec, 10) ?? match)
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

function normaliseSpace(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function parseFrontmatter(metadata) {
  const raw = metadata?.frontmatter;
  if (typeof raw !== "string" || raw.length === 0) return {};
  try {
    const parsed = JSON.parse(decodeEntities(raw));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function stripSiteSuffix(title) {
  const clean = normaliseSpace(title);
  if (!clean || !SITE_NAME) return clean;
  return clean.replace(new RegExp("\\s+-\\s+" + escapeRegExp(SITE_NAME) + "$"), "").trim();
}

function hrefFromKey(key) {
  if (typeof key !== "string" || key.length === 0) return "";
  try {
    const url = new URL(key);
    return url.pathname || "/";
  } catch {
    return key.startsWith("/") ? key : "/" + key;
  }
}

function typeFromResult(metadata, frontmatter, href) {
  const explicit = String(metadata?.type || frontmatter?.type || "").toLowerCase();
  if (explicit === "post" || explicit === "page" || explicit === "tag") return explicit;
  if (href === "/" || href === "/blog" || href === "/microblog" || href === "/links") return "page";
  if (href.startsWith("/tags/")) return "tag";
  if (href.startsWith("/blog/")) return "post";
  return "page";
}

function dateValue(value) {
  if (!value) return 0;
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : 0;
}

function tagsFrom(metadata, frontmatter) {
  if (Array.isArray(frontmatter?.tags)) return frontmatter.tags.map(String);
  const raw = metadata?.tags;
  if (typeof raw === "string" && raw.trim()) return raw.split(",").map((tag) => tag.trim()).filter(Boolean);
  return [];
}

function scoreOf(chunk) {
  const score = Number(chunk?.score);
  if (Number.isFinite(score)) return Math.max(0, Math.min(1, score));
  const rerank = Number(chunk?.scoring_details?.reranking_score);
  if (Number.isFinite(rerank)) return Math.max(0, Math.min(1, rerank));
  const vector = Number(chunk?.scoring_details?.vector_score);
  if (Number.isFinite(vector)) return Math.max(0, Math.min(1, vector));
  return 0;
}

function queryTokens(query) {
  return [...new Set(String(query || "").toLowerCase().split(/\s+/).filter((token) => token.length >= 2))];
}

/**
 * AI Search returns Markdown chunks. Render only plain text in the dialog:
 * strip YAML frontmatter, headings, links, images, emphasis and table syntax,
 * while keeping the actual code text (same contract as the old Fuse plainText).
 */
/** Remove a balanced JSON/JSON-LD block starting at \`marker\` from text. */
function stripBalancedJson(text, marker) {
  let out = text;
  let index = out.indexOf(marker);
  while (index >= 0) {
    const open = out[index];
    const close = open === "{" ? "}" : "]";
    let depth = 0;
    let inString = false;
    let escaped = false;
    let end = -1;
    for (let i = index; i < out.length; i += 1) {
      const ch = out[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === open) {
        depth += 1;
      } else if (ch === close) {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end < 0) {
      out = out.slice(0, index);
      break;
    }
    out = out.slice(0, index) + " " + out.slice(end + 1);
    index = out.indexOf(marker);
  }
  return out;
}

function stripJsonLd(text) {
  return stripBalancedJson(stripBalancedJson(text, '{"@context"'), '[{"@type"');
}

function markdownToPlainText(markdown) {
  return stripJsonLd(String(markdown || ""))
    .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "")
    // AI Search appends page structured data to the chunk. Remove fenced
    // JSON-LD blocks, keep real fenced code text.
    .replace(/\x60\x60\x60[^\n]*\r?\n([\s\S]*?)\x60\x60\x60/g, (_, code) =>
      /"@context"\s*:/.test(code) ? " " : code,
    )
    .replace(/^\x60\x60\x60[^\n]*\n?/gm, "")
    .replace(/^~~~[^\n]*\n?/gm, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]*>/g, " ")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^>\s?/gm, "")
    .replace(/[*_~\x60]/g, "")
    .replace(/\|/g, " ")
    .replace(/&[a-zA-Z#0-9]+;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function buildSnippet(text, query) {
  const cleaned = normaliseSpace(decodeEntities(markdownToPlainText(text)));
  if (!cleaned) return [];
  const tokens = queryTokens(query);
  let first = -1;
  for (const token of tokens) {
    const index = cleaned.toLowerCase().indexOf(token);
    if (index >= 0 && (first < 0 || index < first)) first = index;
  }
  let start = first >= 0 ? Math.max(0, first - 48) : 0;
  let end = Math.min(cleaned.length, start + SNIPPET_LENGTH);
  if (end - start < 100) start = Math.max(0, end - 130);
  const window = cleaned.slice(start, end);
  if (!tokens.length || first < 0) return [{ text: window, hit: false }];

  const pattern = new RegExp("(" + tokens.map(escapeRegExp).join("|") + ")", "giu");
  const parts = window.split(pattern).filter(Boolean);
  return parts.map((part) => ({
    text: part,
    hit: tokens.some((token) => part.toLowerCase() === token),
  }));
}

function resultFromChunk(chunk, query) {
  const item = chunk?.item || {};
  const metadata = item.metadata || {};
  const frontmatter = parseFrontmatter(metadata);
  const href = hrefFromKey(item.key);
  if (!href || href === "/") return null;
  const type = typeFromResult(metadata, frontmatter, href);
  const title = stripSiteSuffix(metadata.title || frontmatter.title || href);
  const published = frontmatter.publishDate || metadata.published || "";
  const updated = frontmatter.lastmod || metadata.updated || published;
  const dateMs = dateValue(published) || dateValue(updated) || Number(item.timestamp) || 0;
  const updatedMs = dateValue(updated) || dateMs;
  const read = readingTimeLabel(frontmatter.readingTime);
  const snippetSource = chunk?.text || metadata.description || frontmatter.description || "";
  const snippet = buildSnippet(snippetSource, query);
  // Some AI Search pages produce a metadata/JSON-LD-only chunk that outranks
  // the body chunk. Never show an empty result row when a description exists.
  const description = normaliseSpace(frontmatter.description || metadata.description || "");
  if (!snippet.length && description) {
    snippet.push({ text: description, hit: false });
  }

  return {
    type,
    href,
    title: normaliseSpace(title),
    description,
    date: dateMs ? formatDate(dateMs) : "",
    dateValue: dateMs,
    updatedValue: updatedMs,
    read,
    tags: tagsFrom(metadata, frontmatter),
    score: scoreOf(chunk),
    snippet,
  };
}

function snippetLength(result) {
  return result.snippet.reduce((total, part) => total + part.text.length, 0);
}

function dedupeByPage(results) {
  const byHref = new Map();
  for (const result of results) {
    if (!result) continue;
    const existing = byHref.get(result.href);
    if (!existing) {
      byHref.set(result.href, result);
      continue;
    }
    // AI Search can return a metadata/JSON-LD-only chunk for the same page.
    // Prefer a chunk that still has readable body text, then score.
    const resultHasText = snippetLength(result) > 0;
    const existingHasText = snippetLength(existing) > 0;
    if (resultHasText !== existingHasText) {
      if (resultHasText) byHref.set(result.href, result);
      continue;
    }
    if (result.score > existing.score) byHref.set(result.href, result);
  }
  return [...byHref.values()];
}

export function isSearchConfigured() {
  return Boolean(SEARCH_ENDPOINT);
}

export function resetSearchCache() {
  RESULT_CACHE.clear();
}

/**
 * Warm the remote AI Search service once per session, without showing results.
 * AI Search has a cold-start penalty; the dialog calls this on open so the first
 * real query starts against a warm backend. Kept to one tiny query per session.
 */
export async function warmSearch() {
  if (!isSearchConfigured()) return;
  try {
    await fetch(SEARCH_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        messages: [{ role: "user", content: "关于" }],
        ai_search_options: {
          retrieval: { retrieval_type: "hybrid", max_num_results: 1, match_threshold: 0.2, keyword_match_mode: "or" },
          query_rewrite: { enabled: false },
          reranking: { enabled: false },
          cache: { enabled: false },
        },
      }),
      credentials: "omit",
    });
  } catch {
    // Warm-up is best effort; a real query still reports errors.
  }
}

export async function searchSite(rawQuery, { signal } = {}) {
  const q = String(rawQuery || "").trim().slice(0, QUERY_MAX_LENGTH);
  if (q.length < MIN_QUERY) return { q, results: [], took: 0 };
  if (!isSearchConfigured()) throw new Error("AI Search endpoint is not configured");

  const cacheKey = q.toLowerCase();
  const cached = RESULT_CACHE.get(cacheKey);
  if (cached) return cached;

  const started = performance.now();
  const response = await fetch(SEARCH_ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      messages: [{ role: "user", content: q }],
      ai_search_options: {
        retrieval: {
          retrieval_type: "hybrid",
          max_num_results: MAX_CHUNKS,
          match_threshold: 0.2,
          keyword_match_mode: "or",
        },
        query_rewrite: { enabled: false },
        reranking: { enabled: false },
        cache: { enabled: true, cache_threshold: "close_enough" },
      },
    }),
    signal,
    credentials: "omit",
  });

  if (!response.ok) throw new Error("search endpoint returned " + response.status);
  const payload = await response.json();
  if (!payload?.success || !payload.result) {
    throw new Error(payload?.errors?.[0]?.message || "search endpoint returned an error");
  }

  const chunks = Array.isArray(payload.result.chunks) ? payload.result.chunks : [];
  const results = dedupeByPage(chunks.map((chunk) => resultFromChunk(chunk, q)))
    .sort(compareRelevance)
    .slice(0, RESULT_LIMIT);
  const data = { q, results, took: Math.round(performance.now() - started) };
  cacheResult(cacheKey, data);
  return data;
}

function compareRelevance(a, b) {
  return b.score - a.score || b.dateValue - a.dateValue || a.href.localeCompare(b.href);
}

function compareDate(a, b) {
  const aFresh = a.updatedValue || a.dateValue;
  const bFresh = b.updatedValue || b.dateValue;
  return bFresh - aFresh || b.score - a.score || a.href.localeCompare(b.href);
}

export function sortResults(results, mode) {
  const copy = [...results];
  copy.sort(mode === "date" ? compareDate : compareRelevance);
  return copy;
}
