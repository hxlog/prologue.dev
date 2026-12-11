import { copy } from "../../../../data/copy.js";
import { notFound } from "next/navigation";
import dynamic from "next/dynamic";
import Link from "next/link";
import ResponsiveImage from "../../../components/responsive-image";
import { getPosts } from "../../../lib/content";
import { getCachedPost, getCachedPosts } from "../../../lib/content/cached";
import siteMetadata from "../../../../data/sitemetadata";
import { IMAGE_SIZES } from "../../../../generated/image-sizes.js";
import ScrollTopAndComment from "../../../components/scroll";
import TableofContent from "../../../components/toc";
import AboutMe from "../../../components/aboutme";
import TagChips from "../../../components/tag-chips";
import RelatedPosts from "../../../components/related-posts";
import ReadingProgress from "../../../components/reading-progress";
import { OptimizedHTMLRenderer } from "../../../components/optimized-html-renderer";
import RouteTransition from "../../../components/route-transition";
import { formatDate, readingTimeLabel } from "../../../lib/date";
import { absoluteUrl, buildMetadata, defaultOgImage } from "../../../lib/seo";
import JsonLd from "../../../components/json-ld";
import {
  blogPostingJsonLd,
  breadcrumbJsonLd,
} from "../../../lib/structured-data";

const Comments = dynamic(() => import("../../../components/comments"), {
  loading: () => <div className="h-32" aria-hidden />,
});

function slugOf(params) {
  const parts = params?.slug;
  return Array.isArray(parts) ? parts.join("/") : parts;
}

// Non-mutating: the loader returns the shared snapshot, which must not be
// sorted in place.
function getAdjacentPosts(posts, post) {
  const sorted = [...posts].sort(
    (a, b) => new Date(a.publishDate) - new Date(b.publishDate),
  );

  const currentIndex = sorted.findIndex(
    (p) => p.slugAsParams === post.slugAsParams,
  );
  const previousPost = currentIndex > 0 ? sorted[currentIndex - 1] : null;
  const nextPost =
    currentIndex < sorted.length - 1 ? sorted[currentIndex + 1] : null;

  const result = {};
  if (previousPost) {
    result.previousPostTitle = previousPost.title;
    result.previousPostSlug = previousPost.slugAsParams;
  }
  if (nextPost) {
    result.nextPostTitle = nextPost.title;
    result.nextPostSlug = nextPost.slugAsParams;
  }
  return result;
}

/** Params for the OG card: the fields the card renders, or nothing. */
function ogParamsFor(post) {
  return {
    title: post.title,
    date: post.publishDate,
    tags: post.tags || [],
    read: readingTimeLabel(post.readingTime),
  };
}

export async function generateMetadata(props) {
  const post = await getCachedPost(slugOf(await props.params));
  if (!post || post.draft === true) notFound();

  const description = post.description || siteMetadata.description;
  const image = post.image?.trim()
    ? {
        url: absoluteUrl(post.image.trim()),
        alt: post.imageDesc || copy.post.coverAlt(post.title),
      }
    : defaultOgImage(post.title, ogParamsFor(post));

  return buildMetadata({
    title: post.title,
    description,
    path: `/blog/${post.slugAsParams}`,
    type: "article",
    image,
    keywords: post.tags,
    article: {
      publishedTime: post.publishDate,
      modifiedTime: post.lastmod || post.publishDate,
      tags: post.tags,
      section: post.tags?.[0],
    },
    search: {
      type: "post",
      published: post.publishDate,
      updated: post.lastmod || post.publishDate,
      tags: post.tags,
      frontmatter: {
        ...(post.frontmatter || {}),
        readingTime: post.readingTime,
      },
    },
  });
}

export function generateStaticParams() {
  return getPosts().map((post) => ({
    slug: post.slugAsParams.split("/"),
  }));
}

/**
 * Shell first, article behind a boundary. The boundary is what keeps the route
 * prerenderable while `params` is still readable -- see lib/content/cached.js
 * for why the body render behind it is cached rather than repeated per request.
 */
/* Cache Components gates (Next 16.4).
   - instant = true: assert that a navigation into this route paints UI
     immediately. Validation runs in development and names the component that
     would block it; the build is unaffected.
   - ensureStatic = "shell": the App Shell for this route must stay prerendered
     at build time. It is a ratchet against a later change quietly turning the
     route request-rendered — the failure mode is a build error, not a slow
     page nobody measures. */

export default function PostPage({ params }) {
  // Fully static export: await the build-time data directly. A Suspense
  // fallback here can never stream from a server, it only hides the real
  // HTML inside a <template> until client JS swaps it in.
  return <PostView params={params} />;
}

async function PostView({ params }) {
  const post = await getCachedPost(slugOf(await params));
  if (!post || post.draft === true) {
    notFound();
  }

  const allPosts = await getCachedPosts();
  const adjacentPosts = getAdjacentPosts(allPosts, post);
  const { html, ...postMeta } = post;
  const postUrl = `/blog/${post.slugAsParams}`;

  const hasHero = Boolean(post.image?.trim());
  const hasDescription = Boolean(post.description);

  return (
    <>
      <RouteTransition>
        <ReadingProgress />
        <JsonLd data={blogPostingJsonLd(post)} />
        <JsonLd
          data={breadcrumbJsonLd([
            { name: copy.common.home, path: "/" },
            { name: copy.post.archive, path: "/blog" },
            { name: post.title, path: postUrl },
          ])}
        />

        <div className="page-enter gap-10 xl:grid xl:grid-cols-[minmax(0,1fr)_16rem]">
          <article className="prose mx-auto min-w-0 max-w-none py-8">
            <header className="not-prose">
              <div className="flex flex-wrap items-center gap-2 text-sm text-faint">
                <time dateTime={post.publishDate}>
                  {formatDate(post.publishDate)}
                </time>
                <span aria-hidden="true">·</span>
                <span>{copy.post.words(post.readingTime.words)}</span>
                <span aria-hidden="true">·</span>
                <span>{readingTimeLabel(post.readingTime)}</span>
              </div>

              <h1 className="mt-4 text-h1 font-semibold leading-tight tracking-tight text-foreground sm:text-display">
                {post.title}
              </h1>

              {hasDescription && (
                <p className="mt-3 text-lead text-muted">
                  {post.description}
                </p>
              )}

              {post.tags?.length ? (
                <div className="mt-4">
                  <TagChips tags={post.tags} />
                </div>
              ) : null}

              {hasHero ? (
                (() => {
                  // The cover is a content-hashed /static/ asset already sized and
                  // cached like the body images; ResponsiveImage serves an
                  // AVIF-first <picture> from the build-time variants, and the
                  // authored original stays available for download. The hero is
                  // above the fold, so it is eager, preloaded and high priority.
                  const heroSize = IMAGE_SIZES[post.image.trim()] || {};
                  return (
                    <ResponsiveImage
                      src={post.image.trim()}
                      width={heroSize.w || 1920}
                      height={heroSize.h || 1080}
                      alt={copy.post.coverAlt(post.title)}
                      loading="eager"
                      preload
                      fetchPriority="high"
                      dataOriginalSrc={post.image.trim()}
                      sizes="(min-width: 1280px) 896px, (min-width: 768px) 85vw, 100vw"
                      className="my-6 h-auto w-full rounded-card object-cover shadow-card"
                    />
                  );
                })()
              ) : null}
              {post.imageDesc ? (
                <p className="text-sm text-faint">{post.imageDesc}</p>
              ) : null}
            </header>

            <div data-search-content>
              <OptimizedHTMLRenderer htmlContent={html} />
            </div>

            {post.lastmod ? (
              <p className="mt-6 text-sm text-faint">
                {copy.post.updatedAt(formatDate(post.lastmod))}
              </p>
            ) : null}

            <div className="not-prose mt-10 flex flex-wrap items-center justify-between gap-4 border-t border-border pt-6 text-sm text-faint">
              <Link
                href={siteMetadata.copyrightUrl}
                target="_blank"
                className="transition-colors duration-(--duration-fast) hover:text-accent"
              >
                {siteMetadata.copyright}
              </Link>
              <Link
                href={`https://github.com/${siteMetadata.github}/${siteMetadata.siteRepo}/blob/master/data/content${post.urlslug}.md`}
                target="_blank"
                className="transition-colors duration-(--duration-fast) hover:text-accent"
              >
                {copy.post.viewOnGithub}
              </Link>
            </div>

            <Comments />

            <div className="not-prose">
              <RelatedPosts
                post={postMeta}
                allPosts={allPosts}
                excludeSlugs={[
                  adjacentPosts.previousPostSlug,
                  adjacentPosts.nextPostSlug,
                ].filter(Boolean)}
              />
            </div>

            <nav className="not-prose mt-10 flex flex-col justify-between gap-6 border-t border-border pt-6 sm:flex-row">
              {adjacentPosts.previousPostSlug ? (
                <Link
                  href={`/blog/${adjacentPosts.previousPostSlug}`}
                  className="group max-w-sm"
                >
                  <p className="text-xs uppercase tracking-wide text-faint">
                    {copy.post.prev}
                  </p>
                  <p className="mt-1 text-sm text-muted transition-colors duration-(--duration-fast) group-hover:text-accent">
                    {adjacentPosts.previousPostTitle}
                  </p>
                </Link>
              ) : (
                <span />
              )}
              {adjacentPosts.nextPostSlug ? (
                <Link
                  href={`/blog/${adjacentPosts.nextPostSlug}`}
                  className="group max-w-sm sm:text-right"
                >
                  <p className="text-xs uppercase tracking-wide text-faint">
                    {copy.post.next}
                  </p>
                  <p className="mt-1 text-sm text-muted transition-colors duration-(--duration-fast) group-hover:text-accent">
                    {adjacentPosts.nextPostTitle}
                  </p>
                </Link>
              ) : null}
            </nav>
          </article>

          {/* The TOC is the sticky element, not the whole column: the author
              card scrolls up out of the way and the outline stays pinned while
              the reader is in the article. It has to be a direct child of the
              aside (the grid row is full article height) — nested one level
              deeper, its sticky range would end at the card's bottom. */}
          <aside className="hidden xl:block">
            <div className="pt-10">
              <AboutMe />
            </div>
            <div className="sticky-below-nav toc-panel mt-10">
              <h2 className="section-label">{copy.post.toc}</h2>
              <div className="mt-3">
                <TableofContent headings={post.headings} />
              </div>
              <Link href="/" className="link mt-6 inline-block text-sm">
                {copy.post.backHome}
              </Link>
            </div>
          </aside>
        </div>
      </RouteTransition>

      <ScrollTopAndComment />
    </>
  );
}