import { copy } from "../../data/copy.js";
import ResponsiveImage from "./responsive-image";
import { MermaidBlock } from "./mermaid-block";
import { decodeHtmlEntities } from "../lib/html-entities";
import { IMAGE_SOURCES } from "../../data/image-sources.js";

/**
 * Turn rendered post HTML into React nodes: a real <figure> tree for body
 * images, ResponsiveImage for loose <img>, MermaidBlock for mermaid blocks, and
 * dangerouslySetInnerHTML for the remaining markup.
 *
 * WHY <figure> IS ONE TOKEN. Splitting on <img> and wrapping each chunk in a
 * <div> used to break the figure apart: the opening <figure> landed at the end
 * of one wrapper and the </figure> at the start of the next, so browsers parsed
 * an EMPTY figure and the picture/figcaption became siblings (177 figures across
 * 38 pages, invalid HTML and no figure semantics). A <figure> block is now
 * matched as a single unit and rebuilt as React elements:
 *
 *   <figure> <button> <picture>.. </button> <figcaption> .. </figcaption> </figure>
 *
 * The button is what makes the lightbox keyboard-reachable (WCAG 2.1.1): the
 * controller already listens for clicks on .lightbox-image, so wrapping the
 * image keeps that delegation while adding focus, Enter and Space.
 *
 * Attributes are matched quote-aware (alt="a > b" no longer ends the tag), and
 * the real width/height written by rehype-figure keep the reserved box identical
 * to the bitmap, so nothing shifts while images decode.
 */
const SIZES = "(min-width: 1280px) 720px, (min-width: 768px) 85vw, 100vw";

// A tag whose attribute values may contain ">": match quoted runs first.
// A fresh regex per render: /g regexes keep lastIndex, and mutating module
// state from a component is both a lint error and a concurrent-render hazard.
const tokenRegex = () =>
  /<figure\b[^>]*>[\s\S]*?<\/figure>|<img\b(?:[^>"']|"[^"]*"|'[^']*')*>|<pre\b[^>]*mermaid[^>]*>[\s\S]*?<\/pre>/gi;
const ATTR_RE = /([:\w-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;

function parseAttrs(tagText) {
  const attrs = {};
  for (const match of String(tagText || "").matchAll(ATTR_RE)) {
    attrs[match[1].toLowerCase()] = match[3] ?? match[4] ?? "";
  }
  return attrs;
}

function imageNode(attrs, key) {
  if (!attrs.src) return null;
  const width = Number.parseInt(attrs.width, 10);
  const height = Number.parseInt(attrs.height, 10);
  return (
    <ResponsiveImage
      key={key}
      src={attrs.src}
      alt={attrs.alt || ""}
      width={Number.isFinite(width) && width > 0 ? width : 1600}
      height={Number.isFinite(height) && height > 0 ? height : 900}
      title={attrs.title}
      sizes={SIZES}
      loading={attrs.loading === "eager" ? "eager" : "lazy"}
      fetchPriority={attrs.fetchpriority || undefined}
      className={("drop-shadow-xs rounded-sm " + (attrs.class || "")).trim()}
      style={{ height: "auto", width: "100%" }}
      dataOriginalSrc={attrs.src}
      dataSourceSrc={IMAGE_SOURCES[attrs.src] || undefined}
      unoptimized={/\.svg$/i.test(attrs.src) || /\.gif$/i.test(attrs.src)}
    />
  );
}

function figureNode(block, key) {
  const figureAttrs = parseAttrs(block.slice(0, block.indexOf(">") + 1));
  const imgTag = block.match(/<img\b(?:[^>"']|"[^"]*"|'[^']*')*>/i);
  const caption = block.match(/<figcaption\b([^>]*)>([\s\S]*?)<\/figcaption>/i);
  const captionAttrs = caption ? parseAttrs(caption[1]) : {};

  return (
    <figure key={key} className={figureAttrs.class || undefined}>
      {imgTag ? (
        <button type="button" className="lightbox-trigger block w-full cursor-zoom-in" aria-label={copy.post.zoom}>
          {imageNode(parseAttrs(imgTag[0]), key + "-img")}
        </button>
      ) : null}
      {caption ? (
        <figcaption
          className={captionAttrs.class || undefined}
          dangerouslySetInnerHTML={{ __html: caption[2] }}
        />
      ) : null}
    </figure>
  );
}

export function OptimizedHTMLRenderer({ htmlContent }) {
  const processHTML = (html) => {
    const parts = [];
    let lastIndex = 0;
    let match;
    let keyIndex = 0;

    const tokenRe = tokenRegex();
    while ((match = tokenRe.exec(html)) !== null) {
      if (match.index > lastIndex) {
        parts.push(
          <div
            key={"html-" + keyIndex++}
            dangerouslySetInnerHTML={{ __html: html.substring(lastIndex, match.index) }}
          />
        );
      }

      if (match[0].startsWith("<figure")) {
        parts.push(figureNode(match[0], "figure-" + keyIndex++));
      } else if (match[0].startsWith("<img")) {
        parts.push(imageNode(parseAttrs(match[0]), "img-" + keyIndex++));
      } else {
        const chart = decodeHtmlEntities(
          match[0].replace(/^<pre\b[^>]*>/, "").replace(/<\/pre>\s*$/, "")
        );
        parts.push(<MermaidBlock key={"mermaid-" + keyIndex++} chart={chart} />);
      }

      lastIndex = match.index + match[0].length;
    }

    if (lastIndex < html.length) {
      parts.push(
        <div key={"html-" + keyIndex++} dangerouslySetInnerHTML={{ __html: html.substring(lastIndex) }} />
      );
    }

    if (parts.length === 0) {
      return <div dangerouslySetInnerHTML={{ __html: html }} />;
    }

    return parts;
  };

  return <>{processHTML(htmlContent)}</>;
}
