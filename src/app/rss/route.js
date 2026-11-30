import { getFeedXml } from "../../lib/feed/cached";
import { finalizeRss } from "../../lib/feed/finalize";

// Feed content only changes on deploy; edge-cache for 10 minutes with
// background revalidation so readers always get a fast response. The XML is
// produced by getFeedXml(), which serialises the item list cached by
// getFeedItems() (one shared 'use cache' corpus for rss/atom/json) instead of
// re-rendering 65 bodies on every poll.
const CACHE_CONTROL = "public, max-age=0, must-revalidate";

export async function GET() {
  const xml = await getFeedXml("rss");

  return new Response(finalizeRss(xml), {
    headers: {
      "Content-Type": "application/rss+xml; charset=utf-8",
      "Cache-Control": CACHE_CONTROL,
    },
  });
}

// Static export: this handler reads no request data.
export const dynamic = "force-static";
