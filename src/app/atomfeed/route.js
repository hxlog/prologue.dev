import { getFeedXml } from "../../lib/feed/cached";
import { finalizeAtom } from "../../lib/feed/finalize";

const CACHE_CONTROL = "public, max-age=0, must-revalidate";

export async function GET() {
  const xml = await getFeedXml("atom");

  return new Response(finalizeAtom(xml), {
    headers: {
      "Content-Type": "application/atom+xml; charset=utf-8",
      "Cache-Control": CACHE_CONTROL,
    },
  });
}

// Static export: this handler reads no request data.
export const dynamic = "force-static";
