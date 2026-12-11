import { copy } from "../../../data/copy.js";
import { getPosts } from "../../lib/content";
import { compareDesc } from "date-fns";
import PostsLayout from "./bloglistlayout";
import { getTagCounts, getSortedTags } from "../../lib/tag-counts";
import JsonLd from "../../components/json-ld";
import {
  breadcrumbJsonLd,
  collectionPageJsonLd,
} from "../../lib/structured-data";
import { absoluteUrl, buildMetadata, siteImage } from "../../lib/seo";
import siteMetadata from "../../../data/sitemetadata";

/* Static export (Next 16 output: "export").
   Every route is prerendered at build; `dynamic = "force-static"` documents
   that contract and fails the build if a later change reaches for a
   request-time API (cookies/headers/ISR) that export mode cannot support. */

export default function Blog() {
  // getPosts() re-reads when the content files change; copy before sorting,
  // since the array it returns is the shared snapshot.
  const posts = [...getPosts()].sort((a, b) =>
    compareDesc(new Date(a.publishDate), new Date(b.publishDate))
  );

  const page = siteMetadata.pages.archive;
  const url = absoluteUrl("/blog");
  return (
    <>
      <JsonLd
        data={collectionPageJsonLd({
          title: page.title,
          description: page.description,
          url,
          items: posts
            .filter((post) => post.draft !== true)
            .map((post) => ({ name: post.title, path: post.slug })),
        })}
      />
      <JsonLd
        data={breadcrumbJsonLd([
          { name: copy.common.home, path: "/" },
          { name: page.title, path: "/blog" },
        ])}
      />
      <PostsLayout
        posts={posts}
        tagCounts={getTagCounts()}
        sortedTags={getSortedTags()}
        title={page.title}
        subtitle={copy.common.postsCount(posts.filter((p) => p.draft !== true).length)}
      />
    </>
  );
}

export const metadata = buildMetadata({
  title: siteMetadata.pages.archive.title,
  description: siteMetadata.pages.archive.description,
  path: "/blog",
  type: "website",
  image: siteImage(siteMetadata.pages.archive.title),
  search: {
    type: "page",
    frontmatter: {
      title: siteMetadata.pages.archive.title,
      description: siteMetadata.pages.archive.description,
    },
  },
});
