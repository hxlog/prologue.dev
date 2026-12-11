"use client";

import RouteSkeleton, { shapeFor } from "./loading/route-skeleton";
import {
  isTagPath,
  normalizePath,
  usePendingNavigation,
} from "../lib/use-pending-navigation";

/**
 * Client-navigation skeleton overlay.
 *
 * Every page of the static export is already in the browser, but clicking an
 * internal link still means the App Router has to fetch that route's small RSC
 * payload and swap the tree. Prefetched routes settle in a frame; an uncached
 * one can take a moment, and a click with no feedback reads as a dead click.
 *
 * The overlay shows after ~140 ms and is hidden by the render that commits the
 * next route, on popstate/pageshow, or by an 8 s safety valve. It is fixed
 * position, so covering/uncovering never shifts layout, and the inner markup is
 * the destination's own layout shape (see loading/route-skeleton.jsx) rather
 * than one generic stack.
 *
 * Tag -> tag navigation is handed to TagPendingProvider: /tags has a persistent
 * layout, so there the in-flow skeletons keep the sidebar alive and this
 * full-viewport overlay would hide it.
 */
export default function NavigationSkeleton() {
  const { pending, pathname } = usePendingNavigation({
    shouldHandle: (from, to) => !(isTagPath(from) && isTagPath(to)),
    hintFor: (anchor) => ({
      shape: anchor.dataset.skelShape || "",
      hero: anchor.dataset.skelHero === "true",
    }),
  });

  if (!pending || normalizePath(pathname) !== pending.from) return null;

  return (
    <>
      <div className="nav-skeleton" data-nav-skeleton="true" aria-hidden="true">
        <div className="shell nav-skeleton-inner">
          <RouteSkeleton shape={shapeFor(pending.to)} hint={pending.hint} />
        </div>
      </div>
      <p className="sr-only" role="status">
        正在加载页面
      </p>
    </>
  );
}
