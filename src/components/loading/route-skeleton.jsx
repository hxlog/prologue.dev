/**
 * Route-shaped skeletons.
 *
 * The overlay used to paint one generic stack of bars and three cards on every
 * route, so a post, the archive and the two-column home page all got the same
 * shape. Each shape below reuses the real page's container classes and text
 * scale, and the bars use 1lh/1.15cap (see .skel-text in globals.css) so they
 * land on the same line pitch as the content they replace.
 *
 * Shapes are selected by the destination pathname; cards pass a few data-skel-*
 * hints through their link so an article skeleton can match the clicked card
 * (cover / title lines / description lines) without a second fetch.
 */

export function Line({ as: Tag = "div", lines = 1, widths = [100], className = "" }) {
  const style = { "--skel-lines": String(lines) };
  for (let index = 0; index < Math.min(widths.length, 3); index += 1) {
    style["--skel-w" + (index + 1)] = String(widths[index]) + "%";
  }
  return <Tag className={"skel-text " + className} style={style} aria-hidden="true" />;
}

function Block({ className = "" }) {
  return <div className={"skel-block " + className} aria-hidden="true" />;
}

export function CardSkeleton() {
  return (
    <article className="card skel-card p-5" data-skel-anchor="card" aria-hidden="true">
      <Line className="text-xs" widths={[36]} />
      <Line className="mt-2.5 text-lg" lines={2} widths={[96, 58]} />
      <Line className="mt-2 text-sm" lines={3} widths={[100, 92, 64]} />
      <div className="mt-auto pt-4">
        <Block className="h-6 w-16 rounded-pill" />
      </div>
    </article>
  );
}

function CardGrid({ count = 4 }) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2" data-skel-anchor="cards">
      {Array.from({ length: count }, (_, index) => (
        <CardSkeleton key={index} />
      ))}
    </div>
  );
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
          <nav className="sticky-below-nav flex flex-wrap gap-1.5 lg:flex-col lg:gap-1">
            {Array.from({ length: 10 }, (_, index) => (
              <Block key={index} className="h-8 w-full rounded-control" />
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

function ArticleShape({ hint }) {
  const hero = hint && hint.hero === true;
  return (
    <div className="gap-10 xl:grid xl:grid-cols-[minmax(0,1fr)_16rem]">
      <article className="mx-auto min-w-0 max-w-[65ch] py-8" data-skel-anchor="content">
        <header data-skel-anchor="header">
          <div className="flex flex-wrap items-center gap-2">
            <Line className="text-sm" widths={[18]} />
            <Line className="text-sm" widths={[12]} />
          </div>
          <Line className="mt-4 text-h1 sm:text-display" lines={2} widths={[92, 60]} />
          <Line className="mt-3 text-lead" lines={2} widths={[88, 70]} />
          <div className="mt-4">
            <Chips count={3} />
          </div>
          {hero ? <Block className="my-6 aspect-[16/9] w-full rounded-card shadow-card" /> : null}
        </header>
        <div className="mt-6 space-y-4">
          <Line className="text-base" lines={3} widths={[100, 96, 72]} />
          <Line className="text-base" lines={4} widths={[100, 94, 98, 64]} />
          <Line className="text-base" lines={2} widths={[96, 58]} />
          <Line className="text-base" lines={3} widths={[100, 90, 70]} />
        </div>
      </article>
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
    </div>
  );
}

function PageShape() {
  return (
    <div className="gap-10 xl:grid xl:grid-cols-[minmax(0,1fr)_16rem]">
      <article className="mx-auto min-w-0 max-w-[65ch] py-8" data-skel-anchor="content">
        <header data-skel-anchor="header">
          <Line className="text-h1" widths={[55]} />
          <Line className="mt-2 text-lead" lines={2} widths={[80, 60]} />
        </header>
        <div className="mt-8 space-y-4">
          <Line className="text-base" lines={3} widths={[100, 94, 70]} />
          <Line className="text-base" lines={4} widths={[100, 96, 90, 62]} />
          <Line className="text-base" lines={4} widths={[100, 92, 98, 58]} />
          <Line className="text-base" lines={2} widths={[96, 64]} />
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

function MicroblogShape() {
  return (
    <div className="mx-auto max-w-2xl py-8">
      <header data-skel-anchor="header">
        <Line className="eyebrow" widths={[18]} />
        <Line className="mt-2 text-h1" widths={[36]} />
        <Line className="mt-2 text-sm" lines={2} widths={[80, 54]} />
      </header>
      <div className="mt-8 space-y-8" data-skel-anchor="content">
        {Array.from({ length: 3 }, (_, index) => (
          <div key={index} className="flex gap-4">
            <div className="w-12 shrink-0">
              <Line className="text-sm" widths={[70]} />
            </div>
            <div className="min-w-0 flex-1 space-y-3">
              <Block className="h-4 w-24 rounded-pill" />
              <CardSkeleton />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function LinksShape() {
  return (
    <div className="py-12">
      <div className="mx-auto w-40" data-skel-anchor="header">
        <Line className="eyebrow" widths={[20]} />
      </div>
      <Line className="mx-auto mt-2 text-h1" widths={[30]} />
      <Line className="mx-auto mt-3 text-sm" lines={2} widths={[62, 40]} />
      <div className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3" data-skel-anchor="content">
        {Array.from({ length: 6 }, (_, index) => (
          <article key={index} className="card skel-card p-6 text-center" data-skel-anchor="card" aria-hidden="true">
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
