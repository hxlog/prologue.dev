#!/usr/bin/env node
/**
 * Build a compact block profile for each published post.
 *
 * A route skeleton cannot know the destination article before the RSC payload
 * arrives, and the static export has no server render to stream. The profile is
 * a tiny build artifact derived from the Markdown source: block kind, estimated
 * line count and image ratio, capped to the first blocks that can matter in a
 * viewport. Card links carry it to the client; the route skeleton decodes it
 * instead of drawing one generic paragraph stack for every article.
 *
 * The profile is intentionally approximate: it is a loading hint, not a second
 * Markdown renderer. Missing/unknown content falls back to the canonical blocks
 * in route-skeleton.jsx.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BLOG = path.join(ROOT, "data", "content", "blog");
const OUT = path.join(ROOT, "generated", "post-shapes.js");
const LIMIT = 10;

function walk(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(full));
    else if (entry.name.endsWith(".md")) files.push(full);
  }
  return files;
}

function frontmatter(source) {
  const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) return { meta: {}, body: source };
  let meta = {};
  try {
    meta = parseYaml(match[1]) || {};
  } catch {
    meta = {};
  }
  return { meta, body: source.slice(match[0].length) };
}

function gcd(a, b) {
  return b === 0 ? a : gcd(b, a % b);
}

function ratioFor(src, sizes) {
  const clean = src.split("?")[0].split("#")[0];
  const entry = sizes && sizes[clean];
  if (!entry?.w || !entry?.h) return "16x9";
  const divisor = gcd(entry.w, entry.h);
  const w = Math.max(1, Math.round(entry.w / divisor));
  const h = Math.max(1, Math.round(entry.h / divisor));
  return w + "x" + h;
}

function plainLength(text) {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/[>*_`~]/g, "")
    .replace(/\s+/g, "").length;
}

function estimateLines(text) {
  return Math.max(1, Math.min(5, Math.ceil(plainLength(text) / 38)));
}

function profile(source, sizes) {
  const { meta, body } = frontmatter(source);
  if (meta.draft === true) return null;
  const hero = Boolean(meta.image && String(meta.image).trim());
  const lines = body.split(/\r?\n/);
  const blocks = [];
  let i = 0;

  const push = (kind, arg) => {
    if (blocks.length >= LIMIT) return;
    blocks.push(arg === undefined ? [kind] : [kind, arg]);
  };

  while (i < lines.length && blocks.length < LIMIT) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }

    const fence = line.match(/^\s*```(.*)$/);
    if (fence) {
      i += 1;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) i += 1;
      i += 1;
      push("c");
      continue;
    }

    const heading = line.match(/^(#{2,3})\s+(.+)/);
    if (heading) {
      push(heading[1].length === 2 ? "h2" : "h3");
      i += 1;
      continue;
    }

    if (/^\s*>/.test(line)) {
      let count = 0;
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        count += estimateLines(lines[i].replace(/^\s*>\s?/, ""));
        i += 1;
      }
      push("q", Math.min(3, Math.max(1, Math.ceil(count / 2))));
      continue;
    }

    if (/^\s*\|.*\|\s*$/.test(line)) {
      let rows = 0;
      while (i < lines.length && /^\s*\|/.test(lines[i])) {
        if (!/^\s*\|[\s:-]+\|/.test(lines[i])) rows += 1;
        i += 1;
      }
      push("t", Math.max(2, Math.min(4, rows - 1)));
      continue;
    }

    if (/^\s*(?:[-*+]\s+|\d+[.)]\s+)/.test(line)) {
      let items = 0;
      while (i < lines.length && /^\s*(?:[-*+]\s+|\d+[.)]\s+)/.test(lines[i])) {
        items += 1;
        i += 1;
      }
      push("l", Math.max(2, Math.min(4, items)));
      continue;
    }

    const image = line.match(/!\[[^\]]*\]\(([^)\s]+)/);
    if (image) {
      push("m", ratioFor(image[1], sizes));
      i += 1;
      continue;
    }

    // Paragraph: collect until a blank line or the next block marker.
    let text = [];
    while (i < lines.length) {
      const current = lines[i];
      if (!current.trim()) break;
      if (text.length && /^(#{2,3})\s+/.test(current)) break;
      if (text.length && /^\s*>/.test(current)) break;
      if (text.length && /^\s*(?:[-*+]\s+|\d+[.)]\s+)/.test(current)) break;
      if (text.length && /^\s*\|/.test(current)) break;
      if (text.length && /!\[[^\]]*\]\(/.test(current)) break;
      if (/^\s*```/.test(current)) break;
      text.push(current);
      i += 1;
    }
    if (text.length) push("p", estimateLines(text.join(" ")));
    else i += 1;
  }

  const heroRatio = hero ? ratioFor(String(meta.image).trim(), sizes) : "";
  return { hero, heroRatio, blocks };
}

async function main() {
  if (!existsSync(BLOG)) {
    mkdirSync(path.dirname(OUT), { recursive: true });
    writeFileSync(OUT, "// GENERATED by scripts/build-post-shapes.mjs — do not edit by hand.\nexport const POST_SHAPES = {};\n");
    console.log("post-shapes: no content directory, wrote empty map");
    return;
  }

  let sizes = {};
  try {
    const imageSizesModule = await import("../generated/image-sizes.js?post-shapes");
    sizes = imageSizesModule.IMAGE_SIZES || {};
  } catch {
    // image sizes are generated immediately before this script; a missing table
    // only costs aspect-ratio precision.
  }

  const shapes = {};
  for (const file of walk(BLOG)) {
    const relative = path.relative(BLOG, file).replace(/\\/g, "/").replace(/\.md$/i, "");
    const slug = relative.toLowerCase();
    const result = profile(readFileSync(file, "utf8"), sizes);
    if (result && result.blocks.length) shapes[slug] = result;
  }

  mkdirSync(path.dirname(OUT), { recursive: true });
  writeFileSync(
    OUT,
    "// GENERATED by scripts/build-post-shapes.mjs — do not edit by hand.\n" +
      "export const POST_SHAPES = " + JSON.stringify(shapes, null, 2) + ";\n"
  );
  console.log("post-shapes: wrote " + Object.keys(shapes).length + " profiles");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
