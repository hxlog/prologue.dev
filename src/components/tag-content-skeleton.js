"use client";

import { CardSkeleton } from "./loading/skeleton-primitives";
import { useTagPending } from "./tag-pending";

// One page of cards (PostGrid's PAGE_SIZE). The real tag count is known from
// the pathname + tagCounts, so the skeleton never invents eight cards for a tag
// with one post.
const PAGE_SIZE = 8;

export function TagContentSkeleton({ count = 4 }) {
  const cards = Math.max(3, Math.min(Number(count) || 0, PAGE_SIZE));
  return (
    <div className="tag-content-skeleton-grid" aria-hidden="true">
      {Array.from({ length: cards }, (_, index) => (
        <CardSkeleton key={index} />
      ))}
    </div>
  );
}

/**
 * Content-column wrapper for the tag layout.
 *
 * The page slot (children) is the router's child segment, so it must stay
 * mounted across a tag switch. The skeleton is a sibling painted above the live
 * content, not a replacement for it. During SSR the pending flag is false, so
 * the exported HTML contains the real cards and no skeleton marker.
 */
export function TagContent({ children }) {
  const { pending, targetSlug, tagCounts } = useTagPending();

  return (
    <div className="relative" data-tag-content="true">
      {children}
      {pending ? (
        <div className="tag-content-skeleton" data-tag-content-skeleton="true" aria-hidden="true">
          <TagContentSkeleton count={targetSlug ? tagCounts[targetSlug] : 0} />
        </div>
      ) : null}
    </div>
  );
}
