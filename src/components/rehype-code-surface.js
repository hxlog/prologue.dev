import { visit } from "unist-util-visit";

/**
 * Mark every Shiki pre with the shared code-surface class. Article code is
 * emitted as HTML by rehype (not mounted as a React component), so this class
 * is the bridge between the article pipeline and ShikiCode in the Agent modal.
 *
 * Shiki's rehype output uses the string properties.class, not the hast
 * className array, so normalize before checking.
 */
export default function rehypeCodeSurface() {
  return (tree) => {
    visit(tree, "element", (node) => {
      if (node.tagName !== "pre") return;
      const raw = node.properties?.class || node.properties?.className;
      const classes = Array.isArray(raw)
        ? raw
        : String(raw || "").split(" ").filter(Boolean);
      if (!classes.includes("shiki") || classes.includes("code-surface")) return;
      node.properties.class = [...classes, "code-surface"].join(" ");
      delete node.properties.className;
    });
  };
}
