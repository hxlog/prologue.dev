# Content layer, feeds, OG, taxonomy and data contracts — read-only audit

- Date: 2026-12-11 (Asia/Shanghai). Repo: D:/prologue.dev @ 1ef6460 (clean tree).
- Scope: src/lib/content/**, src/lib/feed/**, src/lib/og/**, src/lib/microblog.js, src/lib/projects.js, data/*.js|yaml, scripts/build-search-index.mjs, scripts/build-markdown.mjs, scripts/build-og-images.mjs, src/app/sitemap.js, src/app/{rss,atomfeed,jsonfeed,microblog/rss}.
- Method: read every file in scope; imported the real loader and measured the corpus (65 posts, 0 drafts, 1 markdown page, 26 microblog entries, 15 canonical tags, 70 OG cards, 196 variant entries); parsed the shipped `out/` export (built from this checkout at 11:48 local) as XML/JSON; cross-checked every URL against files; re-fetched the affected surfaces on https://prologue.dev. Node v26.14.0 on the audit host.
- I did not modify source files, commit, or deploy. This file is the only file written.

## Severity counts

| Severity | Count |
| --- | --- |
| P0 blocker | 0 |
| P1 must-fix | 2 |
| P2 should-fix | 9 |
| P3 nit | 15 |

No P0: the site builds, every HTML route resolves, all four feeds and the sitemap are well-formed XML/JSON, and all content images exist. The two P1s are a broken OG URL on 2 of 65 posts and a malformed machine-readable block on 85 of 88 Markdown-for-Agents variants.

## P1 — must-fix

### C1. OG card URLs for long slugs point at a filename that does not exist (2 posts 404 on every share/feed surface)

- Severity: P1 (user-facing: social cards, feeds, JSON feed thumbnails, JSON-LD images, sitemap images).
- Files: `src/lib/og/keys.js:102-113` (`ogImagePath` sanitizes an already-sanitized key), `src/lib/og/keys.js:33-42` (the sanitizer slices the *slug* to 100 chars, so `post-` + slug is 105), `src/lib/og/keys.js:45-47`; consumers `src/lib/seo.js:102-106`, `src/lib/feed/urls.js:45-48`, `src/app/sitemap.js:54-56,94`, `src/lib/structured-data.js:74`.
- What is wrong: `ogKeyForPost()` returns `post-<first 100 chars of slug>` (105 chars). `ogImagePath()` then calls `sanitizeOgKeyPart()` *again* on that prefixed key, whose `.slice(0, 100)` truncates it to 100 chars. The build script renders the PNG under the 105-char key (`scripts/build-og-images.mjs:407` uses `card.key` directly) but every URL the app emits is the 100-char key, which has no file.
- Evidence: for the 2 posts whose slug is over 95 chars the manifest key is 105 chars and the URL key is 100 chars.
  - `post-my-first-full-stack-development-project-balanced-portfolio-a-global-multi-asset-risk-parity-backtest.png` exists; the URL in `out/` is `...-parity-bac.png`.
  - `post-the-characteristics-of-late-capitalism-and-state-disengagement-behind-the-claim-that-flexible-employ.png` exists; the URL in `out/` is `...-flexible-e.png`.
  - Each bad URL appears in 10 exported files: the post HTML + `.txt` + both RSC payload copies, `out/rss`, `out/atomfeed`, `out/jsonfeed`, `out/sitemap.xml`, and `out/__markdown/...md`.
  - Live: `GET https://prologue.dev/og/post-my-first-...-parity-bac.png?v=5` returns **404**; `GET .../backtest.png?v=5` returns `image/png` (200). `sitemap.xml` lists the 404 URL inside `<image:image>`.
- Why nothing caught it: `scripts/verify-export.mjs:370-371` only asserts `ogFiles.length >= 1`, and `e2e/seo.spec.js:14-31` only checks sitemap *page* `<loc>`s; neither resolves `og:image`/`image:loc` URLs.
- Fix: make `ogImagePath()` non-destructive. Best: `ogImagePath(key){ return `${OG_PUBLIC_DIR}/${isValidOgKey(key) ? key : sanitizeOgKeyPart(key)}.png`; }` (keys produced by `ogKeyFor*` are already valid and <=105 chars; `isValidOgKey` allows 120). Alternatively cap the final key (including the `post-` prefix) at 100 in `ogKeyForPost` and regenerate. Add a `verify-export.mjs` check: collect every `/og/*.png` reference from `out/**/*.html`, `out/sitemap.xml`, `out/rss|atomfeed|jsonfeed`, `out/__markdown/**` and fail if the file is missing.
- Fix risk: low. If the fix changes any URL (it does not for the 63 short-key posts), bump `OG_IMAGE_VERSION` and be aware of C3/C4 caching; add the verifier first so the regression cannot return.

### C2. Markdown for Agents JSON-LD fence is invalid JSON in 85 of 88 files

- Severity: P1 (the whole `/__markdown/**` machine surface, served to agents in production, advertises one JSON block but ships several top-level JSON documents concatenated).
- Files: `scripts/build-markdown.mjs:122-126` (collects every `ld+json` script), `:150-154` (joins with `\n` inside a single fenced block), comment `:15-17` ("appends the page JSON-LD as one fenced JSON block").
- What is wrong: every page has the site graph plus a page graph (BlogPosting/BreadcrumbList/CollectionPage/etc.), so the fence body is 2-3 concatenated objects, not one JSON value. It is not JSON Lines either (no line-delimited contract stated), so strict parsers fail at the first object boundary.
- Evidence: measured all 88 files; 85 fail `JSON.parse` of the fence; the only 3 valid ones are `index.md`, `404.md`, `_not-found.md` (site graph only). Production: fetching `https://prologue.dev/__markdown/blog/the-nobel-prize-for-economics-in-2024-is-worthless.md` gives `Unexpected non-whitespace character after JSON at position 781`; the fence starts with 3 `{"@context":...}` objects (site graph, BlogPosting, BreadcrumbList).
- Fix: either emit one fenced block per JSON-LD document, or emit a single array (`[ ...jsonLd ]`) / a wrapper `{"@graph":[...]}`. Keep the frontmatter contract unchanged. Add a build-time check in `build-markdown.mjs` that `JSON.parse`s each emitted fence.
- Fix risk: low. Consumers of the fence (agents, Cloudflare-style converters) get valid JSON instead of invalid; no page HTML changes.

## P2 — should-fix

### C3. The OG skip-hash omits fields the card actually draws, so some content edits silently keep the old PNG

- Severity: P2.
- Files: `scripts/build-og-images.mjs:254-268` (hash inputs are only version/kind/title/date/read/tag **slugs**), `:405-418` (skip when hash+file match); drawn inputs `src/lib/og/render.js:97-109` (`cardText` includes `blogName()`, `domain()`, `siteMetadata.author`, `tagLabel(tag)`) and `:519-531,535-576` (renders author, domain, chip labels).
- What is wrong: renaming a tag label (`data/tagLabels.js`) changes the Chinese text on every **post** card chip but not the hash (post cards pass `tags: post.tags` slugs). Renaming the author, changing `siteName`, moving `siteUrl`, or replacing `assets/og/avatar-152.png` changes every card but not the hash. Tag cards are safe because their `title` is already the label, but post cards, the author strip, the domain line and the avatar are not.
- Evidence: hash object at `build-og-images.mjs:258-263` has no `tagLabels`/author/domain/site/asset hash; `cardText` at `render.js:99-108` does. AGENTS.md/CONTENT.md never mention this staleness.
- Fix: hash the rendered text too, e.g. `cardText(card)` (already exported) plus a content hash of `avatar-152.png`, or simply drop the skip optimization (rendering 70 cards takes tens of seconds at most and runs once per build). Cheap alternative: include `Object.fromEntries(post.tags.map(t=>[t, tagLabel(t)]))` in `collectCards` hash input.
- Fix risk: low; it only causes more re-renders. A full `--force` run is needed once.

### C4. `/og/*` is cached immutably for a year at mutable URLs, so even a re-rendered card is served stale

- Severity: P2.
- Files: `scripts/build-cf-assets.mjs:266-269` (`/og/*` -> `max-age=31536000, immutable`; the comment calls these "content-addressed file names", which they are not), `src/lib/og/keys.js:111-113` (URL is `/og/<key>.png?v=<OG_IMAGE_VERSION>`), `scripts/build-og-images.mjs:10-30` ("cached forever under a URL that carries those values" is the doc claim in `docs/CONTENT.md:228-232`).
- What is wrong: a card key is stable (`post-<slug>`); the only version component is a *global* design version. Editing a title, tag, date or reading time re-renders the PNG (hash) but keeps the URL. Browsers and the Cloudflare edge therefore keep the old PNG for up to a year unless someone remembers to bump `OG_IMAGE_VERSION`, which invalidates all 70 cards. The per-card hash is computed and stored in `data/og-manifest.js`, but nothing imports it.
- Evidence: live `curl -I https://prologue.dev/og/default.png` returns `cache-control: public, max-age=31536000, immutable` and repeated requests show `CF-Cache-Status: HIT`. There is no post-deploy purge (CLAUDE.md). `docs/CONTENT.md:231-232` claims the card is "cached forever under a URL that carries those values" — the URL carries only the slug and the design version.
- Fix (combines well with C1/C3): put the per-card hash in the URL, e.g. `/og/post-x.png?v=5&h=<hash>` or `/og/post-x.<hash>.png`, by letting `seo.js`/`feeds` read the generated manifest (or by writing a second tiny exported map with just `key -> hash`). Fallback: change the `/og/*` rule to `max-age=0, must-revalidate` (slower repeats, always fresh) and bump the version on purpose.
- Fix risk: medium-low: changes URLs (cache-bust is the point); regenerate manifest and keep the fallback card URL for unknown keys. The `_headers` change alone is one line and low risk.

### C5. Unknown frontmatter keys are silently ignored, so a casing/typing typo can publish a draft or empty a field

- Severity: P2 (silent mispublish risk in the only authoring workflow, Obsidian).
- Files: `src/lib/content/load.js:168-230` (only the listed keys are read), `:209-217` in particular; `:221` (`frontmatter: data` passes the whole raw object onward); docs claim loud validation: `docs/CONTENT.md:243-256`, CLAUDE.md "Frontmatter is validated loudly".
- What is wrong: type validation only fires for *known* keys. `Draft: true` (capital D), `Tags: [...]` or `Image:` are unknown, produce no error, and publish a supposedly private post / drop its taxonomy / drop its cover. The same object is then serialized into `<meta name="frontmatter">` for every page, so unknown keys also ship to the browser unchanged (potentially large or sensitive). The Obsidian property-type table in `docs/CONTENT.md:21-37` even lists `keywords`, a key the loader never reads — a ready-made silent no-op.
- Evidence: all 65 posts + 1 page currently use only known keys (measured), so the trap is one edit away; the loader has no allowlist iteration, and `optionalString/stringList/booleanField` never see unknown keys.
- Fix: after `matter()`, reject keys outside the documented allowlist for the document kind (same `fail(file, ...)` helper), e.g. `unknown = Object.keys(data).filter(k => !KNOWN_POST.has(k))`. Keep `frontmatter` passthrough only after validation. Log a migration note in docs/CONTENT.md.
- Fix risk: low; a one-time error on any stray key is exactly the desired behaviour. Add `keywords` to the allowlist only if it is actually implemented.

### C6. Markdown pages ignore `draft`, while `llms.js` honours it

- Severity: P2.
- Files: `src/app/[...slug]/page.js:50-54` (all pages in `generateStaticParams`), `:93-107` (no `page.draft` check); `src/app/sitemap.js:79-81` (all pages in the sitemap); contrast `src/lib/llms.js:10-12` (filters page drafts) and `src/lib/content/load.js:206-207` (the loader validates `draft` for pages).
- What is wrong: `draft: true` on a page under `data/content/pages/` is accepted and then ignored: the page is exported and indexed, and it disappears from llms.txt only. `docs/CONTENT.md:202` says draft "hides the post: no route, no feed, no sitemap"; for pages none of that is true. Only `about.md` exists today (no draft), so this is latent.
- Fix: filter `!page.draft` in both `generateStaticParams` and the sitemap loop (and in `build-og-images.collectCards` for consistency), or explicitly reject `draft` on pages if page drafts are not supported. One-line change.
- Fix risk: low.

### C7. The home page sends every post — including drafts — across the client boundary

- Severity: P2.
- Files: `src/app/page.js:25-36` maps all posts (including `draft: post.draft`) and passes them to `<Articles articles={posts}>`; `src/components/articles.js:1` is `"use client"`, and drafts are only filtered at `:25-33`. Contrast the archive, which filters on the server before the client boundary: `src/app/blog/bloglistlayout.js:23-24` and `:85`.
- What is wrong: the client component receives the full metadata array, so the RSC payload embedded in the homepage HTML carries the `title`, `description`, `slug`, `tags`, `publishDate` and `draft` flag of **every** post. Today there are no drafts, so the visible defect is payload weight plus a one-line-away leak: the moment a draft exists, its slug/title/description ship to every visitor of `/` (and to the RSC payload files Next emits alongside it), even though the post route 404s. The docs promise draft is hidden.
- Evidence: measured `out/index.html`: all 65 `slugAsParams` appear in the document although only 18 distinct `/blog/...` links are rendered; the full `description` of posts that are neither featured nor in the first 8 latest is present in the embedded payload. The home page HTML is ~396 KB.
- Fix: filter drafts (and map the slim fields) in `page.js` before passing to `Articles`; the client-side filter can stay as a defensive no-op. This also removes ~47 posts x several fields from the payload.
- Fix risk: low.

### C8. Draft posts still get params and previous/next links (latent soft-404/404 link)

- Severity: P2.
- Files: `src/app/blog/[...slug]/page.js:108-112` (`generateStaticParams` includes drafts), `:135-144` (`notFound()` only at render), `:36-58` + `:141-144` (`getAdjacentPosts` runs over `getCachedPosts()` unfiltered, so a draft can become the "上一篇/下一篇" link), `src/app/page.js:25` (home payload, C7).
- What is wrong: a draft post produces a prerender attempt that calls `notFound()`. Next 16 documents that a page reaching `notFound()` during prerendering "can remain Static and serve a 404"; under `output: export` on Workers static assets a written file is served with HTTP 200, so the result can be a soft-404, and the adjacent-post nav can publish a link that 404s. No draft exists today, so the exact export behaviour could not be exercised without editing content; the params/prev-next part is unconditional.
- Fix: filter drafts in `generateStaticParams` and in `getAdjacentPosts`/`RelatedPosts` inputs; keep the render-time `guard` as defence. This also removes the wasted Shiki build work for drafts.
- Fix risk: low.

### C9. Microblog entry ids are positional and entries are schema-unvalidated: a mid-list insert, a missing date or a time-bearing date silently changes anchors/guids or emits an invalid feed

- Severity: P2 (CMS safety; anchors and RSS guids are read state).
- Files: `src/lib/microblog.js:25-52` (no validation), `:45-47` (id = `mb-` + first 10 chars of raw date minus dashes + array index), `:41-43` (`entry.images.map` assumes an array), `:58` (`new Date(entries[0].date)`), `src/app/microblog/rss/route.js:58,71` (same), docs `docs/CONTENT.md:136-141` already warns the ids change on insert.
- What is wrong: (a) every entry after an inserted/deleted row renumbers, breaking `/microblog#...` anchors and RSS guids at once; (b) an entry with a missing/typo date yields `mb--N` and `new Date(undefined)` -> `Invalid Date` is serialized by the feed library as `<pubDate>Invalid Date</pubDate>` (RSS validation error); (c) a time-bearing date (`2026-3-7 12:00`) yields the id `mb-202637 1-5` (space inside the id, wrong date key); (d) `images: "/x.jpg"` (string) makes `.map` throw a bare TypeError at build with no file context.
- Evidence: current data has 26 entries, all date-only, so today is consistent; string ops reproduced above. `node_modules/feed/lib/feed.js:288-289` calls `entry.date.toUTCString()`, and `Invalid Date` stringifies. The docs call out the ordering constraint but there is no guard, and no validation at all.
- Fix: validate each entry (object, `date` matching `^\d{4}-\d{2}-\d{2}$`, `content` string, `images` list of `{src,desc}`/string) and fail with the file and entry index; then either store an explicit `id` field (optional, backward compatible) or derive a stable id from `date + sha1(content)[:8]` (migration: accepts one-time guid change). Also canonicalize/validate the date the way `src/lib/content/load.js:92-125` does, and validate the feed date before `addItem`.
- Fix risk: medium-low. Changing id derivation breaks existing anchors/guid **once**; doing it with an optional explicit `id` first, then migrating, is safest. Validation is pure upside.

### C10. The OG key sanitizer is lossy: Chinese-titled posts collapse to `post-untitled` and normalize/reintroduce collisions that abort the export with a cryptic error

- Severity: P2.
- Files: `src/lib/og/keys.js:33-42` (`[^a-z0-9._-]+` -> `-`, `NFKD`, `.slice(0,100)`, empty -> `untitled`), `:45-47`; collision abort `scripts/build-og-images.mjs:139-145`; key derivation from the page path `src/lib/og/keys.js:81-88`.
- What is wrong: a slug made only of CJK characters (the most natural filename for a Chinese blog, and what Obsidian creates from a Chinese title) sanitizes to `untitled` -> `post-untitled`; the second such post aborts `build-og-images.mjs` with `[og] duplicate card key: post-untitled` naming neither file. Similarly `a!b`, `a b`, `a/b` all map to `a-b`, so `2024/foo.md` and `2024-foo.md` collide. Single-occurrence slugs silently publish a card file literally named `untitled`.
- Evidence: computed directly against the shipped functions: `sanitizeOgKeyPart("中文标题") === "untitled"`; `ogKeyForPost("a!b") === ogKeyForPost("a b") === ogKeyForPost("a/b") === "post-a-b"`; `ogKeyForPost("2024/foo") === "post-2024-foo"`.
- Fix: make the key injective: keep a short hash of the original slug, e.g. `post-<sanitized 60 chars>-<sha1(slug)[:8]>` (also fixes the 100-char truncation collision and lets C1 be fixed without a special case), and make the duplicate-key error include both inputs. Since all existing slugs are ASCII and short, append the hash only when the sanitized form differs from the input or is truncated (keeps current URLs stable for the 63 unaffected posts; regenerate the 2 long ones in the same bump).
- Fix risk: low; keys change only for the affected/lossy cases.

### C11. CI is content-coupled: `e2e/feed.spec.js` hardcodes 65 posts and fails on the next post

- Severity: P2 (the e2e CI job goes red on the first new post; this is the exact "breaks on the next post" class).
- Files: `e2e/feed.spec.js:36` (`parsed.items.length).toBe(65)`), `:44` (`<item>` count), `:48` (content:encoded count); `e2e/seo.spec.js:61` hardcodes the title `2025 Q1经济杂谈`; `:19` uses `toBeGreaterThan(70)` (fine).
- What is wrong: adding/removing a post requires editing the test, otherwise the e2e job fails even though the feeds are correct. The assertion is not about the feed contract (all published posts, non-empty); it is a snapshot of the current corpus.
- Fix: derive the expected count from the same source the app uses (import `src/lib/content/standalone.js` in the spec, or read the sitemap post URL count), and replace the hardcoded llms title with a post selected from the loader. Keep `> 10_000` and the content-length assertion.
- Fix risk: low.

## P3 — nits / latent correctness

### C12. Date display is host-timezone dependent; a post dated `2024-12-01` renders `2024年11月30日` on a build west of UTC

- Severity: P3 (production/Cloudflare builds run UTC, so the deployed site is correct; `yarn dev`/`yarn build` on a maintainer machine in the Americas is off by one day, and committed OG cards would bake the wrong date).
- Files: `src/lib/date.js:12` (`new Intl.DateTimeFormat("zh-CN", { dateStyle: "long" })` has no `timeZone`), `:19-23`; contrast `:51-56` (`railDate` pins `Asia/Shanghai`). Used by pages, `src/lib/og/render.js:36` (card date) and `src/lib/structured-data.js` indirectly.
- Evidence: with `TZ=America/New_York`, the loader + `formatDate` render post `the-nobel-prize-for-economics-in-2024-is-worthless` (`publishDate: 2024-12-01T00:00:00.000Z`) as `2024年11月30日`, while `formatRailDate` (pinned) says `Dec. 1`; `TZ=Asia/Shanghai`/`UTC` say `2024年12月1日`. `canonicalDate()` pins the *instant* for date+time values (`src/lib/content/load.js:92-112`) but date-only values resolve to UTC midnight, which is the previous calendar day in negative offsets.
- Fix: add `timeZone: "Asia/Shanghai"` to `longDate` (one line) so display matches the site policy already stated in the file comment; the OG cards then match too. Keep the ISO strings unchanged.
- Fix risk: very low (display-only; UTC builds unaffected).

### C13. Impossible calendar dates are normalized instead of rejected (`2025-02-30` becomes 2025-03-02)

- Severity: P3 (a typo date silently moves a post; no crash).
- Files: `src/lib/content/load.js:92-125` (`canonicalDate` only pads; `optionalDate` only checks `Number.isNaN`).
- Evidence: `canonicalDate("2025-2-30")` returns `2025-02-30`; `new Date("2025-02-30")` in this Node/V8 returns **2025-03-02** (valid), and `new Date("2024-04-31T10:00:00+08:00")` returns May 1. Only out-of-range months (`2024-13-01`) become Invalid Date and fail. The loader comment claims dates are canonicalized safely.
- Fix: after constructing the Date, verify the padded components round-trip (`date.getUTCFullYear()/Month()/Date()` for date-only, or re-parse with `Intl` in Asia/Shanghai for timed values) and call `fail(file, ...)` on mismatch. Cheap and explicit.
- Fix risk: low.

### C14. `data/image-sizes.js` is a tracked artifact that includes gitignored OG cards, so the first clean-checkout build rewrites a committed file

- Severity: P3 (build hygiene/non-reproducible generated artifact; no runtime effect today because nothing reads the OG entries).
- Files: `scripts/build-search-index.mjs:88-127` (walks `public/` and excludes only `variants` and `source`), `:129-150` (writes the file), `package.json:11-14` (build/export run `build-search-index` **before** `build-og-images`), `.gitignore:54-55` (`/public/og/` and `/data/og-manifest.js` are ignored).
- Evidence: `data/image-sizes.js` is tracked and contains 70 `/og/*.png` entries and 287 keys total; on a clean clone `public/og` does not exist when `build-search-index` runs, so the first `yarn build`/`yarn export` writes a 217-key file and dirties the tree; the second build restores the committed 287-key file. Nothing consumes the OG sizes.
- Fix: exclude `og` from `walkImages` the same way as `variants`/`source` (one added condition), and regenerate/commit the file once. Also drop the OG-derived `bytes`/dimensions from the manifest entirely.
- Fix risk: very low.

### C15. Feed categories lose the canonical tag slug in RSS/JSON, contrary to the code comment; only Atom carries `scheme`/`term`

- Severity: P3 (data fidelity for feed consumers; no reader breaks).
- Files: `src/lib/feed/build-feed.js:117-123` passes `{term, name, scheme}`; the `feed` library serializes RSS categories from `{name, domain}` (`node_modules/feed/lib/feed.js:372-378`) and JSON tags from `category.name` (`:198-201`); Atom uses `term`/`label`/`scheme` (`:150-160`).
- Evidence: `out/rss` emits `<category>人工智能</category>` with no `domain`/`scheme`; `out/atomfeed` emits `<category label="人工智能" scheme="https://prologue.dev/tags/AI" term="AI"/>`; `out/jsonfeed` items carry `"tags": ["人工智能"]`. The RSS output therefore has no link to `/tags/AI`, contradicting the comment "the scheme keeps the canonical English tag URL discoverable".
- Fix: pass `domain: scheme` in the category object (RSS gets the URL) and consider exposing the slug in JSON Feed tags or an extension; alternatively adjust the comment. No format break.
- Fix risk: low (RSS gains a `domain` attribute; Atom/JSON unchanged if you only add `domain`).

### C16. The feed block-math promotion is effectively dead after the MathML migration (4 of 45 display formulas promoted)

- Severity: P3 (feeds are readable TeX, but block equations are emitted as inline `<code>` rather than centered display blocks; AGENTS/CONTENT describe the old behaviour as working).
- Files: `src/lib/feed/content.js:29-91` (`markDisplayMath` only matches `<p><span class="katex">…</span></p>` and `class="katex"`), `:148-162`; the current pipeline emits a top-level `<span class="katex"><math display="block">…</math></span>` sibling for `$$…$$` (`src/lib/content/pipeline.js:123` output `mathml`).
- Evidence: the export has 184 `<span class="katex">`/184 `<math>` elements, 45 of them with `display="block"`, but only 4 promoted `math-display` paragraphs in the whole feed; on the representative post with 9 display formulas there are **zero** `<p><span class="katex">` wrappers (pThenSpan=0, pWsSpan=0). The normal block formula is a top-level sibling, not a paragraph child. AGENTS.md:78 still claims block math is promoted.
- Fix: detect the real block structure (a top-level math span, or `<p>` containing only the span) and wrap in `<p class="math-display">`, or drop `markDisplayMath`/`matchSpanEnd` and update the docs; either way remove the "KaTeX emits inline MathML" comment that describes the retired pipeline.
- Fix risk: low (feed-only transformation).

### C17. Markdown variants duplicate the tag-chip row, and the frontmatter title carries the " - 站名" suffix

- Severity: P3 (machine/agent readability; no page impact).
- Files: `src/components/tag-chips.js:50-62` renders a desktop group (3 chips) and a mobile group (2 chips) in the same static HTML, hidden only by CSS (`hidden`/`sm:hidden` classes, not the HTML `hidden` attribute); `scripts/build-markdown.mjs:87-105` removes nav/aside/buttons but not either chip group, and `:112-115` picks `meta[name="title"]` first (Next emits none - measured) so the title falls back to `og:title` = `<title> - 槐序的序章`.
- Evidence: `out/__markdown/blog/the-nobel-prize-for-economics-in-2024-is-worthless.md` starts `title: "2024年的诺贝尔经济学奖是不值一提的 - 槐序的序章"` and its tag row has 5 links for 3 tags (Economics x2, Politics x2, Inequality x1); production serves the same bytes.
- Fix: mark the mobile/desktop chip groups (e.g. `data-md-exclude`), strip them in `build-markdown`, and use the page `<h1>`/`<title>` without the site suffix (or strip the suffix) for the frontmatter title. Low risk.

### C18. Sitemap: page `publishDate`/`lastmod` is ignored and the `lastmod` encoding is mixed

- Severity: P3.
- Files: `src/app/sitemap.js:61-81` pushes every markdown page with no `lastModified` even if its frontmatter has `publishDate`/`lastmod` (the loader accepts both for pages: `src/lib/content/load.js:192-195`); `:68-76` uses the raw microblog date string (`2026-09-05`) while posts use ISO (`2026-11-10T00:00:00.000Z`).
- Evidence: `out/sitemap.xml` has 86 URLs, 3 without `lastmod` (`/links`, `/ui`, `/about`), formats `date` and `iso` mixed; `docs/CONTENT.md:235-236` says only `/about` lacks a derivable date. Next 16 accepts `string | Date` for `lastModified` (`node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/01-metadata/sitemap.md:398-403`) and passes the string through, so both are valid but inconsistent.
- Fix: for pages, use `lastmod ?? publishDate` when present; normalize date-only values to ISO (`${date}T00:00:00.000Z`) or keep both deliberately and document. Low risk.

### C19. An empty microblog corpus yields a non-deterministic `lastBuildDate` (the feed library falls back to `new Date()`)

- Severity: P3 (only template clones/new sites that delete all sample entries; the route comment claims the opposite).
- Files: `src/app/microblog/rss/route.js:53-58` passes `updated: entries[0] ? new Date(entries[0].date) : undefined`; `node_modules/feed/lib/feed.js:228-231` emits `lastBuildDate: options.updated ? ... : new Date().toUTCString()`.
- Evidence: the route comment says "then `updated` is simply omitted, which RSS 2.0 allows"; the library does not omit it, it substitutes the wall clock, so two builds of an empty microblog produce different bytes and the CLAUDE.md deterministic-feed rule is violated for that feed. The template ships 6 entries, so the failure needs a user to delete them.
- Fix: pass the same `new Date(0).toISOString()` sentinel the main feeds use (`src/lib/feed/build-feed.js:60-73`); one line.

### C20. `.mdx` files are discovered and routed but not parsed as MDX

- Severity: P3.
- Files: `src/lib/content/load.js:28-35` (`walk` accepts `.md` and `.mdx`), `src/lib/content/pipeline.js` has no `remark-mdx`/`@mdx-js` plugin; raw HTML/JSX is dropped because `remarkRehype` runs bare (`docs/CONTENT.md:212-217`).
- Evidence: no `.mdx` files exist today; a `.mdx` with JSX would build, route at `/blog/<name>`, and silently show the JSX removed (same path as raw HTML in a page). Fix: either drop `.mdx` from `walk` or add MDX support; documenting that only `.md` is supported is the one-line version. Low risk.

### C21. Heading extraction does not handle closed ATX headings; inline-markup headings are a documented known limit

- Severity: P3 (latent TOC/anchor mismatch).
- Files: `src/lib/content/slug.js:43-71` (regex `^(#{2,6})\s+(.+?)\s*$`, no closing-hash strip, no emphasis/code stripping), known limit documented at `:17-22` for inline markup.
- Evidence: on the current corpus extraction matches the rendered DOM on 64/65 posts (the one difference is the generated `footnote-label` "Footnotes" heading, which is correctly absent from the TOC); 0 duplicate ids and 0 dead TOC anchors. `## foo ##` (closed ATX) would give TOC id `foo-#` while the DOM has `foo` (verified with `new GithubSlugger().slug("foo ##")` -> `foo`; `slugify` is a fresh slugger per heading, so the extractor and rehype-slug only agree because no such heading exists). Fix: strip trailing ` #+` and inline markup (or render each heading with the same pipeline) — but only if/when content uses those forms.

### C22. YAML datasets fail open to partial UI (`links.yaml`, `projects.yaml`) and the projects read adds a network dependency to the build

- Severity: P3.
- Files: `src/app/links/page.js:42-51` reads `links.yaml` inline, no schema check (a typo like `blog_URL` renders a card with an empty link); `src/lib/projects.js:29-47` silently drops entries without a string `repo`, and `:58-78` performs an unauthenticated GitHub API fetch with a 4 s timeout during prerender (fallback to YAML numbers).
- Evidence: `data/links.yaml` has 9 entries including one remote avatar; `data/projects.yaml` has 5 entries and `/about` renders them. Today all fields are present. On a rate-limited/blocked CI build the numbers silently come from the YAML (which drifts), and a malformed YAML **syntax** error does fail the build (both use `yaml.parse`), but a shape error does not.
- Fix: validate the two datasets with the same loud `fail()` style (name/repo/url/avatar string types), and move the GitHub fetch behind a build flag or a generated cache file so a build never depends on GitHub availability. Low risk.

### C23. Feed titles/descriptions are CDATA-hosted but not entity-escaped for HTML consumers (latent)

- Severity: P3 (latent; no current title/description contains `&`, `<` or `>`).
- Files: `src/lib/feed/build-feed.js:107-123` and `src/lib/feed/html.js:24-29` (only `buildFeedContent` calls `escapeBareAmpersands`); `feed` wraps titles/descriptions in CDATA (`node_modules/feed/lib/feed.js:274,290`), which is XML-valid but leaves a bare `&`/`<` for HTML parsers/feed validators.
- Evidence: a test item with title `a ]]> b` and description `d & e` serialized as `<![CDATA[d & e]]>`; the CDATA split for `]]>` is handled (good). Current corpus titles/descriptions contain none of `&<>`, so no live defect. Fix: escape `&`/`<` in title/description/category before passing to `addItem` (or escape before CDATA).

### C24. A `%` in a referenced image filename crashes the markdown build with an unhelpful URIError

- Severity: P3 (latent; no current filenames contain `%`).
- Files: `src/components/rehype-figure.js:27-32` (`decodeURIComponent(src.split("?")[0].split("#")[0])` with no try/catch), invoked by `src/lib/content/pipeline.js:125` for every body image.
- Evidence: `decodeURIComponent("%")` throws `URIError: URI malformed`, so one authored image named `100%-chart.png` (or an unencoded `%` in a path) fails the build with a stack trace that names no content file. Fix: wrap decode in a try/catch and fall back to the undecoded string (the `imageEntry` contract already tolerates a miss). Very low risk.

### C25. `getPosts()` compares slugs case-insensitively for routing but collisions are not detected

- Severity: P3 (latent; 0 duplicates today).
- Files: `src/lib/content/load.js:223-225` lowercases `slug`/`slugAsParams`; `getPost` compares `slugAsParams` exactly (`:349-351`); `getCachedPost`/`getCachedPage` do a `.find()` (`src/lib/content/cached.js:32,44`), so two files differing only in case (`Foo.md`, `foo.md`) would silently route to whichever the loader kept first in `loadDir` order; `generateStaticParams` would emit the same param twice.
- Evidence: scan of `data/content/blog/*.md` shows 45 uppercase filenames but no case-only duplicates, and all slugs unique; the loader accepts uppercase. Fix: after `loadDir`, group by lowercased slug and `fail()` on duplicates (same helper).

### C26. `siteImage()` hardcodes 1600x800 for any bitmap cover

- Severity: P3 (latent; the current `cover.png` is exactly 1600x800, measured).
- Files: `src/lib/seo.js:58-67`.
- Evidence: `public/static/favicons/cover.png` metadata is 1600x800, so today the descriptor is honest; replacing the cover with a different aspect ratio (a normal CMS edit) makes `og:image:width/height` wrong and social platforms may letterbox/crop. Fix: read the real dimensions from `data/image-sizes.js` (already generated) instead of the constant. Low risk.

## Dead code

1. `getAllPostsWithBody()` — defined at `src/lib/content/load.js:364-375`, re-exported at `src/lib/content/index.js:28` and `src/lib/content/standalone.js:14`; **zero callers** (verified repo-wide). `load.js:9-11` says "Callers that need it await getAllPostsWithBody() (feeds)", but the feeds use `getCachedPost()` (`src/lib/feed/build-feed.js:98-101`). Remove it or use it.
2. `createFeed(feedUpdated)` — `src/lib/feed/build-feed.js:183-195`; no caller in the repo; the only reference is the comment pointing at `.tmp/lead/bench3.mjs`, a scratch file that is not tracked. The routes call `getFeedXml()` in `src/lib/feed/cached.js`. AGENTS.md:78 still says the three routes call `createFeed()`.
3. `categories` frontmatter — parsed and type-validated at `src/lib/content/load.js:209-217`, then never read anywhere (repo-wide grep: only that line); all 65 posts have `categories: []`. `docs/CONTENT.md:205` documents it as "free-form grouping", so authors can fill a field that has no effect. Delete the field or implement grouping.
4. `data/route-manifest.js` + its writer — `scripts/build-search-index.mjs:36-71` writes it, nothing imports it (grep shows only the writer). CLAUDE.md already documents this as a leftover from the deleted proxy; it is still generated on every build and shipped in the repo.
5. `project.language` — fetched from the GitHub API at `src/lib/projects.js:73` and never rendered (`src/components/portfolio.js` renders repo, stars, forks only). Dead API field/work.
6. `meta[name="title"]` selector — `scripts/build-markdown.mjs:112`; Next 16 emits `<title>`/`og:title` but no `meta[name="title"]` (measured in `out/`), so the first selector is dead and the fallback decides every title (see C17).
7. `.tmp/lead/bench3.mjs` reference — `src/lib/feed/build-feed.js:185`; the file is not in the repo.
8. `OG_CARD_WIDTH`/`OG_CARD_HEIGHT` re-exports — `src/lib/og/render.js:42-43`; only used inside the same module; the build script uses `keys.js`. Trivial.

## Duplicated logic that should be shared

1. **Four hand-rolled escapers** with the same job: `escapeHtml` (`src/lib/feed/html.js:12-18`), `escapeAttr` (`src/lib/feed/content.js:11-17`, same semantics), `escapeXml` (`src/lib/feed/finalize.js:34-40`), `escapeHtml` (`src/lib/microblog.js:72-78`). `decodeEntities` in `src/lib/feed/html.js:99-113` also duplicates the decoding in `src/lib/html-entities.js:5-29`. One escaping module with explicit HTML-vs-XML modes would remove four drift points.
2. **Enclosure MIME + byte-length logic twice**: `src/lib/feed/build-feed.js:21-58` and `src/app/microblog/rss/route.js:12-34` (same `IMAGE_MIME` map, same `IMAGE_SIZES[image].bytes` condition). Extract one `enclosureFor(src)` used by both feeds.
3. **Five copies of the site-origin constant/trim**: `src/lib/seo.js:20`, `src/lib/feed/urls.js:10`, `src/lib/feed/finalize.js:19`, `src/app/microblog/rss/route.js:7`, `src/lib/og/render.js:115-119` (`domain()`). One `SITE_URL` export is enough.
4. **Two "cover or OG card" resolvers**: `coverImageUrl()` (`src/lib/feed/urls.js:76-82`) and `postImage()` (`src/lib/structured-data.js:68-75`). Both duplicate the `post.image ? absolute : og card` decision and both need to change for C1/C4; fold one into the other.
5. **Two URL absolutizers with different schemes**: `absoluteUrl()` (`src/lib/seo.js:45-51`) and `absolutize()` (`src/lib/feed/urls.js:22-29`); the feed version handles `//`, `data:`, `mailto:`, `tel:`, `#`, the SEO version does not. The difference is intentional for feed content (anchors must stay in-page) but should be one documented function with a mode, not two near-identical ones.
6. **Project data duplicated in two files**: `data/sitemetadata.js:100-123` hardcodes 3 repos with stars/forks for the `/ui` gallery, while `data/projects.yaml:14-39` lists 5 repos with live stars for `/about`; the two can silently disagree after a GitHub update. The `/ui` specimen should read the same dataset (or clearly label its numbers as sample data).
7. **OG key -> URL composition at three call sites**: `src/lib/seo.js:102-106`, `src/app/sitemap.js:46-59,83-97`, `src/lib/structured-data.js:68-75` each build `/og/...` from a key; all three must change together for C1/C4. One `ogImageFor({path,slugAsParams,key})` would prevent the next divergence.
8. **Three YAML readers, two parsing styles**: inline `fs.readFileSync` + `parse` in `src/app/links/page.js:42-51`, `src/lib/microblog.js:25-33`, `src/lib/projects.js:25-29`; the first has no cache or validation, the others differ. A small `readYaml(name)` helper with consistent validation would cover all three and C22.

## Best-practice / drift (not counted as bugs)

- **Stale comments describing the removed Cache Components/Vercel architecture**: `src/app/rss/route.js:4-9` ("edge-cache for 10 minutes with background revalidation" — actual header is `max-age=0, must-revalidate`); `src/lib/feed/build-feed.js:30-45` ("the feed is a Vercel function"), `:79-90` ("`use cache` + `cacheLife` + `cacheTag`"); `src/app/blog/[...slug]/page.js:114-126` ("Shell first, article behind a boundary"); `src/app/page.js:13-20` and `src/app/tags/[...slug]/page.js:30-33` ("Cache Components gates", "unknown tags still resolve at request time"); `src/lib/projects.js:10`; `e2e/feed.spec.js:7-10` ("the deploy workflow purges Cloudflare" — CLAUDE.md says there is no purge).
- **docs/CONTENT.md drift**: `:160-166` says `next/image` uses a custom loader and the build writes "WebP thumbnails" (next/image is gone; the manifest is AVIF + WebP); `:202` promises drafts are hidden on all surfaces (C6/C7/C8); `:228-232` says the OG card URL "carries those values" (C4); `:33` lists `keywords` as an Obsidian property type that the loader never reads (C5).
- **AGENTS.md drift**: `:78` says the feeds call `createFeed()` and still describes the old `cacheLife` pipeline; the block-math promotion claim is contradicted by C16. CLAUDE.md is more accurate than AGENTS.md here.
- **`scripts/build-cf-assets.mjs:266-269`** labels `/og/*` "content-addressed file names"; the file names are key-stable (C4).
- **`src/lib/feed/content.js:46-53`** describes a "malformed upstream markdown pipeline [that] never tags `$$...$$` as display, so KaTeX emits inline MathML"; the pipeline now emits MathML directly (C16).
- **GitHub API at build time**: `src/lib/projects.js:58-78` makes 5 unauthenticated requests during `next build` (4 s timeout, silent fallback). It is documented as decoration, so this is not a bug, but it makes the exported `/about` HTML depend on network/rate limits and can silently show stale numbers.
- **`data/image-sizes.js` / `data/image-variants.js` are tracked generated files** (`git ls-files` confirms). `image-variants` is stable; `image-sizes` is not (C14). Generated data in the repo is acceptable only when the regeneration is deterministic; add a CI check that `git diff --exit-code` is clean after a build, or generate both in CI.
- **`/ui` is in the sitemap** (`src/app/sitemap.js:78`). It is a public design-system page, so this may be intentional; if it is not a content page for search, remove it (small SEO hygiene).
- **`getMicroblog` empty-corpus feed** (C19) is the one place a build-time clock leaks into a feed; the main feeds already use the 1970 sentinel (`src/lib/feed/build-feed.js:60-73`).

## Checked and falsified (no finding)

- Corpus: 65 posts, 1 page, 26 microblog entries, 15 tags; 0 drafts, 0 duplicate slugs (case-insensitive), 0 nested posts, 0 unknown frontmatter keys, 0 future-dated posts; all `publishDate`/`lastmod` are valid ISO after canonicalization. Tags are exactly the 15 canonical labels; no content tag is missing from `tagLabels.js`; `node scripts/check-tags.mjs` reports OK (only Gender/Translations have <3 posts, which is informational).
- Headings/anchors: on 64 of 65 posts the loader heading ids equal the rendered DOM ids; the single difference is the auto-generated `footnote-label` "Footnotes" h2 (correctly excluded from the TOC). 427 authored headings, 0 duplicate DOM ids, 0 dead `href="#..."` anchors across all 88 HTML files; the `/about` synthetic `portfolio-title` anchor resolves.
- Feeds: `out/rss`, `out/atomfeed`, `out/sitemap.xml` parse with a real XML parser; `out/jsonfeed` parses as JSON. All three feeds carry 65 items; 65 unique RSS guids, all equal to the item link and `isPermaLink="true"`; 65 unique Atom entry ids; both `<published>` and `<updated>` are correct (e.g. a 2022 post edited in 2024 has published 2022-12-26, updated 2024-01-20 in Atom/JSON; RSS `pubDate` correctly stays the publication date because the library prefers `published` over `date`). `lastBuildDate`/`feed updated` is the content-derived 2026-11-10 and is not the build clock. Enclosures: 15/15 in RSS and Atom, MIME from `IMAGE_MIME` (`image/avif|jpeg|png|webp`), every byte length equals the file size on disk, no `image/jpg`. Feed content: 0 relative `href`/`src`, 0 bare ampersands, 0 `<span>`, 0 `<math>`, 0 inline `style=`, 0 `class="katex"`; 184 formulas are rendered as readable TeX `<code>`; CDATA `]]>` is split correctly by the feed library (tested).
- Sitemap: 86 unique URLs; every page URL maps to an exported HTML file; all 65 posts, all 15 tag pages, `/about`, `/blog`, `/microblog`, `/links`, `/ui` and the home page are present; home/blog `lastmod` equals the newest content date; no `lastmod` is earlier than `publishDate`; 80 image entries, all but the 2 in C1 resolve.
- OG: `data/og-manifest.js` has 70 keys, `public/og` has 70 PNGs, and the expected key set (cover-less posts + tags + pages + `default`) matches exactly; 0 duplicate keys and 0 missing/orphan files today; the manifest hash is stable across a rebuild. Every `/og/` reference in the export resolves except the 2 in C1.
- Images: 211 distinct local `<img>`/`<source>` URLs in the export all exist; the variant manifest has 196 sources, 0 missing files and 0 orphans; the animated-source guard holds (1 animated source, 0 variants); every post cover and the page avatar exist; `IMAGE_SOURCES` has 56 entries and all resolve; the first body image is eager and the 4.7 MB animated chart is not high priority.
- Internal links: 0 broken internal `href` across the export; all feed links resolve; 88 Markdown variants == 88 HTML pages, all with frontmatter, none empty; `llms.txt`/`llms-full.txt`/`robots.txt`/`_headers` content types verified live (RSS/Atom/JSON/Sitemap/Markdown all served with the right type and revalidation).
- Microblog: 26 entries, ids unique, dates valid and sorted; all 26 RSS items carry the derived fragment guid; 0 enclosures because no current entry has a local image (consistent with `entryToHtml`).

## Suggested fix order

1. **C1 + a `verify-export` OG-reference check** (P1, ~1 line + ~15 lines of verifier). Nothing else can regress while the verifier runs in CI.
2. **C2 JSON-LD fence** (P1, ~5 lines in `build-markdown.mjs` + a parse assertion).
3. **C4/C3/C10 together**: put the per-card hash in the OG URL and make `ogImagePath` non-destructive; this fixes the stale-cache and sanitizer classes with one URL-contract change and one `OG_IMAGE_VERSION` bump.
4. **C5/C6/C7/C8**: add the frontmatter allowlist and the page/draft/adjacent filters; each is small and removes a silent-mispublish class.
5. **C9**: validate microblog entries and add an optional explicit id (or content-hash ids) before the next entry is inserted.
6. **C11**: decouple the e2e feed test from the corpus count.
7. The P3 batch (C12/C13/C16/C17/C19/C24 are one- or two-line fixes; C14/C15/C18/C20/C21/C22/C23/C25/C26 are backlog).

All fix-risk estimates are code-review estimates; I did not edit or rebuild anything, so the measurements above come from the existing `out/` export (built from this checkout) and the live production host.

---

## Out-of-area observation (for the components/rendering auditor, not counted above)

Every article image renders invalid markup: serialized HTML contains `<figure class="my-8"></div><picture>...</picture><div></figure>` (177 of 177 body figures across 38 exported pages). Cause: `src/components/optimized-html-renderer.js:17-105` splits the post HTML at each `<img>` token and emits each text run through a `<div dangerouslySetInnerHTML>` (`:30-37`, `:89-96`), so the `<figure>` open tag and its `</figure>` close land in different wrapper divs with `<ResponsiveImage>`/`<picture>` in between. Browsers use error recovery, so the visible page works, but the `<figure>`/`<figcaption>` semantics are broken (the caption and the image are siblings, not parent/child) and any strict HTML validator fails. This is outside the assigned AREA; flagging it because it is a content-rendering contract issue.
