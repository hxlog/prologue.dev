/**
 * Sanity checks for the static export output (out/). Run after "yarn export".
 * Exits non-zero on the first structural regression so CI catches a broken
 * export before wrangler deploys it.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, extname, relative } from "node:path";
import { pathToFileURL } from "node:url";

const OUT = process.env.CF_ASSETS_OUT || join(process.cwd(), "out");
const failures = [];
const ok = (cond, message) => { if (!cond) failures.push(message); };
const { default: siteMetadata } = await import(pathToFileURL(join(process.cwd(), "data", "sitemetadata.js")).href);

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

ok(existsSync(join(OUT, "index.html")), "out/index.html missing");
ok(existsSync(join(OUT, "404.html")), "out/404.html missing");
ok(existsSync(join(OUT, "_headers")), "out/_headers missing");
ok(existsSync(join(OUT, "_redirects")), "out/_redirects missing");
ok(existsSync(join(OUT, "rss")), "out/rss missing");
ok(existsSync(join(OUT, "atomfeed")), "out/atomfeed missing");
ok(existsSync(join(OUT, "jsonfeed")), "out/jsonfeed missing");
ok(existsSync(join(OUT, "sitemap.xml")), "out/sitemap.xml missing");
ok(existsSync(join(OUT, "robots.txt")), "out/robots.txt missing");

// Animated sources must never get generated variants. sharp's default reader
// exposes only the first frame, and a <picture> <source> outranks the <img>,
// so a transcoded variant silently replaces the animation with a still
// (a 268-frame WebP became a 1-frame image before this was guarded).
{
  const manifestUrl = pathToFileURL(join(process.cwd(), "generated", "image-variants.js")).href;
  const manifest = await import(manifestUrl);
  const animated = new Set(manifest.IMAGE_VARIANTS_ANIMATED || []);
  const flattened = Object.keys(manifest.IMAGE_VARIANTS || {}).filter((src) => animated.has(src));
  ok(flattened.length === 0, "animated source also has generated variants: " + flattened.join(", "));
}
{
  const catalogPath = join(OUT, ".well-known", "api-catalog");
  ok(existsSync(catalogPath), "out/.well-known/api-catalog missing");
  ok(existsSync(join(OUT, ".well-known", "openapi.json")), "out/.well-known/openapi.json missing");
  ok(existsSync(join(OUT, ".well-known", "api-doc.md")), "out/.well-known/api-doc.md missing");
  const webBotAuthPath = join(OUT, ".well-known", "http-message-signatures-directory");
  ok(existsSync(webBotAuthPath), "out/.well-known/http-message-signatures-directory missing");
  const webBotAuth = JSON.parse(readFileSync(webBotAuthPath, "utf8"));
  ok(Array.isArray(webBotAuth.keys) && webBotAuth.keys.length > 0, "Web Bot Auth JWKS must contain keys");
  for (const key of webBotAuth.keys) {
    ok(key.kty === "OKP" && key.crv === "Ed25519" && typeof key.x === "string" && key.x.length > 0, "Web Bot Auth key must be Ed25519 OKP with x");
    ok(typeof key.kid === "string" && key.kid.length > 0, "Web Bot Auth key missing kid");
  }
  const skillsIndexPath = join(OUT, ".well-known", "agent-skills", "index.json");
  ok(existsSync(skillsIndexPath), "out/.well-known/agent-skills/index.json missing");
  const skillsIndex = JSON.parse(readFileSync(skillsIndexPath, "utf8"));
  ok(skillsIndex.$schema === "https://schemas.agentskills.io/discovery/0.2.0/schema.json", "agent skills $schema mismatch");
  ok(Array.isArray(skillsIndex.skills) && skillsIndex.skills.length > 0, "agent skills array missing");
  for (const skill of skillsIndex.skills) {
    ok(/^[a-z0-9-]+$/.test(skill.name), "skill name must be lowercase alphanumeric/hyphens: " + skill.name);
    ok(skill.type === "skill-md" || skill.type === "archive", "skill type invalid: " + skill.type);
    ok(typeof skill.description === "string" && skill.description.length > 0, "skill description missing");
    ok(typeof skill.url === "string" && skill.url.startsWith("https://"), "skill url missing");
    ok(/^sha256:[0-9a-f]{64}$/.test(skill.digest), "skill digest format invalid");
    const rel = new URL(skill.url).pathname.replace(/^\/+/, "");
    const artifact = readFileSync(join(OUT, rel), "utf8");
    const actual = "sha256:" + createHash("sha256").update(artifact, "utf8").digest("hex");
    ok(actual === skill.digest, "skill digest mismatch for " + skill.name);
  }
  const mcpCardPath = join(OUT, ".well-known", "mcp", "server-card.json");
  ok(existsSync(mcpCardPath), "out/.well-known/mcp/server-card.json missing");
  const mcpCard = JSON.parse(readFileSync(mcpCardPath, "utf8"));
  ok(mcpCard.serverInfo?.name && mcpCard.serverInfo?.version, "MCP server card serverInfo missing name/version");
  ok(mcpCard.transport?.endpoint, "MCP server card transport.endpoint missing");
  ok(mcpCard.capabilities && "tools" in mcpCard.capabilities && "resources" in mcpCard.capabilities && "prompts" in mcpCard.capabilities, "MCP server card capabilities missing");
  const cardPath = join(OUT, ".well-known", "agent-card.json");
  ok(existsSync(cardPath), "out/.well-known/agent-card.json missing");
  const card = JSON.parse(readFileSync(cardPath, "utf8"));
  ok(card.name && card.version && card.description, "A2A card missing name/version/description");
  ok(Array.isArray(card.supportedInterfaces) && card.supportedInterfaces[0]?.url && (card.supportedInterfaces[0]?.protocolBinding || card.supportedInterfaces[0]?.transport), "A2A card supportedInterfaces missing url/transport");
  ok(Array.isArray(card.skills) && card.skills.length > 0 && card.skills.every((skill) => skill.id && skill.name && skill.description), "A2A card skills missing required fields");
  for (const name of ["oauth-protected-resource", "oauth-authorization-server"]) {
    const pathname = join(OUT, ".well-known", name);
    ok(existsSync(pathname), "out/.well-known/" + name + " missing");
    const parsed = JSON.parse(readFileSync(pathname, "utf8"));
    ok(typeof parsed.issuer === "string" || typeof parsed.resource === "string", "out/.well-known/" + name + " missing resource/issuer");
  }
  const prm = JSON.parse(readFileSync(join(OUT, ".well-known", "oauth-protected-resource"), "utf8"));
  ok(Array.isArray(prm.authorization_servers) && prm.authorization_servers.length > 0, "PRM authorization_servers missing");
  ok(Array.isArray(prm.scopes_supported), "PRM scopes_supported missing");
  ok(prm.bearer_methods_supported?.includes("header"), "PRM bearer_methods_supported must include header");
  const as = JSON.parse(readFileSync(join(OUT, ".well-known", "oauth-authorization-server"), "utf8"));
  ok(prm.authorization_servers.includes(as.issuer), "AS issuer does not match PRM authorization_servers");
  ok(as.agent_auth && as.agent_auth.register_uri && as.agent_auth.identity_types_supported?.includes("anonymous"), "AS agent_auth anonymous registration missing");
  ok(existsSync(join(OUT, "auth.md")), "out/auth.md missing");
  ok(/^# .*auth\.md/m.test(readFileSync(join(OUT, "auth.md"), "utf8")), "out/auth.md must have an H1 containing auth.md");
  ok(readFileSync(join(OUT, "_headers"), "utf8").includes("/auth.md"), "out/_headers missing /auth.md rule");
  const catalog = JSON.parse(readFileSync(catalogPath, "utf8"));
  ok(Array.isArray(catalog.linkset) && catalog.linkset.length > 0, "API catalog linkset missing");
  const entry = catalog.linkset[0];
  ok(typeof entry.anchor === "string" && entry.anchor.startsWith("https://"), "API catalog anchor missing");
  for (const relation of ["service-desc", "service-doc"]) {
    ok(Array.isArray(entry[relation]) && entry[relation].length > 0, "API catalog missing " + relation);
    ok(entry[relation][0].href.startsWith("https://"), "API catalog " + relation + " href missing");
  }
  const headers = readFileSync(join(OUT, "_headers"), "utf8");
  ok(headers.includes("/.well-known/api-catalog"), "out/_headers missing API catalog rule");
  ok(headers.includes("Content-Type: application/linkset+json"), "out/_headers missing linkset content type");
  ok(headers.includes('rel="api-catalog"'), "out/_headers missing api-catalog Link relation");
}
{
  const robots = readFileSync(join(OUT, "robots.txt"), "utf8");
  ok(robots.includes("Content-Signal: search=yes, ai-input=yes, ai-train=no"), "out/robots.txt missing Content-Signal");
  const groups = (robots.match(/^User-Agent:/gm) || []).length;
  const signals = (robots.match(/^Content-Signal:/gm) || []).length;
  ok(signals === groups, "Content-Signal must be present in every User-Agent group (" + signals + "/" + groups + ")");
}

ok(existsSync(join(OUT, "version.json")), "out/version.json missing");
if (String(siteMetadata.indexNowKey || "").trim()) {
  const indexNowKey = String(siteMetadata.indexNowKey).trim();
  const indexNowFile = join(OUT, indexNowKey + ".txt");
  ok(existsSync(indexNowFile), "IndexNow key file missing: out/" + indexNowKey + ".txt");
  if (existsSync(indexNowFile)) {
    ok(readFileSync(indexNowFile, "utf8") === indexNowKey, "IndexNow key file content must equal siteMetadata.indexNowKey");
  }
}

// ---------------------------------------------------------------------------
// out/__markdown: authoritative agent corpus + manifest
// ---------------------------------------------------------------------------

const MD_DIR = join(OUT, "__markdown");
const MAX_MARKDOWN_BYTES = 65_536;
const MD_FENCE = String.fromCharCode(96).repeat(3);
const MD_JSON_MARKER = "\n" + MD_FENCE + "json\n";
const mdHeaders = readFileSync(join(OUT, "_headers"), "utf8");

function toPosix(value) {
  return value.split(sep()).join("/");
}

function decodeXml(value) {
  return String(value)
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function readJsonLdFence(text) {
  const start = text.lastIndexOf(MD_JSON_MARKER);
  if (start < 0) return { ok: false, reason: "missing final json fence" };
  const after = text.slice(start + MD_JSON_MARKER.length);
  const end = after.lastIndexOf("\n" + MD_FENCE);
  if (end < 0 || after.slice(end).trim() !== MD_FENCE) {
    return { ok: false, reason: "json fence is not the final block" };
  }
  try {
    const value = JSON.parse(after.slice(0, end));
    if (value === null || typeof value !== "object") return { ok: false, reason: "json fence is not a JSON-LD object/array" };
    return { ok: true, value };
  } catch (error) {
    return { ok: false, reason: "invalid JSON: " + error.message };
  }
}

function adjacentDuplicateTagLinks(text) {
  const links = [...text.matchAll(/\[([^\]]+)\]\((\/tags\/[^)\s]+)(?:\s+"[^"]*")?\)/g)];
  for (let index = 1; index < links.length; index += 1) {
    const previous = links[index - 1];
    const current = links[index];
    if (previous[2] !== current[2]) continue;
    const between = text.slice(previous.index + previous[0].length, current.index);
    if (/^[\s·、,，|/]*$/.test(between)) return current[2];
  }
  return null;
}

ok(existsSync(join(MD_DIR, "index.md")), "out/__markdown/index.md missing");
ok(
  existsSync(join(MD_DIR, "index.md")) && readFileSync(join(MD_DIR, "index.md"), "utf8").startsWith("---\ntitle:"),
  "out/__markdown/index.md must start with YAML frontmatter"
);
ok(existsSync(join(MD_DIR, "manifest.json")), "out/__markdown/manifest.json missing");
ok(mdHeaders.includes("/__markdown/*"), "out/_headers missing /__markdown/* rule");
ok(mdHeaders.includes("Content-Signal: search=yes, ai-input=yes, ai-train=no"), "out/_headers missing Content-Signal");
ok(!existsSync(join(MD_DIR, "404.md")), "error documents must not be published: out/__markdown/404.md exists");
ok(!existsSync(join(MD_DIR, "_not-found.md")), "error documents must not be published: out/__markdown/_not-found.md exists");

const mdFiles = existsSync(MD_DIR) ? walk(MD_DIR).filter((file) => extname(file) === ".md") : [];
const mdByRel = new Map(mdFiles.map((file) => [toPosix(relative(MD_DIR, file)), file]));

const sitemapXml = readFileSync(join(OUT, "sitemap.xml"), "utf8");
const sitemapPages = [];
for (const match of sitemapXml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
  const block = match[1];
  const locMatch = /<loc>([\s\S]*?)<\/loc>/.exec(block);
  if (!locMatch) continue;
  const url = decodeXml(locMatch[1].trim());
  const parsed = new URL(url);
  const pathname = parsed.pathname === "/" ? "/" : parsed.pathname.replace(/\/+$/, "");
  const lastmodMatch = /<lastmod>([\s\S]*?)<\/lastmod>/.exec(block);
  sitemapPages.push({
    url,
    path: pathname,
    lastModified: lastmodMatch ? decodeXml(lastmodMatch[1].trim()) : undefined,
  });
}
ok(sitemapPages.length > 0, "out/sitemap.xml lists no public pages");
ok(new Set(sitemapPages.map((page) => page.url)).size === sitemapPages.length, "sitemap contains duplicate URLs");

let mdManifest = null;
try {
  mdManifest = JSON.parse(readFileSync(join(MD_DIR, "manifest.json"), "utf8"));
} catch (error) {
  failures.push("out/__markdown/manifest.json is not valid JSON: " + error.message);
}
const mdPages = Array.isArray(mdManifest && mdManifest.pages) ? mdManifest.pages : [];
ok(mdManifest && mdManifest.version === 1, "Markdown manifest version must be 1");
ok(mdManifest && mdManifest.site === String(siteMetadata.siteUrl || "").replace(/\/+$/, ""), "Markdown manifest site must equal siteMetadata.siteUrl without trailing slash");
ok(Array.isArray(mdManifest && mdManifest.pages), "Markdown manifest pages must be an array");
ok(mdPages.length === sitemapPages.length, "Markdown manifest pages must cover the sitemap exactly once (" + mdPages.length + "/" + sitemapPages.length + ")");
ok(mdFiles.length === mdPages.length, "one Markdown document per manifest page expected (" + mdFiles.length + "/" + mdPages.length + ")");
ok(mdFiles.length === sitemapPages.length, "Markdown documents must match public sitemap pages (" + mdFiles.length + "/" + sitemapPages.length + ")");

const seenMDPaths = new Set();
const seenMDUrls = new Set();
const seenMDMarkdown = new Set();

for (const [index, row] of mdPages.entries()) {
  const expected = sitemapPages[index];
  if (!row || typeof row !== "object" || Array.isArray(row)) {
    failures.push("Markdown manifest entry " + index + " is not an object");
    continue;
  }
  const label = typeof row.path === "string" ? row.path : "#" + index;
  ok(typeof row.path === "string" && row.path.startsWith("/") && (row.path === "/" || !row.path.endsWith("/")), "manifest path must be a normalized pathname: " + label);
  ok(typeof row.url === "string" && /^https:\/\//.test(row.url), "manifest url must be absolute HTTPS: " + label);
  ok(typeof row.title === "string" && row.title.length > 0, "manifest title missing: " + label);
  ok(typeof row.description === "string", "manifest description must be a string: " + label);
  ok(["post", "page", "tag"].includes(row.kind), "manifest kind invalid: " + label + " (" + row.kind + ")");
  const expectedKind = typeof row.path === "string" ? (row.path.startsWith("/blog/") ? "post" : row.path.startsWith("/tags/") ? "tag" : "page") : "";
  ok(row.kind === expectedKind, "manifest kind mismatch for " + label + ": " + row.kind + " != " + expectedKind);
  if (expected) {
    ok(row.path === expected.path, "manifest order/path differs from sitemap at index " + index + ": " + label + " != " + expected.path);
    ok(row.url === expected.url, "manifest url differs from exact canonical sitemap loc for " + label);
    ok(row.lastModified === expected.lastModified, "manifest lastModified mismatch for " + label + " (expected " + expected.lastModified + ", got " + row.lastModified + ")");
  }
  ok(typeof row.path === "string" && !seenMDPaths.has(row.path), "duplicate manifest path: " + label);
  ok(typeof row.url === "string" && !seenMDUrls.has(row.url), "duplicate manifest url: " + label);
  ok(typeof row.markdown === "string" && !seenMDMarkdown.has(row.markdown), "duplicate manifest markdown path: " + label);
  if (typeof row.path === "string") seenMDPaths.add(row.path);
  if (typeof row.url === "string") seenMDUrls.add(row.url);
  if (typeof row.markdown === "string") seenMDMarkdown.add(row.markdown);

  const expectedMarkdown = typeof row.path === "string" ? (row.path === "/" ? "index.md" : row.path.replace(/^\/+/, "") + ".md") : "";
  ok(row.markdown === expectedMarkdown, "manifest markdown path must map from public path: " + label + " -> " + row.markdown);
  ok(typeof row.markdown === "string" && !row.markdown.includes("..") && !row.markdown.startsWith("/") && row.markdown.endsWith(".md"), "manifest markdown path invalid: " + label);
  const file = typeof row.markdown === "string" ? join(MD_DIR, ...row.markdown.split("/")) : "";
  ok(Boolean(file) && existsSync(file), "manifest Markdown file missing: " + row.markdown);
  if (!file || !existsSync(file)) continue;
  const buffer = readFileSync(file);
  const actualHash = createHash("sha256").update(buffer).digest("hex");
  ok(Number.isInteger(row.bytes) && row.bytes === buffer.length, "manifest bytes mismatch for " + row.markdown + " (expected " + buffer.length + ", got " + row.bytes + ")");
  ok(buffer.length <= MAX_MARKDOWN_BYTES, "Markdown document exceeds " + MAX_MARKDOWN_BYTES + " UTF-8 bytes: " + row.markdown + " (" + buffer.length + ")");
  ok(/^[0-9a-f]{64}$/.test(row.sha256 || "") && row.sha256 === actualHash, "manifest sha256 mismatch for " + row.markdown);
}

for (const rel of mdByRel.keys()) {
  ok(seenMDMarkdown.has(rel), "unexpected Markdown artifact not covered by manifest: " + rel);
}

const BANNED_PLACEHOLDERS = ["正在加载评论", "正在渲染图表", "Read More", "相关推荐"];
for (const [rel, file] of mdByRel) {
  const buffer = readFileSync(file);
  const text = buffer.toString("utf8");
  ok(buffer.length <= MAX_MARKDOWN_BYTES, "Markdown document exceeds " + MAX_MARKDOWN_BYTES + " UTF-8 bytes: " + rel + " (" + buffer.length + ")");
  ok(text.startsWith("---\ntitle:"), "Markdown must start with YAML frontmatter: " + rel);
  for (const needle of BANNED_PLACEHOLDERS) {
    ok(!text.includes(needle), "Markdown contains banned placeholder/noise '" + needle + "': " + rel);
  }
  const duplicateTag = adjacentDuplicateTagLinks(text);
  ok(!duplicateTag, "Markdown has adjacent duplicate tag links (" + duplicateTag + "): " + rel);
  const jsonLd = readJsonLdFence(text);
  ok(jsonLd.ok, "Markdown JSON-LD fence invalid for " + rel + ": " + jsonLd.reason);
}
if (mdByRel.has("ui.md")) {
  const uiText = readFileSync(mdByRel.get("ui.md"), "utf8");
  ok(!uiText.includes("读取中…") && !uiText.includes("加载占位符"), "ui.md still contains pre-hydration loading placeholders");
}
ok(!mdByRel.has("404.md"), "out/__markdown/404.md must not exist");
ok(!mdByRel.has("_not-found.md"), "out/__markdown/_not-found.md must not exist");

// Source fidelity: every published post carries its raw source body verbatim
// (outer trim only), and the archive/tag pages enumerate every matching post.
{
  const { getPosts, getPages } = await import(pathToFileURL(join(process.cwd(), "src", "lib", "content", "standalone.js")).href);
  const publishedPosts = getPosts().filter((post) => !post.draft);
  const sortedPosts = [...publishedPosts].sort((a, b) => new Date(b.publishDate).getTime() - new Date(a.publishDate).getTime());

  for (const post of publishedPosts) {
    ok(seenMDPaths.has(post.slug), "published post missing from Markdown manifest: " + post.slug);
    const rel = "blog/" + post.slug.replace(/^\/blog\//, "") + ".md";
    const file = mdByRel.get(rel);
    ok(Boolean(file), "published post Markdown missing: " + rel);
    if (!file) continue;
    const raw = post.body.raw.replace(/\r\n?/g, "\n").trim();
    ok(readFileSync(file, "utf8").includes(raw), "post body is not the raw source Markdown (outer trim only): " + rel);
  }

  const aboutPage = getPages().find((page) => page.slugAsParams === "about");
  if (aboutPage && aboutPage.body && aboutPage.body.raw && mdByRel.has("about.md")) {
    const aboutRaw = aboutPage.body.raw.replace(/\r\n?/g, "\n").trim();
    ok(readFileSync(mdByRel.get("about.md"), "utf8").includes(aboutRaw), "about.md is not based on the raw page source");
  }

  const readMd = (rel) => (mdByRel.has(rel) ? readFileSync(mdByRel.get(rel), "utf8") : "");
  if (mdByRel.has("blog/about-efficiency-addiction.md")) {
    const formula = readMd("blog/about-efficiency-addiction.md");
    ok(formula.includes("$$") && formula.includes("\\alpha_K"), "TeX formula was not preserved in about-efficiency-addiction.md");
  }
  for (const rel of ["blog/evaluating-ai-data-labeling-accuracy.md", "blog/first_job_first_exit_stop_the_bleeding.md"]) {
    if (mdByRel.has(rel)) ok(readMd(rel).includes(MD_FENCE + "mermaid"), "Mermaid fence was not preserved in " + rel);
  }
  if (mdByRel.has("blog/how-this-blog-is-built.md")) {
    const built = readMd("blog/how-this-blog-is-built.md");
    ok(built.includes(MD_FENCE + "html") && built.includes(MD_FENCE + "yaml"), "code fence language was not preserved in how-this-blog-is-built.md");
    ok(built.includes("![首页](/static/images/Index-Screenshot.jpg)"), "raw Markdown image token was not preserved in how-this-blog-is-built.md");
  }

  const archive = readMd("blog.md");
  if (publishedPosts.length > 0) {
    for (const post of publishedPosts) {
      const needle = "](" + post.slug + ")";
      const occurrences = archive.split(needle).length - 1;
      ok(occurrences === 1, "/blog must link every published post exactly once (" + post.slug + ": " + occurrences + ")");
    }
    ok(archive.includes("共 " + publishedPosts.length + " 篇文章"), "/blog count is not " + publishedPosts.length);
  }

  const tagPages = mdPages.filter((page) => page && page.kind === "tag");
  const expectedTagSlugs = [...new Set(publishedPosts.flatMap((post) => post.tags || []))];
  for (const tag of expectedTagSlugs) {
    ok(tagPages.some((page) => page.path === "/tags/" + tag), "tag page missing from manifest: /tags/" + tag);
  }
  for (const page of tagPages) {
    if (typeof page.path !== "string" || !page.path.startsWith("/tags/")) continue;
    const tag = decodeURIComponent(page.path.slice("/tags/".length));
    const rel = page.markdown;
    const text = mdByRel.has(rel) ? readFileSync(mdByRel.get(rel), "utf8") : "";
    const expectedSlugs = sortedPosts.filter((post) => (post.tags || []).includes(tag)).map((post) => post.slug);
    const actualSlugs = [...text.matchAll(/\]\((\/blog\/[^)\s]+)\)/g)].map((match) => match[1]);
    ok(actualSlugs.length === expectedSlugs.length, "tag page must list every matching post exactly once: /tags/" + tag + " (" + actualSlugs.length + "/" + expectedSlugs.length + ")");
    for (const slug of expectedSlugs) {
      ok(actualSlugs.filter((value) => value === slug).length === 1, "tag page missing/duplicating post: /tags/" + tag + " -> " + slug);
    }
  }
}
ok(existsSync(join(OUT, "sw.js")), "out/sw.js missing");
ok(existsSync(join(OUT, "sw-manifest.json")), "out/sw-manifest.json missing");
try {
  const manifest = JSON.parse(readFileSync(join(OUT, "sw-manifest.json"), "utf8"));
  ok(typeof manifest.version === "string" && manifest.version.length > 0, "sw-manifest version missing");
  ok(Array.isArray(manifest.precache) && manifest.precache.length > 0, "sw-manifest precache empty");
} catch (error) {
  failures.push("sw-manifest.json is not valid JSON: " + error.message);
}

// ---------------------------------------------------------------------------
// out/_headers: security baseline, cache policy, Early Hints preload, budget
// ---------------------------------------------------------------------------

/** Parse the _headers file into [{ pattern, headers: [{name,value}], detach }]. */
function parseHeaderRules(text) {
  const rules = [];
  let current = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/\s+$/, "");
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
    if (!/^[ \t]/.test(line)) {
      current = { pattern: line.trim(), headers: [], detach: [] };
      rules.push(current);
      continue;
    }
    const entry = line.trim();
    if (!current) continue;
    if (entry.startsWith("!")) {
      current.detach.push(entry.slice(1).trim());
      continue;
    }
    const colon = entry.indexOf(":");
    if (colon > 0) {
      current.headers.push({
        name: entry.slice(0, colon).trim(),
        value: entry.slice(colon + 1).trim(),
      });
    }
  }
  return rules;
}

function ruleOf(rules, pattern) {
  return rules.find((rule) => rule.pattern === pattern);
}

function headersOf(rule, name) {
  if (!rule) return [];
  const lower = name.toLowerCase();
  return rule.headers.filter((header) => header.name.toLowerCase() === lower).map((header) => header.value);
}

/**
 * Exact Cache-Control directives of one rule. Exact comparison matters: a
 * substring check for max-age=60 would also pass max-age=600.
 */
function cacheDirectives(rule) {
  return headersOf(rule, "cache-control")
    .flatMap((value) => value.split(","))
    .map((directive) => directive.trim())
    .filter(Boolean);
}

function expectCacheControl(pattern, { includes = [], excludes = [] } = {}) {
  const rule = ruleOf(rules, pattern);
  if (!rule) {
    failures.push("_headers missing rule: " + pattern);
    return;
  }
  const directives = cacheDirectives(rule);
  ok(directives.length > 0, "_headers " + pattern + " has no Cache-Control");
  for (const directive of includes) {
    ok(
      directives.includes(directive),
      "_headers " + pattern + " Cache-Control missing " + directive + " (got: " + directives.join(", ") + ")",
    );
  }
  for (const directive of excludes) {
    ok(
      !directives.includes(directive),
      "_headers " + pattern + " Cache-Control must not contain " + directive + " (got: " + directives.join(", ") + ")",
    );
  }
}

const headersText = readFileSync(join(OUT, "_headers"), "utf8");
const rules = parseHeaderRules(headersText);

ok(rules.length > 0, "out/_headers defines no rules");
ok(rules.length < 100, "out/_headers has " + rules.length + " rules (Workers limit: 100)");
if (existsSync(join(OUT, "__markdown", "manifest.json"))) {
  const manifestRule = ruleOf(rules, "/__markdown/manifest.json");
  ok(Boolean(manifestRule), "out/_headers missing /__markdown/manifest.json rule");
  ok(
    headersOf(manifestRule, "content-type").some((value) => value.toLowerCase().startsWith("application/json")),
    "out/_headers /__markdown/manifest.json must use Content-Type application/json",
  );
}
for (const line of headersText.split(/\r?\n/)) {
  ok(line.length < 2000, "_headers line exceeds the 2,000-character limit: " + line.slice(0, 80));
}
ok(rules[0] !== undefined && rules[0].pattern === "/*", "_headers first rule must be the broad /* rule");

// The broad rule: baseline security headers, browser revalidation plus the
// year-long edge TTL, and the shared-stylesheet preload hint (Early Hints).
const broad = rules[0];
for (const securityHeader of [
  "X-Content-Type-Options",
  "Referrer-Policy",
  "Permissions-Policy",
  "X-Frame-Options",
  "Content-Security-Policy",
]) {
  ok(headersOf(broad, securityHeader).length > 0, "_headers /* missing " + securityHeader);
}
expectCacheControl("/*", { includes: ["max-age=0", "must-revalidate"], excludes: ["s-maxage=31536000"] });

const linkValues = headersOf(broad, "link");
ok(linkValues.length === 1, "out/_headers /* should carry exactly one Link header (got " + linkValues.length + ")");
const preloadCss = [];
for (const value of linkValues) {
  for (const match of value.matchAll(/<([^>]+)>\s*;\s*rel=preload\s*;\s*as=style/g)) preloadCss.push(match[1]);
}
// With experimental.inlineCss there is no external stylesheet to preload, so
// the header must carry zero style preloads; the branch below then asserts that
// every page inlines its CSS instead of linking it.
ok(preloadCss.length <= 1, "out/_headers /* carries " + preloadCss.length + " style preloads (expected at most one)");
for (const relation of ["api-catalog", "service-desc", "service-doc", "describedby"]) {
  ok(linkValues[0].includes('rel="' + relation + '"'), "out/_headers /* missing rel=" + relation + " Link relation");
}

// RSC payloads: 60 s browser TTL (bounds HTML/RSC version skew), no shared edge
// cache, served as text/plain (the .txt files Next emits are RSC, not downloads).
expectCacheControl("/*.txt", { includes: ["max-age=60", "s-maxage=0", "must-revalidate"] });
ok(
  headersOf(ruleOf(rules, "/*.txt"), "content-type").some((value) => value.startsWith("text/plain")),
  "_headers /*.txt must serve Content-Type text/plain",
);

// Deployment-visible surfaces: browser must revalidate, never a stale copy.
for (const pattern of ["/rss", "/atomfeed", "/jsonfeed", "/microblog/rss"]) {
  expectCacheControl(pattern, {
    includes: ["max-age=0", "must-revalidate"],
    excludes: ["max-age=600"],
  });
}
for (const pattern of ["/sitemap.xml", "/robots.txt", "/version.json", "/sw.js", "/sw-manifest.json"]) {
  expectCacheControl(pattern, { includes: ["max-age=0", "must-revalidate"] });
}
// The narrow llms rule must override the /*.txt RSC TTL back to revalidation.
expectCacheControl("/llms*.txt", {
  includes: ["max-age=0", "must-revalidate"],
  excludes: ["max-age=60"],
});

// Content types the extensionless files cannot get from their name.
for (const [pattern, expected] of [
  ["/rss", "application/rss+xml"],
  ["/atomfeed", "application/atom+xml"],
  ["/jsonfeed", "application/feed+json"],
  ["/microblog/rss", "application/rss+xml"],
  ["/version.json", "application/json"],
  ["/sitemap.xml", "application/xml"],
  ["/robots.txt", "text/plain"],
]) {
  ok(
    headersOf(ruleOf(rules, pattern), "content-type").some((value) => value.startsWith(expected)),
    "_headers " + pattern + " Content-Type must start with " + expected,
  );
}
// The llms/robots rules override the generic text/plain with a detach, not by
// relying on Cloudflare to join two values.
for (const pattern of ["/llms*.txt", "/robots.txt"]) {
  ok(
    ruleOf(rules, pattern)?.detach.some((name) => name.toLowerCase() === "content-type"),
    "_headers " + pattern + " must detach Content-Type before overriding it",
  );
}

// Content-hashed assets are immutable at both browser and edge.
for (const pattern of ["/_next/static/*", "/static/opt/*", "/static/variants/*", "/static/source/*", "/og/*"]) {
  expectCacheControl(pattern, { includes: ["max-age=31536000", "immutable"] });
}
expectCacheControl("/static/*", { includes: ["max-age=604800"] });

// Detach discipline: a rule that sets Cache-Control after the broad rule must
// detach the inherited value first, otherwise Cloudflare joins both values and
// the duplicate max-age makes the response stale/undefined (RFC 9111).
for (const [index, rule] of rules.entries()) {
  const setsCacheControl = rule.headers.some((header) => header.name.toLowerCase() === "cache-control");
  if (!setsCacheControl) continue;
  const detached = rule.detach.some((name) => name.toLowerCase() === "cache-control");
  if (index === 0) ok(!detached, "_headers /* should not detach its own Cache-Control");
  else ok(detached, "_headers " + rule.pattern + " sets Cache-Control without a preceding '! Cache-Control'");
}

// Existing security/content-type expectations stay in force.
for (const needle of [
  "Referrer-Policy",
  "Permissions-Policy",
  "X-Frame-Options",
  "Content-Security-Policy",
  "/version.json",
]) {
  ok(headersText.includes(needle), "out/_headers missing " + needle);
}
for (const needle of ["/rss", "application/rss+xml", "/og/*", "immutable"]) {
  ok(headersText.includes(needle), "_headers missing rule: " + needle);
}

// ---------------------------------------------------------------------------
// File tree, HTML payloads and the shared stylesheet targeted by the preload
// ---------------------------------------------------------------------------

const files = walk(OUT);
ok(files.length < 20000, "out/ has " + files.length + " files (>20,000 static-asset limit)");
const biggest = files.reduce((m, f) => Math.max(m, statSync(f).size), 0);
ok(biggest < 25 * 1024 * 1024, "largest asset is " + Math.round(biggest / 1024 / 1024) + " MiB (>25 MiB limit)");

const ogFiles = files.filter((f) => f.includes(join("out", "og") + sep()) || f.includes("/og/"));
ok(ogFiles.length >= 1, "no generated OG cards in out/og");

const html = files.filter((f) => extname(f) === ".html");
ok(html.length >= 85, "only " + html.length + " prerendered HTML files");

// HTML file -> set of stylesheet hrefs it links (for the shared-CSS check).
const stylesheetPages = new Map();
for (const f of html) {
  const body = readFileSync(f, "utf8");
  if (body.includes("/_next/image")) failures.push("HTML contains /_next/image: " + f);
  // Metadata must use the static cards; article prose may legitimately mention
  // the old query URL, so only assert on the meta tag itself.
  const ogMeta = body.match(/property="og:image" content="([^"]+)"/);
  if (ogMeta && ogMeta[1].includes("/og?")) failures.push("og:image still points at dynamic /og?: " + f);
  // Every advertised card must exist on disk. The key sanitizer used to truncate
  // a finished key, so metadata pointed at /og/<key>-bac.png while the generator
  // wrote <key>-backtest.png (two live posts 404'd); a prefix check missed it.
  if (ogMeta) {
    const cardPath = ogMeta[1].replace(/^https?:\/\/[^/]+/i, "").split("?")[0].split("#")[0];
    if (cardPath.startsWith("/og/")) {
      ok(existsSync(join(OUT, cardPath.replace(/^\/+/, ""))), "og:image missing from export: " + cardPath + " (" + f + ")");
    }
  }
  const stylesheets = new Set();
  for (const match of body.matchAll(/<link\b[^>]*>/gi)) {
    const tag = match[0];
    if (!/\brel="stylesheet"/i.test(tag)) continue;
    const href = /\bhref="([^"]+)"/i.exec(tag);
    if (href) stylesheets.add(href[1]);
  }
  stylesheetPages.set(f, stylesheets);
}

if (preloadCss.length === 0) {
  const linked = [...stylesheetPages.entries()].filter(([, stylesheets]) => stylesheets.size > 0);
  ok(
    linked.length === 0,
    "no style preload in out/_headers but " + linked.length + " HTML page(s) still link a stylesheet (e.g. " + (linked[0]?.[0] ?? "") + ")",
  );
}

for (const href of preloadCss) {
  ok(href.startsWith("/_next/static/"), "preload Link is not a hashed Next stylesheet: " + href);
  ok(href.endsWith(".css"), "preload Link is not a .css file: " + href);
  ok(existsSync(join(OUT, href.replace(/^\/+/, ""))), "preload CSS missing from out/: " + href);
  const missing = [...stylesheetPages.entries()]
    .filter(([, stylesheets]) => !stylesheets.has(href))
    .map(([file]) => file);
  ok(
    missing.length === 0,
    "preload CSS " + href + " is not linked by every HTML page (" + missing.length + " missing, e.g. " + (missing[0] ?? "") + ")",
  );
}

if (failures.length) {
  console.error("verify-export FAILED:\n- " + failures.join("\n- "));
  process.exit(1);
}
console.log(
  "verify-export OK: " +
    files.length +
    " files, " +
    html.length +
    " HTML, " +
    ogFiles.length +
    " OG cards, " +
    rules.length +
    " header rules, preload " +
    preloadCss.join(", ") +
    ", largest " +
    (biggest / 1024).toFixed(0) +
    " KB",
);
function sep() { return process.platform === "win32" ? "\\" : "/"; }
