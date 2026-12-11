# Live browser / runtime audit — prologue.dev

**Auditor:** browser subagent (read-only) · **Date:** 2026-12-11 (Asia/Shanghai) · **Repo:** D:/prologue.dev
**Area:** live browser regression and runtime defects. No source files were modified; only this file was written.

## Environment and method

- **Local build:** exported site in `out/`, served at `http://127.0.0.1:4321` by a purpose-built static server (extensionless `/x` → `x.html`, `/x/y` → `x/y.html`, unknown → `404.html` with status 404, `_next/static` and `.txt` payloads served verbatim). This mirrors Workers Static Assets `html_handling: auto-trailing-slash` and `not_found_handling: 404-page` without the Worker.
- **Production:** `https://prologue.dev` (Cloudflare Workers Static Assets + thin Worker; WebMCP bridge and Precursor challenge scripts are injected by Cloudflare).
- **Browser:** Playwright 1.65.0, headless Chromium 158.0.8127.18, Windows. A fresh browser context (fresh storage/cache) per scenario unless stated.
- **Pages covered:** `/`, `/blog`, `/blog/criticism-of-bitcoin-and-web3` (post with 9 lightbox images), `/blog/evaluating-ai-data-labeling-accuracy` (mermaid), `/tags/Philosophy`, `/about` (the only markdown page), `/links`, `/ui`, `/microblog`, unknown URL → 404, plus markdown negotiation for `/about`.
- **Interactions covered:** mobile menu (focus, arrows, Home/End, Tab wrap, Escape, outside click, navigation), search dialog (open button/⌘K/`/`, type, arrow keys, Enter, Escape, focus return, query reset, Tab trap, ARIA), theme toggle (light/dark, system, first paint, persistence, keyboard, reduced-motion), lightbox (open, ArrowRight, `+`/`0`, Tab trap, Escape, close button, scroll lock, inert background, focus restore), RSS and email modals (copy success + forced clipboard-failure fallback, Escape, focus restore), tag switching (`/tags/*` layout persistence, title, active pill, back/forward), load-more on `/blog`, browser back/forward after client navigation including scroll restoration, keyboard-only Tab audit (first 20 focusables on 9 pages), 320 px viewport, 200 % zoom proxy (640×400 CSS viewport at DPR 2), `prefers-reduced-motion: reduce`, JavaScript disabled, and real production search.
- **Build-version note:** local `out/version.json` is `d96460625783`; production is `1ef646070768` (HEAD `1ef6460`). `git show --stat HEAD` shows the only changes are the CSS-only image placeholder (globals.css, responsive-image, aboutme/friendlinks, scripts); the local export already contains the HEAD `img-skeleton` attributes and no audited interaction path (search, theme, lightbox, menu, tags, routing) differs between the two commits, so local results apply to HEAD. The one-commit version-label difference is a reproducibility caveat, not a site defect.
- **Service worker:** the site skips SW registration when `navigator.webdriver === true` (`src/components/service-worker-register.js:36`); normal Playwright runs therefore had no SW. A separate run with `--disable-blink-features=AutomationControlled` and `ignoreDefaultArgs: [--enable-automation]` confirmed registration succeeds on both local and production (scope origin, `ready`, `controller`, cache `site-sw-precache-<version>`).
- **Console capture:** every page/scenario recorded console errors and warnings, `pageerror`, failed requests and responses ≥400. Cloudflare's `[webmcp-interceptor] document.modelContext is not available` warning appears on every production page; it is Cloudflare-injected, documented in `CLAUDE.md:136`, and not a site defect.

## Result summary

| Severity | Count | Findings |
|---|---|---|
| P0 blocker | 0 | — |
| P1 must-fix | 0 | — |
| P2 should-fix | 1 | F1 cross-route hero-image preloads |
| P3 nit | 4 | F2 search focus-return delay · F3 search combobox ARIA · F4 default English 404 · F5 Speed Brain drift |

No page produced a JS exception (`pageerror`), hydration error, failed same-origin asset, or dead click in any tested flow. The full pass list is at the end.

## Findings

### F1 — P2 — Prefetching post cards downloads hero images of pages the reader never visits (and logs Chrome preload warnings)

**Files:** `src/components/responsive-image.jsx:86-105` (the explicit `<link rel=preload as=image>`), `src/app/blog/[...slug]/page.js:206` (`preload` prop), `src/components/card.js:42-47` (card links use Next's default prefetch). Generated route payloads carry the same hint, e.g. `out/blog/a-brief-discussion-of-the-risk-parity-model.txt:40` (`:HL["/static/opt/assets_return_chart-…avif","image",…]`).

**What is wrong:** When Next 16 prefetches a linked post (HEAD request + `__next…__PAGE__.txt` RSC payload), React processes the image-preload hint embedded in the prefetched payload and hoists `<link rel=preload as=image>` into the *current* document. The browser downloads the target post's hero AVIF immediately, even though the visitor stays on the listing page, and Chrome warns that the resource was preloaded but never used. The documented duplication in `CLAUDE.md:146` covers the *current* page's hero (intentional, measured); this cross-route effect is different and is not documented as accepted.

**Evidence (measured, cold cache, 1280×800):**

- Production `https://prologue.dev/` cold load: 3 extra `<link rel=preload as=image>` in `<head>` after hydration, for `04618cf6463e-267.avif` (8,920 B), `dd408513c94b-1080.avif` (59,936 B) and `ee2ccc006d1b-1080.avif` (20,517 B) = **89,373 B** transferred for covers of `/blog/first_job_first_exit_stop_the_bleeding`, `/blog/a-brief-discussion-of-the-risk-parity-model` and `/blog/2026-how-do-i-use-deepseek-harness` — none of which are on the homepage. The only home `<img>` is the 2,353 B avatar.
- Production `/blog`: 1 unused preload (`ee2ccc006d1b-1080`, 20,519 B). Production `/tags/Philosophy`: 2 unused preloads (`04618cf6463e-267` 8,919 B + `dad38e155c76-1080` 9,418 B = 18,337 B).
- Local cold cache, home: same 3 covers = **90,545 B**; Chrome logged all three:
  `The resource http://127.0.0.1:4321/static/variants/dd408513c94b-1080.avif was preloaded using link preload but not used within a few seconds from the window's load event. …`
  (also for `ee2ccc006d1b-1080` and `04618cf6463e-267`). On production the warning appeared intermittently (0–3 per load depending on timing) but the requests always happened.
- Mechanism confirmed with CDP: at ~380–440 ms after `load`, Next issues prefetch HEAD/RSC fetches for `/about`, `/blog/<slug>`, `…/__next.blog.$c$slug.__PAGE__.txt?_rsc=…`; the image requests that follow have `Network.requestWillBeSent.initiator.type = "script"` with a stack in Next's chunk (`1_yzuzswypx22.js`, frame `L`), not the HTML parser. No `<img>` on the page references those files.
- Not caused by Cloudflare Speed Brain: the same cross-route preloads occur on the local export (no Speed Brain).

**Reproduction:** open `https://prologue.dev/` in a fresh profile with DevTools open, wait ~10 s; observe `<link rel=preload as=image>` for other posts' covers in `<head>`, the `/static/variants/…avif` requests in the Network panel (initiator: script), and the “preloaded but not used” warnings in the Console. Locally, serve `out/` and repeat; the three warnings reproduce deterministically.

**Concrete fix (options, in preference order):**
1. Stop archive/related cards from prefetching routes whose payload carries the hero hint: set `prefetch={false}` on `Card` links in `src/components/post-grid.js` and `src/components/related-posts.js` (optionally only below the first viewport). The site already uses exactly this reasoning for tag chips (`src/components/tag-chips.js:18-23`) and the tag sidebar (`src/components/tag-sidebar.js:52-54`), where prefetching N links was measured as waste.
2. Or render the hero `<link>` from a client-only boundary so the SSR HTML keeps it (preserving the measured 200 ms → 557 ms hero-start result) while the prefetched RSC payload does not contain it. Validate with the existing Slow-4G/4×CPU A/B before shipping.
3. If neither is acceptable, document the cross-route preload cost explicitly; do not silently leave Chrome warnings on every listing page.

**Estimated risk of fix:** medium. Option 1 trades some instant-navigation prefetching for bandwidth; measure client navigation on `/blog` (the dead-click warning in `CLAUDE.md:137` applies to `prefetch={true}`, not `false`). Option 2 is riskier to verify because it touches the hero LCP path; the existing A/B numbers are the baseline to re-measure.

### F2 — P3 — Search dialog leaves keyboard focus on <body> for ~0.4–0.6 s after Escape (Tab then restarts at the skip link)

**Files:** `src/components/search-dialog.js:59-62` (`close()` only flips state), `src/components/search-dialog-panel.js:76-79` (`close()` calls `onClose()` + `reset()`), `:192-200` (Headless UI `Dialog onClose`). Headless UI's Escape handler blurs the active element before invoking `onClose` (`node_modules/@headlessui/react/dist/components/dialog/dialog.js`: `document.activeElement.blur()`), and focus restoration runs when the `Transition` finally unmounts the dialog after its leave transition.

**Evidence:** 15 fresh-context local runs (open, wait 400 ms, type a mocked query, Escape): at **400 ms after Escape, 8/15 had `document.activeElement === BODY`**; at 1.2 s all 15 had focus back on the search button. Production: `BODY` at 300 ms, trigger button at 600 ms. If a keyboard user presses Tab during that window, the next focusable is the page's skip link (`跳到正文`), not the control they just used.

**Reproduction:** `/` → focus the search button → Enter → wait for the panel → Escape → immediately Tab. Observed active element before Tab: `<body>`. After ~0.6 s focus is restored automatically.

**Concrete fix:** keep a `triggerRef` on the search button and focus it synchronously in `close()` (or in a layout effect after `setOpen(false)`), matching what `mobilenav.js:49` already does for the mobile menu; do not rely solely on the Dialog's delayed unmount for focus. Low risk; add an e2e assertion for “Escape → activeElement is the search trigger”.

**Estimated risk:** low.

### F3 — P3 — Search dialog combobox ARIA does not track the active option

**Files:** `src/components/search-dialog-panel.js:239-257` (input: `role="combobox"`, static `aria-expanded="true"`, no `aria-activedescendant`), `:269-277` (container `role="listbox"`), `:420-462` (`ResultRow`: `role="option"`, `aria-selected` only set on the active row, group headings are plain `<p>` inside the listbox), `:173-184` (arrow-key handler only updates React state).

**Evidence:** after typing and pressing ArrowDown the highlighted row changed (`[data-active="true"]` moved to the tag result), but `#site-search.getAttribute('aria-activedescendant')` stayed `null`, and inactive options have no `aria-selected` attribute at all. `aria-expanded` is `"true"` even when the dialog is idle with zero results. The listbox also contains non-option `<p class="search-dialog-group">` children. Keyboard operation works visually; a screen-reader user is not told which result is active or whether the list is expanded.

**Reproduction:** open search, type `经济`, press ArrowDown; inspect the input attributes and the first two `[role=option]` nodes.

**Concrete fix:** give every result row a stable `id`; compute the active row id from the same sorted array used for rendering and set `aria-activedescendant` on the input (remove it when idle); set `aria-selected={active ? "true" : "false"}` on every option; make group headings `role="presentation"` (or wrap rows in `role="group"` with `aria-label`); set `aria-expanded` from whether the popup has results/is open. Low risk.

**Estimated risk:** low.

### F4 — P3 — 404 page is Next's default English UI with only the site-name <title> and no in-content recovery link

**Files:** no `src/app/not-found.js` exists (`glob src/app/**/not-found*` → empty), so the export contains Next's default `out/404.html`; that file's `<title>` is `槐序的序章` and the body renders `404` + `This page could not be found.` inside this site's layout.

**Evidence:** local and production `GET /definitely-missing-…` → status **404**, `<meta name="robots" content="noindex">` present, `main h1` = `404`, body text `… 404 This page could not be found. © 2026 槐序的序章 …`; title is the bare site name, not `404 - …`. The main content has no link back to `/` or `/blog` (only the navbar logo links home). Next 16 documents that the root `app/not-found.js` handles unmatched URLs (`node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/not-found.md:135`), so a root-level file is the supported fix; `global-not-found.js` is experimental and needs an extra flag.

**Reproduction:** visit `https://prologue.dev/does-not-exist`; inspect title/h1/body.

**Concrete fix:** add `src/app/not-found.js` rendering Chinese copy, a helpful `metadata.title` (e.g. `404 - 页面不存在 - 槐序的序章`) and `<Link href="/">回到首页</Link>` + `<Link href="/blog">浏览归档</Link>`; it inherits the root layout, so the existing export pipeline picks it up. Re-run `node scripts/verify-export.mjs` and confirm `out/404.html` still has status 404/noindex.

**Estimated risk:** low.

### F5 — P3 — Cloudflare Speed Brain / Speculation Rules are ON in production although CLAUDE.md says OFF

**Files:** configuration, not repo code — documented expectation at `CLAUDE.md:136` (“**Speed Brain / Speculation Rules are OFF** (they duplicate Next prefetch and previously made `/cdn-cgi/speculation` a text/html 404 on the Worker)”).

**Evidence:** production responses carry `speculation-rules: "/cdn-cgi/speculation"` (observed on `/`, `/blog`, post, `/tags/Philosophy`, `/about`, `/links`, `/ui`, `/microblog`). `GET https://prologue.dev/cdn-cgi/speculation` → **200**, `content-type: application/speculationrules+json`, body starts `{"tag":"cf-speed-brain","prefetch":[{"eagerness":"conservative","source":"document","where":{"and":[{"href_matches":"/*"…` — i.e. Speed Brain is enabled and will speculatively prefetch same-origin links in addition to Next's prefetch. The historical failure mode (404 text/html for the endpoint) is not present today, so users see no console error; the cost is duplicate prefetch traffic and a contradiction with the documented zone config.

**Reproduction:** `curl -sI https://prologue.dev/ | findstr speculation`; `curl -s https://prologue.dev/cdn-cgi/speculation | head -c 200`.

**Concrete fix:** either turn Speed Brain / Speculation Rules off in the Cloudflare zone (matching the documented intent and avoiding double prefetching), or update `CLAUDE.md:136` and `docs/DEPLOY-CLOUDFLARE.md` if it is now intentional. Low risk; re-check that `/cdn-cgi/speculation` is not requested by Chrome.

## Additional observations (not counted as findings)

- **Search focus restore does work** after the close animation; see F2 for the delay window. Escape, ⌘K and outside click all close the dialog; ⌘K returns focus promptly; the query is reset on reopen.
- **Local-only /search 404:** opening search against the plain static server logs one failed `POST /search` (no Worker); this is expected for hosts without the Worker and is not present on production (2 responses 200, first results in **4.7 s**, 12 rows for `经济`).
- **Cloudflare-injected noise:** production pages log `[webmcp-interceptor] document.modelContext is not available…` from `/.webmcp/bridge.js` on every load, and the bridge adds ~75 KB of HTML-injected script. Documented in `CLAUDE.md:136`; listed under best practices.
- **Prefers-reduced-motion:** no time-based animations run. The only `document.getAnimations()` entries on home/post are scroll-driven (`header-elevate`, `reading-progress-grow`), which are functional scroll indicators. Theme toggle, mobile menu and lightbox all remain operable (lightbox close 15 ms, `data-opening` absent).
- **Scroll restoration:** `/blog` at scrollY=400 → post → Back restores scrollY=400 (`history.scrollRestoration: auto`); Forward/Back preserve the client router state (`window.__marker` survived).
- **Theme:** first rAF already has `class="dark"` and `rgb(20, 22, 29)` when a dark theme is stored — no flash; toggle persists `localStorage.theme`; system-dark context starts dark without storage; keyboard Enter on the toggle works; `.theme-vt` is always removed.
- **Service worker:** registration and precache work when automation flags are removed; cache key matches the build version.

## Dead code

- `src/components/lightbox-controller.js:22` — `const IMAGE_SELECTOR = "main img.lightbox-image";` is never referenced (the click handler uses `target.closest("img.lightbox-image")` and `openAt` uses `img.closest(...)`). Remove it. No behavioural risk.
- `src/components/lightbox-viewer.js:24` — `filenameOf` duplicates `src/components/lightbox-controller.js:24` (not dead, but one copy is redundant; see below).

## Duplicated logic that should be shared

- **Five copies of the lazy-overlay wrapper** (`let panelPromise`, `loadPanel`, `dynamic(..., { ssr:false })`, preload on intent, `loaded/open` state, `scheduleIdlePreload`): `src/components/search-dialog.js:6-22`, `mobilenav.js:7-18`, `rss-modal.js:7-18`, `email-modal.js:7-18`, `agent-entry.js:8-18`. Differences are accidental (search resets the panel with a key each open; only some schedule idle preload). A `useLazyPanel()` hook/factory would remove the drift and make the focus-return fix (F2) apply in one place.
- **Pagination/load-more:** `src/components/articles.js:8, 54, 66-73` and `src/components/post-grid.js:6, 17-21, 44-50` implement the same `PAGE_SIZE = 8`, `visible`, `loadMore` and “加载更多” markup. Share a `useLoadMore` + `LoadMoreButton`; keep the tab-reset effect in `articles.js`.
- **`filenameOf`** in `src/components/lightbox-controller.js:24-31` and `src/components/lightbox-viewer.js:24-31` is byte-identical; export one helper (e.g. `src/lib/filename.js`).
- **Copy-row UI** in `src/components/rss-modal-panel.js:35-63` and `src/components/email-modal-panel.js:17-36` repeats the copied/error state markup; a small `CopyField` on top of `useCopy` would share the fallback copy.
- **Tag-pending click qualification** (`src/components/tag-pending.js:44-94`) intentionally mirrors `src/components/navigation-skeleton.js`; the comments acknowledge it. Consider extracting the “same-origin plain left click” predicate, or document the duplication so it is not “simplified” separately.

## Next 16 / React 19 / Cloudflare / blog-CMS best-practice notes (not bugs)

- **SPA route changes do not move focus or announce the new page.** After a keyboard-driven client navigation (`/blog` card → post) `document.activeElement` is `<body>` and there is no `aria-live` route announcer; Back returns focus to `<body>`. Content and the skip link remain reachable, but screen-reader/keyboard users are not told the page changed (WCAG 2.4.3 / SPA best practice). Fix: on pathname change, focus `<main>`/the h1 (or use a polite route announcer), ideally in `RouteTransition` (`src/components/route-transition.js`).
- **Theme toggle has no state in its accessible name.** `src/components/themeswitch.js:56-61` always says `Toggle Dark Mode`; add `aria-pressed={resolvedTheme === "dark"}` after mount or a state-specific label.
- **Search dialog ARIA** — F3; the search `<input type="search">` also acts as a combobox without `aria-haspopup`; not a blocker, but the full pattern is incomplete.
- **Cloudflare injects WebMCP + Precursor into every HTML response** (~75 KB bridge, plus the console warning above). Documented; if the site does not need AI-agent tools or continuous bot verification, turning them off removes a per-visit payload and the only console warning on every production page.
- **404** — F4.
- **Hero preload duplication is documented and measured** (`CLAUDE.md:146`): leave it alone. F1 is the cross-route hoisting, not the duplicate on the current page.
- **No fonts are fetched and no `next/image` is used** (documented); images carry `width`/`height`, below-the-fold images are lazy, and the first body image is eager — verified in DOM (`img-skeleton` + `<picture>` AVIF/WebP; no font requests were observed in the page-load network traces).
- **Payload hygiene:** pages render real content with JS disabled (see pass list); there is no `loading.js`/Suspense fallback in the exported HTML; the skip link, focus-visible rings and reduced-motion paths all work.

## Pass list (evidence that the audited behaviours work)

- **Pages:** 10/10 loaded with **0 pageerrors** and no failed same-origin assets during page loads (the local-only `/search` 404 and the external Giscus iframe abort are documented above). The only console output was the expected 404 document error, F1 preload warnings, and the Cloudflare WebMCP warning.
- **Mobile menu (390/320):** opens on trigger (first item focused), ArrowUp/Down + Home/End cycle, Tab/Shift+Tab wrap, Escape closes and returns focus to the trigger, body scroll unchanged (scrollY 500 stays 500), outside click closes, clicking 归档 navigates to `/blog` and closes the menu.
- **Search (local mock + production):** open via button/⌘K/`/`; input focused on open; typing debounces; rows grouped 文章/标签; ArrowDown moves `[data-active]`; Enter opens the selected row; Escape and ⌘K close; query cleared on reopen; Tab cycles input→results→sort→input; production `/search` 200, 12 rows, 4.7 s first result.
- **Theme:** light/dark via click and keyboard; `html.class`, body background and `localStorage.theme` all switch; first paint dark with stored dark (no flash); system-dark initial; reduced-motion toggle leaves no `.theme-vt`.
- **Lightbox:** opens from a post image; `role=dialog`, `aria-modal=true`; counter `1 / 9`; ArrowRight → `2 / 9`; `+` → scale 1.35, `0` → 1; Tab order wraps close→prev→next→zoom→download→original→close; Escape and Close button both close; `html.overflow` hidden→visible; `#content/header/footer` inert set→cleared; focus returns to the source `<img>`.
- **RSS/email modals:** open from toolbar/footer, correct titles and feed count (5), copy writes the feed URL/email to the clipboard (`已复制 ✓`), Escape closes and focus returns to the opener; with `navigator.clipboard.writeText` forced to reject, the manual-copy fallback appears for both and the UI does not throw.
- **Tags:** `/tags/Philosophy` → `/tags/Economics` client navigation keeps the sidebar DOM node and `window.__marker`, updates h1/title/active pill, no reload; Back/Forward re-render the right tag.
- **Load-more (`/blog`):** 8 → 16 → 24 → 32 → 40 → 48 → 56 → 64 → 65 cards, button disappears, URL unchanged.
- **Back/forward & scroll:** client nav to a post, Back to `/blog` restores scrollY=400, Forward returns to the post; marker survives all transitions.
- **Keyboard audit (first 20 focusables, 9 pages):** first focusable is always the skip link (visible at top 8 px when focused); no focus trap, no duplicate/stuck focus, no focusable element with zero size/opacity 0, every step has a 2 px visible focus indicator. Code blocks (`<pre>`) become tabbable in Chromium because they scroll horizontally — expected browser behaviour.
- **Responsive:** at 320×800 and 640×400 (200 % zoom proxy) every page has `scrollWidth === innerWidth`; no element wider than the viewport; search panel (296 px at 320), mobile menu (144 px), RSS modal and lightbox controls all fit; no horizontal overflow.
- **Reduced motion:** no time-based animations running; skeletons have `animation-name: none`; theme toggle/menu/lightbox remain operable and instant.
- **JavaScript disabled:** every page returns full content — home h1 + 21 articles, `/blog` h1 + 8 cards, `/tags/Philosophy` h1 + 8 cards, `/about` 784 chars, `/microblog` 26 entries, post 8,711 chars/10 images, `/ui` 10,476 chars; no skeleton/loading markers in the exported HTML.
- **Production Worker surfaces touched from the browser:** `/about` with `Accept: text/markdown` → 200 `text/markdown`, `Vary: Accept`, markdown frontmatter/body; `/rss` → 200 `application/rss+xml`; `/version.json` → 200 JSON; 404 → 404 HTML; service worker registers when automation flags are removed.

## Limitations

- Headless Chromium only (no Firefox/Safari/WebKit); mobile emulation is viewport-based, not a real iOS/Android device.
- Most runs skip the service worker by design (`navigator.webdriver`); offline/SW cache behaviour is only partly validated (registration + cache name).
- No Lighthouse/LCP/CLS profiling was done; F1 is a network-byte and console-warning finding, not an LCP measurement.
- Visual-only defects (pixel alignment, colour rendering) were not checked via screenshots; the audit is DOM/measured-style based.
- Cloudflare-injected scripts and the WebMCP warning are environment behaviour; they were recorded but attributed to Cloudflare, not the repo.
