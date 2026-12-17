#!/usr/bin/env node
/**
 * Build the authoritative Markdown corpus for agents from the static export.
 *
 * Outputs:
 *   out/__markdown/index.md, about.md, blog.md, links.md, microblog.md, ui.md,
 *   out/__markdown/tags/<Tag>.md, out/__markdown/blog/<slug>.md
 *   out/__markdown/manifest.json
 *
 * Source fidelity is the contract:
 * - Posts use post.body.raw verbatim (outer trim only): original TeX, Mermaid,
 *   code fence languages, images and tables survive instead of being degraded
 *   through HTML -> Turndown.
 * - /about uses its raw page source plus a clean generated Open Source block.
 * - Archive, tag, microblog, links and home pages are generated from their
 *   source data rather than truncated hydrated HTML.
 * - Only /ui (a live CSS specimen) and unrecognized future pages fall back to
 *   cleaned HTML -> Markdown.
 *
 * YAML frontmatter, body and the single fenced JSON-LD block keep the existing
 * Cloudflare-Markdown-like format. Error documents (404 / _not-found) are never
 * published here. The worker serves these files for Accept: text/markdown and
 * reads manifest.json for MCP discovery/retrieval, so there is one copy of the
 * truth for both consumers.
 *
 * Usage: node scripts/build-markdown.mjs [outDir]
 */
import { promises as fs, readFileSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { parseHTML } from "linkedom";
import TurndownService from "turndown";
import { gfm } from "turndown-plugin-gfm";
import { parse as parseYaml } from "yaml";
import { getPosts, getPages } from "../src/lib/content/standalone.js";
import { getMicroblog } from "../src/lib/microblog.js";
import { tagLabel } from "../data/tagLabels.js";
import siteMetadata from "../data/sitemetadata.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = path.resolve(process.argv[2] || path.join(REPO_ROOT, "out"));
const MD_DIR = path.join(OUT_DIR, "__markdown");
const SITE = String(siteMetadata.siteUrl || "https://prologue.dev").replace(/\/+$/, "");
const FENCE = String.fromCharCode(96).repeat(3);
const MANIFEST_VERSION = 1;

/**
 * Cloudflare's injected WebMCP bridge (mcp-server-client tool pack) silently
 * truncates each tools/call text item over 65,536 UTF-8 bytes and caps
 * structuredContent at the same size. MCP tools return these Markdown
 * documents as plain text, so 65,536 bytes is a hard publication budget:
 * refuse to emit an over-budget document instead of letting an agent receive
 * a silently truncated page. The largest current document is well below it.
 */
const MAX_MARKDOWN_BYTES = 65_536;

const FORBIDDEN_NOISE = [
  "正在加载评论",
  "正在渲染图表",
  "Read More",
  "相关推荐",
];

/** Walk a directory recursively and return POSIX-relative file paths. */
async function walk(dir, prefix = "") {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const rel = path.posix.join(prefix, entry.name);
    if (entry.isDirectory()) files.push(...(await walk(path.join(dir, entry.name), rel)));
    else files.push(rel);
  }
  return files;
}

/** Map an exported HTML file to its public URL path (no trailing slash). */
function urlPathFor(rel) {
  if (rel === "index.html") return "/";
  if (rel.endsWith("/index.html")) return "/" + rel.slice(0, -"/index.html".length);
  return "/" + rel.slice(0, -".html".length);
}

/** Map a public URL path to the Markdown asset path served by the Worker. */
function markdownRelPath(urlPath) {
  if (urlPath === "/") return "index.md";
  return urlPath.replace(/^\/+/, "") + ".md";
}

function decodeXml(value) {
  return String(value)
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function normalizeSpace(value) {
  return String(value == null ? "" : value).replace(/\s+/g, " ").trim();
}

function normalizeWhitespace(value) {
  return String(value == null ? "" : value).replace(/\r\n?/g, "\n").trim();
}

function escapeLinkLabel(value) {
  return normalizeSpace(value)
    .replace(/\\/g, "\\\\")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]");
}

function escapeImageAlt(value) {
  return normalizeSpace(value)
    .replace(/\\/g, "\\\\")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]");
}

function absoluteUrl(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  try {
    return new URL(raw, SITE + "/").href;
  } catch {
    return raw;
  }
}

/**
 * Canonical public pages come from the exported sitemap: its order is the
 * manifest order, its <loc> is the exact canonical URL and <lastmod> is
 * forwarded when present. Fallback discovery is only for a tree without a
 * sitemap (e.g. an early standalone invocation).
 */
async function readSitemapEntries(outDir) {
  let xml;
  try {
    xml = await fs.readFile(path.join(outDir, "sitemap.xml"), "utf8");
  } catch (error) {
    if (error && error.code === "ENOENT") return null;
    throw error;
  }
  const entries = [];
  for (const match of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const block = match[1];
    const locMatch = /<loc>([\s\S]*?)<\/loc>/.exec(block);
    if (!locMatch) continue;
    const url = decodeXml(locMatch[1].trim());
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      throw new Error("[build-markdown] invalid sitemap <loc>: " + url);
    }
    const pathname = parsed.pathname === "/" ? "/" : parsed.pathname.replace(/\/+$/, "");
    const lastmodMatch = /<lastmod>([\s\S]*?)<\/lastmod>/.exec(block);
    const lastModified = lastmodMatch ? decodeXml(lastmodMatch[1].trim()) : undefined;
    entries.push({ url, path: pathname, ...(lastModified ? { lastModified } : {}) });
  }
  return entries.length > 0 ? entries : null;
}

async function fallbackHtmlEntries(outDir) {
  const files = (await walk(outDir))
    .filter((rel) => rel.endsWith(".html"))
    .filter((rel) => rel !== "404.html" && rel !== "_not-found.html");
  return files
    .map((rel) => {
      const pathname = urlPathFor(rel);
      return { url: pathname === "/" ? SITE : SITE + pathname, path: pathname };
    })
    .sort((a, b) => a.path.localeCompare(b.path));
}

async function readHtmlForPath(outDir, pathname) {
  if (pathname.includes("\0") || pathname.includes("\\")) {
    throw new Error("[build-markdown] unsupported route path: " + pathname);
  }
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    decoded = pathname;
  }
  const rel = decoded === "/" ? "" : decoded.replace(/^\/+/, "").replace(/\/+$/, "");
  const candidates = rel === ""
    ? ["index.html"]
    : [rel + ".html", path.posix.join(rel, "index.html")];
  for (const candidate of candidates) {
    const file = path.join(outDir, ...candidate.split("/"));
    try {
      return await fs.readFile(file, "utf8");
    } catch (error) {
      if (!error || error.code !== "ENOENT") throw error;
    }
  }
  throw new Error("[build-markdown] exported HTML not found for sitemap page " + pathname);
}

function parseDocument(html) {
  return parseHTML(html).document;
}

function metaValue(document, selectors) {
  for (const selector of selectors) {
    const el = document.querySelector(selector);
    const value = el && (el.getAttribute("content") || el.getAttribute("href"));
    if (value) return value.trim();
  }
  return "";
}

function plainText(el) {
  return (el && el.textContent ? el.textContent : "").replace(/\s+/g, " ").trim();
}

function extractMetadata(document, urlPath, rel) {
  const title =
    metaValue(document, ['meta[name="title"]', 'meta[property="og:title"]']) ||
    plainText(document.querySelector("main h1")) ||
    plainText(document.querySelector("title")) ||
    urlPath;
  const description = metaValue(document, [
    'meta[name="description"]',
    'meta[property="og:description"]',
  ]);
  const image = metaValue(document, ['meta[property="og:image"]']);
  const jsonLd = [...document.querySelectorAll('script[type="application/ld+json"]')]
    .map((el) => (el.textContent || "").trim())
    .filter(Boolean)
    .map((raw) => {
      try {
        return JSON.parse(raw);
      } catch (error) {
        throw new Error("[build-markdown] invalid JSON-LD in " + rel + ": " + error.message);
      }
    });
  return { title: normalizeSpace(title) || urlPath, description: normalizeSpace(description), image: normalizeSpace(image), jsonLd };
}

function yamlString(value) {
  return JSON.stringify(String(value));
}

function renderFrontmatter({ title, description, image }) {
  const lines = ["---", "title: " + yamlString(title)];
  if (description) lines.push("description: " + yamlString(description));
  if (image) lines.push("image: " + yamlString(image));
  lines.push("---");
  return lines.join("\n");
}

/**
 * One YAML frontmatter block, the complete body, then exactly one fenced JSON
 * block containing the page JSON-LD documents (object if one, array if more).
 */
function composeDocument(metadata, body) {
  const content = normalizeWhitespace(body);
  const parts = [renderFrontmatter(metadata)];
  if (content) parts.push(content);
  if (metadata.jsonLd.length > 0) {
    const payload = metadata.jsonLd.length === 1 ? metadata.jsonLd[0] : metadata.jsonLd;
    parts.push(FENCE + "json\n" + JSON.stringify(payload, null, 2) + "\n" + FENCE);
  }
  return parts.join("\n\n") + "\n";
}

// ---------------------------------------------------------------------------
// Source-faithful page bodies
// ---------------------------------------------------------------------------

/** Raw Markdown body, only safe outer trimming. Never Turndown for posts. */
function rawPostBody(post) {
  return normalizeWhitespace(post.body && post.body.raw);
}

function renderProject(project) {
  const name = normalizeSpace(project.name || project.repo || project.url || "Project");
  const url = String(project.url || (project.repo ? "https://github.com/" + project.repo : "")).trim();
  const lines = [];
  lines.push(url ? "### [" + escapeLinkLabel(name) + "](" + url + ")" : "### " + escapeLinkLabel(name));
  const facts = [];
  if (project.repo) facts.push("(" + normalizeSpace(project.repo) + ")");
  if (project.language) facts.push(normalizeSpace(project.language));
  if (typeof project.stars === "number") facts.push("Stars: " + project.stars);
  if (typeof project.forks === "number") facts.push("Forks: " + project.forks);
  const factsLine = facts.join(" · ");
  if (factsLine) lines.push("", factsLine);
  const description = normalizeSpace(project.description);
  if (description) lines.push("", description);
  return lines.join("\n");
}

async function readProjects() {
  const file = path.join(REPO_ROOT, "generated", "projects.json");
  try {
    const parsed = JSON.parse(await fs.readFile(file, "utf8"));
    return Array.isArray(parsed) ? parsed.filter((item) => item && typeof item === "object") : [];
  } catch (error) {
    if (error && error.code === "ENOENT") return [];
    console.warn("[build-markdown] ignoring unreadable generated/projects.json: " + error.message);
    return [];
  }
}

function renderRawPageBody(page, projects) {
  let body = normalizeWhitespace(page.body && page.body.raw);
  if (page.portfolio && projects.length > 0) {
    const section = "## 开源项目\n\n" + projects.map(renderProject).join("\n\n");
    body = body ? body + "\n\n" + section : section;
  }
  return body;
}

function renderTagLinks(tags) {
  const unique = [...new Set((Array.isArray(tags) ? tags : []).map(String).filter(Boolean))];
  return unique
    .map((tag) => "[" + escapeLinkLabel(tagLabel(tag)) + "](/tags/" + encodeURIComponent(tag) + ")")
    .join("、");
}

function isoDay(dateLike) {
  const raw = String(dateLike || "");
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(raw);
  return match ? match[1] : raw.slice(0, 10);
}

function renderPostList(posts, emptyText) {
  if (posts.length === 0) return emptyText;
  return posts
    .map((post) => {
      const title = escapeLinkLabel(post.title || post.slugAsParams || post.slug);
      const lines = ["## [" + title + "](" + post.slug + ")"];
      const meta = [];
      const day = isoDay(post.publishDate);
      if (day) meta.push(day);
      const tags = renderTagLinks(post.tags);
      if (tags) meta.push("标签：" + tags);
      if (meta.length > 0) lines.push("", meta.join(" · "));
      const description = normalizeSpace(post.description);
      if (description) lines.push("", description);
      return lines.join("\n");
    })
    .join("\n\n");
}

function archiveBody(posts) {
  const heading = normalizeSpace(siteMetadata.pages && siteMetadata.pages.archive && siteMetadata.pages.archive.heading) || "归档";
  const description = normalizeSpace(siteMetadata.pages && siteMetadata.pages.archive && siteMetadata.pages.archive.description);
  const parts = ["# " + heading];
  if (description) parts.push(description);
  parts.push("共 " + posts.length + " 篇文章。");
  parts.push(renderPostList(posts, "暂无文章。"));
  return parts.join("\n\n");
}

function tagBody(tag, posts) {
  const label = tagLabel(tag);
  const matched = posts.filter((post) => (post.tags || []).includes(tag));
  return [
    "# 标签 · " + label,
    "共 " + matched.length + " 篇文章。",
    renderPostList(matched, "该标签下暂无文章。"),
  ].join("\n\n");
}

function microblogBody(entries) {
  const heading = normalizeSpace(siteMetadata.pages && siteMetadata.pages.microblog && siteMetadata.pages.microblog.heading) || "微博";
  const description = normalizeSpace(siteMetadata.pages && siteMetadata.pages.microblog && siteMetadata.pages.microblog.description);
  const parts = ["# " + heading];
  if (description) parts.push(description);
  let lastYear = "";
  for (const entry of entries) {
    const day = isoDay(entry.date);
    const year = day.slice(0, 4);
    const lines = [];
    if (year && year !== lastYear) {
      lines.push("## " + year, "");
      lastYear = year;
    }
    lines.push("### " + (day || "未注明日期"), "");
    const paragraphs = Array.isArray(entry.paragraphs) ? entry.paragraphs : [];
    for (const paragraph of paragraphs) {
      const text = String(paragraph || "").trim();
      if (text) lines.push(text, "");
    }
    for (const image of Array.isArray(entry.images) ? entry.images : []) {
      const src = image && image.src ? absoluteUrl(image.src) : "";
      if (!src) continue;
      const caption = normalizeSpace(image.desc);
      lines.push("![" + escapeImageAlt(caption || "图片") + "](" + src + ")", "");
    }
    while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
    parts.push(lines.join("\n"));
  }
  return parts.join("\n\n");
}

function readLinksYaml() {
  const file = path.join(REPO_ROOT, "data", "links.yaml");
  const raw = parseYaml(readFileSync(file, "utf8"));
  return Array.isArray(raw) ? raw.filter((item) => item && typeof item === "object") : [];
}

/**
 * /links rotates once per build day on the server (src/lib/rotation.js), and
 * the exported HTML freezes that day's order. Read the friend order from the
 * exported page (matched by blog_url) so Markdown agrees with what readers see;
 * any YAML entry absent from the DOM is appended in source order.
 */
function orderedFriends(document) {
  const data = readLinksYaml();
  if (!document) return data;
  const ordered = [];
  const used = new Set();
  for (const anchor of document.querySelectorAll('a[target="_blank"]')) {
    if (!anchor.querySelector("img")) continue;
    const href = anchor.getAttribute("href") || "";
    if (!href || used.has(href)) continue;
    const friend = data.find((item) => String(item.blog_url || "").trim() === href);
    if (!friend) continue;
    ordered.push(friend);
    used.add(href);
  }
  for (const friend of data) {
    const href = String(friend.blog_url || "").trim();
    if (!used.has(href)) {
      ordered.push(friend);
      used.add(href);
    }
  }
  return ordered;
}

function linksBody(friends) {
  const heading = normalizeSpace(siteMetadata.pages && siteMetadata.pages.links && siteMetadata.pages.links.heading) || "友情链接";
  const description = normalizeSpace(siteMetadata.pages && siteMetadata.pages.links && siteMetadata.pages.links.description);
  const parts = ["# " + heading];
  if (description) parts.push(description);
  for (const friend of friends) {
    const name = normalizeSpace(friend.name || friend.blog_url);
    const url = String(friend.blog_url || "").trim();
    const lines = [url ? "## [" + escapeLinkLabel(name) + "](" + url + ")" : "## " + escapeLinkLabel(name)];
    const avatar = normalizeSpace(friend.avatar);
    if (avatar) lines.push("", "![" + escapeImageAlt(name || "头像") + "](" + avatar + ")");
    const desc = normalizeSpace(friend.description);
    if (desc) lines.push("", desc);
    parts.push(lines.join("\n"));
  }
  return parts.join("\n\n");
}

function homeBody(posts, entries) {
  const headerTitle = normalizeSpace(siteMetadata.headerTitle || siteMetadata.siteName) || siteMetadata.siteName;
  const siteName = normalizeSpace(siteMetadata.siteName);
  const description = normalizeSpace(siteMetadata.description);
  const parts = ["# " + headerTitle];
  const tagline = [siteName, description].filter(Boolean).join(" — ");
  if (tagline) parts.push(tagline);
  parts.push([
    "## 内容",
    "",
    "- [文章归档](/blog)：全部 " + posts.length + " 篇文章",
    "- [微博](/microblog)：" + entries.length + " 条随想",
    "- [关于作者](/about)",
    "- [友链](/links)",
    "- [设计系统与 UI 标准](/ui)",
  ].join("\n"));
  parts.push([
    "## 订阅与发现",
    "",
    "- [RSS](/rss) · [Atom](/atomfeed) · [JSON Feed](/jsonfeed)",
    "- [站点索引](/llms.txt) · [Sitemap](/sitemap.xml)",
  ].join("\n"));
  return parts.join("\n\n");
}

// ---------------------------------------------------------------------------
// Cleaned HTML -> Markdown fallback (only /ui and future unknown pages)
// ---------------------------------------------------------------------------

const turndown = new TurndownService({
  headingStyle: "atx",
  codeBlockStyle: "fenced",
  bulletListMarker: "-",
  emDelimiter: "*",
  strongDelimiter: "**",
  linkStyle: "inlined",
  hr: "---",
});
turndown.use(gfm);
turndown.remove(["script", "style", "noscript", "iframe", "canvas", "svg", "form", "button", "input", "select", "textarea"]);

const REMOVE_SELECTORS = [
  "nav",
  "footer",
  "aside",
  "[role='navigation']",
  "[role='banner']",
  "[role='contentinfo']",
  ".skip-link",
  ".copy-field",
  ".toc-panel",
  ".search-dialog",
  ".nav-skeleton",
  ".tag-header-skeleton",
  ".tag-content-skeleton",
  "[data-nav-skeleton]",
  "[data-tag-header-skeleton]",
  "[data-tag-content-skeleton]",
  "[hidden]",
  "#comments",
  ".comments",
  "[data-comments]",
  ".comment-skeleton",
  ".related-posts",
  "[data-related-posts]",
  "[aria-busy='true']",
];

const NOISE_LINE = /^(?:[-*+]\s+)?(?:正在加载评论|正在渲染图表|正在加载更多|读取中(?:…|\.{3})?|Loading(?:…|\.{3})?|Read More|相关推荐)[。.]?$/i;

function cleanupConvertedMarkdown(markdown) {
  let body = markdown;
  // Drop standalone placeholder/list lines produced by unhydrated client
  // islands (e.g. the UI specimen's pre-hydration "读取中…" rows).
  body = body
    .split("\n")
    .filter((line) => !NOISE_LINE.test(line.trim()))
    .join("\n");
  // Keep the UI page's explanation about its own fallback readable without
  // leaking the placeholder token into an agent-facing document. Rows whose
  // only value is a pre-hydration computed-style placeholder are dropped
  // below; the one font-stack summary keeps its static explanation.
  body = body
    .replace(/“读取中…”/g, "“动态占位符”")
    .replace(/读取中(?:…|\.{3})/g, "动态占位符")
    .replace(/字体栈首项：动态占位符\s*·\s*/g, "字体栈首项：系统字体栈 · ");
  body = body
    .split("\n")
    .filter((line) => !/^\s*动态占位符\./.test(line))
    .join("\n");
  // Collapse adjacent duplicate tag chips (legacy converter noise).
  const tagLink = /\[([^\]]+)\]\((\/tags\/[^)\s]+)(?:\s+"[^"]*")?\)/g;
  for (let pass = 0; pass < 3; pass += 1) {
    const before = body;
    body = body.replace(new RegExp("(" + tagLink.source + ")(?:\s*(?:·|、|,|，|/|\\|)?\s*)\\1", "g"), "$1");
    if (body === before) break;
  }
  return body
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function htmlToMarkdown(document) {
  const root = document.querySelector("main") || document.querySelector("article") || document.body;
  if (!root) return "";
  for (const selector of REMOVE_SELECTORS) {
    for (const el of root.querySelectorAll(selector)) el.remove();
  }
  for (const el of root.querySelectorAll("button, input, select, textarea, .btn")) el.remove();
  return cleanupConvertedMarkdown(turndown.turndown(root.innerHTML || ""));
}

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------

function assertNoForbiddenNoise(markdown, pagePath) {
  for (const needle of FORBIDDEN_NOISE) {
    if (markdown.includes(needle)) {
      throw new Error("[build-markdown] " + pagePath + " contains forbidden placeholder/noise text: " + needle);
    }
  }
}

function assertNoAdjacentDuplicateTagLinks(markdown, pagePath) {
  const links = [...markdown.matchAll(/\[([^\]]+)\]\((\/tags\/[^)\s]+)(?:\s+"[^"]*")?\)/g)];
  for (let index = 1; index < links.length; index += 1) {
    const previous = links[index - 1];
    const current = links[index];
    if (previous[2] !== current[2]) continue;
    const between = markdown.slice(previous.index + previous[0].length, current.index);
    if (/^[\s·、,，|/]*$/.test(between)) {
      throw new Error("[build-markdown] " + pagePath + " has adjacent duplicate tag links for " + current[2]);
    }
  }
}

async function main() {
  try {
    await fs.access(OUT_DIR);
  } catch {
    console.error("[build-markdown] out directory not found: " + OUT_DIR);
    process.exit(1);
  }

  const allPosts = getPosts();
  const publishedPosts = allPosts.filter((post) => !post.draft);
  const sortedPosts = [...publishedPosts].sort((a, b) => new Date(b.publishDate).getTime() - new Date(a.publishDate).getTime());
  const postsBySlug = new Map(publishedPosts.map((post) => [post.slug, post]));
  const pages = getPages().filter((page) => !page.draft);
  const pagesByPath = new Map(pages.map((page) => ["/" + page.slugAsParams, page]));
  const microblog = getMicroblog();
  const projects = await readProjects();

  let entries = await readSitemapEntries(OUT_DIR);
  const fromSitemap = entries !== null;
  if (!fromSitemap) entries = await fallbackHtmlEntries(OUT_DIR);

  const seenPaths = new Set();
  const seenUrls = new Set();
  const seenMarkdown = new Set();
  const outputs = [];

  for (const entry of entries) {
    const pagePath = entry.path;
    if (seenPaths.has(pagePath)) throw new Error("[build-markdown] duplicate sitemap path: " + pagePath);
    if (seenUrls.has(entry.url)) throw new Error("[build-markdown] duplicate sitemap url: " + entry.url);
    seenPaths.add(pagePath);
    seenUrls.add(entry.url);

    const html = await readHtmlForPath(OUT_DIR, pagePath);
    const relForErrors = pagePath === "/" ? "index.html" : pagePath.replace(/^\/+/, "") + ".html";
    const document = parseDocument(html);
    const metadata = extractMetadata(document, pagePath, relForErrors);
    const typeMeta = metaValue(document, ['meta[name="type"]']);
    const kind = normalizeSpace(typeMeta).toLowerCase();
    if (!["post", "page", "tag"].includes(kind)) {
      throw new Error("[build-markdown] " + pagePath + " has unsupported or missing meta[name=type]: " + JSON.stringify(typeMeta));
    }

    let body;
    if (kind === "post") {
      const post = postsBySlug.get(pagePath);
      if (!post) throw new Error("[build-markdown] sitemap post has no published raw source: " + pagePath);
      body = rawPostBody(post);
    } else if (kind === "tag") {
      if (!pagePath.startsWith("/tags/")) throw new Error("[build-markdown] tag page has unexpected path: " + pagePath);
      const tag = decodeURIComponent(pagePath.slice("/tags/".length));
      body = tagBody(tag, sortedPosts);
    } else if (pagePath === "/") {
      body = homeBody(sortedPosts, microblog);
    } else if (pagePath === "/blog") {
      body = archiveBody(sortedPosts);
    } else if (pagePath === "/microblog") {
      body = microblogBody(microblog);
    } else if (pagePath === "/links") {
      body = linksBody(orderedFriends(document));
    } else if (pagesByPath.has(pagePath)) {
      body = renderRawPageBody(pagesByPath.get(pagePath), projects);
    } else if (pagePath === "/ui") {
      body = htmlToMarkdown(document);
    } else {
      body = htmlToMarkdown(document);
    }

    const markdown = composeDocument(metadata, body);
    assertNoForbiddenNoise(markdown, pagePath);
    assertNoAdjacentDuplicateTagLinks(markdown, pagePath);

    const bytes = Buffer.byteLength(markdown, "utf8");
    if (bytes > MAX_MARKDOWN_BYTES) {
      throw new Error(
        "[build-markdown] " + pagePath + " is " + bytes + " UTF-8 bytes, exceeding the " +
        MAX_MARKDOWN_BYTES + "-byte WebMCP text-block budget. Refusing to emit a document that " +
        "Cloudflare would silently truncate. Shorten the page or add explicit continuation support."
      );
    }

    const markdownRel = markdownRelPath(pagePath);
    if (seenMarkdown.has(markdownRel)) throw new Error("[build-markdown] duplicate markdown destination: " + markdownRel);
    seenMarkdown.add(markdownRel);

    const row = {
      path: pagePath,
      url: entry.url,
      title: metadata.title,
      description: metadata.description,
      kind,
      markdown: markdownRel,
      bytes,
      sha256: createHash("sha256").update(markdown, "utf8").digest("hex"),
    };
    if (entry.lastModified) row.lastModified = entry.lastModified;
    outputs.push({ row, markdown });
  }

  if (outputs.length === 0) throw new Error("[build-markdown] no public pages found to publish");

  await fs.rm(MD_DIR, { recursive: true, force: true });
  await fs.mkdir(MD_DIR, { recursive: true });

  for (const output of outputs) {
    const target = path.join(MD_DIR, ...output.row.markdown.split("/"));
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, output.markdown, "utf8");
  }

  const manifest = {
    version: MANIFEST_VERSION,
    site: SITE,
    pages: outputs.map((output) => output.row),
  };
  const manifestText = JSON.stringify(manifest, null, 2) + "\n";
  await fs.writeFile(path.join(MD_DIR, "manifest.json"), manifestText, "utf8");

  const totalBytes = outputs.reduce((sum, output) => sum + output.row.bytes, 0);
  const largest = outputs.reduce((best, output) => (output.row.bytes > best.row.bytes ? output : best), outputs[0]);
  console.log(
    JSON.stringify(
      {
        outDir: OUT_DIR,
        source: fromSitemap ? "sitemap.xml" : "html-fallback",
        markdownFiles: outputs.length,
        totalBytes,
        manifestBytes: Buffer.byteLength(manifestText, "utf8"),
        largest: { markdown: largest.row.markdown, bytes: largest.row.bytes },
        maxMarkdownBytes: MAX_MARKDOWN_BYTES,
        sample: outputs.slice(0, 5).map((output) => ({ markdown: output.row.markdown, bytes: output.row.bytes })),
      },
      null,
      1,
    ),
  );
}

main().catch((error) => {
  console.error("[build-markdown]", error && error.stack ? error.stack : error);
  process.exit(1);
});
