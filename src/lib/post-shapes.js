import "server-only";

import { POST_SHAPES } from "../../generated/post-shapes.js";

/**
 * Compact skeleton profile for a post, loaded from the build-generated map.
 *
 * Format: "<h|->|<kind><arg>,<kind><arg>,..." where kinds are p (paragraph
 * lines), q (quote lines), h2/h3, m (image ratio), l (list items), t (table
 * rows), c (code). The client only decodes the clicked card's string; the full
 * map never enters the browser bundle.
 */
export function shapeForPost(postOrSlug) {
  const slug =
    typeof postOrSlug === "string" ? postOrSlug : postOrSlug?.slugAsParams;
  if (!slug) return "";
  const entry = POST_SHAPES[slug];
  if (!entry || !Array.isArray(entry.blocks) || !entry.blocks.length) return "";

  const tokens = entry.blocks.map((block) => {
    const [kind, arg] = block;
    if (kind === "m") return "m" + (arg || "16x9");
    if (kind === "p" || kind === "q" || kind === "l" || kind === "t") {
      return kind + (arg || 1);
    }
    return kind;
  });

  return (entry.hero ? "h" + (entry.heroRatio || "16x9") : "-") + "|" + tokens.join(",");
}
