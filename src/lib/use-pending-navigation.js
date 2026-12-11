"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";

/**
 * One navigation-intent detector shared by the global route skeleton and the
 * in-flow tag skeleton. Both used to carry their own copy of this ~110-line
 * predicate; divergence between them was a real source of bugs.
 *
 * The contract is deliberately narrow: a plain left click on a same-origin
 * anchor that moves to a different pathname (no modifier, download, target,
 * hash-only or same-path). A modal that swallows the click is ignored when the
 * delay expires, and the caller gets a plain hint object instead of a DOM node
 * so the anchor can unmount freely.
 */
const SHOW_DELAY_MS = 140;
const MAX_VISIBLE_MS = 8000;

export function normalizePath(pathname) {
  const trimmed = String(pathname || "").replace(/\/+$/, "");
  return trimmed || "/";
}

export function isTagPath(pathname) {
  const clean = normalizePath(pathname);
  return clean === "/tags" || clean.startsWith("/tags/");
}

function pendingTarget(event) {
  if (event.defaultPrevented || event.button !== 0) return null;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;

  const target = event.target;
  const anchor = target instanceof Element ? target.closest("a[href]") : null;
  if (!anchor) return null;
  if (anchor.hasAttribute("download")) return null;

  const anchorTarget = anchor.getAttribute("target");
  if (anchorTarget && anchorTarget !== "_self") return null;

  if (target instanceof Element) {
    const control = target.closest("button, input, select, textarea, [role='button']");
    if (control && control !== anchor && anchor.contains(control)) return null;
  }

  let url;
  try {
    url = new URL(anchor.getAttribute("href"), window.location.href);
  } catch {
    return null;
  }
  if (url.origin !== window.location.origin) return null;
  const to = normalizePath(url.pathname);
  const from = normalizePath(window.location.pathname);
  if (to === from) return null;
  return { from, to, anchor };
}

export function usePendingNavigation({
  shouldHandle = () => true,
  hintFor = () => null,
  delay = SHOW_DELAY_MS,
  maxVisible = MAX_VISIBLE_MS,
} = {}) {
  const pathname = usePathname();
  const [pending, setPending] = useState(null);
  const timerRef = useRef(null);
  const optionsRef = useRef({ shouldHandle, hintFor });
  useEffect(() => {
    optionsRef.current = { shouldHandle, hintFor };
  }, [shouldHandle, hintFor]);

  useEffect(() => {
    const onClick = (event) => {
      const target = pendingTarget(event);
      if (!target) return;
      if (!optionsRef.current.shouldHandle(target.from, target.to, event, target.anchor)) return;

      window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        // The URL moves together with the tree; if it already moved the
        // navigation is no longer pending.
        if (normalizePath(window.location.pathname) !== target.from) return;
        // A modal can swallow an internal link click (the /rss link in /about).
        if (document.querySelector('[aria-modal="true"], [role="dialog"]')) return;
        setPending({
          from: target.from,
          to: target.to,
          hint: optionsRef.current.hintFor(target.anchor, target.to),
        });
      }, delay);
    };

    document.addEventListener("click", onClick, true);
    return () => {
      window.clearTimeout(timerRef.current);
      document.removeEventListener("click", onClick, true);
    };
  }, [delay]);

  // The route committed: drop the stale pending state on the next tick. The
  // caller already stops painting when pathname !== pending.from.
  useEffect(() => {
    window.clearTimeout(timerRef.current);
    timerRef.current = null;
    const timeout = window.setTimeout(() => setPending(null), 0);
    return () => window.clearTimeout(timeout);
  }, [pathname]);

  useEffect(() => {
    const hide = () => {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
      setPending(null);
    };
    window.addEventListener("popstate", hide);
    window.addEventListener("pageshow", hide);
    return () => {
      window.removeEventListener("popstate", hide);
      window.removeEventListener("pageshow", hide);
    };
  }, []);

  useEffect(() => {
    if (!pending) return undefined;
    const timeout = window.setTimeout(() => setPending(null), maxVisible);
    return () => window.clearTimeout(timeout);
  }, [pending, maxVisible]);

  return { pending, pathname };
}
