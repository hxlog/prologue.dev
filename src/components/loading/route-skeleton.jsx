"use client";

import {
  AvatarSkeleton,
  Block,
  CardSkeleton,
  CodeSkeleton,
  Line,
  ListSkeleton,
  MediaSkeleton,
  QuoteSkeleton,
  TableSkeleton,
} from "./skeleton-primitives";

/**
 * Destination-shaped skeletons for the client-navigation overlay.
 *
 * The shapes use the SAME container classes as the real routes (prose measure,
 * archive grid, microblog timeline, card grid), so the overlay follows the
 * real layout at every breakpoint. The article body additionally decodes a
 * build-generated profile carried by the clicked card: paragraph/quote/media/
 * code/list blocks in the target post's order, with a canonical fallback.
 */

const ARTICLE_FALLBACK = [
  ["p", 3],
  ["q", 2],
  ["h2"],
  ["p", 3],
  ["m", "16x9"],
  ["p", 2],
  ["l", 3],
];

function parseProfile(shape) {
  if (!shape) return null;
  const [head, rest = ""] = String(shape).split("|");
  const blocks = rest
    .split(",")
    .filter(Boolean)
    .map((token) => {
      if (token === "h2" || token === "h3") return [token];
      const kind = token[0];
      const arg = token.slice(1);
      if (kind === "p" || kind === "q" || kind === "l" || kind === "t") {
        return [kind, Number(arg) || 1];
      }
      if (kind === "m") return ["m", arg || "16x9"];
      return [kind];
    });
  return { hero: head.startsWith("h"), heroRatio: head.slice(1) || "16x9", blocks };
}

function Chips({ count = 3 }) {
  return (
    <div className="flex flex-wrap gap-2">
      {Array.from({ length: count }, (_, index) => (
        <Block key={index} className="h-6 w-16 rounded-pill" />
      ))}
    </div>
  );
}

function CardGrid({ count = 4, columns = "sm:grid-cols-2" }) {
  return (
    <div className={"grid grid-cols-1 gap-4 " + columns} data-skel-anchor="cards">
      {Array.from({ length: count }, (_, index) => (
        <CardSkeleton key={index} />
      ))}
    </div>
  );
}

function ArticleAside() {
  return (
    <aside className="hidden xl:block" data-skel-anchor="aside">
      <div className="pt-10">
        <CardSkeleton />
      </div>
      <div className="mt-10 space-y-3">
        <Line className="text-title" widths={[30]} />
        <Line className="text-sm" widths={[94]} />
        <Line className="text-sm" widths={[82]} />
        <Line className="text-sm" widths={[88]} />
        <Line className="text-sm" widths={[72]} />
        <Line className="text-sm" widths={[56]} />
      </div>
    </aside>
  );
}

function ArticleBody({ blocks }) {
  return blocks.map(([kind, arg], index) => {
    if (kind === "q") {
      return <QuoteSkeleton key={index} lines={arg} className="my-6" />;
    }
    if (kind === "h2") {
      return (
        <Line key={index} block="h2" className="mt-8 text-h2" widths={[40]} />
      );
    }
    if (kind === "h3") {
      return (
        <Line key={index} block="h3" className="mt-6 text-title" widths={[34]} />
      );
    }
    if (kind === "m") {
      return <MediaSkeleton key={index} ratio={arg} className="my-6" />;
    }
    if (kind === "l") {
      return <ListSkeleton key={index} items={arg} className="my-5" />;
    }
    if (kind === "t") {
      return <TableSkeleton key={index} rows={arg} className="my-6" />;
    }
    if (kind === "c") {
      return <CodeSkeleton key={index} lines={4} className="my-6" />;
    }
    return (
      <Line
        key={index}
        block="p"
        className="mt-4 text-[1.0625rem]"
        lines={arg || 2}
        widths={[100, 94, 70]}
      />
    );
  });
}

function ArticleShape({ hint }) {
  const profile = parseProfile(hint?.shape);
  const blocks = profile?.blocks?.length ? profile.blocks : ARTICLE_FALLBACK;
  const hero = profile?.hero ?? hint?.hero === true;

  return (
    <div className="gap-10 xl:grid xl:grid-cols-[minmax(0,1fr)_16rem]">
      <article
        className="prose mx-auto w-full py-8"
        data-skel-anchor="content"
        data-skel-article="true"
      >
        <header data-skel-anchor="header">
          <div className="flex flex-wrap items-center gap-2">
            <Line className="text-sm" widths={[18]} />
            <Line className="text-sm" widths={[10]} />
            <Line className="text-sm" widths={[14]} />
          </div>
          <Line className="mt-4 text-h1 sm:text-display" lines={2} widths={[92, 58]} />
          <Line className="mt-3 text-lead" lines={2} widths={[88, 70]} />
          <div className="mt-4">
            <Chips count={3} />
          </div>
          {hero ? (
            <MediaSkeleton ratio={profile?.heroRatio || "16x9"} className="my-6" hero />
          ) : null}
        </header>
        <div className="mt-6" data-skel-blocks="true">
          <ArticleBody blocks={blocks} />
        </div>
      </article>
      <ArticleAside />
    </div>
  );
}

function PageShape({ about = false }) {
  return (
    <div className="gap-10 xl:grid xl:grid-cols-[minmax(0,1fr)_16rem]">
      <article
        className="prose mx-auto w-full py-8"
        data-skel-anchor="content"
        data-skel-page="true"
      >
        <header data-skel-anchor="header">
          <Line className="text-h1" widths={[55]} />
          <Line className="mt-2 text-lead" lines={2} widths={[82, 62]} />
          {about ? <AvatarSkeleton size={100} className="mx-auto my-5" /> : null}
        </header>
        <div className="mt-8" data-skel-blocks="true">
          <Line block="p" className="mt-4 text-[1.0625rem]" lines={3} widths={[100, 94, 70]} />
          <Line block="p" className="mt-4 text-[1.0625rem]" lines={3} widths={[100, 86, 62]} />
          <ListSkeleton items={4} className="my-6" />
          <Line block="p" className="mt-4 text-[1.0625rem]" lines={2} widths={[96, 64]} />
        </div>
      </article>
      <aside className="hidden xl:block" data-skel-anchor="aside">
        <div className="sticky-below-nav pt-12 space-y-3">
          <Line className="text-title" widths={[32]} />
          <Line className="text-sm" widths={[90]} />
          <Line className="text-sm" widths={[80]} />
          <Line className="text-sm" widths={[86]} />
        </div>
      </aside>
    </div>
  );
}

function HomeShape() {
  return (
    <>
      <section className="mx-auto max-w-3xl pt-16 pb-10" data-skel-anchor="header">
        <Line className="eyebrow" widths={[28]} />
        <Line className="mt-4 text-display" lines={2} widths={[86, 56]} />
        <Line className="mt-4 text-lead" lines={2} widths={[92, 66]} />
      </section>

      <div className="pt-8 lg:grid lg:grid-cols-[minmax(0,1fr)_18rem] lg:gap-10">
        <div className="min-w-0 pt-6" data-skel-anchor="content">
          <div className="flex justify-between gap-2 border-b border-border pb-2">
            <Block className="h-8 w-16 rounded-pill" />
            <Block className="h-8 w-16 rounded-pill" />
            <Block className="hidden h-8 w-16 rounded-pill md:block" />
            <Block className="hidden h-8 w-16 rounded-pill lg:block" />
          </div>
          <div className="mt-6">
            <CardGrid count={4} />
          </div>
        </div>
        <aside className="mx-auto w-full max-w-lg lg:mx-0" data-skel-anchor="aside">
          <div className="pt-10 space-y-4">
            <CardSkeleton />
            <CardSkeleton />
          </div>
        </aside>
      </div>
    </>
  );
}

function ArchiveShape() {
  return (
    <>
      <header className="pt-12" data-skel-anchor="header">
        <Line className="eyebrow" widths={[22]} />
        <Line className="mt-2 text-h1" widths={[42]} />
      </header>
      <div className="mt-8 lg:grid lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-10">
        <aside className="mb-8 lg:mb-0" data-skel-anchor="aside">
          <nav className="flex flex-wrap gap-1.5 lg:flex-col lg:gap-1">
            {Array.from({ length: 15 }, (_, index) => (
              <div
                key={index}
                className="flex h-8 w-[4.5rem] items-center justify-between gap-2 rounded-control px-2.5 md:w-20 lg:w-full"
              >
                <Block className="h-2.5 w-8" />
                <Block className="h-2 w-3" />
              </div>
            ))}
          </nav>
        </aside>
        <div className="min-w-0" data-skel-anchor="content">
          <CardGrid count={6} />
        </div>
      </div>
    </>
  );
}

function MicroblogShape() {
  return (
    <div className="mx-auto max-w-2xl py-8">
      <header data-skel-anchor="header">
        <Line className="eyebrow" widths={[18]} />
        <Line className="mt-2 text-h1" widths={[36]} />
        <Line className="mt-2 text-sm" lines={2} widths={[80, 54]} />
      </header>
      <div className="microblog-feed mt-8" data-skel-anchor="content">
        <section className="microblog-year">
          <span className="microblog-year-label" aria-hidden="true">
            <Line className="text-[1.5rem]" widths={[46]} />
          </span>
          <ol className="microblog-entries">
            {Array.from({ length: 3 }, (_, index) => (
              <li key={index} className="microblog-entry">
                <article className="microblog-card card card-interactive card-spotlight">
                  <div className="microblog-top">
                    <Block className="h-3 w-14" />
                    <span className="microblog-rule" aria-hidden="true" />
                  </div>
                  <div className="microblog-body">
                    <Line
                      className="microblog-text"
                      lines={3}
                      widths={[100, 96, 68]}
                    />
                  </div>
                </article>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  );
}

function LinksShape() {
  return (
    <div className="py-12">
      <header className="mx-auto max-w-2xl text-center" data-skel-anchor="header">
        <Line className="eyebrow mx-auto" widths={[20]} />
        <Line className="mx-auto mt-2 text-h1" widths={[46]} />
        <Line className="mx-auto mt-3 text-sm" lines={2} widths={[72, 56]} />
      </header>
      <div
        className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
        data-skel-anchor="content"
      >
        {Array.from({ length: 6 }, (_, index) => (
          <article
            key={index}
            className="card skel-card p-5 text-center"
            data-skel-anchor="card"
            aria-hidden="true"
          >
            <Block className="mx-auto mb-4 h-20 w-20 rounded-full" />
            <Line className="mx-auto text-lg" widths={[52]} />
            <Line className="mx-auto mt-2 text-sm" lines={2} widths={[82, 60]} />
          </article>
        ))}
      </div>
    </div>
  );
}

function FallbackShape() {
  return (
    <>
      <header className="pt-12" data-skel-anchor="header">
        <Line className="eyebrow" widths={[24]} />
        <Line className="mt-2 text-h1" widths={[48]} />
        <Line className="mt-2 text-sm" lines={2} widths={[76, 52]} />
      </header>
      <div className="mt-8" data-skel-anchor="content">
        <CardGrid count={4} />
      </div>
    </>
  );
}

export function shapeFor(pathname) {
  const clean = String(pathname || "/").replace(/\/+$/, "") || "/";
  if (clean === "/") return "home";
  if (clean === "/about") return "about";
  if (clean === "/ui") return "fallback";
  if (clean === "/blog") return "archive";
  if (clean.startsWith("/blog/")) return "article";
  if (clean === "/microblog") return "microblog";
  if (clean === "/links") return "links";
  if (clean === "/tags" || clean.startsWith("/tags/")) return "archive";
  return "page";
}

export default function RouteSkeleton({ shape = "fallback", hint = null }) {
  switch (shape) {
    case "home":
      return <HomeShape />;
    case "archive":
      return <ArchiveShape />;
    case "article":
      return <ArticleShape hint={hint} />;
    case "about":
      return <PageShape about />;
    case "page":
      return <PageShape />;
    case "microblog":
      return <MicroblogShape />;
    case "links":
      return <LinksShape />;
    default:
      return <FallbackShape />;
  }
}
