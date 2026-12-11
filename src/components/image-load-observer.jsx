"use client";

import { useEffect } from "react";

/**
 * Stop the image skeleton when the bitmap is actually there.
 *
 * ResponsiveImage is a Server Component and a CSS-only placeholder cannot know
 * when <img> decoded, so this one delegated listener (load/error do not bubble,
 * but they are capturable) marks the image and CSS stops the shimmer. Images
 * that were already complete when the listener mounted are marked immediately.
 */
export default function ImageLoadObserver() {
  useEffect(() => {
    const mark = (node) => {
      if (!(node instanceof HTMLImageElement)) return;
      if (!node.classList.contains("img-skeleton")) return;
      if (node.hasAttribute("data-img-ready")) return;
      node.setAttribute("data-img-ready", "true");
    };

    const onLoad = (event) => mark(event.target);
    const onError = (event) => mark(event.target);

    document.addEventListener("load", onLoad, true);
    document.addEventListener("error", onError, true);
    for (const img of document.querySelectorAll("img.img-skeleton")) {
      if (img.complete && img.naturalWidth > 0) mark(img);
    }

    return () => {
      document.removeEventListener("load", onLoad, true);
      document.removeEventListener("error", onError, true);
    };
  }, []);

  return null;
}
