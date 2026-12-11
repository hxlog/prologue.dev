"use client";

import { createContext, useContext } from "react";

import { isTagPath, normalizePath, usePendingNavigation } from "../lib/use-pending-navigation";

/**
 * Pending state for tag -> tag navigations.
 *
 * /tags has a persistent layout, so switching tags only replaces the title and
 * the card column. The global fixed overlay is the wrong feedback here: it
 * hides the sidebar the reader is still using. This provider instead arms the
 * in-flow skeletons in tag-header.js and tag-content-skeleton.js, and
 * navigation-skeleton.js hands tag -> tag clicks over.
 *
 * The detector lives in usePendingNavigation, shared with the route overlay, so
 * the two cannot drift on modifier keys, downloads, target, nested buttons or
 * same-path/hash links.
 */
const TagPendingContext = createContext({ pending: false, targetSlug: null, tagCounts: {} });

export function useTagPending() {
  return useContext(TagPendingContext);
}

function slugFromPathname(pathname) {
  const prefix = "/tags/";
  if (!pathname || !pathname.startsWith(prefix)) return null;
  const rest = pathname.slice(prefix.length).replace(/\/+$/, "");
  if (!rest) return null;
  try {
    return decodeURIComponent(rest);
  } catch {
    return rest;
  }
}

export default function TagPendingProvider({ children, tagCounts = {} }) {
  const { pending, pathname } = usePendingNavigation({
    shouldHandle: (from, to) => isTagPath(from) && isTagPath(to),
  });
  const active = Boolean(pending && normalizePath(pathname) === pending.from);
  const value = {
    pending: active,
    targetSlug: active ? slugFromPathname(pending.to) : null,
    tagCounts,
  };
  return <TagPendingContext.Provider value={value}>{children}</TagPendingContext.Provider>;
}
