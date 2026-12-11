# Next.js 16 App Router correctness audit — prologue.dev

- **Area:** Next.js 16.4.5 App Router correctness under `output: "export"` (routes, metadata, RSC boundaries, export-mode legality).
- **Mode:** read-only. No source file, config, lockfile or build script was modified; `git status --porcelain` is empty after the audit. The only file written is this one.
- **Build inspected:** the existing `out/` export, built 2026-12-11 11:48 (current HEAD), served by a throwaway static file server on `127.0.0.1:47831` (no `_headers`, no Worker) and driven with Playwright Chromium 159. Test conditions are production-shaped: the export is what production ships; only the Cloudflare header layer is absent.
- **Docs read:** `node_modules/next/dist/docs/01-app/**` (static-exports, output, route segment config `instant`/`ensureStatic`/`dynamicParams`, sitemap, prefetching/prefetchInlining, Link, lazy-loading) plus Cloudflare `html_handling`/`not_found_handling` docs.
- **Verdict:** 0 P0, 0 P1, 3 P2, 6 P3. Export-mode legality is clean; the three dynamic routes are complete; no `next/image`, no request-time APIs, no `headers()`/`cookies()`/`searchParams`, no `prefetch={true}`. The real issues are one latent draft-content leak, one social-card image-format bug, and a measured prefetch/image-preload cost. Dead code and duplicated logic are listed separately and are not counted as severities.

## Findings (by severity)

| # | Sev | One-line | Primary location |
|---|-----|----------|------------------|
| 1 | P2 | Home page serialises all posts, including `draft: true`, into a Client Component prop, so draft metadata lands in the public HTML/RSC | `src/app/page.js:25-36` to `src/components/articles.js` |
| 2 | P2 | Posts whose cover is AVIF (3 of 16) publish `og:image`/`twitter:image` as `.avif`, a format X/Facebook/LinkedIn preview crawlers do not accept | `src/app/blog/[...slug]/page.js:75-80` |
| 3 | P2 | Default prefetch adopts the destination post hero `<link rel=preload as=image>`; archive/tag pages download 21–120 KB of images they never render (measured, Chrome warns) | `src/components/responsive-image.jsx:76-105`, `src/app/blog/[...slug]/page.js:191-214` |
| 4 | P3 | Cache Components comment blocks claim `instant`/`ensureStatic` exports that do not exist and cannot run under `output: export`; several `use cache` comments are also stale | 6 page files plus `lib/rotation.js`, `lib/site-year.js`, `sitemap.js`, `rss/route.js` |
| 5 | P3 | No `app/not-found.js`, so the 404 is the default English 404 page on a Chinese site | `out/404.html`, `src/app/` |
| 6 | P3 | `app/error.js` renders a second `<main>` inside the root layout `<main id="content">` (two visible main landmarks) | `src/app/layout.js:97`, `src/app/error.js:30` |
| 7 | P3 | Two byte-identical app-file icons emit two `<link rel="icon">`; `/favicon.svg` ships but is never linked | `src/app/favicon.ico` plus `src/app/icon.ico`, `public/favicon.svg` |
| 8 | P3 | Markdown pages ignore `draft` while posts honour it; `llms.js` filters draft pages but the sitemap and the page route publish them | `src/app/[...slug]/page.js:93-95`, `src/lib/llms.js:10-12`, `src/app/sitemap.js:79-81` |
| 9 | P3 | `dynamicParams` is not pinned to `false` on the three dynamic routes, although the export docs list `dynamicParams: true` as unsupported | `src/app/blog/[...slug]/page.js`, `src/app/tags/[...slug]/page.js`, `src/app/[...slug]/page.js` |

---

## P2-1 — Home page ships draft posts to the browser

**Severity:** P2 (latent: 0 draft posts exist today, so nothing is leaking now; the mechanism is a CMS data leak the moment one is drafted).

**Where:** `src/app/page.js:25-36` maps every post returned by `getPosts()`; `src/components/articles.js:21-33` is a Client Component that filters `a.draft` after the data was already serialised.

**What is wrong:** The home page is the only post-list surface that does not filter drafts on the server. `/blog` and `/tags/*` both project to a slim object server-side and drop drafts before the value crosses into a Client Component (`src/app/blog/bloglistlayout.js:23-32`, `src/app/tags/[...slug]/page.js:85-94`). The home page instead passes the entire array to `<Articles articles={posts}>`, which is a Client Component, so props are serialised into the RSC payload embedded in `out/index.html`. A `draft: true` post title, description, date, tags and slug would therefore be readable in the public homepage HTML even though the card is filtered out of the DOM.

**Evidence:**

```js
// src/app/page.js:25-36
const posts = [...getPosts()]
  .sort(...)
  .map((post) => ({ title: post.title, description: post.description,
    draft: post.draft, featured: post.featured, slug: post.slug,
    tags: post.tags, publishDate: post.publishDate,
    readingTime: readingTimeLabel(post.readingTime), }));
// ... <Articles articles={posts} topTags={topTags} />
```

```js
// src/components/articles.js:26,32
articles.filter((a) => a.featured && !a.draft)
articles.filter((a) => !a.draft && !featuredSlugs.has(a.slug))
```

`draft` is a real per-document field with a `false` default (`src/lib/content/load.js:133-144,207`); feeds, sitemap, llms and tag-counts all filter it (`src/lib/feed/build-feed.js:94`, `src/lib/tag-counts.js:16`). `grep "^draft:" data/content` currently returns 0 files, so the leak is latent rather than live. The `draft` key also adds a pointless field to the serialised payload of all 65 published posts.

**Fix:** filter on the server and stop shipping the flag:

```js
const posts = [...getPosts()]
  .filter((post) => post.draft !== true)
  .sort(...)
  .map((post) => ({ /* ... minus draft ... */ }));
```

Then remove the `!a.draft` checks from `articles.js`, where `a.draft` becomes impossible.

**Risk of fix:** low. The home page would stop rendering drafts exactly as `/blog` already does; the only behavioural change is that a drafted post disappears from the homepage tabs immediately, which is the intended draft semantics. No test asserts otherwise (the e2e suite does not create drafts).

---

## P2-2 — AVIF covers become the social preview image

**Severity:** P2.

**Where:** `src/app/blog/[...slug]/page.js:70-105`; `generateMetadata` builds the image descriptor from `post.image` verbatim (lines 75-80), and the descriptor feeds `openGraph.images` and `twitter.images` through `src/lib/seo.js:137-186`. The JSON-LD path (`src/lib/structured-data.js:68-75`) and the image sitemap (`src/app/sitemap.js:46-59`) also reuse the cover.

**What is wrong:** The image pipeline recompressed some covers to AVIF, and the metadata uses the authored cover file as-is. AVIF is not a format accepted by the major link-preview crawlers: the X card documentation lists JPG/PNG/WEBP/GIF, the Facebook crawler accepts JPEG/PNG/GIF, and LinkedIn and Slack unfurlers are similar. A post whose cover is `.avif` therefore has a valid-looking `og:image` that most platforms fail to render, so the post shares without a card image. The same applies to `twitter:image` and, for rich results, to `BlogPosting.image` in JSON-LD.

**Evidence:** 3 of the 16 posts with an `image:` frontmatter field use `.avif` (`IMG_20251007_140841-0ee8ffea.avif`, `deepseek-token-bill-220610-779e93a6.avif`, `assets_return_chart-aa1e660c.avif`), and 1 uses `.webp`; the remaining 12 are JPEG/PNG. Rendered output for one of them:

```html
<!-- out/blog/2026-how-do-i-use-deepseek-harness.html -->
<meta property="og:image" content="https://prologue.dev/static/opt/deepseek-token-bill-220610-779e93a6.avif"/>
<meta name="twitter:image" content="https://prologue.dev/static/opt/deepseek-token-bill-220610-779e93a6.avif"/>
```

The site already generates a 1200x630 PNG card for every cover-less post (`defaultOgImage` resolves to `/og/post-<slug>.png?v=5`), so a platform-safe fallback exists for exactly these posts. The homepage, archive and static-route cards are safe because `siteImage()` resolves to `cover.png`.

**Fix:** in `generateMetadata` (and symmetrically in `blogPostingJsonLd` and the sitemap image choice), treat formats the crawlers do not accept as cover-less:

```js
const cover = post.image?.trim();
const platformSafe = cover && !/\.(avif|webp)$/i.test(cover.split("?")[0]);
const image = platformSafe ? { url: absoluteUrl(cover), alt: ... }
                       : defaultOgImage(post.title, ogParamsFor(post));
```

Alternatively emit a JPEG/PNG derivative next to each AVIF cover in `scripts/build-image-variants.mjs` and point metadata at it. The in-page `<picture>` can keep the AVIF hero.

**Risk of fix:** low. Only the social/JSON-LD image changes for 4 posts or fewer; the rendered hero and the lightbox are untouched. `defaultOgImage` already carries the post key, title, date and tags, so the card looks intentional. Watch the OG-key contract in `src/lib/og/keys.js`: a card already exists for every post.

---

## P2-3 — Prefetch downloads hero images for pages the reader never opens

**Severity:** P2 (measured resource waste with a console warning; may be partly intentional prefetch warm-up — see the counter-argument).

**Where:** the post hero renders an explicit `<link rel="preload" as="image">` inside the page tree (`src/components/responsive-image.jsx:76-105`, used at `src/app/blog/[...slug]/page.js:191-214`). Default `<Link>` prefetch of a static route fetches the full route payload (`node_modules/next/dist/docs/01-app/03-api-reference/02-components/link.md:302`: "For static routes, the full route will be prefetched (including all its data)"), and that payload embeds the preload link as a React resource.

**What is wrong:** When a card for a cover-bearing post enters the viewport on an archive or tag page, the router prefetches the post payload; React registers the embedded image preload against the current document, and the browser downloads the hero image for a page the reader has not opened. `/blog` and every `/tags/*` page therefore fetch hero images that appear nowhere in their own DOM, and Chrome logs a preloaded-but-not-used warning.

**Evidence (measured twice, fresh document loads):**

- `GET /tags/Finance` (Playwright, no navigation afterwards) fetched:
  - `/static/variants/04618cf6463e-267.avif` — 8,110 B
  - `/static/variants/35b5e7eb2a9a-1080.avif` — 51,132 B
  - `/static/variants/dd408513c94b-1080.avif` — 60,409 B
  - total 119,651 B of images that are not present on the page. The console showed 3 matching warnings:

```text
[3263ms] [WARNING] The resource http://127.0.0.1:47831/static/variants/dd408513c94b-1080.avif
was preloaded using link preload but not used within a few seconds from the window load event.
@ http://127.0.0.1:47831/tags/Finance
```

- `GET /blog` fetched `/static/variants/ee2ccc006d1b-1080.avif` (21,126 B) with `referer: /blog` and produced the same warning. The live head then contained a hoisted `<link rel="preload" as="image">` with `href: null` and the post hero `imagesrcset`.
- The mechanism is visible in the payload: `out/blog/2026-how-do-i-use-deepseek-harness/__next.blog.$c$slug.__PAGE__.txt` contains `[["$","link",null,{"rel":"preload","as":"image",...,"imageSrcSet":"/static/variants/ee2ccc006d1b-480.avif 480w, ..."}]]`, and the prefetch request headers for that file are `next-router-prefetch: 1` and `next-router-segment-prefetch: /blog/$c$slug/__PAGE__`.

**Counter-argument (falsification attempt):** the prefetched payload exists so navigation is instant, and warming the destination LCP image is arguably a feature; a click reuses the bytes. It is only waste for readers who never click that card. The cost is bounded (one image per visible cover-bearing card; 50 of 65 posts have no cover, per CLAUDE.md).

**Fix options (in order of preference):**

1. Accept and document it in CLAUDE.md as the price of the measured hero preload (the preload was kept because removing it regressed hero request start from 200 ms to 557 ms). No code change.
2. Scope the preload so it is not part of the prefetchable payload, for example by emitting it from the document head at build time instead of from the React tree. There is no supported App Router metadata field for a `<link>`, so this needs a custom head injection or accepting option 1.
3. Tune prefetch for cover-bearing cards: `prefetch={false}` disables both viewport and hover prefetch in the App Router (`link.md:304`), so this trades instant navigation for the bytes. Measure before adopting.

**Risk of fix:** option 1 none; option 2 medium (head injection is a new mechanism in a static export); option 3 medium (navigation regression, which the repo explicitly warns about).

---

## P3-1 — Stale Cache Components comments describe exports that do not exist

**Where:** an identical comment block in `src/app/page.js:13-20`, `src/app/blog/page.js:13-20`, `src/app/blog/[...slug]/page.js:119-126`, `src/app/[...slug]/page.js:61-68`, `src/app/links/page.js:33-40` and `src/app/microblog/page.js:42-49`, plus the "Shell first, article behind a boundary" claim at `src/app/blog/[...slug]/page.js:114-118` (there is no boundary: `PostPage` is a pass-through).

**What is wrong:** The comments state that these routes assert `export const instant = true` and `export const ensureStatic = "shell"`. Neither export exists anywhere in `src/` (0 grep hits). Worse, restoring them per the comment would break the build: the Next docs state that `instant` only works when `cacheComponents` is enabled (`instant.md`) and that `ensureStatic` only works when `cacheComponents` is enabled and the build fails otherwise (`ensureStatic.md`). CLAUDE.md correctly says Cache Components and PPR are removed for `output: "export"`, so the comment blocks are a trap for the next maintainer.

**Evidence:** grepping `src/` for `instant` or `ensureStatic` exports returns 0 hits, and the only route segment config present is `export const dynamic = "force-static"` in the route handlers and sitemap.

**Also stale:** `src/app/sitemap.js:32-33` (claims a `use cache` scope), `src/app/rss/route.js:6-8` (claims a shared `use cache` corpus), `src/lib/feed/build-feed.js:79,83`, `src/lib/rotation.js:12-15` (claims the clock read lives inside a `use cache` scope) and `src/lib/site-year.js:8-16`. None of those files contains a `use cache` directive; the real mechanism is a production-only module memo (`src/lib/content/cached.js`, `src/lib/feed/cached.js`) plus plain build-time reads.

**Fix:** delete the comment blocks (or replace them with a short "fully prerendered by `generateStaticParams` and `output: export`; no request-time APIs") and correct the `use cache` claims to name the actual memo. **Risk:** none; comments only.

---

## P3-2 — No custom `not-found.js`; the 404 is the stock English page

**Where:** `src/app/` has `error.js`, `global-error.js`, `layout.js` and `page.js` but no `not-found.js`. `out/404.html` (327,790 B, identical hash to `out/_not-found.html`) is what Workers `not_found_handling: "404-page"` serves.

**What is wrong:** For a Chinese blog, a 404 — including the `notFound()` paths for an unknown tag and a draft post — is the stock Next page: title `404: This page could not be found.`, English copy, no link back to the archive. The site chrome is present, so it is not broken, only off-brand and unhelpful; there is no route back to the content.

**Evidence:** `out/404.html` contains `This page could not be found`, `槐序的序章` and `class="glass-header"`. `notFound()` is called from all three dynamic routes (`src/app/tags/[...slug]/page.js:73`, `src/app/blog/[...slug]/page.js:72,137`, `src/app/[...slug]/page.js:32,95`).

**Fix:** add `src/app/not-found.js` as a Server Component with Chinese copy and links to `/` and `/blog`; `next build` regenerates `out/404.html` from it. **Risk:** low. The page must stay dependency-free (no content reads) and note that the 404 already ships the inlined CSS.

---

## P3-3 — Nested `<main>` in the root error boundary

**Where:** `src/app/layout.js:97` renders `<main id="content">{children}</main>`; `src/app/error.js:30` renders another `<main>` for the error UI. `error.js` is a child of the root layout, so its `<main>` nests inside the layout `<main>`.

**What is wrong:** HTML allows only one visible `<main>` landmark per document; assistive technology and validators see two nested main landmarks. `global-error.js` correctly replaces the whole document, so the issue is only `error.js`.

**Fix:** use `<div>` (or `<section>` with an `aria-labelledby` heading) in `error.js`. **Risk:** none; the class names carry the styling.

---

## P3-4 — Duplicate icon links and an unreferenced SVG icon

**Where:** `src/app/favicon.ico` and `src/app/icon.ico` both exist and are byte-identical (25,931 B each); `public/favicon.svg` also ships. `src/app/layout.js` sets no `metadata.icons`, so the head comes entirely from the file conventions.

**What is wrong:** `out/index.html` contains two icon links for the same 256x256 ICO:

```html
<link rel="icon" href="/favicon.ico?favicon.2vob68tjqpejf.ico" sizes="256x256" type="image/x-icon"/>
<link rel="icon" href="/icon.ico?icon.2vob68tjqpejf.ico" sizes="256x256" type="image/x-icon"/>
```

and `/favicon.svg` is never linked (it is only mentioned by generated `data/image-sizes.js` and `data/route-manifest.js`), so it is dead weight in the asset version.

**Fix:** delete one of `icon.ico`/`favicon.ico` (keep `favicon.ico`, which is also the implicit browser fallback request) and either declare the SVG through `metadata.icons` (modern browsers prefer it) or delete `public/favicon.svg`. **Risk:** low; verify the deploy still serves `/favicon.ico`, which is a generated app-file asset rather than a `public/` file.

---

## P3-5 — Draft semantics differ between posts and pages

**Where:** `src/app/[...slug]/page.js:93-95` never checks `page.draft`; `src/lib/llms.js:10-12` filters pages with `page.draft !== true`; `src/app/sitemap.js:79-81` pushes every page unfiltered. Posts do the opposite: `src/app/blog/[...slug]/page.js:72,137` 404s a draft and the sitemap excludes it (`src/app/sitemap.js:37`).

**What is wrong:** A `draft: true` markdown page would be published (HTML plus sitemap) but omitted from `/llms.txt`, so the same flag yields three different answers. No page currently sets `draft` (grep returns 0), so this is latent.

**Fix:** pick one contract. The cheap one is "pages cannot be drafted": delete the filter in `llms.js` or delete the branch, and keep the sitemap and route behaviour. The symmetric one is to call `notFound()` for draft pages in `[...slug]` and filter them from the sitemap. **Risk:** low either way.

---

## P3-6 — `dynamicParams` is not pinned on the three dynamic routes

**Where:** `src/app/blog/[...slug]/page.js:108-112`, `src/app/tags/[...slug]/page.js:35-37` and `src/app/[...slug]/page.js:50-54` all export `generateStaticParams()` and none sets `export const dynamicParams = false`.

**What is wrong:** The static-export docs list "Dynamic Routes with `dynamicParams: true`" as unsupported, and the default is `true`. The build succeeds because only the generated params are emitted and everything else 404s, but the export contract is implicit, and one `generateStaticParams` regression would surface as a runtime assumption rather than a build error. `dynamicParams = false` is the documented way to encode that only these paths exist.

**Fix:** add `export const dynamicParams = false;` to the three route files (a no-op for the generated set) and to any future param route. **Risk:** none; verify the build still emits the same 65/15/1 HTML files, which it will.

---

## Dead code

| Item | Location | Evidence |
|------|----------|----------|
| `getPost()` and `getPage()` | `src/lib/content/load.js:349-355`, re-exported by `src/lib/content/index.js` and `src/lib/content/standalone.js` | repo-wide grep finds no caller outside their definitions |
| `getAllPostsWithBody()` | `src/lib/content/load.js:368-375` plus re-exports | no caller; `src/lib/feed/build-feed.js:81` states that the feed deliberately does not call it. CLAUDE.md still says the feeds use it, which is doc drift |
| `PostsLayout` `activeTag` prop and its active branch | `src/app/blog/bloglistlayout.js:19,43-45,60-69` | the only caller `src/app/blog/page.js:49-55` never passes `activeTag`, so the `tagLabel(activeTag)` span, the `active` calculation and `aria-current` are unreachable; `/tags/*` has its own layout |
| `PostPage` pass-through | `src/app/blog/[...slug]/page.js:128-133` | renders only `<PostView params={params}/>`, with a "behind a boundary" comment that no longer matches the code |
| `public/favicon.svg` | `public/favicon.svg` | not linked from any head (see P3-4) |
| Second icon file | `src/app/icon.ico` | byte-identical to `src/app/favicon.ico` (see P3-4) |

Not dead (verified): every apparently unreferenced lazy panel is reached through `import()` (`agent-entry-panel`, `email-modal-panel`, `giscus-embed`, `lightbox-viewer`, `mobile-nav-panel`, `rss-modal-panel`, `search-dialog-panel`), and `src/lib/content/standalone.js` plus `src/lib/og/render.js` are imported by `scripts/`. `data/route-manifest.js` is a documented leftover in CLAUDE.md and is not reported.

## Duplicated logic that should be shared

1. **Pending-navigation detection is duplicated almost line-for-line** between `src/components/navigation-skeleton.js:38-172` and `src/components/tag-pending.js:31-166`: `normalizePath`, `isTagPath`, the capture-phase click qualifier (button/modifier/target/download/control-inside-anchor checks), the same `SHOW_DELAY_MS = 140`, `MAX_VISIBLE_MS = 8000`, the same popstate/pageshow handlers and safety valve. A shared `usePendingNavigation()` hook (or `lib/nav-intent.js`) would remove roughly 130 duplicated lines and keep the two behaviours from drifting; they already have to be changed together.
2. **Tag-sidebar markup is duplicated** between the server `PostsLayout` (`src/app/blog/bloglistlayout.js:53-82`) and the client `TagSidebar` (`src/components/tag-sidebar.js:36-66`) — same classes, same `prefetch={false}`, same `aria-label` formula, different active-state source. One component fed by props (active tag optional) would keep `/blog` and `/tags` identical.
3. **The post-to-card projection is written four times** with slightly different fields: `src/app/blog/bloglistlayout.js:23-32`, `src/app/tags/[...slug]/page.js:85-94`, `src/app/page.js:27-36` and `src/components/articles.js:135-144`. One `toCardPost(post)` in `src/lib` removes the risk of a new field being added in three of four places.
4. **The latest-date reduce is duplicated** in `src/app/sitemap.js:39-42` (all posts) and `:84-89` (per tag). A shared `newestPostDate(posts)` helper, or computing the per-tag maximum once, would avoid the copy.

## Best-practice deviations (not bugs)

- **`next/link` for external URLs:** `src/components/footer.js:26,30` and `src/app/blog/[...slug]/page.js:231-244`. `Link` works for external hrefs, but the App Router docs recommend a plain anchor because no prefetch or route semantics apply; the router interception is dead work. Those `target="_blank"` links also lack `rel="noopener noreferrer"`; modern browsers imply `noopener`, so this is hardening only.
- **`metadata.generator = "Next.js"`** (`src/app/layout.js:46`) duplicates the meta tag Next already emits. Verified: `<meta name="generator" content="Next.js"/>` appears once.
- **404/document weight:** `out/404.html` is 327,790 B (identical to `_not-found.html`) because `experimental.inlineCss` writes the full stylesheet into every HTML document and the root RSC payload is inlined. A 404 does not need the app-shell payload; a custom `not-found.js` cannot avoid this, but if the default page weight ever matters, check these bytes against `yarn budget:export`.
- **`generateMetadata` is not free in dev:** `getCachedPost`/`getCachedPage` render the Shiki body and the memo is production-only (`src/lib/content/cached.js:14`), so in dev each of `generateMetadata`, `PageBody`/`PostView` and (for pages) `PageToc` re-renders the body. The production export shares one promise, so deployed cost is one render per document; this is a dev-loop cost only, not a build or deploy bug.
- **`og:image` width/height are omitted for custom covers** (`src/app/blog/[...slug]/page.js:75-80` builds only `{url, alt}`). Crawlers fetch the image anyway; adding the build-time `IMAGE_SIZES` dimensions would be a nice-to-have.

## Verified clean (adversarial checks that came back negative)

- **`next/image`: 0 imports repo-wide.** The default loader is unsupported under `output: "export"` per the static-export docs, and `ResponsiveImage` replaces it correctly.
- **No request-time APIs:** 0 uses of `headers()`, `cookies()`, `draftMode()`, `searchParams`, `redirect()`/`permanentRedirect()`, Server Actions, `middleware`/`proxy`, `revalidate` or `unstable_*` cache APIs in `src/`.
- **Route handlers comply with export mode:** all 8 handlers (`rss`, `atomfeed`, `jsonfeed`, `microblog/rss`, `llms.txt`, `llms-full.txt`, `robots.txt`) plus `sitemap.js` export `dynamic = "force-static"` and only `GET`, which is exactly what the static-export docs require (they must be explicitly marked static, and only `GET` is supported).
- **`generateStaticParams` completeness:** the export contains 65 post HTML files, 15 tag HTML files and 1 catch-all page (`about`), exactly matching the 65 post, 15 tag and 1 page entries in `sitemap.xml` (86 URLs total: 2 static plus microblog/links/ui/about plus 15 tags plus 65 posts; 80 image entries are 65 plus 15). No missing or extra generated route.
- **Metadata audit:** every route has a canonical (`/`, `/blog`, `/about`, `/links`, `/microblog`, `/ui`, posts and tags all checked in the exported HTML), one title suffix (` - 槐序的序章`), and present `og:url`/`og:title`/`og:type`/`twitter:card`; feed alternates are absolute, `metadataBase` is set in the root layout, and the robots scalars serialise correctly. `generateMetadata` and the page render share the same memoised document, so Shiki is not paid twice per route.
- **Client navigation works and the RSC payload trick is load-bearing:** `/blog` to a post, and `/tags/Economics` to `/tags/Finance`, both swapped title, h1, cards, active pill and URL with 0 console errors. The client requests the dot-joined names `__next.blog.$c$slug.__PAGE__.txt` and `__next.$c$slug.__PAGE__.txt`; Next writes them as nested directories (`out/blog/<slug>/__next.blog/$c$slug/__PAGE__.txt`), and `scripts/build-cf-assets.mjs:355-369` copies them to the dot-joined siblings. Every such request returned 200 from the static server. Do not delete that flattening step: it is not redundant.
- **No hydration errors** in the Playwright console on `/`, `/blog`, a post or `/tags/*` (only the image-preload warning above).
- **Prefetch discipline is intact:** no `prefetch={true}` anywhere; `prefetch={false}` on the tag sidebar/chips and `prefetch="auto"` in the mobile nav are valid (`link.md:302`).
- **Root catch-all `[...slug]` does not shadow** `/blog`, `/tags/*`, the four feeds or the metadata files: more-specific routes win in the trie and the exported files exist (`out/rss`, `out/sitemap.xml`, and so on). A single-segment path such as `/tags` hits `notFound()` and the static `out/404.html`.
- **Cloudflare host semantics:** `html_handling: "auto-trailing-slash"` canonicalises `/about/` to `/about` (individual files are served without a trailing slash) and `not_found_handling: "404-page"` serves `out/404.html`, which exists. No host-level action needed.

## Hypotheses I tried to falsify (and why they are not findings)

1. *The sitemap uses `draft === false` and would drop posts with no `draft` key.* False: `booleanField()` defaults missing to `false` (`src/lib/content/load.js:133-144`), so all 65 published posts are included and the sitemap count matches the export.
2. *`sitemap.js` compares `lastmod`/`publishDate` as strings and could pick the wrong maximum.* Safe: every date is normalised to `new Date(...).toISOString()` by `optionalDate`/`requiredDate` (`load.js:114-131`), so lexicographic order equals chronological order.
3. *`export const dynamic = "force-static"` on `sitemap.js` is invalid for a metadata route.* Valid and already built: `out/sitemap.xml` exists, 21,801 B.
4. *`dynamic()` in `[...slug]/page.js` is a Server Component violation.* Legal: `ssr: false` is only forbidden in Server Components (`lazy-loading.md:94`); the page uses the default `ssr: true` and the Client Component `comments.js` owns the `ssr: false` usage.
5. *The dot-joined RSC copies are dead weight from an older Next version.* False: the client requests exactly those names (observed in `browser_network_requests`), so `build-cf-assets.mjs` is required.
6. *An archive page prefetches only the tree payload, so no destination resources can load.* False in this version: default prefetch of a static route fetches the full route payload (`link.md:302`; `next-router-segment-prefetch` requests observed), which is why P2-3 exists.

## Do-not-report notes (documented and measured in CLAUDE.md)

Treated as intentional and not reported: the `inlineCss` size/HTML trade-off, the duplicated explicit hero preload (measured 200 ms to 557 ms regression when removed), `prefetch={false}` on tag links, the `staleTimes.static = 60` choice, `/ui` being public and indexable, the clock read in `getRotationOffset()`, `data/route-manifest.js` being unused, the absence of `loading.js`, the absence of `next/image`, and the absence of ISR/PPR/`use cache`.
