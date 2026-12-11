import { copy } from "../../../data/copy.js";
import fs from "fs";
import path from "path";
import { parse } from "yaml";
import FriendLinks from "../../components/friendlinks";
import PageTransition from "../../components/page-transition";
import RouteTransition from "../../components/route-transition";
import { getRotationOffset } from "../../lib/rotation";
import JsonLd from "../../components/json-ld";
import {
  breadcrumbJsonLd,
  collectionPageJsonLd,
} from "../../lib/structured-data";
import { absoluteUrl, buildMetadata, defaultOgImage } from "../../lib/seo";
import siteMetadata from "../../../data/sitemetadata";

export async function generateMetadata() {
  return buildMetadata({
    title: siteMetadata.pages.links.title,
    description: siteMetadata.pages.links.description,
    path: "/links",
    type: "website",
    image: defaultOgImage(siteMetadata.pages.links.heading),
    search: {
      type: "page",
      frontmatter: {
        title: siteMetadata.pages.links.title,
        description: siteMetadata.pages.links.description,
      },
    },
  });
}

/* Static export (Next 16 output: "export").
   Every route is prerendered at build; `dynamic = "force-static"` documents
   that contract and fails the build if a later change reaches for a
   request-time API (cookies/headers/ISR) that export mode cannot support. */

export default async function LinksPage() {
  const filePath = path.join(process.cwd(), "data", "links.yaml");
  const links = fs.readFileSync(filePath, "utf8");
  const data = parse(links);

  /* Rotate the grid server-side rather than shuffling it after mount: see
     lib/rotation.js. A post-hydration shuffle is a layout shift by
     construction. */
  const offset = await getRotationOffset(data.length);
  const friends = offset ? [...data.slice(offset), ...data.slice(0, offset)] : data;

  const page = siteMetadata.pages.links;
  const url = absoluteUrl("/links");

  return (
    <RouteTransition>
      <JsonLd
        data={collectionPageJsonLd({
          title: page.heading,
          description: page.description,
          url,
          about: false,
          items: friends.map((friend) => ({
            name: friend.name,
            path: friend.blog_url,
          })),
        })}
      />
      <JsonLd
        data={breadcrumbJsonLd([
          { name: copy.common.home, path: "/" },
          { name: page.heading, path: "/links" },
        ])}
      />
      <PageTransition>
        <FriendLinks friends={friends} />
      </PageTransition>
    </RouteTransition>
  );
}
