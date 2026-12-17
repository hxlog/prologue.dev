import Card from "./card";

/**
 * Complete card grid for /blog and /tags/*.
 *
 * Receives SLIM post objects from a server component (never full content
 * documents) so the RSC payload stays small. Search used to live here too; it
 * is now the navbar dialog (server-side, full text), so this grid is display
 * only and no longer downloads a search index.
 *
 * Every matching post is rendered into the static HTML. The old client-side
 * "load more" state started at eight cards, which hid the rest of the archive
 * from crawlers and no-JS readers; /blog is the complete index, so it must not
 * depend on hydration or a click to expose its links.
 */
export default function PostGrid({ posts, className = "" }) {
  return (
    <div className={className}>
      <div className="min-h-[40vh]">
        {posts.length > 0 ? (
          <div className="grid gap-4 md:grid-cols-2">
            {posts.map((post) => (
              <Card
                key={post.slug}
                slug={post.slug}
                title={post.title}
                description={post.description}
                publishDate={post.publishDate || post.date}
                tags={post.tags}
                readingTime={post.readingTime}
                skeletonShape={post.skeletonShape}
              />
            ))}
          </div>
        ) : (
          <p className="py-10 text-center text-sm text-muted">暂无文章</p>
        )}
      </div>
    </div>
  );
}
