"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useTheme } from "next-themes";

/**
 * Client-side Mermaid renderer.
 *
 * Mermaid (parser + layout engine + themes) is by far the heaviest client
 * dependency on a post page, and most diagrams sit far below the fold. The
 * placeholder is therefore observed with an IntersectionObserver and the
 * dynamic import + render only happen once the diagram is within 400px of the
 * viewport; a page whose diagrams are never reached never loads mermaid at all.
 * Browsers without IntersectionObserver fall back to rendering immediately.
 *
 * The observer is disconnected on the first intersection and in the effect
 * cleanup, so it cannot fire (or leak) after the block unmounts.
 */
const NEAR_VIEWPORT_MARGIN = "400px";

export function MermaidBlock({ chart }) {
  const containerRef = useRef(null);
  const { resolvedTheme } = useTheme();
  const reactId = useId();
  // Without IntersectionObserver there is nothing to wait for: render on mount.
  // The server pass always takes this branch, but its output is the same empty
  // placeholder either way, so hydration is unaffected.
  const [nearViewport, setNearViewport] = useState(
    () => typeof IntersectionObserver !== "function",
  );
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const element = containerRef.current;
    if (!element || typeof IntersectionObserver !== "function") return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setNearViewport(true);
        observer.disconnect();
      },
      { rootMargin: NEAR_VIEWPORT_MARGIN },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!nearViewport || !chart?.trim() || !containerRef.current) return;

    let cancelled = false;

    (async () => {
      const mermaid = (await import("mermaid")).default;
      const theme = resolvedTheme === "dark" ? "dark" : "default";
      const fontFamily =
        getComputedStyle(document.documentElement)
          .getPropertyValue("--font-sans")
          .trim() || "sans-serif";

      mermaid.initialize({
        startOnLoad: false,
        theme,
        // Mermaid 12 changed the flowchart default to `look: "neo"`, which
        // draws a drop-shadow halo and a gradient stroke around every node and
        // cluster. That is a second elevation under the site's flat hairline
        // surfaces, and next to GitHub's flat render it reads as duplicated
        // shadowing. The classic look is the flat one; globals.css carries the
        // same reset as an !important fallback so a mermaid upgrade cannot
        // silently bring the halo back.
        look: "classic",
        securityLevel: "loose",
        themeVariables: { fontFamily },
      });

      if (cancelled || !containerRef.current) return;

      const renderId = "mermaid-" + reactId + "-" + Date.now();
      try {
        const { svg } = await mermaid.render(renderId, chart.trim());
        if (!cancelled && containerRef.current) {
          containerRef.current.innerHTML = svg;
          setReady(true);
        }
      } catch (error) {
        console.error("Mermaid render failed:", error);
        if (!cancelled && containerRef.current) {
          containerRef.current.textContent = chart.trim();
          setReady(true);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [chart, nearViewport, reactId, resolvedTheme]);

  // A fixed-ratio frame reserves the diagram height before mermaid (the
  // heaviest client dependency on a post) decodes, so writing the SVG cannot
  // shift the article. Very tall diagrams scroll inside the frame.
  return (
    <div className="mermaid-frame my-6">
      <div
        ref={containerRef}
        className="mermaid overflow-x-auto not-prose"
        aria-label="Mermaid diagram"
        aria-busy={ready ? undefined : "true"}
      />
      {ready ? null : <div className="mermaid-skeleton skel-block" aria-hidden="true" />}
      <p className="sr-only" role="status">
        {ready ? "" : "正在渲染图表"}
      </p>
      <noscript>
        <p className="mermaid-fallback">图表需要 JavaScript 才能渲染。</p>
      </noscript>
    </div>
  );
}
